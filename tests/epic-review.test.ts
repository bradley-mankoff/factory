/**
 * factory-epic-review's shell nodes (fac-mre8.28, review of Run
 * 85480c52-4872-4aa5-a70a-2a241aafd213): the approval a review records must name the head
 * the reviews judged, so a commit that lands on the Epic branch while the reviews run
 * cannot be landed by their approval. The seam is the Workflow's own nodes as the YAML
 * writes them, read out and run in a real repository the way Archon runs them, with the
 * real bin/bead and a stand-in `bd` at the Beads edge holding its labels in one file, so
 * a test reads back what approve-epic wrote through that edge. The land-epic node runs
 * the real `factory land` at that same seam — its own seam in factory-land.test.ts covers
 * the refusals — so a test reads back what its landing did through the bare remote and
 * the Beads edge, never through a stand-in for a command this repo owns.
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
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fullCheckEvents } from "./fixtures/full-check-events.ts";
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

/** A guard that checks a text value before the test reads it. */
function isText(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks the stand-in bd's state file before the test reads its labels, comments and close. */
function isBdState(value: unknown): value is { labels: Array<string>; comments: Array<string>; status?: string; close_reason?: string } {
	return (
		typeof value === "object" &&
		value !== null &&
		"labels" in value &&
		"comments" in value &&
		(!("status" in value) || value.status === undefined || isText(value.status)) &&
		(!("close_reason" in value) || value.close_reason === undefined || isText(value.close_reason)) &&
		Array.isArray(value.labels) &&
		value.labels.every(isText) &&
		Array.isArray(value.comments) &&
		value.comments.every(isText)
	);
}

/** The stand-in bd's state held in one file, read back through its guard. */
const readBdState = (statePath: string) => {
	const parsed: unknown = JSON.parse(readFileSync(statePath, "utf8"));

	if (!isBdState(parsed)) {
		throw new Error("the stand-in bd holds no readable state");
	}

	return parsed;
};

type Run = {
	dir: string;
	home: string;
	repo: string;
	remote: string;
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
	/** The Epic's status in the stand-in bd, as a landing leaves it closed. */
	status: () => string;
	/** The reason the stand-in bd closed the Epic with, or nothing while it stands open. */
	closeReason: () => string;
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

	for (const name of ["bead", "epic-branch-fetch", "git-config-guard", "epic-review-artifact", "epic-review-moved-head", "epic-review-verdict-prefix", "protected-target", "full-check", "full-check-record"]) {
		symlinkSync(join(root, "bin", name), join(factoryBin, name));
	}

	writeFileSync(stateFile, JSON.stringify({ labels: [`epic-branch:${labelledBranch}`], comments: [], status: "open" }) + "\n");
	// The Profile and projects file a real `factory land` reads in this HOME: this Mac
	// lands by squash, and the squash landing reaches the repo named `repo`, which is
	// this scratch repo's folder name.
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "projects"), `${repo}\n`);
	writeFileSync(join(home, ".config", "factory", "profile"), 'LANDING=squash\nPROTECTED_TARGETS="repo"\n');

	// Beads, at the edge: `label list` prints one label per line the way the real bd
	// does (and the labels as JSON when asked), `show` answers the one Epic as bd
	// would, `list` answers the label reads a landing makes, and add, remove,
	// comments and close keep their state in the one file, `-C <repo>` set aside the
	// way the real bd sets its folder aside.
	const bdStub = [
		"#!/usr/bin/env node",
		'const fs = require("node:fs");',
		"const state = JSON.parse(fs.readFileSync(process.env.BD_STATE, \"utf8\"));",
		String.raw`const save = () => fs.writeFileSync(process.env.BD_STATE, JSON.stringify(state) + "\n");`,
		"let args = process.argv.slice(2);",
		'if (args[0] === "-C") args = args.slice(2);',
		'const epicRecord = () => ({ id: "fac-9", issue_type: "epic", title: "Build the Epic work", status: state.status || "open", close_reason: state.close_reason, labels: state.labels, created_at: "2026-12-01T00:00:00Z" });',
		'if (args[0] === "label" && args[1] === "list") {',
		String.raw`  if (args.includes("--json")) process.stdout.write(JSON.stringify(state.labels) + "\n");`,
		String.raw`  else process.stdout.write(state.labels.map((l) => " - " + l + "\n").join(""));`,
		'} else if (args[0] === "label" && args[1] === "add") {',
		"  if (!state.labels.includes(args[3])) state.labels.push(args[3]); save();",
		'} else if (args[0] === "label" && args[1] === "remove") {',
		"  state.labels = state.labels.filter((l) => l !== args[3]); save();",
		'} else if (args[0] === "show" && !args.includes("--json")) {',
		String.raw`  process.stdout.write(args[1] + " · Build the Epic work\n");`,
		'} else if (args[0] === "comments" && args[1] === "add") {',
		"  state.comments.push(args[3]); save();",
		'} else if (args[0] === "comments") {',
		String.raw`  process.stdout.write(JSON.stringify(state.comments.map((text) => ({ text }))) + "\n");`,
		'} else if (args[0] === "show") {',
		String.raw`  process.stdout.write(JSON.stringify([epicRecord()]) + "\n");`,
		'} else if (args[0] === "list") {',
		"  const flagValue = (name) => { const found = args.indexOf(name); return found === -1 ? null : args[found + 1]; };",
		"  const pattern = flagValue(\"--label-pattern\");",
		"  const label = flagValue(\"--label\");",
		String.raw`  const prefix = pattern === null ? null : pattern.replace(/:\*$/, ":");`,
		"  const rows = (label === null || state.labels.includes(label)) && (prefix === null || state.labels.some((name) => name.startsWith(prefix))) ? [epicRecord()] : [];",
		String.raw`  process.stdout.write(JSON.stringify(rows) + "\n");`,
		'} else if (args[0] === "close") {',
		"  const reasonAt = args.indexOf(\"--reason\");",
		"  state.status = \"closed\"; state.close_reason = reasonAt === -1 ? \"\" : args[reasonAt + 1]; save();",
		"} else {",
		String.raw`  process.stderr.write("bd stand-in: unhandled " + args.join(" ") + "\n"); process.exit(1);`,
		"}",
		"",
	].join("\n");

	writeFileSync(join(stubBin, "bd"), bdStub, { mode: 0o755 });
	// herdr, at the edge: a real `factory land` closes the Epic's whole tab through
	// it, and a pane list naming no pane is the whole of its part here.
	writeFileSync(join(stubBin, "herdr"), "#!/bin/sh\nif [ \"$1 $2\" = \"pane list\" ]; then printf '{\"result\":{\"panes\":[]}}\\n'; fi\nexit 0\n", { mode: 0o755 });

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

	// The bare remote a real landing pushes to, and the project's own landing beside
	// it, kept out of git's sight through info/exclude the way a project set up by
	// the Factory keeps its `.archon/.env`.
	const remote = join(dir, "remote.git");
	execFileSync("git", ["init", "-q", "--bare", remote]);
	git(repo, ["remote", "add", "origin", remote]);
	git(repo, ["push", "-q", "origin", "main", epicBranch]);
	mkdirSync(join(repo, ".archon"), { recursive: true });
	writeFileSync(join(repo, ".archon", ".env"), "FACTORY_LANDING=squash\n");
	writeFileSync(join(repo, ".git", "info", "exclude"), ".archon/.env\n");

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
	delete env.FACTORY_LANDING;
	delete env.INPUTS_CHECK_COMMAND;
	delete env.FULL_CHECK_NODE;
	delete env.FULL_CHECK_PASSED_FILE;
	// Nor the base variables of whatever Run started these tests: the review's checks
	// name the base they joined with (fac-as77.58).
	delete env.FACTORY_BASE_BRANCH;
	delete env.FACTORY_BASE_COMMIT;

	return {
		dir,
		home,
		repo,
		remote,
		artifacts,
		factoryBin,
		head: () => git(repo, ["rev-parse", `refs/heads/${epicBranch}`]).trim(),
		node: (id, extraEnv = {}) => {
			const result = spawnSync("bash", ["-c", yamlBlock(id, "bash")], { cwd: repo, encoding: "utf8", env: { ...env, ...extraEnv } });

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
		labels: () => readBdState(stateFile).labels,
		comments: () => readBdState(stateFile).comments,
		status: () => readBdState(stateFile).status ?? "open",
		closeReason: () => readBdState(stateFile).close_reason ?? "",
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
const runApprovedReview = (run: Run, baseBranch: string) => {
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

/** Run one of the review's check nodes on a named base, and read the base words its check printed. */
const assertSeesJoinedBase = (node: string) => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		// A detached joined tree names no local base ref, so the commit a project's
		// check compares with must be the one epic-target joined (fac-as77.58).
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		const result = run.node(node, { FACTORY_CHECK: String.raw`printf '%s %s\n' "$FACTORY_BASE_BRANCH" "$FACTORY_BASE_COMMIT"` });
		assert.equal(result.status, 0, `the ${node}: ${result.stderr}`);
		assert.ok(result.stdout.includes(`review-base ${baseCommit}`), `the ${node} printed the joined base: ${result.stdout}`);
	} finally {
		run.remove();
	}
};

void test("the review's checks see the base branch and the exact commit the Epic was joined with", () => {
	assertSeesJoinedBase("checks");
});

void test("the review's recheck sees the base branch and the exact commit the Epic was joined with", () => {
	assertSeesJoinedBase("recheck");
});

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

void test("epic-target takes origin's tip as the Epic head when the local Epic branch stands behind origin", () => {
	const run = makeRun();

	try {
		commitOnBranch(run.repo, epicBranch, "origin-ahead.txt", "origin's newer Epic work\n");
		const originTip = git(run.repo, ["rev-parse", `refs/heads/${epicBranch}`]).trim();
		git(run.repo, ["push", "-q", "origin", epicBranch]);
		git(run.repo, ["update-ref", `refs/heads/${epicBranch}`, `${epicBranch}~1`]);
		assert.notEqual(run.head(), originTip, "the setup leaves the local Epic branch behind origin");

		const result = run.node("epic-target");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(run.artifacts, "epic-head"), "utf8"), `${originTip}\n`, "the saved head is origin's tip, not the stale local branch");
		assert.match(result.stdout, new RegExp(originTip), "the reviews are shown origin's tip");
		assert.equal(readFileSync(join(run.repo, "origin-ahead.txt"), "utf8"), "origin's newer Epic work\n", "the joined tree carries origin's newer Epic work");
		assert.equal(run.comments().length, 0, "a local branch only behind origin is no failure and comments nothing");
	} finally {
		run.remove();
	}
});

void test("approve-epic labels origin's tip when epic-target took it over a local Epic branch that stood behind origin", () => {
	const run = makeRun();

	try {
		commitOnBranch(run.repo, epicBranch, "origin-ahead.txt", "origin's newer Epic work\n");
		const originTip = git(run.repo, ["rev-parse", `refs/heads/${epicBranch}`]).trim();
		git(run.repo, ["push", "-q", "origin", epicBranch]);
		git(run.repo, ["update-ref", `refs/heads/${epicBranch}`, `${epicBranch}~1`]);

		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0, "origin's tip is the head the reviews judge");
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);

		const result = run.node("approve-epic");

		assert.equal(result.status, 0, result.stderr);
		assert.ok(run.labels().includes(`epic-review-approved:${originTip}`), "the approval labels origin's tip, though the local branch stands behind it");
	} finally {
		run.remove();
	}
});

/** Runs bin/epic-review-moved-head in the Run's repo for the reviewed head, as approve-epic and record-verdict do. */
const runMovedHead = (run: Run, reviewedHead: string) => {
	const result = spawnSync(join(root, "bin", "epic-review-moved-head"), [epicBranch, reviewedHead], { cwd: run.repo, encoding: "utf8" });

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

/**
 * Asserts one moved-head reckoning: the helper passes and prints the moved flag and
 * the current head named, the two lines approve-epic and record-verdict read.
 */
const assertMovedHead = (result: { status: number | null; stdout: string; stderr: string }, moved: "moved" | "unmoved", current: string): void => {
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, `moved=${moved}\ncurrent=${current}\n`);
};

/** Runs bin/epic-branch-fetch in the Run's repo for the Epic branch, as epic-target does. */
const runEpicBranchFetch = (run: Run) => {
	const result = spawnSync(join(root, "bin", "epic-branch-fetch"), [epicBranch], { cwd: run.repo, encoding: "utf8" });

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

void test("epic-review-moved-head reckons an unmoved Epic head unmoved, naming the reviewed head as current", () => {
	const run = makeRun();

	try {
		const reviewed = run.head();

		const result = runMovedHead(run, reviewed);

		assertMovedHead(result, "unmoved", reviewed);
	} finally {
		run.remove();
	}
});

void test("epic-review-moved-head reckons an Epic head origin moved past as moved, naming origin's tip as current", () => {
	const run = makeRun();

	try {
		const reviewed = run.head();
		commitOnBranch(run.repo, epicBranch, "origin-late.txt", "origin's late commit\n");
		const originTip = run.head();
		git(run.repo, ["push", "-q", "origin", epicBranch]);
		git(run.repo, ["update-ref", `refs/heads/${epicBranch}`, reviewed]);

		const result = runMovedHead(run, reviewed);

		assertMovedHead(result, "moved", originTip);
	} finally {
		run.remove();
	}
});

void test("epic-review-moved-head reckons a local Epic branch only behind the reviewed head as unmoved", () => {
	const run = makeRun();

	try {
		commitOnBranch(run.repo, epicBranch, "origin-ahead.txt", "origin's newer Epic work\n");
		const originTip = run.head();
		git(run.repo, ["push", "-q", "origin", epicBranch]);
		git(run.repo, ["update-ref", `refs/heads/${epicBranch}`, `${epicBranch}~1`]);
		assert.notEqual(run.head(), originTip, "the setup leaves the local Epic branch behind the reviewed head");

		const result = runMovedHead(run, originTip);

		assertMovedHead(result, "unmoved", originTip);
	} finally {
		run.remove();
	}
});

void test("epic-review-moved-head reckons a local Epic branch holding commits the reviewed head lacks as moved, naming the local tip as current", () => {
	const run = makeRun();

	try {
		const reviewed = run.head();
		commitOnBranch(run.repo, epicBranch, "local-late.txt", "a late local commit\n");
		const localTip = run.head();
		assert.notEqual(localTip, reviewed, "the setup leaves the local Epic branch ahead of the reviewed head");

		const result = runMovedHead(run, reviewed);

		assertMovedHead(result, "moved", localTip);
	} finally {
		run.remove();
	}
});

void test("epic-branch-fetch fails when origin could not be fetched", () => {
	const run = makeRun();

	try {
		git(run.repo, ["remote", "set-url", "origin", join(run.dir, "missing-remote.git")]);

		const result = runEpicBranchFetch(run);

		assert.notEqual(result.status, 0, "origin that could not be fetched fails the fetch, so no stale remote-tracking tip stands as fetched");
	} finally {
		run.remove();
	}
});

void test("epic-branch-fetch drops the stale remote-tracking ref and passes when origin holds no such branch", () => {
	const run = makeRun();

	try {
		git(run.repo, ["push", "-q", "origin", `:refs/heads/${epicBranch}`]);
		git(run.repo, ["update-ref", `refs/remotes/origin/${epicBranch}`, run.head()]);
		const stale = spawnSync("git", ["-C", run.repo, "rev-parse", "--verify", "-q", `refs/remotes/origin/${epicBranch}`], { encoding: "utf8" });
		assert.equal(stale.status, 0, "the setup leaves a remote-tracking ref naming the branch origin no longer holds");

		const result = runEpicBranchFetch(run);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const gone = spawnSync("git", ["-C", run.repo, "rev-parse", "--verify", "-q", `refs/remotes/origin/${epicBranch}`], { encoding: "utf8" });
		assert.notEqual(gone.status, 0, "the stale remote-tracking ref is dropped, so the branch stands absent on origin");
	} finally {
		run.remove();
	}
});

void test("epic-target fails before any review when the local Epic branch holds commits origin lacks, saying so on the Epic in the same sentence", () => {
	const run = makeRun();

	try {
		commitOnBranch(run.repo, epicBranch, "unpushed.txt", "work origin does not have\n");
		const unpushed = run.head();

		const result = run.node("epic-target");

		assert.notEqual(result.status, 0, "unpushed Epic work stops the node before any review runs");
		assert.equal(run.comments().length, 1, "the failure is commented on the Epic");
		const sentence = run.comments()[0];
		assert.match(sentence, new RegExp(epicBranch), "the sentence names the Epic branch");
		assert.ok(sentence.includes(unpushed), "the sentence names the unpushed commit");
		assert.match(sentence, /push/, "the sentence says to push");
		assert.ok(result.stderr.includes(sentence), "the node's own refusal is the same sentence");
		assert.equal(existsSync(join(run.artifacts, "epic-head")), false, "no Epic head is saved for reviews to judge");
	} finally {
		run.remove();
	}
});

void test("epic-target fails before any review when the repo has an origin but the Epic branch was never pushed, saying so on the Epic in the same sentence", () => {
	const run = makeRun();

	try {
		// The branch origin has never held: the remote branch is deleted and no
		// remote-tracking ref names it, the way a fetch of a branch origin lacks
		// leaves this repo.
		git(run.repo, ["push", "-q", "origin", `:refs/heads/${epicBranch}`]);
		git(run.repo, ["update-ref", "-d", `refs/remotes/origin/${epicBranch}`]);
		const head = run.head();

		const result = run.node("epic-target");

		assert.notEqual(result.status, 0, "an Epic branch origin does not hold stops the node before any review runs, rather than being reviewed locally");
		assert.equal(run.comments().length, 1, "the failure is commented on the Epic");
		const sentence = run.comments()[0];
		assert.match(sentence, new RegExp(epicBranch), "the sentence names the Epic branch");
		assert.ok(sentence.includes(head), "the sentence names the commit origin does not have");
		assert.match(sentence, /push/, "the sentence says to push");
		assert.ok(result.stderr.includes(sentence), "the node's own refusal is the same sentence");
		assert.equal(existsSync(join(run.artifacts, "epic-head")), false, "no Epic head is saved for reviews to judge");
	} finally {
		run.remove();
	}
});

void test("epic-target fails before any review when origin could not be fetched, saying so on the Epic in the same sentence", () => {
	const run = makeRun();

	try {
		git(run.repo, ["remote", "set-url", "origin", join(run.dir, "missing-remote.git")]);

		const result = run.node("epic-target");

		assert.notEqual(result.status, 0, "origin that could not be fetched stops the node before any review runs, rather than reviewing a stale remote-tracking tip");
		assert.equal(run.comments().length, 1, "the failure is commented on the Epic");
		const sentence = run.comments()[0];
		assert.match(sentence, /origin could not be fetched/i, "the sentence says origin could not be fetched");
		assert.ok(result.stderr.includes(sentence), "the node's own refusal is the same sentence");
		assert.equal(existsSync(join(run.artifacts, "epic-head")), false, "no Epic head is saved for reviews to judge");
	} finally {
		run.remove();
	}
});

void test("epic-target falls back to the local Epic branch only when the repo has no origin at all", () => {
	const run = makeRun();

	try {
		git(run.repo, ["remote", "remove", "origin"]);

		const result = run.node("epic-target");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(run.artifacts, "epic-head"), "utf8"), `${run.head()}\n`, "with no origin remote, the local Epic branch is the head the reviews judge");
		assert.equal(run.comments().length, 0, "the no-origin fallback comments nothing");
	} finally {
		run.remove();
	}
});

void test("epic-target takes the shared tip as the Epic head when the local Epic branch and origin match", () => {
	const run = makeRun();

	try {
		const result = run.node("epic-target");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(run.artifacts, "epic-head"), "utf8"), `${run.head()}\n`, "the saved head is the tip both sides name");
		assert.equal(run.comments().length, 0, "matching tips comment nothing");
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

/**
 * Stand on the Epic branch, the tree this Run's `--from` cut stands on, so the checks
 * node, which runs the real bin/full-check, records a pass the way a Run's do.
 */
const standOnEpicTree = (run: Run): void => {
	git(run.repo, ["checkout", "-q", epicBranch]);
};

/** What a stub check command wrote to its log, or nothing when it never ran. */
const checkLog = (log: string): string => (existsSync(log) ? readFileSync(log, "utf8") : "");

void test("factory-epic-review's recheck skips the full check when the tree and command match the checks node's pass, so the joined tree is checked once", () => {
	const run = makeRun();

	try {
		standOnEpicTree(run);
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf ran >> "$CHECK_LOG"', CHECK_LOG: log };

		const checks = run.node("checks", env);
		assert.equal(checks.status, 0, checks.stderr);
		assert.match(checks.stdout, /CHECKS PASSED/, "the checks node ran the full check on the joined tree");
		assert.equal(checkLog(log), "ran", "the full check ran once, at the checks node");

		const recheck = run.node("recheck", env);
		assert.equal(recheck.status, 0, recheck.stderr);
		assert.match(recheck.stdout, /skipping the full check because this tree and check command already passed/, "the recheck says it skipped for that reason");
		assert.equal(checkLog(log), "ran", "the recheck did not run the full check again on the same tree and command");
	} finally {
		run.remove();
	}
});

void test("factory-epic-review's recheck runs the full check when the command differs from the one the checks node passed", () => {
	const run = makeRun();

	try {
		standOnEpicTree(run);
		const log = join(run.dir, "check.log");

		const checks = run.node("checks", { FACTORY_CHECK: 'printf one >> "$CHECK_LOG"', CHECK_LOG: log });
		assert.equal(checks.status, 0, checks.stderr);
		assert.equal(checkLog(log), "one", "the checks node passed its command");

		const recheck = run.node("recheck", { FACTORY_CHECK: 'printf two >> "$CHECK_LOG"', CHECK_LOG: log });
		assert.equal(recheck.status, 0, recheck.stderr);
		assert.equal(checkLog(log), "onetwo", "the recheck ran its different command instead of skipping");
		assert.doesNotMatch(recheck.stdout, /skipping the full check/, "nothing was skipped");
	} finally {
		run.remove();
	}
});

void test("factory-epic-review's recheck runs the full check when the tree differs from the tree the checks node passed", () => {
	const run = makeRun();

	try {
		standOnEpicTree(run);
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf ran >> "$CHECK_LOG"', CHECK_LOG: log };

		const checks = run.node("checks", env);
		assert.equal(checks.status, 0, checks.stderr);
		assert.equal(checkLog(log), "ran", "the checks node passed the tree then standing");

		// The tree moves after the checks node, as a change between the reviews would move it.
		writeFileSync(join(run.repo, "late.txt"), "a later change\n");
		git(run.repo, ["add", "late.txt"]);
		git(run.repo, ["commit", "-qm", "late work"]);

		const recheck = run.node("recheck", env);
		assert.equal(recheck.status, 0, recheck.stderr);
		assert.equal(checkLog(log), "ranran", "the recheck ran the full check on the new tree");
		assert.doesNotMatch(recheck.stdout, /skipping the full check/, "nothing was skipped");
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

/**
 * Stand up what a real `factory land` needs beside this Run, with this repo standing
 * anywhere but on the Epic branch: the real bin/factory where the Workflow finds it,
 * the Epic Manager's worktree on the Epic branch under this HOME, and the approval
 * this Workflow's own epic-target and approve-epic nodes record for that head. The
 * landing that follows is the real command's, at the seam the Workflow crosses.
 */
const prepareRealLanding = (run: Run): void => {
	symlinkSync(join(root, "bin", "factory"), join(run.factoryBin, "factory"));
	const worktree = join(run.home, ".local", "share", "factory", "epics", "repo", epic);
	mkdirSync(dirname(worktree), { recursive: true });
	git(run.repo, ["worktree", "add", "-q", worktree, epicBranch]);
	assert.equal(run.node("epic-target").status, 0, "epic-target saved the head for the reviews' approval");
	assert.equal(run.node("approve-epic").status, 0, "approve-epic labelled the reviewed head");
};

void test("land-epic passes the check --input check_command gives it to the real factory land, ahead of FACTORY_CHECK, so its squash check runs that check", () => {
	const run = makeRun();

	try {
		const log = join(run.dir, "check.log");
		prepareRealLanding(run);

		const result = run.node("land-epic", {
			FACTORY_CHECK: 'printf ambient >> "$CHECK_LOG"',
			INPUTS_CHECK_COMMAND: 'printf scoped >> "$CHECK_LOG"',
			CHECK_LOG: log,
		});

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(checkLog(log), "scoped", "the real landing's squash check ran the scoped check land-epic passed it, never the ambient FACTORY_CHECK");
		assert.match(result.stdout, /landed fac-9 on main/, "the real factory land landed the Epic");
		const landingNote = readFileSync(join(run.artifacts, "landing"), "utf8");
		assert.match(landingNote, /landed fac-9 on main/, "the landing note land-epic leaves names the landing");
		assert.match(landingNote, /^[^\n]+\n$/, "the landing note is the one last line land-epic keeps, so bin/finish carries that whole line");
		assert.match(landingNote, /^landed fac-9 on main \(squashed onto main and pushed it\), closed the Epic Bead, and removed its worktree at .+\.\n$/, "that one line names the landing's reason, the outcome and the worktree's fate");
		assert.equal(git(run.remote, ["show", "main:epic.txt"]), "the Epic's work\n", "the Epic's work reached main on the bare remote");
		assert.equal(run.status(), "closed", "the real landing closed the Epic");
		assert.match(run.closeReason(), /squashed onto main and pushed it/, "the close reason names the squash");
	} finally {
		run.remove();
	}
});

void test("land-epic names land-epic as its node in the ended line its squash check writes through the real factory land", () => {
	const run = makeRun();

	try {
		const log = join(run.dir, "check.log");
		prepareRealLanding(run);

		const result = run.node("land-epic", {
			FACTORY_CHECK: 'printf ambient >> "$CHECK_LOG"',
			CHECK_LOG: log,
		});

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(checkLog(log), "ambient", "the real landing's squash check ran");

		const lines = fullCheckEvents(run.artifacts);

		const ended = lines.find((line) => line.event === "ended");
		assert.ok(ended, "the squash check wrote an ended line in this Run's artifacts");
		assert.equal(ended.node, "land-epic", "the ended line names land-epic, the node that landed through factory land");
		assert.equal(ended.label, "squash check", "the ended line names the squash check as its label");
		assert.equal(ended.result, "passed", "the ended line says the squash check passed");
	} finally {
		run.remove();
	}
});

void test("land-epic names this Run's full-check pass record to the real factory land, so its squash check skips on the checks node's pass", () => {
	const run = makeRun();

	try {
		standOnEpicTree(run);
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf ran >> "$CHECK_LOG"', CHECK_LOG: log };

		const checks = run.node("checks", env);
		assert.equal(checks.status, 0, checks.stderr);
		assert.equal(checkLog(log), "ran", "the checks node passed the joined tree once");
		writeFileSync(log, "");

		git(run.repo, ["checkout", "-q", "main"]);
		prepareRealLanding(run);

		const result = run.node("land-epic", env);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(checkLog(log), "", "the squash check did not run again: the record the checks node wrote reached the real landing's bin/land");
		assert.match(result.stdout, /skipping the full check because this tree and check command already passed/, "the landing says it skipped for that reason");
		assert.match(run.closeReason(), /skipping the full check because this tree and check command already passed/, "the close reason carries the same skip");
		assert.equal(git(run.remote, ["show", "main:epic.txt"]), "the Epic's work\n", "the Epic still landed on main");
		assert.equal(run.status(), "closed", "the real landing closed the Epic");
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
		// Pushed first: an unpushed Epic commit now stops epic-target before the join
		// (fac-as77.75), and this test is about the join itself conflicting.
		git(run.repo, ["push", "-q", "origin", epicBranch]);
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
		assert.ok(comment.includes(`The whole output of the checks step is saved at ${join(run.artifacts, "checks-output")}`), "the withheld comment points to the file holding the whole checks output");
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
		assert.ok(comment.includes(`The whole output of the checks step is saved at ${join(run.artifacts, "checks-output")}`), "the withheld comment points to the file holding the whole checks output");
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

void test("record-verdict names origin's tip as the head the Epic branch moved to when origin moved and the local branch did not", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		const reviewed = run.head();
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		// Origin moves while the reviews run and the local branch stands still:
		// one more commit pushed, then the local branch put back at the reviewed head.
		commitOnBranch(run.repo, epicBranch, "origin-late.txt", "origin's late commit\n");
		const originTip = run.head();
		git(run.repo, ["push", "-q", "origin", epicBranch]);
		git(run.repo, ["update-ref", `refs/heads/${epicBranch}`, reviewed]);
		assert.equal(run.head(), reviewed, "the setup leaves the local Epic branch at the reviewed head");
		assert.notEqual(originTip, reviewed, "the setup leaves origin ahead of the reviewed head");

		const refused = run.node("approve-epic");

		assert.notEqual(refused.status, 0, "approve-epic still refuses a head origin has moved past");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "no approval label is written for the moved head");

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the head-moved ending leaves one verdict comment on the Epic");
		const comment = run.comments()[0];
		assert.ok(comment.includes(`it now stands at ${originTip}`), "the comment names origin's tip as the head the branch moved to, not the stale local tip");
		assert.ok(!comment.includes(`it now stands at ${reviewed}`), "the comment never names the reviewed head itself as the head it now stands at");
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
		const state = readBdState(statePath);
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

