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
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const epic = "fac-9";
const epicBranch = "fac-9-epic-work";

/**
 * The shell Archon runs for one node of factory-epic-review, dedented from its YAML: a
 * `bash: |` block runs to the next line at the Workflow's own level.
 */
const nodeBash = (id: string): string => {
	const lines = readFileSync(join(root, "workflows", "factory", "factory-epic-review", "factory-epic-review.yaml"), "utf8").split("\n");
	const start = lines.indexOf(`  - id: ${id}`);
	assert.ok(start >= 0, `factory-epic-review has a ${id} node`);
	let bash = start + 1;

	while (bash < lines.length && !lines[bash].startsWith("  - id: ") && !lines[bash].startsWith("    bash:")) {bash++;}

	assert.ok(lines[bash]?.startsWith("    bash:"), `factory-epic-review's ${id} node runs a bash command`);
	const scalar = lines[bash].slice("    bash:".length).trim();
	assert.equal(scalar, "|", `factory-epic-review's ${id} node is a bash block this test can read`);

	const body: Array<string> = [];

	for (const line of lines.slice(bash + 1)) {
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
	symlinkSync(join(root, "bin", "bead"), join(factoryBin, "bead"));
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
	// herdr, at the edge: a real `factory land` closes the Epic Manager's tab through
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
	delete env.FACTORY_CHECK;
	delete env.FACTORY_LANDING;
	delete env.INPUTS_CHECK_COMMAND;
	delete env.FULL_CHECK_PASSED_FILE;

	const readState = (): { labels: Array<string>; comments: Array<string>; status?: string; close_reason?: string } => {
		const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));

		if (!isBdState(parsed)) {
			throw new Error("the stand-in bd holds no readable state");
		}

		return parsed;
	};

	return {
		dir,
		home,
		repo,
		remote,
		artifacts,
		factoryBin,
		head: () => git(repo, ["rev-parse", `refs/heads/${epicBranch}`]).trim(),
		node: (id, extraEnv = {}) => {
			const result = spawnSync("bash", ["-c", nodeBash(id)], { cwd: repo, encoding: "utf8", env: { ...env, ...extraEnv } });

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
		labels: () => readState().labels,
		comments: () => readState().comments,
		status: () => readState().status ?? "open",
		closeReason: () => readState().close_reason ?? "",
		advanceEpicBranch: () => {
			git(repo, ["checkout", "-q", epicBranch]);
			writeFileSync(join(repo, "late.txt"), "a late commit\n");
			git(repo, ["add", "late.txt"]);
			git(repo, ["commit", "-q", "-m", "late work"]);
			git(repo, ["checkout", "-q", "main"]);
		},
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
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

/**
 * Stand on the Epic branch, the tree this Run's `--from` cut stands on, with the real
 * bin/full-check where the Workflow finds it, so its checks node records a pass the way a
 * Run's do.
 */
const standOnEpicTree = (run: Run): void => {
	symlinkSync(join(root, "bin", "full-check"), join(run.factoryBin, "full-check"));
	symlinkSync(join(root, "bin", "full-check-record"), join(run.factoryBin, "full-check-record"));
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

void test("approve-epic labels the head epic-target saved and comments it on the Epic", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("epic-target").status, 0);
		const result = run.node("approve-epic");

		assert.equal(result.status, 0, result.stderr);
		assert.ok(run.labels().includes(`epic-review-approved:${run.head()}`), "the approval names the reviewed head");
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
		assert.match(readFileSync(join(run.artifacts, "landing"), "utf8"), /landed fac-9 on main/, "the landing note land-epic leaves names the landing");
		assert.equal(git(run.remote, ["show", "main:epic.txt"]), "the Epic's work\n", "the Epic's work reached main on the bare remote");
		assert.equal(run.status(), "closed", "the real landing closed the Epic");
		assert.match(run.closeReason(), /squashed onto main and pushed it/, "the close reason names the squash");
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

