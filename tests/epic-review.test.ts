/**
 * factory-epic-review's shell nodes (fac-mre8.28, review of Run
 * 85480c52-4872-4aa5-a70a-2a241aafd213): the approval a review records must name the head
 * the reviews judged, so a commit that lands on the Epic branch while the reviews run
 * cannot be landed by their approval. The seam is the Workflow's own nodes as the YAML
 * writes them, read out and run in a real repository the way Archon runs them, with the
 * real bin/bead and a stand-in `bd` at the Beads edge holding its labels in one file, so
 * a test reads back what approve-epic wrote through that edge. `factory land` reading the
 * label back is covered at its own seam in factory-land.test.ts.
 *
 * fac-as77.51.1: the review compares against the base the Run was started with
 * ($BASE_BRANCH) and takes that base's commit from origin's tip where the repo has an
 * origin, not from a possibly stale local branch. It joins the base commit and the Epic
 * head with `git merge-tree --write-tree` without moving any branch, stands detached on
 * a local commit of the joined tree while the checks and reviews run, and puts the
 * worktree back on the branch the Run started on once they are done, leaving its HEAD
 * at the Epic head the way Archon found it. A join that conflicts records a failure
 * comment naming the conflicting paths and approves nothing. Every ending that reached
 * the reviews leaves one verdict comment naming the Run, base branch and commit, Epic
 * head, joined tree, check result and both review verdicts: `record-verdict` runs with
 * `trigger_rule: all_done` after `approve-epic` and the withheld nodes, so Archon runs
 * it when `approve-epic` was skipped because the check after the reviews failed or the
 * git-config node failed, and when `approve-epic` failed because the Epic head moved.
 * `approve-epic` leaves an `approved` note once it has labelled in this Run, and
 * `record-verdict` branches on that note instead of the approval labels, so labels an
 * earlier Run left on the same head and base can never make a failed recheck read as an
 * approval. On approval the Epic also carries a label naming the head and base branch
 * together. The tests below run the nodes in the order Archon would and then run
 * `record-verdict`, reading only back the comment and labels it wrote.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const epic = "fac-9";
const epicBranch = "fac-9-epic-work";

/**
 * The dedented body of one node's `bash: |` or `prompt: |` block in factory-epic-review's
 * YAML: the block runs to the next line at the Workflow's own level. One reader for both
 * block kinds, so a test that reads either back crosses the YAML the same way.
 */
const yamlBlock = (id: string, key: "bash" | "prompt"): string => {
	const lines = readFileSync(join(root, "workflows", "factory", "factory-epic-review", "factory-epic-review.yaml"), "utf8").split("\n");
	const start = lines.indexOf(`  - id: ${id}`);
	assert.ok(start >= 0, `factory-epic-review has a ${id} node`);
	let keyLine = start + 1;

	while (keyLine < lines.length && !lines[keyLine].startsWith("  - id: ") && !lines[keyLine].startsWith(`    ${key}:`)) {keyLine++;}
	assert.ok(lines[keyLine]?.startsWith(`    ${key}:`), `factory-epic-review's ${id} node carries a ${key}`);
	const scalar = lines[keyLine].slice(`    ${key}:`.length).trim();
	assert.equal(scalar, "|", `factory-epic-review's ${id} node is a ${key} block this test can read`);

	const body: Array<string> = [];

	for (const line of lines.slice(keyLine + 1)) {
		if (line.trim() !== "" && !line.startsWith("      ")) {break;}
		body.push(line.slice(6));
	}

	return body.join("\n");
};

const git = (repo: string, args: Array<string>) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });

type Run = {
	dir: string;
	repo: string;
	artifacts: string;
	/** The Epic branch's head in the repo, read back through git. */
	head: () => string;
	/** Run one shell node of factory-epic-review the way Archon does, in this repo, with extra environment variables layered over the Run's own. */
	node: (id: string, extraEnv?: Record<string, string>) => { status: number | null; stdout: string; stderr: string };
	/** Where a stand-in for a Factory helper the Workflow calls by its installed path goes. */
	factoryBin: string;
	/** The labels the stand-in bd holds for the Epic. */
	labels: () => Array<string>;
	/** The comments the stand-in bd holds for the Epic. */
	comments: () => Array<string>;
	/** One more commit on the Epic branch, as a late Run landing there would make. */
	advanceEpicBranch: () => void;
	remove: () => void;
};

/**
 * One commit on a fresh branch cut from main, as a base branch the Project Manager
 * could name with --base would carry its own work.
 */
const addBranchWithFile = (repo: string, branch: string, file: string, content: string): void => {
	git(repo, ["checkout", "-q", "-b", branch, "main"]);
	writeFileSync(join(repo, file), content);
	git(repo, ["add", file]);
	git(repo, ["commit", "-q", "-m", `${branch} work`]);
	git(repo, ["checkout", "-q", "main"]);
};

/** One more commit on an existing branch, then back to main: the branch the Epic works on, moved. */
const commitOnBranch = (repo: string, branch: string, file: string, content: string): void => {
	git(repo, ["checkout", "-q", branch]);
	writeFileSync(join(repo, file), content);
	git(repo, ["add", file]);
	git(repo, ["commit", "-q", "-m", `${branch} change`]);
	git(repo, ["checkout", "-q", "main"]);
};

/** Every ref in the repo with the object it names, read back through git. */
const refsSnapshot = (repo: string): string => git(repo, ["for-each-ref", "--format=%(refname) %(objectname)"]).trim();

/**
 * One Run's ground: a temporary home holding the real bin/bead where the Workflow finds
 * it, a stateful stand-in `bd` on PATH, and a real repository whose Epic branch carries
 * one commit. The Epic's `epic-branch:` label names `labelledBranch`, which need not
 * exist in the repo (`head()` still reads the repo's own Epic branch).
 */
const makeRun = (labelledBranch: string = epicBranch): Run => {
	const dir = scratchDir("factory-epic-review-");
	const home = join(dir, "home");
	const factoryBin = join(home, ".local", "share", "factory", "bin");
	const stubBin = join(dir, "bin");
	const repo = join(dir, "repo");
	const artifacts = join(dir, "artifacts");
	const stateFile = join(dir, "beads.json");
	mkdirSync(factoryBin, { recursive: true });
	mkdirSync(stubBin, { recursive: true });
	mkdirSync(artifacts, { recursive: true });
	for (const name of ["bead", "git-config-guard", "epic-review-artifact", "epic-review-verdict-prefix", "protected-target"]) {
		symlinkSync(join(root, "bin", name), join(factoryBin, name));
	}
	writeFileSync(stateFile, JSON.stringify({ labels: [`epic-branch:${labelledBranch}`], comments: [] }) + "\n");

	// Beads, at the edge: `label list` prints one label per line the way the real bd
	// does, and add, remove and comments keep their state in the one file.
	const bdStub = [
		"#!/usr/bin/env node",
		'const fs = require("node:fs");',
		"const state = JSON.parse(fs.readFileSync(process.env.BD_STATE, \"utf8\"));",
		"const save = () => fs.writeFileSync(process.env.BD_STATE, JSON.stringify(state) + \"\\n\");",
		"const args = process.argv.slice(2);",
		'if (args[0] === "label" && args[1] === "list") {',
		'  process.stdout.write(state.labels.map((l) => " - " + l + "\\n").join(""));',
		'} else if (args[0] === "label" && args[1] === "add") {',
		"  if (!state.labels.includes(args[3])) state.labels.push(args[3]); save();",
		'} else if (args[0] === "label" && args[1] === "remove") {',
		"  state.labels = state.labels.filter((l) => l !== args[3]); save();",
		'} else if (args[0] === "show") {',
		'  process.stdout.write(args[2] + " · Build the Epic work\\n");',
		'} else if (args[0] === "comments" && args[1] === "add") {',
		"  state.comments.push(args[3]); save();",
		"} else {",
		'  process.stderr.write("bd stand-in: unhandled " + args.join(" ") + "\\n"); process.exit(1);',
		"}",
		"",
	].join("\n");
	writeFileSync(join(stubBin, "bd"), bdStub, { mode: 0o755 });

	git(dir, ["init", "-q", "-b", "main", repo]);
	git(repo, ["config", "user.email", "run@example.com"]);
	git(repo, ["config", "user.name", "A Run"]);
	writeFileSync(join(repo, "one.txt"), "one\n");
	git(repo, ["add", "one.txt"]);
	git(repo, ["commit", "-q", "-m", "one"]);
	git(repo, ["checkout", "-q", "-b", epicBranch]);
	writeFileSync(join(repo, "epic.txt"), "the Epic's work\n");
	git(repo, ["add", "epic.txt"]);
	git(repo, ["commit", "-q", "-m", "Epic work"]);
	git(repo, ["checkout", "-q", "main"]);

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: home,
		PATH: `${stubBin}:${process.env.PATH ?? ""}`,
		ARTIFACTS_DIR: artifacts,
		WORKFLOW_ID: "run-123",
		ARGUMENTS: `pm-repo · ${epic}`,
		BD_STATE: stateFile,
	};
	delete env.ADOPTED_RUN_DIR;
	delete env.BASE_BRANCH;
	delete env.FACTORY_CHECK;
	delete env.INPUTS_CHECK_COMMAND;

	const readState = (): { labels: Array<string>; comments: Array<string> } =>
		JSON.parse(readFileSync(stateFile, "utf8")) as { labels: Array<string>; comments: Array<string> };

	return {
		dir,
		repo,
		artifacts,
		factoryBin,
		head: () => git(repo, ["rev-parse", `refs/heads/${epicBranch}`]).trim(),
		node: (id, extraEnv = {}) => {
			const result = spawnSync("bash", ["-c", yamlBlock(id, "bash")], { cwd: repo, encoding: "utf8", env: { ...env, ...extraEnv } });

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
		labels: () => readState().labels,
		comments: () => readState().comments,
		advanceEpicBranch: () => commitOnBranch(repo, epicBranch, "late.txt", "a late commit\n"),
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
};

/**
 * What one Epic review verdict comment must name, in the Bead's words: the Run, the base
 * branch and commit, the Epic head, the joined tree, the check result and each review's
 * verdict. Every ending that reached the reviews leaves that one comment, so every test
 * of an ending reads the same fields back through this one place.
 */
const assertVerdictComment = (
	comment: string,
	expected: {
		baseBranch: string;
		baseCommit: string;
		epicHead: string;
		joinedTree: string;
		checkResult: "PASSED" | "FAILED";
		specVerdict: "approved" | "withheld";
		standardsVerdict: "approved" | "withheld" | "not run";
	},
): void => {
	assert.match(comment, /run-123/, "the comment names the Run");
	assert.match(comment, new RegExp(expected.baseBranch), "the comment names the base branch");
	assert.match(comment, new RegExp(expected.baseCommit), "the comment names the base commit");
	assert.match(comment, new RegExp(expected.epicHead), "the comment names the Epic head");
	assert.match(comment, new RegExp(expected.joinedTree), "the comment names the joined tree");
	assert.match(comment, new RegExp(`Check: ${expected.checkResult}`), "the comment names the check result");
	assert.match(comment, new RegExp(`spec review: ${expected.specVerdict}`, "i"), "the comment names the spec review's verdict");
	assert.match(comment, new RegExp(`standards review: ${expected.standardsVerdict}`, "i"), "the comment names the standards review's verdict");
};

/** The Profile land-epic reads, at $HOME/.config/factory/profile in this Run's home. */
const writeProfile = (run: Run, profile: string): void => {
	const dir = join(run.dir, "home", ".config", "factory");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "profile"), profile);
};

/**
 * `factory land` at the edge, recording each call it receives in $FACTORY_CALLS: a test
 * reads that file back to tell a landing that ran from one that never did, which is also
 * what proves no pull request was opened, since only a factory land call opens one.
 */
const recordFactoryCalls = (run: Run): void => {
	writeFileSync(join(run.factoryBin, "factory"), "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$FACTORY_CALLS\"\nprintf 'factory: landed %s\\n' \"$*\"\n", { mode: 0o755 });
};

/**
 * One approved review of a fresh base branch, run node by node as Archon runs them up to
 * and through record-verdict: both reviews approved and both checks passed, so the Epic
 * carries its approval labels and its one verdict comment when the landing node is next.
 */
const runApprovedReview = (run: Run, baseBranch: string): { baseCommit: string; joinedTree: string } => {
	addBranchWithFile(run.repo, baseBranch, "named.txt", "from the named base\n");
	const baseCommit = git(run.repo, ["rev-parse", `refs/heads/${baseBranch}`]).trim();
	assert.equal(run.node("bead").status, 0);
	assert.equal(run.node("epic-target", { BASE_BRANCH: baseBranch }).status, 0);
	const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
	assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
	assert.equal(run.node("git-config").status, 0);
	assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
	assert.equal(run.node("approve-epic").status, 0);
	assert.equal(run.node("record-verdict").status, 0);

	return { baseCommit, joinedTree };
};

void test("epic-target saves the branch, target and head together for the reviews and the approval node", () => {
	const run = makeRun();

	try {
		const result = run.node("epic-target");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(run.artifacts, "epic-branch"), "utf8"), `${epicBranch}\n`);
		assert.equal(readFileSync(join(run.artifacts, "epic-target"), "utf8"), "main\n", "with no develop in the repo, the landing target is main");
		assert.equal(readFileSync(join(run.artifacts, "epic-head"), "utf8"), `${run.head()}\n`, "the saved head is the branch's head");
		assert.match(result.stdout, new RegExp(run.head()), "the reviews are shown the same head");
	} finally {
		run.remove();
	}
});

void test("epic-target fails when the Epic branch label names a branch the repo cannot name", () => {
	const run = makeRun("ghost-branch");

	try {
		const result = run.node("epic-target");

		assert.notEqual(result.status, 0, "no review runs on an Epic with nothing to land");
		assert.match(result.stderr, /cannot name/, "the refusal says why in a plain sentence");
		assert.match(result.stderr, /ghost-branch/, "the refusal names the branch");
	} finally {
		run.remove();
	}
});

void test("approve-epic labels the head epic-target saved for the reviews", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0, "the git-config node leaves its standards-finished note and restores the recorded config");
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		const result = run.node("approve-epic");

		assert.equal(result.status, 0, result.stderr);
		assert.ok(run.labels().includes(`epic-review-approved:${run.head()}`), "the approval names the reviewed head");
		assert.equal(run.comments().length, 0, "approve-epic itself writes no verdict comment");
	} finally {
		run.remove();
	}
});

void test("record-verdict comments the approved head on the Epic", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("approve-epic").status, 0);

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "record-verdict leaves one verdict comment");
		assert.ok(run.comments().some((comment) => comment.includes(run.head())), "the comment names the reviewed head");
	} finally {
		run.remove();
	}
});

void test("approve-epic refuses when the Epic branch moved after the reviews judged its head", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("epic-target").status, 0);
		const reviewed = run.head();
		run.advanceEpicBranch();

		const result = run.node("approve-epic");

		assert.notEqual(result.status, 0, "a head nobody reviewed is not approved");
		assert.match(result.stderr, /moved since the reviews/, "the refusal says the branch moved in a plain sentence");
		assert.match(result.stderr, new RegExp(reviewed), "the refusal names the reviewed head");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved:")), false, "no approval label is written");
		assert.equal(run.comments().length, 0, "no approval comment is written");
	} finally {
		run.remove();
	}
});

void test("land-epic passes the check --input check_command gives it to factory land, ahead of FACTORY_CHECK", () => {
	const run = makeRun();

	try {
		// `factory land` at the edge: it prints the check its environment carries, so the
		// test reads back what land-epic passed on without landing anything.
		writeFileSync(join(run.factoryBin, "factory"), "#!/bin/sh\nprintf 'factory: landed with check %s\\n' \"${FACTORY_CHECK-<unset>}\"\n", { mode: 0o755 });

		const result = run.node("land-epic", { FACTORY_CHECK: "printf ambient", INPUTS_CHECK_COMMAND: "printf scoped" });

		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /landed with check printf scoped/, "factory land received the scoped check");
		assert.doesNotMatch(result.stdout, /ambient/, "factory land did not receive the ambient FACTORY_CHECK");
	} finally {
		run.remove();
	}
});

void test("land-epic passes the base epic-target saved to factory land as --onto, so the review lands on the branch it judged", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		// `factory land` at the edge: it prints the arguments it was given, so the test
		// reads back the call land-epic made without landing anything.
		writeFileSync(join(run.factoryBin, "factory"), "#!/bin/sh\nprintf 'factory: landed args %s\\n' \"$*\"\n", { mode: 0o755 });

		const result = run.node("land-epic");

		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /land fac-9 --onto review-base/, "factory land is asked to land the Epic onto the reviewed base, not its develop-else-main choice");
		assert.equal(readFileSync(join(run.artifacts, "landing"), "utf8"), "landed args land fac-9 --onto review-base\n", "the landing note bin/finish reads names the same call");
	} finally {
		run.remove();
	}
});

void test("epic-target saves the named base and its commit rather than develop when both exist", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "develop", "dev.txt", "from develop\n");
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();

		const result = run.node("epic-target", { BASE_BRANCH: "review-base" });

		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(run.artifacts, "epic-target"), "utf8"), "review-base\n", "the saved target is the base the Run was started with, not develop");
		assert.equal(readFileSync(join(run.artifacts, "epic-base-commit"), "utf8"), `${baseCommit}\n`, "the saved base commit is the named base's commit");
		assert.equal(readFileSync(join(run.artifacts, "epic-head"), "utf8"), `${run.head()}\n`, "the saved head is still the Epic branch's head");
		assert.match(result.stdout, new RegExp(baseCommit), "the reviews are shown the base commit");
	} finally {
		run.remove();
	}
});

void test("epic-target joins the base and the Epic head into the tree a real merge gives and stands detached on it, moving no ref", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		// Build the expected tree independently: a real merge of the two branches in
		// a scratch clone, not production's git merge-tree --write-tree command.
		const expectedDir = join(run.dir, "expected-merge");
		git(run.dir, ["clone", "-q", run.repo, expectedDir]);
		git(expectedDir, ["config", "user.name", "Expected Merge"]);
		git(expectedDir, ["config", "user.email", "expected@example.com"]);
		git(expectedDir, ["checkout", "-q", "review-base"]);
		git(expectedDir, ["merge", "-q", "--no-ff", "--no-edit", `origin/${epicBranch}`]);
		const expectedTree = git(expectedDir, ["rev-parse", "HEAD^{tree}"]).trim();
		const before = refsSnapshot(run.repo);

		const result = run.node("epic-target", { BASE_BRANCH: "review-base" });

		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8"), `${expectedTree}\n`, "the saved joined tree is the tree merging the base commit and the Epic head gives");
		assert.equal(git(run.repo, ["rev-parse", "HEAD^{tree}"]).trim(), expectedTree, "the worktree stands on the joined tree");
		assert.equal(git(run.repo, ["branch", "--show-current"]).trim(), "", "the worktree stands detached on the join, on no branch");
		assert.equal(readFileSync(join(run.repo, "named.txt"), "utf8"), "from the named base\n", "the joined tree carries the named base's work");
		assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "the Epic's work\n", "the joined tree carries the Epic's work");
		assert.equal(refsSnapshot(run.repo), before, "no branch or remote ref moved to make the join");
	} finally {
		run.remove();
	}
});

void test("epic-target records a conflicting join on the Epic and approves nothing", () => {
	const run = makeRun();

	try {
		commitOnBranch(run.repo, epicBranch, "one.txt", "the Epic changes one.txt\n");
		addBranchWithFile(run.repo, "review-base", "one.txt", "the base changes one.txt\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		const before = refsSnapshot(run.repo);

		const result = run.node("epic-target", { BASE_BRANCH: "review-base" });

		assert.notEqual(result.status, 0, "a conflicting join ends the Run before any review");
		assert.equal(run.comments().length, 1, "the failure is recorded on the Epic");
		assert.match(run.comments()[0], new RegExp(baseCommit), "the comment names the base commit");
		assert.match(run.comments()[0], new RegExp(run.head()), "the comment names the Epic head");
		assert.match(run.comments()[0], /one\.txt/, "the comment names the conflicting path");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "no approval label is written");
		assert.equal(refsSnapshot(run.repo), before, "the failed join moved no ref");
	} finally {
		run.remove();
	}
});

void test("both review prompts name the base commit, the Epic head and the joined tree as the diff to judge", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		const result = run.node("epic-target", { BASE_BRANCH: "review-base" });
		assert.equal(result.status, 0, result.stderr);
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();

		for (const id of ["spec", "standards"]) {
			const prompt = yamlBlock(id, "prompt");
			assert.match(prompt, /\$epic-target\.output/, `${id} splices in what epic-target printed`);
			const rendered = prompt.replace("$epic-target.output", result.stdout);
			assert.match(rendered, new RegExp(baseCommit), `${id}'s prompt names the base commit`);
			assert.match(rendered, new RegExp(run.head()), `${id}'s prompt names the Epic head`);
			assert.match(rendered, new RegExp(joinedTree), `${id}'s prompt names the joined tree`);
			assert.match(rendered, /diff from the base commit to the joined tree/, `${id}'s prompt says the change under review is that diff`);
		}
	} finally {
		run.remove();
	}
});

void test("approve-epic labels the head with the base branch it was reviewed against", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		addBranchWithFile(run.repo, "team/review-base", "named.txt", "from the named base\n");
		assert.equal(run.node("epic-target", { BASE_BRANCH: "team/review-base" }).status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);

		const result = run.node("approve-epic");

		assert.equal(result.status, 0, result.stderr);
		assert.ok(run.labels().includes(`epic-review-approved:${run.head()}`), "the approval label names the reviewed head");
		assert.ok(run.labels().includes(`epic-review-approved-on:team/review-base:${run.head()}`), "a second label names the head and the base branch together for factory land to read back");
	} finally {
		run.remove();
	}
});

void test("record-verdict leaves one verdict comment naming what was approved", () => {
	const run = makeRun();

	try {
		const { baseCommit, joinedTree } = runApprovedReview(run, "team/review-base");

		assert.equal(run.comments().length, 1, "the verdict is one comment on the Epic");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "team/review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "PASSED",
			specVerdict: "approved",
			standardsVerdict: "approved",
		});
	} finally {
		run.remove();
	}
});

void test("spec-withheld leaves a verdict comment naming what was judged and the withholding", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);

		const result = run.node("spec-withheld");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the withheld ending leaves one comment on the Epic");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "PASSED",
			specVerdict: "withheld",
			standardsVerdict: "not run",
		});
		assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the spec review\n", "bin/finish still reads which review withheld");
		// The standards review never ran on this ending, so no git-config node
		// ran either; record-verdict still stands down, leaving the one comment.
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "record-verdict adds no second comment to a withheld ending");
	} finally {
		run.remove();
	}
});

void test("standards-withheld leaves a verdict comment naming what was judged and the withholding", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0, "the git-config node still runs and leaves its note after a withheld standards review");

		const result = run.node("standards-withheld");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the withheld ending leaves one comment on the Epic");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "PASSED",
			specVerdict: "approved",
			standardsVerdict: "withheld",
		});
		assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the standards review\n", "bin/finish still reads which review withheld");
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "record-verdict adds no second comment to a withheld ending");
	} finally {
		run.remove();
	}
});

void test("epic-target saves origin's tip as the base commit when the local base branch stands elsewhere", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "the local base's work\n");
		// Origin's tip for the same base: one more commit, named by git's own
		// remote-tracking ref the way a fetch would leave it, while the local
		// branch stays one commit behind it.
		git(run.repo, ["checkout", "-q", "-b", "origin-work", "review-base"]);
		writeFileSync(join(run.repo, "origin.txt"), "origin's newer work\n");
		git(run.repo, ["add", "origin.txt"]);
		git(run.repo, ["commit", "-q", "-m", "origin's newer base work"]);
		const originCommit = git(run.repo, ["rev-parse", "HEAD"]).trim();
		git(run.repo, ["update-ref", "refs/remotes/origin/review-base", originCommit]);
		git(run.repo, ["checkout", "-q", "main"]);

		const result = run.node("epic-target", { BASE_BRANCH: "review-base" });

		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(run.artifacts, "epic-base-commit"), "utf8"), `${originCommit}\n`, "the saved base commit is origin's tip for the base, not the stale local branch");
		assert.equal(readFileSync(join(run.repo, "origin.txt"), "utf8"), "origin's newer work\n", "the joined tree carries origin's base work");
	} finally {
		run.remove();
	}
});

void test("a check that fails after both reviews approve leaves a verdict comment naming Check: FAILED", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);

		// As Archon runs it: the recheck after the reviews fails the node, so
		// approve-epic is skipped and writes nothing; record-verdict's all_done
		// trigger still runs it next, which this harness runs explicitly.
		const recheck = run.node("recheck", { FACTORY_CHECK: "false" });

		assert.notEqual(recheck.status, 0, "the failed check still fails the recheck node");
		assert.equal(readFileSync(join(run.artifacts, "check-result"), "utf8"), "FAILED\n", "the saved check result is the recheck's failure");
		assert.equal(run.comments().length, 0, "no verdict comment exists before record-verdict runs");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "no approval label is written");

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the failed-check ending leaves one verdict comment on the Epic");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "FAILED",
			specVerdict: "approved",
			standardsVerdict: "approved",
		});
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "the verdict comment approves nothing");
	} finally {
		run.remove();
	}
});

void test("record-verdict records both approvals when the Epic head moved during the reviews", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		const reviewed = run.head();
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		run.advanceEpicBranch();

		const refused = run.node("approve-epic");

		assert.notEqual(refused.status, 0, "approve-epic still refuses the moved head");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "no approval label is written for the moved head");

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the head-moved ending leaves one verdict comment on the Epic");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: reviewed,
			joinedTree,
			checkResult: "PASSED",
			specVerdict: "approved",
			standardsVerdict: "approved",
		});
		assert.match(comment, new RegExp(run.head()), "the comment names the head the Epic branch moved to");
		assert.match(comment, /moved/, "the comment says the Epic branch moved");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "the verdict comment labels nothing");
	} finally {
		run.remove();
	}
});

void test("record-verdict records both approvals when the git-config node fails before the recheck", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);

		// As Archon runs it: the git-config node after the reviews fails here
		// because the recorded config it restores from is gone, so the recheck
		// and approve-epic that depend on it are skipped and write nothing;
		// record-verdict's all_done trigger still runs it next, which this
		// harness runs explicitly. The git-config node leaves its
		// standards-finished note before the restore, so it stands.
		rmSync(join(run.artifacts, "git-config.before"));
		const failed = run.node("git-config");

		assert.notEqual(failed.status, 0, "the git-config node fails without its recorded config");
		assert.equal(readFileSync(join(run.artifacts, "standards-finished"), "utf8"), "the standards review finished\n", "the standards-finished note stands beside the failure");

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the git-config ending leaves one verdict comment on the Epic");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "PASSED",
			specVerdict: "approved",
			standardsVerdict: "approved",
		});
		assert.match(comment, /git-config node failed/, "the comment says the git-config node is why nothing was approved");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "the verdict comment approves nothing");
	} finally {
		run.remove();
	}
});

void test("restore-worktree puts the Run's worktree back on its starting branch at the Epic head", () => {
	const run = makeRun();

	try {
		// As Archon starts the Run: --from the Epic branch, so the Run's
		// worktree stands on it when epic-target begins.
		git(run.repo, ["checkout", "-q", epicBranch]);
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(git(run.repo, ["branch", "--show-current"]).trim(), "", "epic-target leaves the worktree detached on the joined commit");
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("approve-epic").status, 0);

		const result = run.node("restore-worktree");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(git(run.repo, ["branch", "--show-current"]).trim(), epicBranch, "the worktree is back on the branch the Run started on");
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), run.head(), "its HEAD is the Epic head, as Archon left it, so completed-Run cleanup sees no unpushed commit");
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the restored worktree does not disturb the verdict comment");
	} finally {
		run.remove();
	}
});

void test("record-verdict does not read stale approval labels as this Run's approval when the recheck fails", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		// An earlier Run on this same head and base already labelled the Epic
		// approved; those labels still stand when this Run reviews the head
		// again, the base having moved in between.
		const statePath = join(run.dir, "beads.json");
		const state = JSON.parse(readFileSync(statePath, "utf8")) as { labels: Array<string> };
		state.labels.push(`epic-review-approved:${run.head()}`, `epic-review-approved-on:review-base:${run.head()}`);
		writeFileSync(statePath, JSON.stringify(state) + "\n");
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);

		// As Archon runs it: the recheck fails, so approve-epic is skipped and
		// labels nothing in this Run; only the earlier Run's labels stand.
		assert.notEqual(run.node("recheck", { FACTORY_CHECK: "false" }).status, 0);

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the failed-check ending leaves one verdict comment on the Epic");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "FAILED",
			specVerdict: "approved",
			standardsVerdict: "approved",
		});
		assert.match(comment, /not approved/, "the comment says the Epic is not approved");
		assert.doesNotMatch(comment, /so the Epic is approved at this head/, "the earlier Run's labels do not make this Run's verdict an approval");
	} finally {
		run.remove();
	}
});

void test("approve-epic refuses to label an Epic when no head was saved for it", () => {
	const run = makeRun();

	try {
		writeFileSync(join(run.artifacts, "epic-branch"), `${epicBranch}\n`);
		writeFileSync(join(run.artifacts, "epic-head"), "\n");

		const result = run.node("approve-epic");

		assert.notEqual(result.status, 0, "an empty head earns no approval");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved:")), false, "no approval label, empty or not, is written");
	} finally {
		run.remove();
	}
});

void test("a base PROTECTED_TARGETS protects ends as a recorded verdict that lands nothing: no factory land, no moved ref, Run not failed", () => {
	const run = makeRun();

	try {
		// This scratch repo's name is `repo`, the name its PROTECTED_TARGETS entry carries.
		writeProfile(run, 'PROTECTED_TARGETS="repo:review-base"\n');
		const { baseCommit, joinedTree } = runApprovedReview(run, "review-base");
		recordFactoryCalls(run);
		const callsFile = join(run.dir, "factory-calls");
		const before = refsSnapshot(run.repo);

		const result = run.node("land-epic", { FACTORY_CALLS: callsFile });

		assert.equal(result.status, 0, result.stderr);
		assert.equal(existsSync(callsFile), false, "factory land was never attempted against the protected base, so no pull request was opened");
		assert.equal(refsSnapshot(run.repo), before, "no branch or remote ref moved");
		assert.ok(run.labels().includes(`epic-review-approved:${run.head()}`), "the approval is still recorded");
		assert.ok(run.labels().includes(`epic-review-approved-on:review-base:${run.head()}`), "the approval still names the base it compared against");
		assert.equal(run.comments().length, 1, "the verdict is still the one comment on the Epic");
		assertVerdictComment(run.comments()[0], {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "PASSED",
			specVerdict: "approved",
			standardsVerdict: "approved",
		});
		assert.match(readFileSync(join(run.artifacts, "review-only"), "utf8"), /protects/, "the review-only note bin/finish reads names the protection that stopped the landing");
		assert.match(result.stdout, /nothing was landed/, "the landing node says nothing was landed");
		assert.equal(existsSync(join(run.artifacts, "landing")), false, "no landing note stands for bin/finish to report a landing");
	} finally {
		run.remove();
	}
});

void test("with a base no Profile entry protects the review lands as before, through factory land onto the reviewed base", () => {
	const run = makeRun();

	try {
		writeProfile(run, "LANDING=pull-request\n");
		const { baseCommit, joinedTree } = runApprovedReview(run, "review-base");
		recordFactoryCalls(run);
		const callsFile = join(run.dir, "factory-calls");

		const result = run.node("land-epic", { FACTORY_CALLS: callsFile });

		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(callsFile, "utf8"), "land fac-9 --onto review-base\n", "factory land ran with the reviewed base as its destination");
		assert.equal(readFileSync(join(run.artifacts, "landing"), "utf8"), "landed land fac-9 --onto review-base\n", "the landing note bin/finish reads names the landing");
		assert.equal(existsSync(join(run.artifacts, "review-only")), false, "no review-only note stands beside a landing");
		assert.ok(run.labels().includes(`epic-review-approved:${run.head()}`), "the approval the landing spent is recorded");
		assert.equal(run.comments().length, 1, "the verdict is still the one comment on the Epic");
		assertVerdictComment(run.comments()[0], {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "PASSED",
			specVerdict: "approved",
			standardsVerdict: "approved",
		});
	} finally {
		run.remove();
	}
});

