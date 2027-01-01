/**
 * The resolver `factory land` starts, and the factory-resolver Workflow it starts
 * (fac-as77.198.6): when an Epic's squash does not apply cleanly, or the joined tree
 * fails the check though each side passes alone, land starts
 * `workflows/factory/factory-resolver/factory-resolver.yaml` and leaves the approval
 * unused; before starting it for a joined failure, `factory land` runs each side
 * through `bin/full-check` by itself. The resolver's own shell nodes then settle the
 * clash, its `checks` node runs the merged tree through `bin/full-check`, and it lands
 * through `bin/land` — its merge branch lands the landing-follows kind. The seam is
 * that command on the shared Mac in tests/fixtures/land-mac.ts, and below it the
 * Workflow's shell nodes read out of factory-resolver.yaml and run as Archon runs
 * them. Nothing here looks inside bin/factory. bin/factory_core/landing.py is named here
 * so scripts/reach, which picks a test by the names in its text, runs this test for a
 * change to the landing module alone.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { root, epic, epicBranch, git, ref, fileAt, lastLandingLine, countingCheck, checkRuns, concurrentWriter, runBd, makeMac } from "./fixtures/land-mac.ts";
import type { Mac } from "./fixtures/land-mac.ts";
import { recordManager } from "./fixtures/factory-home.ts";

/** Another Epic's work lands on develop, as one file with this content. */
const landOnDevelop = (mac: Mac, file: string, content: string): void => {
	const writer = concurrentWriter(mac, "develop");
	writeFileSync(join(writer, file), content);
	git(writer, "add", file);
	git(writer, "commit", "-qm", "destination work");
	git(writer, "push", "-q", "origin", "develop");
};

/** A clash on develop: the same file added on both sides with other content. */
const clashOnDevelop = (mac: Mac): void => landOnDevelop(mac, "epic.txt", "another Epic's work on develop\n");

const resolverStarts = (mac: Mac): Array<string> =>
	mac.archonCalls().filter((call) => call.startsWith("workflow run factory-resolver"));

/** Lands the approved Epic into the clash, and checks the resolver started and nothing else moved. */
const assertLandingStartsResolver = (mac: Mac, env: Record<string, string> = {}): void => {
	mac.approveEpicReview();
	const approvedHead = git(mac.epicWorktree, "rev-parse", "HEAD");
	const developBefore = ref(mac, "develop");
	const epicBranchBefore = ref(mac, epicBranch);

	const result = mac.run(["land", epic], { env });

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const line = lastLandingLine(result.stdout);
	assert.match(line, /started the factory-resolver Workflow/, "the last line the epic review keeps for its Notice says the resolver started");
	assert.match(line, /against develop/, "the last line names the destination");
	assert.match(line, /nothing was landed/, "the last line says nothing landed yet");

	const starts = resolverStarts(mac);
	assert.equal(starts.length, 1, "one resolver Run was started");
	assert.match(starts[0], new RegExp(`--from ${epicBranch} --base develop`), "the resolver starts from the Epic branch against the destination");
	assert.ok(starts[0].endsWith(`· ${epic}`), "the resolver's message names the Epic for bin/finish");

	assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
	assert.equal(ref(mac, epicBranch), epicBranchBefore, "the Epic branch did not move");
	assert.ok(mac.bead(epic).labels.includes(`epic-review-approved:${approvedHead}`), "the approval still stands, unused");
	assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval was not spent");
	assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
};

void test("factory land starts the resolver when the Epic's squash does not apply cleanly, says so in its last line, and leaves the approval unused and both branches unmoved", () => {
	const mac = makeMac();

	try {
		// The destination side of the clash: another Epic landed on develop first,
		// adding the same file the Epic branch adds, with other content.
		clashOnDevelop(mac);

		assertLandingStartsResolver(mac);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land starts the resolver where the Epic lands by pull request when its branch would clash with the destination, opens no pull request, and leaves the approval unused and both branches unmoved", () => {
	const mac = makeMac({ pullRequest: true });

	try {
		// The destination side of the clash: another Epic landed on develop first,
		// adding the same file the Epic branch adds, with other content.
		clashOnDevelop(mac);

		assertLandingStartsResolver(mac);
		assert.doesNotMatch(mac.ghCalls(), /pr create/, "no pull request was opened for a branch that does not apply cleanly");
		assert.doesNotMatch(mac.ghCalls(), /pr merge/, "nothing was merged");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land starts no resolver when the squash check fails, even when the check's own output speaks of commits that do not apply cleanly", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const developBefore = ref(mac, "develop");

		// A project whose own tests print the landing's clash words, as this repo's do.
		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: "echo \"the Run's commits do not apply cleanly to develop\"; false" } });

		assert.notEqual(result.status, 0, "a failed check is a failed landing");
		assert.equal(resolverStarts(mac).length, 0, "no resolver Run was started");
		assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** A check that passes wherever the Epic's work or develop's new work stands alone, fails where both stand, and counts its runs. */
const failsOnlyTogether = (mac: Mac) => {
	const count = join(mac.dir, "check-count.txt");
	const check = join(mac.dir, "together-check.sh");
	writeFileSync(check, `#!/bin/sh\nprintf 'ran\\n' >> "$CHECK_COUNT"\nif [ -e epic.txt ] && [ -e renamed.txt ] && ! grep -q 'new name' epic.txt; then echo 'test fails: epic.txt reads the old name'; exit 1; fi\n`, { mode: 0o755 });

	return { count, env: { CHECK_COUNT: count, FACTORY_CHECK: check } };
};

/** Another Epic's work lands on develop in a file of its own, so the Epic still applies cleanly. */
const landBesideOnDevelop = (mac: Mac): void => {
	landOnDevelop(mac, "renamed.txt", "a new name\n");
	git(mac.repo, "fetch", "-q", "origin");
};

/** A Run's artifacts folder beside the others of its project, holding the record of one passed check. */
const runWithPass = (mac: Mac, run: string, commit: string, command: string): string => {
	const artifacts = join(mac.dir, "runs", run);
	mkdirSync(artifacts, { recursive: true });
	execFileSync(join(root, "bin", "full-check-record"), ["write", artifacts, git(mac.repo, "rev-parse", `${commit}^{tree}`), command]);

	return artifacts;
};

for (const pullRequest of [false, true]) {
	void test(`factory land starts the resolver once where the Epic and develop each pass the check and fail it joined, in a project that lands by ${pullRequest ? "pull request" : "squash"}`, () => {
		const mac = makeMac({ pullRequest });

		try {
			landBesideOnDevelop(mac);
			assertLandingStartsResolver(mac, failsOnlyTogether(mac).env);

			const saved = /whole output is saved at (\S+)/.exec(mac.comments(epic).join("\n"))?.[1] ?? "";
			assert.match(readFileSync(saved, "utf8"), /epic\.txt reads the old name/, "the Epic names the file that shows the resolver what failed");
			assert.doesNotMatch(mac.ghCalls(), /pr (create|merge)/, "no pull request was opened or merged");
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});

	void test(`an Epic whose own head fails the check is refused as a failed check and starts no resolver, in a project that lands by ${pullRequest ? "pull request" : "squash"}`, () => {
		const mac = makeMac({ pullRequest });

		try {
			landBesideOnDevelop(mac);
			mac.approveEpicReview();
			const developBefore = ref(mac, "develop");

			const result = mac.run(["land", epic], { env: { FACTORY_CHECK: "test ! -e epic.txt" } });

			assert.notEqual(result.status, 0, "a failed check is a failed landing");
			assert.match(result.stderr, /the check failed/);
			assert.equal(resolverStarts(mac).length, 0, "no resolver Run was started");
			assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
			assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval was not spent");
			assert.doesNotMatch(mac.ghCalls(), /pr (create|merge)/, "no pull request was opened or merged");
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

void test("an Epic that lands onto a develop whose own tip fails the check starts no resolver, and the refusal names develop", () => {
	const mac = makeMac();

	try {
		landBesideOnDevelop(mac);
		mac.approveEpicReview();

		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: "test ! -e renamed.txt" } });

		assert.notEqual(result.status, 0, "a failed check is a failed landing");
		assert.match(result.stderr, /the check does not pass on develop .* by itself/);
		assert.equal(resolverStarts(mac).length, 0, "no resolver Run was started");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an Epic that already holds develop's tip and fails the check is refused after that one check", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const { check, count } = countingCheck(mac);

		const result = mac.run(["land", epic], { env: { CHECK_COUNT: count, FACTORY_CHECK: `${check}; false` } });

		assert.notEqual(result.status, 0, "a failed check is a failed landing");
		assert.equal(checkRuns(count), 1, "the joined tree is the Epic's own, so its check already answered");
		assert.equal(resolverStarts(mac).length, 0, "no resolver Run was started");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("the passes on record, the final review's and the one develop's tip landed on, answer for each side, so only the joined tree is checked", () => {
	const mac = makeMac();

	try {
		const { count, env } = failsOnlyTogether(mac);
		const reviewed = git(mac.epicWorktree, "rev-parse", "HEAD");
		// The final review passed the tree the Epic made with the develop of its day,
		// which is not the tree of the Epic's own head, and approved that head.
		git(mac.repo, "checkout", "-q", "--detach", "develop");
		writeFileSync(join(mac.repo, "epic.txt"), "the tree the review joined\n");
		git(mac.repo, "add", "epic.txt");
		git(mac.repo, "commit", "-qm", "joined for the review");
		const review = runWithPass(mac, "review", "HEAD", env.FACTORY_CHECK);
		writeFileSync(join(review, "approved"), `${reviewed}\n`);
		git(mac.repo, "checkout", "-q", "main");
		landBesideOnDevelop(mac);
		runWithPass(mac, "earlier-landing", "origin/develop", env.FACTORY_CHECK);

		assertLandingStartsResolver(mac, { ...env, ARTIFACTS_DIR: review });
		assert.equal(checkRuns(count), 1, "neither side was checked again");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a pass on record under another check command answers for neither side, so each is checked once", () => {
	const mac = makeMac();

	try {
		const { count, env } = failsOnlyTogether(mac);
		landBesideOnDevelop(mac);
		const review = runWithPass(mac, "review", epicBranch, "a narrower check");
		writeFileSync(join(review, "approved"), `${git(mac.epicWorktree, "rev-parse", "HEAD")}\n`);
		runWithPass(mac, "earlier-landing", "origin/develop", "a narrower check");

		assertLandingStartsResolver(mac, { ...env, ARTIFACTS_DIR: review });
		assert.equal(checkRuns(count), 3, "the joined tree and each side");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** One shell node of factory-resolver, as lines, read out of its YAML the way tests/epic-review.test.ts reads factory-epic-review's. */
const resolverNodeBlock = (id: string): string => {
	const lines = readFileSync(join(root, "workflows", "factory", "factory-resolver", "factory-resolver.yaml"), "utf8").split("\n");
	const start = lines.indexOf(`  - id: ${id}`);
	assert.ok(start >= 0, `factory-resolver has a ${id} node`);
	let keyLine = start + 1;

	while (keyLine < lines.length && !lines[keyLine].startsWith("  - id: ") && !lines[keyLine].startsWith("    bash:")) {keyLine++;}

	assert.ok(lines[keyLine]?.startsWith("    bash:"), `factory-resolver's ${id} node carries a bash block`);
	assert.equal(lines[keyLine].slice("    bash:".length).trim(), "|", `factory-resolver's ${id} node is a bash block this test can read`);
	const body: Array<string> = [];

	for (const line of lines.slice(keyLine + 1)) {
		if (line.trim() !== "" && !line.startsWith("      ")) {break;}

		body.push(line.slice(6));
	}

	return body.join("\n");
};

/** Links the real Factory helpers the resolver's shell nodes call by their installed path into a test Mac's home, as install does. */
const linkFactoryBin = (mac: Mac): void => {
	const factoryBin = join(mac.home, ".local", "share", "factory", "bin");
	mkdirSync(factoryBin, { recursive: true });

	for (const name of readdirSync(join(root, "bin"))) {
		symlinkSync(join(root, "bin", name), join(factoryBin, name));
	}
};

/**
 * Runs one factory-resolver shell node the way Archon does, in the given worktree:
 * the Run's environment, with the stand-in bd and archon first on PATH. A splice a
 * node takes from an AI node's output is handed in as `splice`: Archon shell-quotes
 * an AI node's output in a shell node, so the value is handed in single-quoted the
 * same way, standing in for Archon's own splicing at that edge.
 */
const runResolverNode = (
	mac: Mac,
	worktree: string,
	artifacts: string,
	id: string,
	options: { env?: Record<string, string>; splice?: Record<string, string> } = {},
): { status: number | null; stdout: string; stderr: string } => {
	let body = resolverNodeBlock(id);

	for (const [token, value] of Object.entries(options.splice ?? {})) {
		body = body.replaceAll(token, `'${value.replaceAll("'", String.raw`'\''`)}'`);
	}

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: mac.home,
		PATH: `${join(mac.dir, "bin")}:${process.env.PATH ?? ""}`,
		BD_STATE: join(mac.dir, "beads.json"),
		ARCHON_LOG: join(mac.dir, "archon.log"),
		HERDR_LOG: join(mac.dir, "herdr.log"),
		ARTIFACTS_DIR: artifacts,
		WORKFLOW_ID: "resolver-run-1",
		ARGUMENTS: `pm-repo · ${epic}`,
		BASE_BRANCH: "develop",
		FACTORY_CHECK: "true",
		...options.env,
	};

	delete env.INPUTS_CHECK_COMMAND;

	if (!options.env?.INPUTS_FOLLOWS) {delete env.INPUTS_FOLLOWS;}

	delete env.ADOPTED_RUN_DIR;

	return spawnSync("bash", ["-c", body], { cwd: worktree, encoding: "utf8", env });
};

/** One finding as the review node answers with it, in a class bin/review-findings reads. */
type ReviewFinding = { class: string; needs_manager: boolean; text: string };

/**
 * Runs factory-resolver's settling of the review as Archon gates it: review-next reads
 * the review's approved word and its findings through bin/review-findings, and its
 * answer chooses which shell node follows — review-notes on a done answer,
 * review-withheld otherwise. The conditions themselves are judged by archon workflow
 * test on the Workflow's fixtures; here the steps run as Archon runs them.
 */
const settleReview = (
	mac: Mac,
	worktree: string,
	artifacts: string,
	review: { approved: boolean; feedback: string; findings: Array<ReviewFinding> },
	options: { env?: Record<string, string> } = {},
): string => {
	const findings = JSON.stringify(review.findings);

	const next = runResolverNode(mac, worktree, artifacts, "review-next", {
		env: options.env,
		splice: { "$review.output.findings": findings, "$review.output.approved": String(review.approved) },
	});

	assert.equal(next.status, 0, next.stderr);
	const answer = next.stdout.trim();

	if (answer === "done") {
		const notes = runResolverNode(mac, worktree, artifacts, "review-notes", { env: options.env, splice: { "$review.output.findings": findings } });
		assert.equal(notes.status, 0, notes.stderr);
	} else {
		const withheld = runResolverNode(mac, worktree, artifacts, "review-withheld", {
			env: options.env,
			splice: { "$review.output.findings": findings, "$review.output.feedback": review.feedback },
		});

		assert.equal(withheld.status, 0, withheld.stderr);
	}

	return answer;
};

/** bin/finish on this Run's artifacts, as the tell-project-manager node runs it. */
const runResolverFinish = (mac: Mac, worktree: string, artifacts: string): void => {
	const finished = spawnSync(join(root, "bin", "finish"), ["factory-resolver"], {
		cwd: worktree,
		encoding: "utf8",
		env: {
			...process.env,
			HOME: mac.home,
			PATH: `${join(mac.dir, "bin")}:${process.env.PATH ?? ""}`,
			BD_STATE: join(mac.dir, "beads.json"),
			HERDR_LOG: join(mac.dir, "herdr.log"),
			ARCHON_LOG: join(mac.dir, "archon.log"),
			ARTIFACTS_DIR: artifacts,
			WORKFLOW_ID: "resolver-run-1",
			ARGUMENTS: `pm-repo · ${epic}`,
		},
	});

	assert.equal(finished.status, 0, finished.stderr);
};

/**
 * A resolver Run as it stands before its first node: the Factory's helpers installed, an
 * artifacts folder, and a linked worktree on its own branch at the Epic head, as Archon
 * starts it with --from.
 */
const startResolverRun = (mac: Mac) => {
	linkFactoryBin(mac);
	const artifacts = join(mac.dir, "resolver-artifacts");
	mkdirSync(artifacts, { recursive: true });
	const worktree = join(mac.dir, "resolver-worktree");
	execFileSync("git", ["-C", mac.repo, "worktree", "add", "-q", "-b", "resolver-run", worktree, epicBranch]);

	return { artifacts, worktree };
};

/** The stub resolver agent's merge: merge origin's develop, settle epic.txt keeping both sides, commit. */
const stubResolveMerge = (worktree: string): string => {
	git(worktree, "fetch", "-q", "origin", "develop");
	const merged = spawnSync("git", ["-C", worktree, "merge", "--no-commit", "refs/remotes/origin/develop"], { encoding: "utf8" });
	assert.notEqual(merged.status, 0, "the stub merge meets the clash it settles");
	writeFileSync(join(worktree, "epic.txt"), "the Epic's work\nanother Epic's work on develop\n");
	git(worktree, "add", "epic.txt");
	git(worktree, "commit", "-qm", `settled the clash with develop on ${epic}`);

	return git(worktree, "rev-parse", "HEAD");
};

void test("a stub resolver Run settles the clash, moves the approval to the resolved head and lands the Epic through factory land, end to end against a bare remote", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target");
		assert.equal(target.status, 0, target.stderr);
		assert.equal(readFileSync(join(artifacts, "resolver-epic-head"), "utf8").trim(), oldHead, "the target read the Epic head the approval names");
		assert.equal(readFileSync(join(artifacts, "resolver-base-commit"), "utf8").trim(), developTip, "the target read the destination's latest tip");

		const resolvedHead = stubResolveMerge(worktree);

		const checks = runResolverNode(mac, worktree, artifacts, "checks");
		assert.equal(checks.status, 0, checks.stderr);

		const approved = runResolverNode(mac, worktree, artifacts, "approve-epic");
		assert.equal(approved.status, 0, approved.stderr);
		assert.equal(ref(mac, epicBranch), resolvedHead, "the resolution stands on the Epic branch on the remote");
		assert.equal(git(mac.epicWorktree, "rev-parse", "HEAD"), resolvedHead, "the Epic Manager's worktree fast-forwarded to the resolved head");
		let labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${resolvedHead}`), "the approval moved to the resolved head");
		assert.ok(!labels.includes(`epic-review-approved:${oldHead}`), "no approval of the old head stands");

		const landed = runResolverNode(mac, worktree, artifacts, "land-epic");
		assert.equal(landed.status, 0, landed.stderr);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\nanother Epic's work on develop\n", "develop carries the resolution");
		assert.equal(mac.bead(epic).status, "closed", "the landing closed the Epic");
		labels = mac.bead(epic).labels;
		assert.ok(labels.includes("landing-used"), "the moved approval was spent by the landing");
		assert.match(readFileSync(join(artifacts, "landing"), "utf8"), /^landed fac-9 on develop/, "the landing note is factory land's last line, for bin/finish");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a stub resolver Run told that the two merge without a conflict settles what they fail together, and lands the Epic on one full check", () => {
	const mac = makeMac();

	try {
		landBesideOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const { count, env } = failsOnlyTogether(mac);
		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target", { env });
		assert.equal(target.status, 0, target.stderr);
		assert.match(target.stdout, /^The clash: the two merge without a conflict/m, "the agent is told which kind of clash it settles");

		git(worktree, "merge", "-q", "--no-edit", "refs/remotes/origin/develop");
		writeFileSync(join(worktree, "epic.txt"), "the Epic's work, by its new name\n");
		git(worktree, "commit", "-qam", `settled the clash with develop on ${epic}`);

		for (const node of ["checks", "approve-epic", "land-epic"]) {
			const done = runResolverNode(mac, worktree, artifacts, node, { env });
			assert.equal(done.status, 0, `${node}: ${done.stderr}`);
		}

		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work, by its new name\n", "develop carries the settlement");
		assert.equal(fileAt(mac, "develop", "renamed.txt"), "a new name\n", "and the work it clashed with");
		assert.equal(mac.bead(epic).status, "closed", "the landing closed the Epic");
		assert.equal(checkRuns(count), 1, "the checks step's pass answered for the landing");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a stub resolver Run settles the clash and the resolved head lands by pull request where the project lands that way, end to end against a bare remote", () => {
	const mac = makeMac({ pullRequest: true });

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");

		const { artifacts, worktree } = startResolverRun(mac);

		// The stand-in gh at the edge, with the folders it records its pull request in:
		// the resolver nodes run with this Mac's stand-ins first on PATH, so the
		// landing they start opens and merges its pull request through it.
		const ghEnv = {
			GH_LOG: join(mac.dir, "gh.log"),
			GH_OPEN: join(mac.dir, "gh-open"),
			GH_HEAD: join(mac.dir, "gh-head"),
			GH_BASE: join(mac.dir, "gh-base"),
			REMOTE: mac.remote,
			FACTORY_LAND_HEAD_DELAY: "0",
		};

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target", { env: ghEnv });
		assert.equal(target.status, 0, target.stderr);

		const resolvedHead = stubResolveMerge(worktree);

		const checks = runResolverNode(mac, worktree, artifacts, "checks", { env: ghEnv });
		assert.equal(checks.status, 0, checks.stderr);

		const approved = runResolverNode(mac, worktree, artifacts, "approve-epic", { env: ghEnv });
		assert.equal(approved.status, 0, approved.stderr);
		assert.equal(ref(mac, epicBranch), resolvedHead, "the resolution stands on the Epic branch on the remote");
		let labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${resolvedHead}`), "the approval moved to the resolved head");
		assert.ok(!labels.includes(`epic-review-approved:${oldHead}`), "no approval of the old head stands");

		const landed = runResolverNode(mac, worktree, artifacts, "land-epic", { env: ghEnv });
		assert.equal(landed.status, 0, landed.stderr);
		assert.match(mac.ghCalls(), /pr create --base develop /, "a pull request into develop is opened for the resolved head");
		assert.match(mac.ghCalls(), /pr merge --squash --subject Epic fac-9: Build the Epic work, landed by Archon Run resolver-run-1 /, "the resolved head is squash-merged by pull request, titled after the Epic");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\nanother Epic's work on develop\n", "develop carries the resolution");
		assert.equal(mac.bead(epic).status, "closed", "the landing closed the Epic");
		labels = mac.bead(epic).labels;
		assert.ok(labels.includes("landing-used"), "the moved approval was spent by the landing");
		assert.match(readFileSync(join(artifacts, "landing"), "utf8"), /^landed fac-9 on develop/, "the landing note is factory land's last line, for bin/finish");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver started for an approved Epic head refuses a head pushed after approval that no epic review approved, so no approval moves and nothing lands", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		// A commit pushed to the Epic branch after the epic review approved it, while
		// the resolver Run that factory land started waits to run: no review read it.
		writeFileSync(join(mac.epicWorktree, "unreviewed.txt"), "never reviewed\n");
		git(mac.epicWorktree, "add", "unreviewed.txt");
		git(mac.epicWorktree, "commit", "-qm", "unreviewed work");
		git(mac.epicWorktree, "push", "-q", "origin", epicBranch);
		const unreviewedHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		assert.notEqual(unreviewedHead, oldHead, "the pushed commit moved the Epic branch past the approved head");

		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target");
		assert.notEqual(target.status, 0, "resolver-target refuses a head no epic review approved");
		assert.match(target.stderr, /has not approved/, "the refusal says the epic review has not approved this head");
		assert.match(target.stderr, /fresh epic review is needed/, "the refusal says a fresh epic review is needed");
		assert.ok(!existsSync(join(artifacts, "resolver-epic-head")), "no agent is handed a target to settle");

		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(!labels.includes(`epic-review-approved:${unreviewedHead}`), "no approval of the unreviewed head stands");
		assert.ok(!labels.includes(`epic-review-approved-on:develop:${unreviewedHead}`), "no compared-against approval of the unreviewed head stands");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
		assert.equal(ref(mac, epicBranch), unreviewedHead, "the Epic branch on the remote did not move");
		assert.equal(ref(mac, "develop"), developTip, "the destination did not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver started for an approved Epic head refuses when that approval was already used to land, so no second landing is settled", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		// The approval was spent by a landing that stood while this resolver waited:
		// both approval labels still name the head, but one approval lands once.
		const spent = spawnSync(join(mac.dir, "bin", "bd"), ["label", "add", epic, "landing-used"], {
			encoding: "utf8",
			env: { ...process.env, HOME: mac.home, BD_STATE: join(mac.dir, "beads.json") },
		});

		assert.equal(spent.status, 0, spent.stderr);

		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target");
		assert.notEqual(target.status, 0, "resolver-target refuses an approval already used to land");
		assert.match(target.stderr, /already used to land/, "the refusal says the approval was already used");
		assert.match(target.stderr, /fresh epic review is needed/, "the refusal says a fresh epic review is needed");
		assert.ok(!existsSync(join(artifacts, "resolver-epic-head")), "no agent is handed a target to settle");

		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved-on:develop:${oldHead}`), "the approval still names the old head");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
		assert.equal(ref(mac, epicBranch), oldHead, "the Epic branch on the remote did not move");
		assert.equal(ref(mac, "develop"), developTip, "the destination did not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver whose approval labels cannot be added moves no branch and leaves the approval naming the old head", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		mac.approveEpicReview(oldHead, "develop");
		const developTip = ref(mac, "develop");

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		const resolvedHead = stubResolveMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks").status, 0);

		// The second approval label cannot be added (fac-as77.92.2 review): the
		// label the node added first comes back off, and nothing has been pushed yet.
		const approved = runResolverNode(mac, worktree, artifacts, "approve-epic", {
			env: { BD_FAIL_LABEL: `epic-review-approved-on:develop:${resolvedHead}` },
		});

		assert.notEqual(approved.status, 0, "approve-epic fails when an approval label cannot be added");
		assert.equal(ref(mac, epicBranch), oldHead, "the Epic branch on the remote did not move");
		assert.equal(ref(mac, "develop"), developTip, "the destination did not move");
		assert.equal(git(mac.epicWorktree, "rev-parse", "HEAD"), oldHead, "the Epic Manager's worktree still stands at the approved head");
		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(labels.includes(`epic-review-approved-on:develop:${oldHead}`), "the approval's compared-against label still names the old head");
		assert.ok(!labels.includes(`epic-review-approved:${resolvedHead}`), "no approval of the resolved head stands");
		assert.ok(!labels.includes(`epic-review-approved-on:develop:${resolvedHead}`), "no compared-against approval of the resolved head stands");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver whose push of the resolved head is refused leaves the approval naming the old head", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		const resolvedHead = stubResolveMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks").status, 0);

		// The Epic branch moves on origin after the resolver read it, without the
		// Epic Manager's worktree moving, so the node's lease on the old head
		// refuses its push: the new approval labels come back off again.
		writeFileSync(join(mac.epicWorktree, "concurrent.txt"), "concurrent Epic work\n");
		git(mac.epicWorktree, "add", "concurrent.txt");
		git(mac.epicWorktree, "commit", "-qm", "concurrent Epic work");
		git(mac.epicWorktree, "push", "-q", "origin", epicBranch);
		const concurrentHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		git(mac.epicWorktree, "reset", "-q", "--hard", oldHead);

		const approved = runResolverNode(mac, worktree, artifacts, "approve-epic");
		assert.notEqual(approved.status, 0, "approve-epic fails when its push is refused");
		assert.equal(ref(mac, epicBranch), concurrentHead, "the Epic branch on the remote stands where the concurrent work left it");
		assert.equal(ref(mac, "develop"), developTip, "the destination did not move");
		assert.equal(git(mac.epicWorktree, "rev-parse", "HEAD"), oldHead, "the Epic Manager's worktree still stands at the approved head");
		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(!labels.includes(`epic-review-approved:${resolvedHead}`), "no approval of the resolved head stands");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver that fails its full check moves no branch and spends no approval", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developBefore = ref(mac, "develop");
		const epicBranchBefore = ref(mac, epicBranch);

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		stubResolveMerge(worktree);

		// Archon never runs the approval or landing nodes after a failed checks
		// node; what stands here is what a failed resolver leaves behind.
		const checks = runResolverNode(mac, worktree, artifacts, "checks", { env: { FACTORY_CHECK: "false" } });
		assert.notEqual(checks.status, 0, "the full check failed on the merged tree");

		assert.equal(ref(mac, epicBranch), epicBranchBefore, "the Epic branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
		assert.equal(git(mac.epicWorktree, "rev-parse", "HEAD"), oldHead, "the Epic Manager's worktree still stands at the approved head");
		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver that judges the two changes opposite puts one decision Ask on the Epic, worded as what each side would change, and lands nothing", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		recordManager(mac.home, `eo-repo-${epic}`, { role: "eo", folder: mac.repo, epic });
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developBefore = ref(mac, "develop");
		const epicBranchBefore = ref(mac, epicBranch);

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		// The stub resolver found the clash, judged it opposite, and aborted its merge.
		git(worktree, "fetch", "-q", "origin", "develop");
		const merged = spawnSync("git", ["-C", worktree, "merge", "--no-commit", "refs/remotes/origin/develop"], { encoding: "utf8" });
		assert.notEqual(merged.status, 0, "the stub merge meets the clash it judges");
		git(worktree, "merge", "--abort");

		const question = "If the Epic wins, you won't see a prompt when saving. If the destination wins, every save asks first. Which should you see?";
		const result = runResolverNode(mac, worktree, artifacts, "opposite", { env: { FACTORY_PM_AGENT: `em-repo-${epic}` }, splice: { "$resolve.output.question": question } });

		assert.equal(result.status, 0, result.stderr);
		const asks = mac.comments(epic).filter((comment) => comment.startsWith("Ask: "));
		assert.equal(asks.length, 1, "exactly one Ask stands on the Epic");
		assert.match(asks[0], /^Ask: decision$/m, "the Ask is a decision Ask");
		assert.match(asks[0], /^Asked by: eo-repo-fac-9$/m, "the Ask is recorded in the Epic Owner's name, the Manager bin/finish will tell, not in the step's own pane");
		assert.equal(asks[0].split("\n").at(-1), `Question: ${question}`, "the Ask holds the resolver's question exactly as worded, apostrophe and all");
		assert.ok(mac.bead(epic).labels.includes("waiting-on-human"), "the Epic waits on the Human");
		assert.match(readFileSync(join(artifacts, "resolver-ending"), "utf8"), /put one decision Ask/, "the ending note bin/finish reports");
		assert.match(readFileSync(join(artifacts, "resolver-ending"), "utf8"), /the question is to be shown in full in the Manager's pane/, "the ending note says the question is to be shown in full in the Manager's pane");

		assert.equal(ref(mac, epicBranch), epicBranchBefore, "the Epic branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval was not spent");
		assert.ok(mac.bead(epic).labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver in a repo with no origin refuses at its target, before any agent runs, instead of settling a clash it could never put on the Epic branch", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		// No origin: the destination's clash commit stands on the local develop (in
		// this fixture it landed through the bare remote), and the bare remote
		// beside the repo is no longer its origin.
		git(mac.repo, "fetch", "-q", "origin", "develop");
		git(mac.repo, "update-ref", "refs/heads/develop", developTip);
		git(mac.repo, "remote", "remove", "origin");

		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target");
		assert.notEqual(target.status, 0, "resolver-target refuses a repo with no origin");
		assert.match(target.stderr, /no origin/, "the refusal says the repo has no origin");
		assert.ok(!existsSync(join(artifacts, "resolver-epic-head")), "no agent is handed a target to settle");

		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
		assert.equal(execFileSync("git", ["-C", mac.repo, "rev-parse", `refs/heads/${epicBranch}`], { encoding: "utf8" }).trim(), oldHead, "the local Epic branch did not move");
		assert.equal(execFileSync("git", ["-C", mac.repo, "rev-parse", "refs/heads/develop"], { encoding: "utf8" }).trim(), developTip, "the local destination did not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolution review that withholds puts every finding on the Epic with its class and moves no branch", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const developBefore = ref(mac, "develop");
		const epicBranchBefore = ref(mac, epicBranch);

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		stubResolveMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks").status, 0);

		const feedback = "The resolution drops the destination's prompt on save, which its Spec asks for.";

		const findings: Array<ReviewFinding> = [
			{ class: "unmet_criterion", needs_manager: false, text: "The resolution drops the destination's prompt on save." },
			{ class: "note", needs_manager: false, text: "The merged file keeps a spare line nobody asked for." },
		];

		const answer = settleReview(mac, worktree, artifacts, { approved: false, feedback, findings });
		assert.equal(answer, "rework", "a refusal settles through bin/review-findings next, not the review's word alone");

		const comments = mac.comments(epic);
		assert.equal(comments.length, 1, "the withheld findings stand on the Epic");
		assert.match(comments[0], /Resolution review withheld approval/, "the comment names the withheld resolution review");
		assert.ok(comments[0].includes(feedback), "the comment holds the review's feedback exactly as worded, apostrophe and all");

		for (const finding of findings) {
			assert.ok(comments[0].includes(`- ${finding.class} (needs_manager=${finding.needs_manager}): ${finding.text}`), `the comment holds the ${finding.class} finding with its class`);
		}

		assert.match(readFileSync(join(artifacts, "resolver-ending"), "utf8"), /withheld approval/, "the ending note bin/finish reports");
		assert.equal(ref(mac, epicBranch), epicBranchBefore, "the Epic branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** The stub resolver agent's merge for the landing-follows kind: merge origin's develop into a branch standing at base, settle clash.txt keeping both sides, commit. */
const stubResolveFollowsMerge = (worktree: string): string => {
	git(worktree, "fetch", "-q", "origin", "develop");
	const merged = spawnSync("git", ["-C", worktree, "merge", "--no-commit", "refs/remotes/origin/develop"], { encoding: "utf8" });
	assert.notEqual(merged.status, 0, "the stub merge meets the clash it settles");
	writeFileSync(join(worktree, "clash.txt"), "the landing branch's work\nthe followed branch's work\n");
	git(worktree, "add", "clash.txt");
	git(worktree, "commit", "-qm", `settled the clash between base and develop for ${epic}`);

	return git(worktree, "rev-parse", "HEAD");
};

/**
 * A resolver Run of the landing-follows kind, as it stands before its first node: the landing
 * branch base follows develop and the two clash in clash.txt on origin, fac-9 names no Epic
 * branch and carries no approval, and the Run's worktree stands at origin's base.
 */
const startLandingFollowsRun = (mac: Mac, reference = "origin/base") => {
	git(mac.repo, "checkout", "-q", "-b", "base", "main");
	writeFileSync(join(mac.repo, "clash.txt"), "the landing branch's work\n");
	git(mac.repo, "add", "clash.txt");
	git(mac.repo, "commit", "-qm", "landing branch work");
	git(mac.repo, "push", "-q", "origin", "base");
	git(mac.repo, "checkout", "-q", "develop");
	writeFileSync(join(mac.repo, "clash.txt"), "the followed branch's work\n");
	git(mac.repo, "add", "clash.txt");
	git(mac.repo, "commit", "-qm", "followed branch work");
	git(mac.repo, "push", "-q", "origin", "develop");
	git(mac.repo, "checkout", "-q", "main");
	runBd(mac, "update", epic, "--remove-label", `epic-branch:${epicBranch}`);

	linkFactoryBin(mac);
	const artifacts = join(mac.dir, "landing-follows-artifacts");
	mkdirSync(artifacts, { recursive: true });
	const worktree = join(mac.dir, "landing-follows-worktree");
	execFileSync("git", ["-C", mac.repo, "worktree", "add", "-q", "-b", "landing-follows-run", worktree, reference]);

	return { artifacts, worktree, env: { BASE_BRANCH: "base", INPUTS_FOLLOWS: "develop" } };
};

void test("a stub resolver Run of the landing-follows kind settles the clash, lands it on the landing branch and leaves the unopened Epic untouched", () => {
	const mac = makeMac();

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);
		const baseTip = ref(mac, "base");
		const developTip = ref(mac, "develop");
		const epicBranchTip = ref(mac, epicBranch);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target", { env });
		assert.equal(target.status, 0, target.stderr);
		assert.match(target.stdout, /Landing branch: base/, "the agent is told the landing branch");
		assert.match(target.stdout, /Followed branch: develop/, "the agent is told the branch it follows");
		assert.equal(readFileSync(join(artifacts, "resolver-landing-head"), "utf8").trim(), baseTip, "the target read the landing branch as origin has it");
		assert.equal(readFileSync(join(artifacts, "resolver-follows-commit"), "utf8").trim(), developTip, "the target read the followed branch as origin has it");
		assert.ok(!existsSync(join(artifacts, "resolver-epic-head")), "no agent is handed an Epic head, because there is none");

		stubResolveFollowsMerge(worktree);

		for (const node of ["checks", "approve-epic"]) {
			const done = runResolverNode(mac, worktree, artifacts, node, { env });
			assert.equal(done.status, 0, `${node}: ${done.stderr}`);
		}

		assert.equal(ref(mac, "base"), baseTip, "the approval step alone lands nothing");
		assert.ok(!mac.bead(epic).labels.some((label) => label.startsWith("epic-review-approved")), "no Epic approval was asked for or moved");

		const landed = runResolverNode(mac, worktree, artifacts, "land-epic", { env });

		assert.equal(landed.status, 0, landed.stderr);
		assert.equal(fileAt(mac, "base", "clash.txt"), "the landing branch's work\nthe followed branch's work\n", "the landing branch carries the settlement");
		assert.match(readFileSync(join(artifacts, "landing"), "utf8"), /Epic fac-9 can be opened/, "the landing note bin/finish reports says the Epic can be opened");
		assert.equal(ref(mac, epicBranch), epicBranchTip, "the Epic branch the bead no longer names did not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open to be opened");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "no Epic landing was spent");

		// What em asks next: is the followed branch an ancestor of the landing branch on
		// origin, so no merge is attempted again? A squash landing leaves it unmerged.
		git(mac.repo, "fetch", "-q", "origin", "base", "develop");
		assert.equal(spawnSync("git", ["-C", mac.repo, "merge-base", "--is-ancestor", "origin/develop", "origin/base"]).status, 0, "the followed branch stands merged into the landing branch");
		assert.equal(spawnSync("git", ["-C", mac.repo, "merge-tree", "--write-tree", "origin/base", "origin/develop"]).status, 0, "merging the followed branch again asks for no settlement");

		// The real finish node on the real landing note: the Notice the Project Manager
		// gets says the Epic can be opened.
		const finished = spawnSync(join(root, "bin", "finish"), ["factory-resolver"], {
			cwd: worktree,
			encoding: "utf8",
			env: {
				...process.env,
				HOME: mac.home,
				PATH: `${join(mac.dir, "bin")}:${process.env.PATH ?? ""}`,
				BD_STATE: join(mac.dir, "beads.json"),
				HERDR_LOG: join(mac.dir, "herdr.log"),
				ARCHON_LOG: join(mac.dir, "archon.log"),
				ARTIFACTS_DIR: artifacts,
				WORKFLOW_ID: "resolver-run-1",
				ARGUMENTS: `pm-repo · ${epic}`,
			},
		});

		assert.equal(finished.status, 0, finished.stderr);
		assert.match(mac.notice("pm-repo"), /Epic fac-9 can be opened/, "the Notice says the Epic can be opened");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing-follows resolver in a project that lands by pull request still lands a merge the followed branch stands merged in, and opens no pull request", () => {
	const mac = makeMac({ pullRequest: true });

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target", { env }).status, 0);
		stubResolveFollowsMerge(worktree);

		for (const node of ["checks", "approve-epic", "land-epic"]) {
			const done = runResolverNode(mac, worktree, artifacts, node, { env });
			assert.equal(done.status, 0, `${node}: ${done.stderr}`);
		}

		assert.equal(mac.ghCalls(), "", "no pull request was opened for a merge landing");
		assert.equal(fileAt(mac, "base", "clash.txt"), "the landing branch's work\nthe followed branch's work\n", "the landing branch carries the settlement");
		git(mac.repo, "fetch", "-q", "origin", "base", "develop");
		assert.equal(spawnSync("git", ["-C", mac.repo, "merge-base", "--is-ancestor", "origin/develop", "origin/base"]).status, 0, "the followed branch stands merged into the landing branch");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open to be opened");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing-follows resolver that judges the two sides opposite puts one decision Ask on the unopened Epic and lands nothing", () => {
	const mac = makeMac();

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);
		const baseBefore = ref(mac, "base");
		const developBefore = ref(mac, "develop");

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target", { env }).status, 0);
		git(worktree, "fetch", "-q", "origin", "develop");
		const merged = spawnSync("git", ["-C", worktree, "merge", "--no-commit", "refs/remotes/origin/develop"], { encoding: "utf8" });
		assert.notEqual(merged.status, 0, "the stub merge meets the clash it judges");
		git(worktree, "merge", "--abort");

		const question = "If the landing branch wins, you won't see the followed work's prompt. If the followed branch wins, every save asks first. Which should you see?";
		const result = runResolverNode(mac, worktree, artifacts, "opposite", { env: { ...env, FACTORY_PM_AGENT: `em-repo-${epic}` }, splice: { "$resolve.output.question": question } });

		assert.equal(result.status, 0, result.stderr);
		const asks = mac.comments(epic).filter((comment) => comment.startsWith("Ask: "));
		assert.equal(asks.length, 1, "exactly one Ask stands on the Epic");
		assert.equal(asks[0].split("\n").at(-1), `Question: ${question}`, "the Ask holds the resolver's question exactly as worded");
		assert.match(asks[0], /^Asked by: pm-repo$/m, "with no Epic Owner that has run, the Ask is recorded in the Project Manager's name, the Manager bin/finish will tell");
		assert.match(readFileSync(join(artifacts, "resolver-ending"), "utf8"), /put one decision Ask on Bead fac-9 and landed nothing, with the landing branch base and the followed branch develop as they were/, "the ending note bin/finish reports");
		assert.match(readFileSync(join(artifacts, "resolver-ending"), "utf8"), /the question is to be shown in full in the Manager's pane/, "the landing-follows ending note says the question is to be shown in full in the Manager's pane");
		assert.equal(ref(mac, "base"), baseBefore, "the landing branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the followed branch did not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing-follows settlement that leaves the landing branch's files as they are still lands, so the followed branch stands merged", () => {
	const mac = makeMac();

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);
		const baseTip = ref(mac, "base");

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target", { env }).status, 0);

		// The settlement the landing side wins outright: a merge commit of the two tips
		// carrying the landing branch's own tree, as when the person answers that side
		// wins where the two clashed and nothing else differs.
		const settled = git(worktree, "commit-tree", `${baseTip}^{tree}`, "-p", baseTip, "-p", ref(mac, "develop"), "-m", `settled the clash between base and develop for ${epic}`);
		git(worktree, "reset", "-q", "--hard", settled);

		for (const node of ["checks", "approve-epic", "land-epic"]) {
			const done = runResolverNode(mac, worktree, artifacts, node, { env });
			assert.equal(done.status, 0, `${node}: ${done.stderr}`);
		}

		assert.notEqual(ref(mac, "base"), baseTip, "the merge commit landed on the landing branch");
		assert.equal(fileAt(mac, "base", "clash.txt"), "the landing branch's work\n", "the landing branch's files stand as they were");
		git(mac.repo, "fetch", "-q", "origin", "base", "develop");
		assert.equal(spawnSync("git", ["-C", mac.repo, "merge-base", "--is-ancestor", "origin/develop", "origin/base"]).status, 0, "the followed branch stands merged into the landing branch, so em opens the Epic");
		assert.match(readFileSync(join(artifacts, "landing"), "utf8"), /Epic fac-9 can be opened/, "the landing note bin/finish reports says the Epic can be opened");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an approved resolution review's small thing and note go on the Epic as one comment before the landing, the Epic lands, and bin/finish's Notice names 2 notes on the Epic", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		stubResolveMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks").status, 0);

		const findings: Array<ReviewFinding> = [
			{ class: "small", needs_manager: false, text: "epic.txt:1 names the old setting." },
			{ class: "note", needs_manager: false, text: "The destination may want the merged prompt wording settled in its own Bead." },
		];

		const answer = settleReview(mac, worktree, artifacts, { approved: true, feedback: "The resolution keeps both sides' behaviour.", findings });
		assert.equal(answer, "done", "small things and notes do not withhold approval");
		assert.equal(readFileSync(join(artifacts, "spec-notes"), "utf8"), "2\n", "the count bin/finish names stands before the landing");

		for (const node of ["approve-epic", "land-epic"]) {
			const doneNode = runResolverNode(mac, worktree, artifacts, node);
			assert.equal(doneNode.status, 0, `${node}: ${doneNode.stderr}`);
		}

		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n" + "another Epic's work on develop\n", "develop carries the resolution although nobody mended the small thing in this Run");
		const notes = mac.comments(epic).filter((comment) => comment.includes("Resolution review notes"));
		assert.equal(notes.length, 1, "one comment on the Epic holds what the approval noticed");

		for (const finding of findings) {
			assert.ok(notes[0].includes(`- ${finding.class} (needs_manager=${finding.needs_manager}): ${finding.text}`), `the comment holds the ${finding.class} finding's text`);
		}

		runResolverFinish(mac, worktree, artifacts);
		assert.match(mac.notice("pm-repo"), /left 2 notes on Bead fac-9/, "the Notice names how many notes the approval left, and on which Bead");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an approved resolution review with an empty findings list lands and leaves no notes comment on the Epic", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		stubResolveMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks").status, 0);

		const answer = settleReview(mac, worktree, artifacts, { approved: true, feedback: "The resolution keeps both sides' behaviour.", findings: [] });
		assert.equal(answer, "done");
		assert.equal(existsSync(join(artifacts, "spec-notes")), false, "nothing noticed leaves bin/finish no count to name");

		for (const node of ["approve-epic", "land-epic"]) {
			const doneNode = runResolverNode(mac, worktree, artifacts, node);
			assert.equal(doneNode.status, 0, `${node}: ${doneNode.stderr}`);
		}

		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n" + "another Epic's work on develop\n", "develop carries the resolution");
		assert.equal(mac.comments(epic).filter((comment) => comment.includes("Resolution review notes")).length, 0, "no notes comment stands on the Epic");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an approval that lists an unmet criterion is a refusal: it lands nothing, moves no branch and puts that finding on the Epic", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developBefore = ref(mac, "develop");
		const epicBranchBefore = ref(mac, epicBranch);

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		stubResolveMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks").status, 0);

		const findings: Array<ReviewFinding> = [
			{ class: "unmet_criterion", needs_manager: false, text: "The resolution drops the destination's prompt on save, which its Spec asks for." },
		];

		const answer = settleReview(mac, worktree, artifacts, { approved: true, feedback: "Approved, except for the finding below.", findings });
		assert.notEqual(answer, "done", "an approval listing a finding that withholds approval is a refusal, as in the other reviews");

		const withheld = mac.comments(epic).filter((comment) => comment.includes("Resolution review withheld approval"));
		assert.equal(withheld.length, 1, "the refusal's findings go on the Epic");
		assert.ok(withheld[0].includes("- unmet_criterion (needs_manager=false): The resolution drops the destination's prompt on save, which its Spec asks for."), "the comment holds the unmet criterion with its class");
		assert.match(readFileSync(join(artifacts, "resolver-ending"), "utf8"), /withheld approval/, "the ending note bin/finish reports");
		assert.equal(ref(mac, epicBranch), epicBranchBefore, "the Epic branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
		assert.ok(mac.bead(epic).labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("for a landing branch and the branch it follows, an approved review's small thing and note go on the waiting Epic as one comment, the merge lands, and bin/finish's Notice names 2 notes on that Bead", () => {
	const mac = makeMac();

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target", { env }).status, 0);
		stubResolveFollowsMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks", { env }).status, 0);

		const findings: Array<ReviewFinding> = [
			{ class: "small", needs_manager: false, text: "clash.txt:1 keeps the old heading." },
			{ class: "note", needs_manager: false, text: "The followed branch may want its heading settled in its own Bead." },
		];

		const answer = settleReview(mac, worktree, artifacts, { approved: true, feedback: "The resolution keeps both sides' behaviour.", findings }, { env });
		assert.equal(answer, "done", "small things and notes do not withhold approval");

		for (const node of ["approve-epic", "land-epic"]) {
			const doneNode = runResolverNode(mac, worktree, artifacts, node, { env });
			assert.equal(doneNode.status, 0, `${node}: ${doneNode.stderr}`);
		}

		assert.equal(fileAt(mac, "base", "clash.txt"), "the landing branch's work\n" + "the followed branch's work\n", "the landing branch carries the settlement");
		const notes = mac.comments(epic).filter((comment) => comment.includes("Resolution review notes"));
		assert.equal(notes.length, 1, "one comment on the waiting Epic holds what the approval noticed");

		for (const finding of findings) {
			assert.ok(notes[0].includes(`- ${finding.class} (needs_manager=${finding.needs_manager}): ${finding.text}`), `the comment holds the ${finding.class} finding's text`);
		}

		runResolverFinish(mac, worktree, artifacts);
		assert.match(mac.notice("pm-repo"), /left 2 notes on Bead fac-9/, "the Notice names how many notes the approval left, and on which Bead");
		assert.match(mac.notice("pm-repo"), /Epic fac-9 can be opened/, "the Notice still says the Epic can be opened");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("for a landing branch and the branch it follows, an approval that lists an unmet criterion lands nothing, moves no branch and puts that finding on the waiting Epic", () => {
	const mac = makeMac();

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);
		const baseBefore = ref(mac, "base");
		const developBefore = ref(mac, "develop");

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target", { env }).status, 0);
		stubResolveFollowsMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks", { env }).status, 0);

		const findings: Array<ReviewFinding> = [
			{ class: "unmet_criterion", needs_manager: false, text: "The settlement drops the landing branch's heading, which its work asks for." },
		];

		const answer = settleReview(mac, worktree, artifacts, { approved: true, feedback: "Approved, except for the finding below.", findings }, { env });
		assert.notEqual(answer, "done", "an approval listing a finding that withholds approval is a refusal here too");

		const withheld = mac.comments(epic).filter((comment) => comment.includes("Resolution review withheld approval"));
		assert.equal(withheld.length, 1, "the refusal's findings go on the waiting Epic");
		assert.ok(withheld[0].includes("- unmet_criterion (needs_manager=false): The settlement drops the landing branch's heading, which its work asks for."), "the comment holds the unmet criterion with its class");
		assert.equal(ref(mac, "base"), baseBefore, "the landing branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the followed branch did not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open to be opened");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});
