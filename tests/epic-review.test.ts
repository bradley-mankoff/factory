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
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
const yamlBlock = (
	id: string,
	key: "bash" | "prompt",
	workflow = join(root, "workflows", "factory", "factory-epic-review", "factory-epic-review.yaml"),
): string => {
	const lines = readFileSync(workflow, "utf8").split("\n");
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

type EpicReviewNode = {
	id: string;
	dependsOn: Array<string>;
	alwaysRun: boolean;
	triggerRule: string;
};

/**
 * factory-epic-review's nodes as its YAML declares them — id, depends_on,
 * always_run and trigger_rule for every node — read from the Workflow file itself,
 * so a test that models a resumed pass derives its order from the file Archon
 * reads rather than from a hand-written list that can drift from it.
 */
const epicReviewNodes = (): Array<EpicReviewNode> => {
	const lines = readFileSync(join(root, "workflows", "factory", "factory-epic-review", "factory-epic-review.yaml"), "utf8").split("\n");
	const nodes: Array<EpicReviewNode> = [];
	let current: EpicReviewNode | undefined;

	for (const line of lines) {
		const id = /^ {2}- id: (\S+)/.exec(line);

		if (id) {
			current = { id: id[1], dependsOn: [], alwaysRun: false, triggerRule: "all_success" };
			nodes.push(current);
			continue;
		}

		if (!current) {continue;}

		const depends = /^ {4}depends_on: \[([^\]]*)\]/.exec(line);

		if (depends) {current.dependsOn = depends[1].split(",").map((part) => part.trim()).filter(Boolean);}

		if (line.trim() === "always_run: true") {current.alwaysRun = true;}

		const trigger = /^ {4}trigger_rule: (\S+)/.exec(line);

		if (trigger) {current.triggerRule = trigger[1];}
	}

	return nodes;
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
	/** Run one shell node of factory-epic-review the way Archon does, in this repo, with extra environment variables layered over the Run's own and, where given, node outputs spliced into its shell shell-quoted the way Archon's shell surface quotes them. */
	node: (id: string, extraEnv?: Record<string, string>, splices?: Record<string, string>) => { status: number | null; stdout: string; stderr: string };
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
const makeRun = (labelledBranch: string = epicBranch, options: { noOrigin?: boolean } = {}): Run => {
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

	for (const name of ["bead", "epic-branch-fetch", "epic-branch-move", "git-config-guard", "epic-review-artifact", "epic-review-save-fix", "epic-review-worktree-state", "epic-review-moved-head", "epic-review-verdict-prefix", "epic-review-fix-note", "review-findings", "protected-target", "full-check", "full-check-record"]) {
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
		String.raw`  if (process.env.BD_FAIL_ON_SECOND_LABEL && args[3].startsWith("epic-review-approved-on:")) { process.stderr.write("bd stand-in: labels unavailable\n"); process.exit(1); }`,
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

	if (!options.noOrigin) {
		git(repo, ["remote", "add", "origin", remote]);
		git(repo, ["push", "-q", "origin", "main", epicBranch]);
	}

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

	return {
		dir,
		home,
		repo,
		remote,
		artifacts,
		factoryBin,
		head: () => git(repo, ["rev-parse", `refs/heads/${epicBranch}`]).trim(),
		node: (id, extraEnv = {}, splices = {}) => {
			let script = yamlBlock(id, "bash");

			for (const [placeholder, value] of Object.entries(splices)) {
				script = script.replaceAll(placeholder, `'${value.replaceAll("'", String.raw`'\''`)}'`);
			}

			const result = spawnSync("bash", ["-c", script], { cwd: repo, encoding: "utf8", env: { ...env, ...extraEnv } });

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

/**
 * The Epic Manager's worktree for this scratch project, on the Epic branch under
 * this Run's HOME, where a real `factory land` looks for it. Returns its path, read
 * back through git from the worktree itself.
 */
const addEpicManagerWorktree = (run: Run): string => {
	const worktree = join(run.home, ".local", "share", "factory", "epics", "repo", epic);
	mkdirSync(dirname(worktree), { recursive: true });
	git(run.repo, ["worktree", "add", "-q", worktree, epicBranch]);

	return worktree;
};

/**
 * One commit by the standards review on the joined commit this Run stands on, the
 * way its prompt tells it to commit all its fixes as one. A test may give the commit
 * a whole message, body included, the way the standards prompt's generic subject
 * leaves the explanation in the body. Returns the fix commit's hash, read back
 * through git.
 */
const commitStandardsFix = (
	run: Run,
	file = "standards-fix.txt",
	content = "a standards fix\n",
	message = "standards review fixes for fac-9",
): string => {
	writeFileSync(join(run.repo, file), content);
	git(run.repo, ["add", file]);
	git(run.repo, ["commit", "-qm", message]);

	return git(run.repo, ["rev-parse", "HEAD"]).trim();
};

/**
 * A review whose standards review committed a fix, run node by node as Archon runs
 * them up to and through the recheck: the checks node passed the joined tree, the
 * fix sits on the joined commit, and the recheck passed the fixed version.
 */
const runFixThroughRecheck = (run: Run, env: Record<string, string>, file?: string, content?: string): string => {
	assert.equal(run.node("bead").status, 0);
	assert.equal(run.node("epic-target").status, 0);
	assert.equal(run.node("checks", env).status, 0);
	const fix = commitStandardsFix(run, file, content);
	assert.equal(run.node("git-config").status, 0);
	assert.equal(run.node("recheck", env).status, 0);

	return fix;
};

/**
 * The nodes before the standards review, run for real: bead, epic-target and the
 * checks node with `env`, then the node that saves the worktree's differences from
 * HEAD before the standards review starts. The spec review between the checks and
 * that saving node is an agent, so a test that needs its leftovers saves after
 * leaving them itself; one that needs none saves straight after the checks.
 */
const runChecksAndSaveWorktree = (run: Run, env: Record<string, string>): void => {
	assert.equal(run.node("bead").status, 0);
	assert.equal(run.node("epic-target").status, 0);
	assert.equal(run.node("checks", env).status, 0);
	assert.equal(run.node("save-worktree-before-standards").status, 0);
};

/** Both approval labels `approve-epic` writes for `expected`, read back through the bd edge. */
const assertApprovedLabels = (run: Run, expected: string): void => {
	assert.ok(run.labels().includes(`epic-review-approved:${expected}`), "the approval label names the approved commit");
	assert.ok(run.labels().includes(`epic-review-approved-on:main:${expected}`), "the approval-on label names the approved commit and its base");
};

/** That a refused or stopped Run left origin at `reviewed` and wrote no approval label. */
const assertNothingApproved = (run: Run, reviewed: string, label: string): void => {
	assert.equal(remoteHead(run), reviewed, `${label}: nothing was pushed`);
	assert.equal(run.labels().some((entry) => entry.startsWith("epic-review-approved")), false, `${label}: nothing was labelled`);
};

/** That `restore-worktree` passed, saying it left the worktree where it stood. */
const assertStayedPut = (restored: { status: number | null; stdout: string; stderr: string }, label: string): void => {
	assert.equal(restored.status, 0, `${label}: restore-worktree runs: ${restored.stderr}`);
	assert.match(restored.stdout, /stays on the commit it stands on/, `${label}: restore-worktree says the worktree stays where it stood`);
	assert.match(restored.stdout, /nothing was deleted or reset/, `${label}: restore-worktree says nothing was deleted or reset`);
};

/** A standards review that commits nothing: the reviewed head, the Epic branch's own, is the one to approve. */
const noStandardsFix = (run: Run): string => run.head();

/** The Epic branch's head on the bare remote, read back through git there. */
const remoteHead = (run: Run): string => git(run.remote, ["rev-parse", `refs/heads/${epicBranch}`]).trim();

/** Whether `ancestor` is an ancestor of `descendant` in this repo, read through git. */
const isAncestor = (repo: string, ancestor: string, descendant: string): boolean =>
	spawnSync("git", ["-C", repo, "merge-base", "--is-ancestor", ancestor, descendant]).status === 0;

/** The command a verdict comment names for bringing a kept fix commit onto the Epic branch. */
const keptFixCommand = (comment: string): string => {
	const found = comment.match(/git merge --ff-only [0-9a-f]+/);
	assert.ok(found, "the comment names the command that brings the fix commit onto the Epic branch");

	return found[0];
};

/** The sentence a verdict comment ends with while a kept fix commit is not on the Epic branch. */
const fixNoteFor = (fix: string): string =>
	` The fix commit ${fix} stays in this repo's shared git store; bring it onto Epic branch ${epicBranch} by running 'git merge --ff-only ${fix}' in the Epic Manager's worktree.`;

/**
 * A check that records the commit it ran on in `check.log` under `dir`, and fails only
 * while `check.fail` stands there, so a test reads back which tree each pass ran on.
 */
const flaggedCheck = (dir: string) => ({
	FACTORY_CHECK: String.raw`printf "%s\n" "$(git rev-parse HEAD)" >> "$CHECK_LOG"; test ! -f "$CHECK_FAIL"`,
	CHECK_LOG: join(dir, "check.log"),
	CHECK_FAIL: join(dir, "check.fail"),
});

/** The chain from the reviews to the verdict comment that `runModelledPass` runs. */
const modelledNodes: ReadonlySet<string> = new Set([
	"bead",
	"epic-target",
	"stand-on-joined",
	"checks",
	"code-map",
	"spec",
	"save-worktree-before-standards",
	"standards",
	"git-config",
	"recheck",
	"approve-epic",
	"restore-worktree",
	"record-verdict",
]);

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
 * landing that follows is the real command's, at the seam the Workflow crosses. A
 * caller whose own check command must stand in the pass record passes it as `env`,
 * the check its checks and recheck nodes run.
 */
const prepareRealLanding = (run: Run, env: Record<string, string> = { FACTORY_CHECK: "true" }): void => {
	symlinkSync(join(root, "bin", "factory"), join(run.factoryBin, "factory"));
	addEpicManagerWorktree(run);
	assert.equal(run.node("bead").status, 0);
	assert.equal(run.node("epic-target").status, 0, "epic-target saved the head for the reviews' approval");
	assert.equal(run.node("checks", env).status, 0);
	assert.equal(run.node("git-config").status, 0);
	assert.equal(run.node("recheck", env).status, 0);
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

		const ended = lines.find((line) => line.event === "ended" && line.node === "land-epic");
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
		prepareRealLanding(run, env);
		writeFileSync(log, "");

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

		const result = run.node("spec-withheld", {}, { "$spec.output.feedback": "The spec review withheld approval.", "$spec.output.findings": "[]" });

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

		const result = run.node("standards-withheld", {}, { "$standards.output.feedback": "The standards review withheld approval." });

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

void test("a standards fix is checked again, moved to the Epic branch on the bare remote and in the Epic Manager's worktree, labelled at the fix commit and landed with no further full check", () => {
	const run = makeRun();

	try {
		symlinkSync(join(root, "bin", "factory"), join(run.factoryBin, "factory"));
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		const baseCommit = readFileSync(join(run.artifacts, "epic-base-commit"), "utf8").trim();
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf c >> "$CHECK_LOG"', CHECK_LOG: log };
		assert.equal(run.node("checks", env).status, 0);
		assert.equal(checkLog(log), "c", "the checks node ran the full check once on the joined tree");

		const fix = commitStandardsFix(run);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", env).status, 0);
		assert.equal(checkLog(log), "cc", "the recheck ran the full check once more on the fixed version");
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(remoteHead(run), fix, "the Epic branch on the bare remote stands at the fix commit");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree stands at the fix commit");
		assert.ok(run.labels().includes(`epic-review-approved:${fix}`), "the approval label names the fix commit");
		assert.ok(run.labels().includes(`epic-review-approved-on:main:${fix}`), "the approval-on label names the fix commit and its base");
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "main",
			baseCommit,
			epicHead: reviewed,
			joinedTree,
			checkResult: "PASSED",
			specVerdict: "approved",
			standardsVerdict: "approved",
		});
		assert.match(comment, new RegExp(fix), "the approval verdict names the fix commit that was approved");
		assert.match(comment, /standards review fixes for fac-9/, "the approval verdict names the fix commit's message");
		assert.match(comment, /standards-fix\.txt/, "the approval verdict names the files the fix changed");

		const landed = run.node("land-epic", env);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(checkLog(log), "cc", "the landing ran no further full check: it reused the recheck's pass on the fixed version");
		assert.equal(git(run.remote, ["show", "main:standards-fix.txt"]), "a standards fix\n", "the landing landed the fix on the base");
		assert.equal(run.status(), "closed", "the real landing closed the Epic");
	} finally {
		run.remove();
	}
});

void test("a standards review that commits nothing sees no second check, no push and the reviewed head approved", () => {
	const run = makeRun();

	try {
		symlinkSync(join(root, "bin", "factory"), join(run.factoryBin, "factory"));
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf c >> "$CHECK_LOG"', CHECK_LOG: log };
		assert.equal(run.node("checks", env).status, 0);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", env).status, 0);
		assert.equal(checkLog(log), "c", "no second full check ran when the standards review committed nothing");

		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(remoteHead(run), reviewed, "nothing was pushed: the Epic branch on the bare remote still stands at the reviewed head");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");
		assert.ok(run.labels().includes(`epic-review-approved:${reviewed}`), "the reviewed head is approved as today");
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.doesNotMatch(run.comments()[0], /fix commit/, "the approval verdict names no fix commit");

		const landed = run.node("land-epic", env);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(checkLog(log), "c", "the landing ran no further full check: it reused the checks node's pass on the joined tree");
		assert.equal(run.status(), "closed", "the real landing closed the Epic");
	} finally {
		run.remove();
	}
});

void test("a remote Epic branch that moved during the review sees nothing pushed, labelled or landed, and the verdict names the move", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const fix = runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
		// Another clone moves the Epic branch on the bare remote while the reviews run.
		const other = join(run.dir, "other");
		execFileSync("git", ["clone", "-q", "-b", epicBranch, run.remote, other]);
		git(other, ["config", "user.email", "other@example.com"]);
		git(other, ["config", "user.name", "Another Run"]);
		git(other, ["checkout", "-q", epicBranch]);
		writeFileSync(join(other, "late.txt"), "a late commit\n");
		git(other, ["add", "late.txt"]);
		git(other, ["commit", "-qm", "late work"]);
		git(other, ["push", "-q", "origin", epicBranch]);
		const movedTo = remoteHead(run);

		const refused = run.node("approve-epic");
		assert.notEqual(refused.status, 0, "approve-epic refuses the moved remote branch");
		assert.equal(remoteHead(run), movedTo, "nothing was pushed over the moved branch");
		assert.equal(isAncestor(run.remote, fix, movedTo), false, "the fix commit did not reach the Epic branch on the bare remote");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /moved on origin/, "the verdict comment says origin's Epic branch moved");
	} finally {
		run.remove();
	}
});

void test("a Profile that protects the Epic branch sees nothing pushed, labelled or landed, and the verdict names the protection", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
		writeProfile(run, 'PROTECTED_TARGETS="repo:fac-9-epic-work"\n');

		const refused = run.node("approve-epic");
		assert.notEqual(refused.status, 0, "approve-epic refuses to move a protected Epic branch");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed to the protected Epic branch");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /Profile protects Epic branch/, "the verdict comment names the Profile's protection");
	} finally {
		run.remove();
	}
});

void test("an Epic Manager's worktree that cannot take the fast-forward sees nothing pushed, labelled or landed, and the verdict names the worktree", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const fix = runFixThroughRecheck(run, { FACTORY_CHECK: "true" }, "epic.txt", "fixed epic\n");
		writeFileSync(join(managerWorktree, "epic.txt"), "the Epic Manager's own edit\n");

		const refused = run.node("approve-epic");
		assert.notEqual(refused.status, 0, "approve-epic refuses a fast-forward the Epic Manager's worktree cannot take");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed before the refusal");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /Epic Manager's worktree cannot take the fast-forward/, "the verdict comment names the Epic Manager's worktree");
		assert.match(run.comments()[0], new RegExp(`origin's Epic branch ${epicBranch} still stands at ${reviewed}`), "the verdict comment says origin still stands at the reviewed head");
		assert.match(run.comments()[0], new RegExp(fix), "the verdict comment names the fix commit kept by the refused move");
		assert.ok(keptFixCommand(run.comments()[0]), "the verdict comment names the command that brings the fix commit onto the Epic branch");
	} finally {
		run.remove();
	}
});

void test("uncommitted work in the Epic Manager's worktree that the fixes do not touch does not stop the move", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const fix = runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
		writeFileSync(join(managerWorktree, "scratch.txt"), "work the fixes do not touch\n");

		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(remoteHead(run), fix, "the Epic branch on the bare remote stands at the fix commit");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree fast-forwarded to the fix commit");
		assert.equal(readFileSync(join(managerWorktree, "scratch.txt"), "utf8"), "work the fixes do not touch\n", "the untouched uncommitted work still stands there");
	} finally {
		run.remove();
	}
});

void test("a standards review that left uncommitted changes stops before the recheck, sees nothing pushed, labelled or landed, and the verdict names the changes", () => {
	const run = makeRun();

	try {
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf c >> "$CHECK_LOG"', CHECK_LOG: log };
		assert.equal(run.node("checks", env).status, 0);
		writeFileSync(join(run.repo, "epic.txt"), "a fix nobody committed\n");
		assert.equal(run.node("git-config").status, 0);

		const stopped = run.node("recheck", env);
		assert.notEqual(stopped.status, 0, "the recheck stops before running on uncommitted changes");
		assert.equal(checkLog(log), "c", "the check after the reviews ran nothing");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /left uncommitted changes/, "the verdict comment names the uncommitted changes");
	} finally {
		run.remove();
	}
});

void test("with a check that leaves a file behind, the reviewed head or the standards fix is approved, and no verdict blames the standards review", () => {
	const cases: Array<{ label: string; check: string; standardsReview: (run: Run) => string; leftover: string; leftoverContent: string }> = [
		{
			label: "an untracked file and no fix",
			check: String.raw`printf 'coverage\n' > coverage-report.txt`,
			standardsReview: noStandardsFix,
			leftover: "coverage-report.txt",
			leftoverContent: "coverage\n",
		},
		{
			label: "an untracked file and a standards fix",
			check: String.raw`printf 'coverage\n' > coverage-report.txt`,
			standardsReview: (run) => commitStandardsFix(run),
			leftover: "coverage-report.txt",
			leftoverContent: "coverage\n",
		},
		{
			label: "a modified tracked file and no fix",
			check: String.raw`printf 'one\nleft by the check\n' > one.txt`,
			standardsReview: noStandardsFix,
			leftover: "one.txt",
			leftoverContent: "one\nleft by the check\n",
		},
		{
			label: "a modified tracked file and a standards fix",
			check: String.raw`printf 'one\nleft by the check\n' > one.txt`,
			standardsReview: (run) => commitStandardsFix(run),
			leftover: "one.txt",
			leftoverContent: "one\nleft by the check\n",
		},
	];

	for (const current of cases) {
		const run = makeRun();

		try {
			const managerWorktree = addEpicManagerWorktree(run);
			const env = { FACTORY_CHECK: current.check };
			runChecksAndSaveWorktree(run, env);
			const expected = current.standardsReview(run);

			assert.equal(run.node("git-config").status, 0, `${current.label}: git-config allows the files the check left`);
			const rechecked = run.node("recheck", env);
			assert.equal(rechecked.status, 0, `${current.label}: the recheck runs and passes on the committed version: ${rechecked.stderr}`);
			const approved = run.node("approve-epic");
			assert.equal(approved.status, 0, `${current.label}: approve-epic approves: ${approved.stderr}`);
			assertApprovedLabels(run, expected);
			assert.equal(remoteHead(run), expected, `${current.label}: the Epic branch on the bare remote stands at the approved commit`);
			assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), expected, `${current.label}: the Epic Manager's worktree stands at the approved commit`);

			assert.equal(run.node("restore-worktree").status, 0, `${current.label}: restore-worktree runs`);
			assert.equal(readFileSync(join(run.repo, current.leftover), "utf8"), current.leftoverContent, `${current.label}: nothing deleted or reset the file the check left`);
			assert.equal(run.node("record-verdict").status, 0, `${current.label}: record-verdict runs`);
			const comment = run.comments()[0];
			assert.match(comment, /Epic is approved at/, `${current.label}: the verdict approves a commit`);
			assert.doesNotMatch(comment, /left uncommitted changes/, `${current.label}: no comment blames the standards review for the check's files`);
		} finally {
			run.remove();
		}
	}
});

void test("a check that rewrites a file the Epic changed lands through restore-worktree and land-epic, with and without a standards fix, leaving the check's rewrite standing", () => {
	const cases: Array<{ label: string; standardsReview: (run: Run) => string }> = [
		{ label: "with no standards fix", standardsReview: noStandardsFix },
		{ label: "with a standards fix", standardsReview: (run) => commitStandardsFix(run) },
	];

	for (const { label, standardsReview } of cases) {
		const run = makeRun();

		try {
			symlinkSync(join(root, "bin", "factory"), join(run.factoryBin, "factory"));
			const managerWorktree = addEpicManagerWorktree(run);
			const env = { FACTORY_CHECK: String.raw`printf 'rewritten by the check\n' > epic.txt` };
			runChecksAndSaveWorktree(run, env);
			const expected = standardsReview(run);

			assert.equal(run.node("git-config").status, 0, `${label}: git-config allows the file the check rewrote`);
			assert.equal(run.node("recheck", env).status, 0, `${label}: the recheck passes on the committed version`);
			assert.equal(run.node("approve-epic").status, 0, `${label}: approve-epic approves`);
			assertApprovedLabels(run, expected);
			const stoodOn = git(run.repo, ["rev-parse", "HEAD"]).trim();

			const restored = run.node("restore-worktree");
			assertStayedPut(restored, label);
			assert.match(restored.stdout, /would be overwritten by checkout/, `${label}: restore-worktree shows git's own reason for refusing the checkout`);
			assert.match(restored.stdout, /epic\.txt/, `${label}: git's own output names the file that blocks its checkout`);
			assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), stoodOn, `${label}: restore-worktree stays on the commit it stood on`);
			assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "rewritten by the check\n", `${label}: nothing deleted or reset the check's rewrite`);

			assert.equal(run.node("record-verdict").status, 0, `${label}: record-verdict runs from the commit restore-worktree stayed on`);
			assert.match(run.comments()[0], /Epic is approved at/, `${label}: the verdict approves a commit`);
			assert.doesNotMatch(run.comments()[0], /left uncommitted changes/, `${label}: no comment blames the standards review for the check's files`);

			const landed = run.node("land-epic", env);
			assert.equal(landed.status, 0, `${label}: land-epic lands: ${landed.stderr} ${landed.stdout}`);
			assert.equal(git(run.remote, ["show", "main:epic.txt"]), "the Epic's work\n", `${label}: the Epic landed with its own epic.txt, not the check's rewrite`);
			assert.equal(git(run.remote, ["rev-parse", "main^{tree}"]), git(run.repo, ["rev-parse", `${expected}^{tree}`]), `${label}: what landed is the approved version's tree`);
			assert.equal(run.status(), "closed", `${label}: the real landing closed the Epic`);
			assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "rewritten by the check\n", `${label}: the check's rewrite still stands in this worktree after the landing`);
			assert.equal(existsSync(managerWorktree), false, `${label}: the landing removed the Epic Manager's worktree`);
		} finally {
			run.remove();
		}
	}
});

void test("after a recheck fails on a check that rewrites a file the Epic changed, a resumed Run whose recheck passes approves from the commit restore-worktree stayed on", () => {
	const run = makeRun();

	try {
		addEpicManagerWorktree(run);
		const log = join(run.dir, "check.log");
		const failFlag = join(run.dir, "check.fail");

		const env = {
			FACTORY_CHECK: String.raw`printf 'rewritten by the check\n' > epic.txt; printf "%s\n" "$(git rev-parse HEAD)" >> "$CHECK_LOG"; test ! -f "$CHECK_FAIL"`,
			CHECK_LOG: log,
			CHECK_FAIL: failFlag,
		};

		runChecksAndSaveWorktree(run, env);
		const fix = commitStandardsFix(run);
		assert.equal(run.node("git-config").status, 0, "git-config allows the file the check rewrote");

		writeFileSync(failFlag, "fail\n");
		assert.notEqual(run.node("recheck", env).status, 0, "the recheck fails on the fixed version");
		const restored = run.node("restore-worktree");
		assert.equal(restored.status, 0, `restore-worktree runs after the failed recheck: ${restored.stderr}`);
		assert.match(restored.stdout, /epic\.txt/, "restore-worktree names the file that blocks its checkout");
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), fix, "restore-worktree stays on the fix commit");
		assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "rewritten by the check\n", "nothing deleted or reset the check's rewrite");
		assert.equal(run.node("record-verdict").status, 0, "record-verdict comments the failed recheck");
		assert.equal(run.comments().length, 1, "the failed recheck leaves one comment");
		assert.match(run.comments()[0], /check after the reviews failed/, "the comment names the failed recheck");

		// The resumed pass: stand-on-joined and the always_run nodes rerun, the
		// completed git-config does not, and the recheck now passes.
		rmSync(failFlag);
		assert.equal(run.node("stand-on-joined").status, 0, "stand-on-joined reruns on the resume");
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), fix, "the resumed pass still stands on the commit restore-worktree stayed on");
		assert.equal(run.node("recheck", env).status, 0, "the resumed recheck passes on the fix commit");
		assert.equal(run.node("approve-epic").status, 0, "approve-epic approves the fix commit");
		assertApprovedLabels(run, fix);
		assert.equal(remoteHead(run), fix, "the Epic branch on the bare remote stands at the fix commit");
		assert.equal(run.node("restore-worktree").status, 0, "restore-worktree runs again on the resumed pass");
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), fix, "restore-worktree still stays on the fix commit");
		assert.equal(run.node("record-verdict").status, 0, "record-verdict reports the resumed approval");
		assert.equal(run.comments().length, 2, "the resumed approval leaves its own comment");
		assert.match(run.comments()[1], /Epic is approved at fix commit/, "the resumed verdict approves the fix commit");
		assert.doesNotMatch(run.comments()[1], /left uncommitted changes/, "no comment blames the standards review for the check's files");
		assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "rewritten by the check\n", "the check's rewrite still stands after the resumed approval");
	} finally {
		run.remove();
	}
});

void test("restore-worktree stays where it stood and shows git's reason when its checkout fails with nothing uncommitted standing here", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		const joined = git(run.repo, ["rev-parse", "HEAD"]).trim();
		writeFileSync(join(run.artifacts, "run-branch"), "branch-that-does-not-exist\n");

		const result = run.node("restore-worktree");

		assertStayedPut(result, "a failed checkout never fails this node");
		assert.match(result.stdout, /pathspec 'branch-that-does-not-exist' did not match/, "restore-worktree shows git's own reason for refusing the checkout");
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), joined, "the worktree still stands on the joined commit");
	} finally {
		run.remove();
	}
});

void test("restore-worktree stays where it stood when leftover files inside a directory block its checkout, whether the Epic removed the file there or replaced it with a directory", () => {
	const variants = [
		{
			label: "the Epic removed gone and the check wrote gone/x",
			takeGone: (_repo: string): void => {},
			check: String.raw`mkdir -p gone; printf 'left by the check\n' > gone/x`,
			leftover: "gone/x",
		},
		{
			label: "the Epic replaced gone with a directory and the check wrote gone/report",
			takeGone: (repo: string): void => {
				mkdirSync(join(repo, "gone"));
				writeFileSync(join(repo, "gone", "keep"), "the Epic's directory\n");
				git(repo, ["add", "gone/keep"]);
			},
			check: String.raw`printf 'left by the check\n' > gone/report`,
			leftover: "gone/report",
		},
	];

	for (const variant of variants) {
		const run = makeRun();

		try {
			// The base branch carries the tracked file gone, and the Epic branch,
			// joined with that base, removes it or replaces it with a directory:
			// the joined tree restore-worktree stands on holds no file gone.
			writeFileSync(join(run.repo, "gone"), "gone\n");
			git(run.repo, ["add", "gone"]);
			git(run.repo, ["commit", "-q", "-m", "gone work"]);
			git(run.repo, ["push", "-q", "origin", "main"]);
			git(run.repo, ["checkout", "-q", epicBranch]);
			git(run.repo, ["merge", "-q", "--no-edit", "main"]);
			git(run.repo, ["rm", "-q", "gone"]);
			variant.takeGone(run.repo);
			git(run.repo, ["commit", "-q", "-m", "the Epic takes gone"]);
			git(run.repo, ["push", "-q", "origin", epicBranch]);
			git(run.repo, ["checkout", "-q", "main"]);

			assert.equal(run.node("bead").status, 0, `${variant.label}: bead runs`);
			assert.equal(run.node("epic-target").status, 0, `${variant.label}: epic-target runs`);
			assert.equal(run.node("checks", { FACTORY_CHECK: variant.check }).status, 0, `${variant.label}: the check that leaves its file passes`);
			const stoodOn = git(run.repo, ["rev-parse", "HEAD"]).trim();

			const restored = run.node("restore-worktree");

			assertStayedPut(restored, variant.label);
			assert.match(restored.stdout, /would lose untracked files in them:\s+gone/, `${variant.label}: restore-worktree shows git's own reason naming the directory`);
			assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), stoodOn, `${variant.label}: restore-worktree stays on the commit it stood on`);
			assert.equal(readFileSync(join(run.repo, variant.leftover), "utf8"), "left by the check\n", `${variant.label}: nothing deleted the file the check left`);
		} finally {
			run.remove();
		}
	}
});

void test("restore-worktree still fails when bin/epic-review-save-fix fails, because that one can lose a fix", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		const fix = commitStandardsFix(run);
		// The saver writes the fix commit to this artifact; standing a directory
		// there makes the real saver's write fail, as a full or unwritable
		// artifacts folder would.
		mkdirSync(join(run.artifacts, "fix-commit"));

		const result = run.node("restore-worktree");

		assert.notEqual(result.status, 0, "a failing epic-review-save-fix still fails the node");
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), fix, "the worktree still stands on the fix commit");
	} finally {
		run.remove();
	}
});

void test("a spec review that leaves an untracked file approves the standards fix the same way", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		writeFileSync(join(run.repo, "spec-leftover.txt"), "left by the spec review\n");
		assert.equal(run.node("save-worktree-before-standards").status, 0, "the saved list is taken after the spec review, so it holds the spec review's file");

		const fix = commitStandardsFix(run);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("approve-epic").status, 0);
		assertApprovedLabels(run, fix);
		assert.equal(remoteHead(run), fix, "the Epic branch on the bare remote stands at the fix commit");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree stands at the fix commit");

		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		const comment = run.comments()[0];
		assert.match(comment, /Epic is approved at fix commit/, "the verdict approves the fix commit");
		assert.doesNotMatch(comment, /left uncommitted changes/, "no comment blames the standards review for the spec review's file");
	} finally {
		run.remove();
	}
});

void test("a standards review that leaves changes of its own stops the Run with nothing pushed or labelled", () => {
	const cases: Array<{ label: string; checkAhead: boolean; standardsFile: string; standardsContent: string }> = [
		{
			label: "leaves a new file",
			checkAhead: false,
			standardsFile: "standards-leftover.txt",
			standardsContent: "a fix nobody committed\n",
		},
		{
			label: "edits again a file the check had already modified",
			checkAhead: true,
			standardsFile: "one.txt",
			standardsContent: "one\nedited again by the standards review\n",
		},
	];

	for (const current of cases) {
		const run = makeRun();

		try {
			const reviewed = run.head();
			const log = join(run.dir, "check.log");

			const env = {
				FACTORY_CHECK: current.checkAhead ? String.raw`printf c >> "$CHECK_LOG"; printf 'one\nleft by the check\n' > one.txt` : 'printf c >> "$CHECK_LOG"',
				CHECK_LOG: log,
			};

			runChecksAndSaveWorktree(run, env);
			writeFileSync(join(run.repo, current.standardsFile), current.standardsContent);
			assert.equal(run.node("git-config").status, 0, `${current.label}: git-config notes the standards review's own changes`);

			const stopped = run.node("recheck", env);
			assert.notEqual(stopped.status, 0, `${current.label}: the recheck stops before running`);
			assert.equal(checkLog(log), "c", `${current.label}: the check after the reviews ran nothing`);
			assertNothingApproved(run, reviewed, current.label);

			assert.equal(run.node("record-verdict").status, 0);
			assert.match(run.comments()[0], /left uncommitted changes/, `${current.label}: the verdict names the standards review's changes`);
		} finally {
			run.remove();
		}
	}
});

/**
 * A first standards review that failed with an edit uncommitted, and the resume
 * after it: restore-worktree and stand-on-joined carry the Run into its second
 * pass, which does not save the worktree list again. Returns the edit's path.
 */
const failStandardsReviewAndResume = (run: Run, env: Record<string, string>): string => {
	runChecksAndSaveWorktree(run, env);
	const leftover = join(run.repo, "standards-leftover.txt");
	writeFileSync(leftover, "a fix nobody committed\n");
	assert.equal(run.node("restore-worktree").status, 0, "restore-worktree runs after the failed review");
	assert.equal(run.node("stand-on-joined").status, 0, "the resumed pass stands on the joined commit again");

	return leftover;
};

void test("a resumed standards review that leaves a failed review's uncommitted edits standing still stops the Run", () => {
	const run = makeRun();

	try {
		addEpicManagerWorktree(run);
		const reviewed = run.head();
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf c >> "$CHECK_LOG"', CHECK_LOG: log };
		failStandardsReviewAndResume(run, env);

		assert.equal(run.node("git-config").status, 0, "git-config judges the edits against the list saved before the first standards review");
		assert.notEqual(run.node("recheck", env).status, 0, "the recheck stops on the failed review's edits");
		assert.equal(checkLog(log), "c", "the check after the reviews ran nothing");
		assertNothingApproved(run, reviewed, "the stopped Run");
		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /left uncommitted changes/, "the verdict names the uncommitted changes");
	} finally {
		run.remove();
	}
});

void test("a resumed standards review that removes or commits a failed review's uncommitted edits is approved", () => {
	const cases: Array<{ label: string; settle: (run: Run, leftover: string) => string }> = [
		{
			label: "the resumed review removes them",
			settle: (run, leftover) => {
				rmSync(leftover);

				return run.head();
			},
		},
		{
			label: "the resumed review commits them",
			settle: (run) => commitStandardsFix(run, "standards-leftover.txt", "a fix nobody committed\n"),
		},
	];

	for (const { label, settle } of cases) {
		const run = makeRun();

		try {
			addEpicManagerWorktree(run);
			const env = { FACTORY_CHECK: "true" };
			const expected = settle(run, failStandardsReviewAndResume(run, env));

			assert.equal(run.node("git-config").status, 0, `${label}: git-config judges the edits against the list saved before the first standards review`);
			assert.equal(run.node("recheck", env).status, 0, `${label}: the recheck runs on the committed version`);
			assert.equal(run.node("approve-epic").status, 0, `${label}: approve-epic approves`);
			assertApprovedLabels(run, expected);
			assert.equal(remoteHead(run), expected, `${label}: the Epic branch on the bare remote stands at the approved commit`);
			assert.equal(run.node("record-verdict").status, 0);
			assert.match(run.comments()[0], /Epic is approved at/, `${label}: the verdict approves`);
			assert.doesNotMatch(run.comments()[0], /left uncommitted changes/, `${label}: no comment blames the standards review`);
		} finally {
			run.remove();
		}
	}
});

/** The nodes run through a passing recheck with no standards fix. */
const passRecheckUnfixed = (run: Run): void => {
	assert.equal(run.node("bead").status, 0);
	assert.equal(run.node("epic-target").status, 0);
	assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
	assert.equal(run.node("git-config").status, 0);
	assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
};

/** The nodes run through a passing recheck of a standards fix. */
const passRecheckWithFix = (run: Run): void => {
	runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
};

const removeNote = (_run: Run, notePath: string): void => {
	rmSync(notePath);
};

const nameJoinedCommit = (run: Run, notePath: string): void => {
	writeFileSync(notePath, readFileSync(join(run.artifacts, "epic-joined-commit"), "utf8"));
};

void test("approve-epic refuses when the recheck's passed-commit note is missing or names another commit", () => {
	const cases: Array<{ label: string; makeVersion: (run: Run) => void; tamper: (run: Run, notePath: string) => void }> = [
		{ label: "a fix commit and a missing note", makeVersion: passRecheckWithFix, tamper: removeNote },
		{ label: "a fix commit and a note naming the joined commit", makeVersion: passRecheckWithFix, tamper: nameJoinedCommit },
		{ label: "no fix and a missing note", makeVersion: passRecheckUnfixed, tamper: removeNote },
	];

	for (const current of cases) {
		const run = makeRun();

		try {
			addEpicManagerWorktree(run);
			const reviewed = run.head();
			current.makeVersion(run);

			const notePath = join(run.artifacts, "recheck-passed-commit");
			assert.equal(readFileSync(notePath, "utf8").trim(), git(run.repo, ["rev-parse", "HEAD"]).trim(), `${current.label}: the recheck saved the commit it stood on`);
			current.tamper(run, notePath);

			const refused = run.node("approve-epic");
			assert.notEqual(refused.status, 0, `${current.label}: approve-epic refuses`);
			assert.match(refused.stderr, /has not passed on/, `${current.label}: the refusal says the check has not passed in this Run`);
			assertNothingApproved(run, reviewed, current.label);

			assert.equal(run.node("record-verdict").status, 0, `${current.label}: record-verdict runs`);
			assert.match(run.comments()[0], /has not passed on/, `${current.label}: the verdict carries the refusal`);
		} finally {
			run.remove();
		}
	}
});

void test("a fixed version's approval comment holds the fix commit's short id, whole message and changed files, and a resume adds no second comment", () => {
	const run = makeRun();

	try {
		addEpicManagerWorktree(run);
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		const fix = commitStandardsFix(run, "standards-fix.txt", "a standards fix\n", "standards review fixes for fac-9\n\nREADME now says two labels, not one.");
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		const short = git(run.repo, ["rev-parse", "--short", fix]).trim();
		assert.ok(run.comments()[0].includes(`- ${short}: standards review fixes for fac-9\n\nREADME now says two labels, not one.\n  Changed files: standards-fix.txt`), "the comment holds the fix commit's short id, whole message and changed files");

		assert.equal(run.node("record-verdict").status, 0, "a resumed record-verdict runs");
		assert.equal(run.comments().length, 1, "the resumed record-verdict adds no second comment");
	} finally {
		run.remove();
	}
});

void test("a standards review that committed fixes and withheld leaves the Epic branch unmoved, names the fix commit and the command that brings it onto the Epic branch, and that command works in the Epic Manager's worktree", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		const fix = commitStandardsFix(run);
		assert.equal(run.node("git-config").status, 0);

		assert.equal(run.node("standards-withheld", {}, { "$standards.output.feedback": "The standards review withheld approval." }).status, 0);
		assert.equal(run.comments().length, 1, "the withheld ending leaves one comment on the Epic");
		const comment = run.comments()[0];
		assert.match(comment, new RegExp(fix), "the comment names the fix commit");
		assert.equal(remoteHead(run), reviewed, "the Epic branch on the bare remote did not move");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");

		const command = keptFixCommand(comment);
		const ran = spawnSync("bash", ["-c", command], { cwd: managerWorktree, encoding: "utf8" });
		assert.equal(ran.status, 0, `${command} -> ${ran.stdout} ${ran.stderr}`);
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "running the named command brings the fix commit onto the Epic branch in the Epic Manager's worktree");
	} finally {
		run.remove();
	}
});

void test("a failed recheck after fixes leaves the Epic branch unmoved, names the fix commit and the command that brings it onto the Epic branch, and that command works in the Epic Manager's worktree", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		const fix = commitStandardsFix(run);
		assert.equal(run.node("git-config").status, 0);
		const failed = run.node("recheck", { FACTORY_CHECK: "false" });
		assert.notEqual(failed.status, 0, "the failed recheck still fails its node");

		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the failed-recheck ending leaves one verdict comment");
		const comment = run.comments()[0];
		assert.match(comment, /Check: FAILED/, "the comment names the failed check");
		assert.match(comment, new RegExp(fix), "the comment names the fix commit");
		assert.equal(remoteHead(run), reviewed, "the Epic branch on the bare remote did not move");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		const command = keptFixCommand(comment);
		const ran = spawnSync("bash", ["-c", command], { cwd: managerWorktree, encoding: "utf8" });
		assert.equal(ran.status, 0, `${command} -> ${ran.stdout} ${ran.stderr}`);
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "running the named command brings the fix commit onto the Epic branch in the Epic Manager's worktree");
	} finally {
		run.remove();
	}
});

void test("a resumed Run whose push stood but whose labels did not completes the approval at the fix commit", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
		const fix = git(run.repo, ["rev-parse", "HEAD"]).trim();

		const firstPass = run.node("approve-epic", { BD_FAIL_ON_SECOND_LABEL: "1" });
		assert.notEqual(firstPass.status, 0, "the first pass fails where its second label cannot be written");
		assert.equal(remoteHead(run), fix, "the push stood before the labelling failed");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree took the fix commit");
		assert.ok(run.labels().includes(`epic-review-approved:${fix}`), "the first label stands");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved-on:")), false, "the second label does not stand yet");

		const resumed = run.node("approve-epic");
		assert.equal(resumed.status, 0, resumed.stderr);
		assert.ok(run.labels().includes(`epic-review-approved:${fix}`), "the approval still names the fix commit");
		assert.ok(run.labels().includes(`epic-review-approved-on:main:${fix}`), "the resumed approval completes at the fix commit");
		assert.equal(readFileSync(join(run.artifacts, "approved"), "utf8"), `${fix}\n`, "the approved note names the fix commit");
	} finally {
		run.remove();
	}
});

void test("a repo with no origin moves only its local Epic branch to the fix commit", () => {
	const run = makeRun(epicBranch, { noOrigin: true });

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const fix = runFixThroughRecheck(run, { FACTORY_CHECK: "true" });

		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(run.head(), fix, "the local Epic branch stands at the fix commit");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree stands at the fix commit");
		assert.ok(run.labels().includes(`epic-review-approved:${fix}`), "the approval label names the fix commit");
	} finally {
		run.remove();
	}
});

void test("a fix moves the Epic branch with no worktree holding it, on the remote and locally", () => {
	const run = makeRun();

	try {
		const fix = runFixThroughRecheck(run, { FACTORY_CHECK: "true" });

		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(remoteHead(run), fix, "the Epic branch on the bare remote stands at the fix commit");
		assert.equal(run.head(), fix, "the local Epic branch stands at the fix commit");
		assert.ok(run.labels().includes(`epic-review-approved:${fix}`), "the approval label names the fix commit");
	} finally {
		run.remove();
	}
});

void test("the final review's standards prompt lets it fix and commit", () => {
	const prompt = yamlBlock("standards", "prompt");

	assert.match(prompt, /fix findings yourself and commit/, "the standards prompt tells it to fix and commit in this Run");
	assert.match(prompt, /one commit whose message\s+names the Epic/, "the standards prompt keeps the one-commit convention, naming the Epic");
	assert.doesNotMatch(prompt, /fix\s+nothing|commit\s+nothing|read-only/, "the standards prompt carries no wording refusing fixes");
});

void test("the final review's spec prompt carries no paragraph of its own about document corrections, and its standards prompt receives the document findings and must correct each or withhold, as a build's does", () => {
	const specPrompt = yamlBlock("spec", "prompt");
	assert.doesNotMatch(specPrompt, /approve and list each finding that correcting words\s+in a document settles/, "the final review's spec prompt carries no paragraph of its own about document corrections");
	assert.doesNotMatch(specPrompt, /final review only/, "the final review's spec prompt names no rule of its own");

	const standardsPrompt = yamlBlock("standards", "prompt");
	assert.match(standardsPrompt, /\$document-findings\.output/, "the standards prompt receives the document findings");
	assert.doesNotMatch(standardsPrompt, /\$spec\.output\.feedback/, "the standards prompt does not receive the spec review's whole feedback");
	assert.match(standardsPrompt, /Correct every one, even in a\s+file the diff does not touch, and withhold approval if you cannot correct one/, "the standards prompt must correct each document finding, even outside the diff, or withhold");

	for (const build of ["factory-build", "factory-build-gated"]) {
		const file = join(root, "workflows", "factory", build, `${build}.yaml`);
		assert.doesNotMatch(yamlBlock("spec", "prompt", file), /correcting words in a document|final review only/, `${build}'s spec prompt did not change`);
		assert.doesNotMatch(yamlBlock("standards", "prompt", file), /\$spec\.output\.feedback|final review only/, `${build}'s standards prompt did not change`);
	}
});

void test("when epic-review-worktree-state fails, git-config fails with its exit code and leaves no temporary file behind", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		const helper = join(run.factoryBin, "epic-review-worktree-state");
		rmSync(helper);
		writeFileSync(helper, "#!/bin/sh\nexit 7\n", { mode: 0o755 });
		const tmpdir = join(run.dir, "tmpdir");
		mkdirSync(tmpdir, { recursive: true });

		const result = run.node("git-config", { TMPDIR: tmpdir });

		assert.equal(result.status, 7, "git-config fails with the failing helper's exit code");
		assert.deepEqual(readdirSync(tmpdir), [], "git-config leaves no temporary file behind");
	} finally {
		run.remove();
	}
});
const flatText = (file: string): string => readFileSync(file, "utf8").replaceAll(/\s+/g, " ");

void test("every document that describes the final review says its standards review fixes and commits, and none says it changes nothing", () => {
	const documents: Array<[string, string]> = [
		["the spec", join(root, "2026-10-16-factory-stack.md")],
		["the Workflow README", join(root, "workflows", "factory", "README.md")],
		["NODES.md", join(root, "workflows", "factory", "NODES.md")],
		["the Project Manager's instructions", join(root, "project-manager", "instructions.md")],
		["the Epic Owner's role", join(root, "project-manager", "eo.md")],
		["the Epic Manager's role", join(root, "project-manager", "em.md")],
		["map/paths.txt", join(root, "map", "paths.txt")],
		["the Workflow itself", join(root, "workflows", "factory", "factory-epic-review", "factory-epic-review.yaml")],
	];

	for (const [name, file] of documents) {
		assert.match(flatText(file), /standards review[^.]{0,300}fix/, `${name} says the final review's standards review fixes`);
	}

	// GLOSSARY.md does not describe the final review, but may not contradict it.
	const mustNotContradict: Array<[string, string]> = [...documents, ["GLOSSARY.md", join(root, "GLOSSARY.md")]];

	for (const [name, file] of mustNotContradict) {
		const text = flatText(file);
		assert.doesNotMatch(text, /standards (node|review)\s+(changing|changes)\s+nothing/, `${name} carries no sentence saying the final review's standards review changes nothing`);
		assert.doesNotMatch(text, /fix\s+nothing and commit\s+nothing/, `${name} carries no sentence refusing standards fixes`);
	}
});

void test("a resumed recheck checks out the fix commit again, so a fix whose check fails is checked on its own tree and is never approved or pushed while it fails", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		const env = flaggedCheck(run.dir);
		const { CHECK_LOG: log, CHECK_FAIL: failFlag } = env;

		assert.equal(run.node("checks", env).status, 0);
		const fix = commitStandardsFix(run);
		assert.equal(run.node("git-config").status, 0);
		writeFileSync(failFlag, "fail\n");
		assert.notEqual(run.node("recheck", env).status, 0, "the recheck fails the node while the check fails on the fix");
		// The restore the Run does before a resume puts this worktree back on its starting branch,
		// standing on neither the joined commit nor the fix.
		assert.equal(run.node("restore-worktree").status, 0);
		assert.notEqual(git(run.repo, ["rev-parse", "HEAD"]).trim(), fix, "the restored worktree no longer stands on the fix commit");

		assert.notEqual(run.node("recheck", env).status, 0, "the resumed recheck fails again while the check fails");
		const seen = readFileSync(log, "utf8").trim().split("\n");
		assert.equal(seen.at(-1), fix, "the resumed recheck ran its check on the fix commit, not on the restored worktree's HEAD");

		const refusedApproval = run.node("approve-epic");
		assert.notEqual(refusedApproval.status, 0, "approve-epic refuses a fix no check has passed on in this Run");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed while the fix's check fails");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled while the fix's check fails");

		rmSync(failFlag);
		assert.equal(run.node("recheck", env).status, 0, "the recheck passes once the check passes on the fix");
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(remoteHead(run), fix, "the passing recheck's fix commit is pushed");
		assert.ok(run.labels().includes(`epic-review-approved:${fix}`), "the approval labels name the fix commit");
	} finally {
		run.remove();
	}
});

void test("recheck and approve-epic clear a refused reason an earlier pass left behind", () => {
	const run = makeRun();

	try {
		runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
		writeFileSync(join(run.artifacts, "refused"), "an old refusal from an earlier pass\n");
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(existsSync(join(run.artifacts, "refused")), false, "the recheck cleared the old refused reason when it started");

		writeFileSync(join(run.artifacts, "refused"), "an old refusal from an earlier pass\n");
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(existsSync(join(run.artifacts, "refused")), false, "approve-epic cleared the old refused reason when it started");
	} finally {
		run.remove();
	}
});

/** The outcome the modelled execute callback reports for one node in one pass. */
type NodeOutcome = "success" | "failure" | "stopped";

/** A modelled shell node's outcome, read from the status Archon would see. */
const nodeOutcomeOf = (result: { status: number | null }): NodeOutcome => result.status === 0 ? "success" : "failure";

/**
 * One pass over the modelled nodes of factory-epic-review, in the layers the
 * Workflow file's depends_on edges give, the way Archon runs a fresh or resumed
 * pass: a node completed in an earlier pass is skipped as prior success unless it
 * is always_run, always_run nodes run on every pass, a default-trigger node runs
 * only when every modelled dependency succeeded, an all_done node runs when every
 * modelled dependency is terminal, and a node reported stopped ends the pass at
 * once with no later node run. Dependencies outside the modelled set (the withheld
 * nodes record-verdict and restore-worktree also name) count terminal here; this
 * harness models the chain from the reviews to the verdict comment, and the landing
 * and finish nodes after it are covered at their own seams. `completed` is the
 * prior-success set and is updated in place; `execute` does one node's work for
 * this pass and reports its outcome.
 */
const runModelledPass = (
	completed: Set<string>,
	modelled: ReadonlySet<string>,
	nodes: Array<EpicReviewNode>,
	execute: (id: string) => NodeOutcome,
): { ran: Array<string>; stoppedAt?: string } => {
	const priorSuccess = new Set(completed);
	const inFileOrder = nodes.filter((node) => modelled.has(node.id));
	const byId = new Map(inFileOrder.map((node) => [node.id, node] as const));
	const layers = new Map<string, number>();

	const layerOf = (id: string): number => {
		const known = layers.get(id);

		if (known !== undefined) {return known;}

		const node = byId.get(id);
		assert.ok(node, `${id} is a modelled node`);
		const depLayers = node.dependsOn.filter((dep) => modelled.has(dep)).map((dep) => layerOf(dep));
		const layer = depLayers.length ? Math.max(...depLayers) + 1 : 0;
		layers.set(id, layer);

		return layer;
	};

	const ordered = inFileOrder
		.map((node, at) => ({ node, at }))
		.sort((a, b) => layerOf(a.node.id) - layerOf(b.node.id) || a.at - b.at)
		.map(({ node }) => node);

	const state = new Map<string, "success" | "failure" | "skipped">();
	const ran: Array<string> = [];
	let stoppedAt: string | undefined;

	for (const node of ordered) {
		const deps = node.dependsOn.filter((dep) => modelled.has(dep));

		if (priorSuccess.has(node.id) && !node.alwaysRun) {
			state.set(node.id, "success");
			continue;
		}

		const eligible = node.triggerRule === "all_done"
			? deps.every((dep) => state.has(dep))
			: node.triggerRule === "one_success"
				? deps.some((dep) => state.get(dep) === "success")
				: deps.every((dep) => state.get(dep) === "success");

		if (!eligible) {
			state.set(node.id, "skipped");
			continue;
		}

		ran.push(node.id);
		const outcome = execute(node.id);

		if (outcome === "stopped") {
			stoppedAt = node.id;
			break;
		}

		if (outcome === "success") {
			completed.add(node.id);
			state.set(node.id, "success");
		} else {
			completed.delete(node.id);
			state.set(node.id, "failure");
		}
	}

	return stoppedAt === undefined ? { ran } : { ran, stoppedAt };
};

// One resumed Run per test, split by the node it stopped at, the way it stopped and whether a fix
// stood: every case of the one long test this replaces runs here with the assertions it carried
// (fac-as77.47.4).
const resumedCases: Array<{ stopAt: "spec" | "standards" | "git-config" | "recheck" | "approve-epic"; way: "fails" | "stops"; fixBefore: boolean }> = [
	{ stopAt: "spec", way: "fails", fixBefore: false },
	{ stopAt: "spec", way: "stops", fixBefore: false },
	{ stopAt: "standards", way: "fails", fixBefore: true },
	{ stopAt: "standards", way: "fails", fixBefore: false },
	{ stopAt: "standards", way: "stops", fixBefore: true },
	{ stopAt: "standards", way: "stops", fixBefore: false },
	{ stopAt: "git-config", way: "fails", fixBefore: true },
	{ stopAt: "git-config", way: "fails", fixBefore: false },
	{ stopAt: "git-config", way: "stops", fixBefore: true },
	{ stopAt: "git-config", way: "stops", fixBefore: false },
	{ stopAt: "recheck", way: "fails", fixBefore: true },
	{ stopAt: "recheck", way: "fails", fixBefore: false },
	{ stopAt: "recheck", way: "stops", fixBefore: true },
	{ stopAt: "recheck", way: "stops", fixBefore: false },
	{ stopAt: "approve-epic", way: "fails", fixBefore: true },
	{ stopAt: "approve-epic", way: "fails", fixBefore: false },
	{ stopAt: "approve-epic", way: "stops", fixBefore: true },
	{ stopAt: "approve-epic", way: "stops", fixBefore: false },
];

/** One resumed case: a first pass stopping at one node, then resumed passes to the approval or refusal. */
const runResumedCase = (current: (typeof resumedCases)[number]): void => {
	const nodes = epicReviewNodes();
	const run = makeRun();
	const label = `${current.stopAt} ${current.way} ${current.fixBefore ? "with a fix" : "without a fix"}`;

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const flagged = flaggedCheck(run.dir);
		const { CHECK_LOG: log, CHECK_FAIL: failFlag } = flagged;
		const guardBeforePath = join(run.artifacts, "git-config.before");

		const checksEnv = current.stopAt === "recheck" ? flagged : { FACTORY_CHECK: "true" };

		// Spelled differently from the checks node's command on purpose: a recheck with no
		// fix would otherwise skip on the recorded pass and never see the fail flag.
		const recheckEnv = current.stopAt === "recheck"
			? { ...flagged, FACTORY_CHECK: flagged.FACTORY_CHECK.replace("test ! -f", "! test -f") }
			: { FACTORY_CHECK: "true" };

		const assertApprovedAt = (expected: string, contained: Array<string>): void => {
			assert.ok(run.labels().includes(`epic-review-approved:${expected}`), `${label}: the labels name the approved commit`);
			assert.ok(run.labels().includes(`epic-review-approved-on:main:${expected}`), `${label}: the base label names the approved commit`);
			assert.equal(readFileSync(join(run.artifacts, "approved"), "utf8").trim(), expected, `${label}: the approved note names the approved commit`);

			for (const ancestor of contained) {
				assert.equal(isAncestor(run.repo, ancestor, expected), true, `${label}: the approved commit contains ${ancestor}`);
			}
		};

		// What one pass's execute callback does for each modelled node. Shell
		// nodes run for real; the reviews are agents, so a review ending is the
		// commit it made before it ended (each review approves here, unless the
		// case stops it in the first pass), and code-map is a synthetic success
		// this harness never builds. Faults injected for the first pass only
		// (the git-config guard record gone, approve-epic's second label
		// failing) are cleared for the resumed passes, the way a resumed Run in
		// a healthy environment would find them; the recheck's fail flag is a
		// failing project check, so it stays until the case below clears it
		// between resumed passes.
		let joined = "";
		let fixBefore = "";
		let resumedFix = "";
		let guardBeforeSaved = "";
		let phase: "first" | "resume" = "first";

		const execute = (id: string): NodeOutcome => {
			switch (id) {
				case "bead": {
					return nodeOutcomeOf(run.node("bead"));
				}

				case "epic-target": {
					const outcome = nodeOutcomeOf(run.node("epic-target"));

					if (outcome === "success") {joined = readFileSync(join(run.artifacts, "epic-joined-commit"), "utf8").trim();}

					return outcome;
				}

				case "stand-on-joined": {
					return nodeOutcomeOf(run.node("stand-on-joined"));
				}

				case "save-worktree-before-standards": {
					return nodeOutcomeOf(run.node("save-worktree-before-standards"));
				}

				case "checks": {
					return nodeOutcomeOf(run.node("checks", checksEnv));
				}

				case "code-map": {
					return "success";
				}

				case "spec": {
					return phase === "first" && current.stopAt === "spec"
						? current.way === "fails" ? "failure" : "stopped"
						: "success";
				}

				case "standards": {
					if (phase === "resume") {
						resumedFix = commitStandardsFix(run, "standards-fix-resumed.txt", "more fixes after the resume\n", "standards review fixes for fac-9\n\nThe resumed fixes move the example.");

						return "success";
					}

					if (current.fixBefore) {fixBefore = commitStandardsFix(run, "standards-fix.txt", "a standards fix\n", "standards review fixes for fac-9\n\nThe first fixes rename the heading.");}

					return current.stopAt === "standards"
						? current.way === "fails" ? "failure" : "stopped"
						: "success";
				}

				case "git-config": {
					if (phase === "first" && current.stopAt === "git-config") {
						if (current.way === "stops") {return "stopped";}

						guardBeforeSaved = readFileSync(guardBeforePath, "utf8");
						rmSync(guardBeforePath);

						return nodeOutcomeOf(run.node("git-config"));
					}

					if (guardBeforeSaved && !existsSync(guardBeforePath)) {writeFileSync(guardBeforePath, guardBeforeSaved);}

					return nodeOutcomeOf(run.node("git-config"));
				}

				case "recheck": {
					if (phase === "first" && current.stopAt === "recheck") {
						writeFileSync(failFlag, "fail\n");

						if (current.way === "stops") {return "stopped";}
					}

					return nodeOutcomeOf(run.node("recheck", recheckEnv));
				}

				case "approve-epic": {
					if (phase === "first" && current.stopAt === "approve-epic") {
						if (current.way === "stops") {return "stopped";}

						return nodeOutcomeOf(run.node("approve-epic", { BD_FAIL_ON_SECOND_LABEL: "1" }));
					}

					return nodeOutcomeOf(run.node("approve-epic"));
				}

				case "restore-worktree":
				case "record-verdict": {
					return nodeOutcomeOf(run.node(id));
				}

				default: {
					throw new Error(`${label}: unmodelled node ${id} reached the modelled pass`);
				}
			}
		};

		// The first pass ends at the case's node, the way the case says: the
		// node fails (and the all_done restore and verdict nodes run after it,
		// as Archon runs them), or the Run stops dead there with no later node
		// run. The completed set this leaves is what the resumed passes below
		// start from, so the helper, not this test, decides what a resume runs.
		const completed = new Set<string>();
		const first = runModelledPass(completed, modelledNodes, nodes, execute);
		assert.equal(first.stoppedAt, current.way === "stops" ? current.stopAt : undefined, `${label}: the first pass ends at ${current.stopAt}`);

		if (current.way === "fails") {
			assert.ok(first.ran.includes("restore-worktree") && first.ran.includes("record-verdict"), `${label}: restore-worktree and record-verdict run after the failed node`);
		} else {
			assert.equal(first.ran.includes("restore-worktree"), false, `${label}: no later node runs after the Run stops dead`);
			assert.equal(first.ran.includes("record-verdict"), false, `${label}: no later node runs after the Run stops dead`);
		}

		const expectedFirstComments = current.way === "stops" || current.stopAt === "spec" || (current.stopAt === "standards" && !current.fixBefore) ? 0 : 1;
		assert.equal(run.comments().length, expectedFirstComments, `${label}: the first pass leaves the comments its ending earns`);

		// The first pass's comment, when it fails and leaves one, ends with the
		// full conclusion its ending earns — checked against where the remote
		// branch, the Epic Manager's worktree and the labels really stand after
		// the pass, so a conclusion the state contradicts fails beside it.

		const assertConclusion = (comment: string, expected: string, what: string): void => {
			assert.ok(comment.endsWith(expected), `${label}: ${what}:\n--- comment ---\n${comment}\n--- expected conclusion ---\n${expected}`);
		};

		const pushedFix = current.stopAt === "approve-epic" && current.way === "fails" && fixBefore ? fixBefore : "";
		assert.equal(remoteHead(run), pushedFix || reviewed, `${label}: after the first pass the remote Epic branch stands where the ending leaves it`);
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), pushedFix || reviewed, `${label}: after the first pass the Epic Manager's worktree stands where the ending leaves it`);
		assert.equal(run.labels().some((entry) => entry.startsWith("epic-review-approved-on:")), false, `${label}: after the first pass no base approval label stands`);

		if (current.stopAt === "approve-epic" && current.way === "fails") {
			assert.ok(run.labels().includes(`epic-review-approved:${fixBefore || reviewed}`), `${label}: the first pass's approval label stands naming the pushed or reviewed head`);
		} else {
			assert.equal(run.labels().some((entry) => entry.startsWith("epic-review-approved")), false, `${label}: after the first pass no approval label stands`);
		}

		if (current.way === "fails") {
			const firstComment = run.comments().at(-1) ?? "";

			if (current.stopAt === "standards" && fixBefore) {
				assertConclusion(firstComment, `The standards review did not finish, so the Epic is not approved at this head against this base and nothing was pushed, labelled or landed.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the first pass comments the unfinished standards review naming its fix");
			} else if (current.stopAt === "git-config") {
				assertConclusion(firstComment, `Both reviews approved the joined tree, but the git-config node failed, so the check after the reviews never ran and the Epic is not approved at this head against this base and nothing was landed.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the first pass comments the failed git-config node");
			} else if (current.stopAt === "recheck") {
				assertConclusion(firstComment, `Both reviews approved the joined tree, but the check after the reviews failed, so the Epic is not approved at this head against this base and nothing was landed. The whole output of the check after the reviews is saved at ${join(run.artifacts, "recheck-output")}.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the first pass comments the failed recheck");
			} else if (current.stopAt === "approve-epic" && fixBefore) {
				assertConclusion(firstComment, `Both reviews approved the joined tree, and fix commit ${fixBefore} passed the check after the reviews and is on Epic branch ${epicBranch}, but the approval was not fully recorded, so the Epic is not approved at fix commit ${fixBefore} against this base and nothing was landed; resuming this Run completes the approval: run 'archon workflow resume run-123 --detach'.`, "the first pass comments the push that stood while labelling failed");
				assert.doesNotMatch(firstComment, /Epic branch moved/, `${label}: the comment does not call this Run's own push a moved branch`);
			} else if (current.stopAt === "approve-epic") {
				assertConclusion(firstComment, "Both reviews approved the joined tree and the check after the reviews passed, but the approval was not fully recorded, so the Epic is not approved at this head against this base and nothing was landed.", "the first pass comments the approval labelling failed");
			}
		}

		phase = "resume";
		const resumed = runModelledPass(completed, modelledNodes, nodes, execute);
		assert.ok(resumed.ran.includes("stand-on-joined"), `${label}: stand-on-joined reruns on the resume`);
		assert.ok(resumed.ran.includes("record-verdict"), `${label}: record-verdict reruns on the resume`);
		assert.equal(resumed.ran.includes("checks"), false, `${label}: the completed checks node is skipped as prior success on the resume`);

		if (current.stopAt === "git-config") {
			assert.ok(resumed.ran.indexOf("stand-on-joined") < resumed.ran.indexOf("git-config"), `${label}: stand-on-joined finishes before the resumed git-config runs`);
		}

		if (current.stopAt === "recheck") {
			// This resumed pass still fails its recheck: nothing is pushed or
			// labelled, and record-verdict's comment for this pass names any
			// fix. A first pass that failed the same way already wrote that
			// comment, so this pass adds no second copy; a stopped first pass
			// wrote none, so this pass adds the first.
			assert.equal(remoteHead(run), reviewed, `${label}: nothing was pushed while the check fails`);
			assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, `${label}: the Epic Manager's worktree did not move while the check fails`);
			assert.equal(run.labels().some((entry) => entry.startsWith("epic-review-approved")), false, `${label}: nothing was labelled while the check fails`);
			assert.equal(run.comments().length, expectedFirstComments + (current.way === "fails" ? 0 : 1), `${label}: the resumed record-verdict reports this pass's failed recheck ending once`);
			assertConclusion(run.comments().at(-1) ?? "", `Both reviews approved the joined tree, but the check after the reviews failed, so the Epic is not approved at this head against this base and nothing was landed. The whole output of the check after the reviews is saved at ${join(run.artifacts, "recheck-output")}.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the resumed pass comments the failed recheck");

			assert.equal(readFileSync(log, "utf8").trim().split("\n").at(-1), fixBefore || joined, `${label}: the resumed recheck ran on the saved commit, not the restored HEAD`);

			rmSync(failFlag);
			const commentsBeforeFinalPass = run.comments().length;
			const finalPass = runModelledPass(completed, modelledNodes, nodes, execute);
			assert.ok(finalPass.ran.includes("recheck") && finalPass.ran.includes("approve-epic"), `${label}: the next resume reruns the recheck and the approval`);
			assert.equal(run.comments().length, commentsBeforeFinalPass + 1, `${label}: the approval ending adds its comment`);
		} else {
			assert.equal(run.comments().length, expectedFirstComments + 1, `${label}: the resumed pass adds the approval comment`);
		}

		const expectedApproved = resumedFix || fixBefore || reviewed;
		assertApprovedAt(expectedApproved, expectedApproved === reviewed ? [reviewed] : [joined, ...(fixBefore ? [fixBefore] : []), ...(resumedFix ? [resumedFix] : [])]);

		if (expectedApproved === reviewed) {
			assert.equal(isAncestor(run.repo, reviewed, joined), true, `${label}: the joined commit was built on the approved head`);
		} else {
			assert.equal(remoteHead(run), expectedApproved, `${label}: the approved commit was pushed to the Epic branch`);
			assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), expectedApproved, `${label}: the Epic Manager's worktree took the approved commit`);
		}

		const verdict = run.comments().at(-1) ?? "";

		const fixDetail = [
			...(fixBefore ? [{ commit: fixBefore, file: "standards-fix.txt", message: "standards review fixes for fac-9\n\nThe first fixes rename the heading." }] : []),
			...(resumedFix ? [{ commit: resumedFix, file: "standards-fix-resumed.txt", message: "standards review fixes for fac-9\n\nThe resumed fixes move the example." }] : []),
		].map((part) => `- ${git(run.repo, ["rev-parse", "--short", part.commit]).trim()}: ${part.message}\n  Changed files: ${part.file}`).join("\n");

		assertConclusion(verdict, expectedApproved === reviewed ? "Both reviews approved the joined tree and the check passed, so the Epic is approved at this head against this base." : `Both reviews approved the joined tree and the check passed, so the Epic is approved at fix commit ${expectedApproved} against this base; the reviewed head was ${reviewed}. The standards review's fixes were:\n${fixDetail}`, "the last comment reports the approval, naming each fix commit's whole message and changed files");

		if (fixBefore && resumedFix) {
			assert.ok(verdict.indexOf("The first fixes rename the heading.") < verdict.indexOf("The resumed fixes move the example."), `${label}: the approval verdict names the fixes oldest first, every commit's body included`);
		}

		assert.ok(verdict.includes(expectedApproved), `${label}: the last comment names the approved commit`);
		assert.ok(verdict.includes(reviewed), `${label}: the last comment names the reviewed head`);
	} finally {
		run.remove();
	}
};

for (const current of resumedCases) {
	void test(`a resumed Run stopping at ${current.stopAt} (${current.way}${current.fixBefore ? ", with a fix" : ", without a fix"}) ends approved on a commit containing the joined commit and every fix, or refused naming any fix`, () => {
		runResumedCase(current);
	});
}

void test("approve-epic refuses a saved fix commit that does not descend from the joined commit, even when a check passed on its tree", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		git(run.repo, ["checkout", "-q", reviewed]);
		const divergentFix = commitStandardsFix(run);
		writeFileSync(join(run.artifacts, "fix-commit"), `${divergentFix}\n`);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0, "the recheck passes on the divergent fix's own tree");

		const refused = run.node("approve-epic");
		assert.notEqual(refused.status, 0, "approve-epic refuses a fix built without the base the joined commit brings in");
		assert.match(refused.stderr, /does not descend from the joined commit/, "the refusal says so in one plain sentence");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");
	} finally {
		run.remove();
	}
});

void test("stand-on-joined stops with one plain sentence when the saved fix commit cannot be checked out", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		writeFileSync(join(run.artifacts, "fix-commit"), "0123456789012345678901234567890123456789\n");
		git(run.repo, ["checkout", "-q", "main"]);

		const refused = run.node("stand-on-joined");
		assert.notEqual(refused.status, 0, "stand-on-joined fails when it cannot stand the worktree");
		assert.match(refused.stderr, /could not stand on the joined commit or a commit built on it/, "the refusal is one plain sentence");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");
	} finally {
		run.remove();
	}
});

void test("git-config clears a standards-left-changes note an earlier pass left when it works the note out afresh", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		commitStandardsFix(run);
		const leftover = join(run.repo, "leftover.txt");
		writeFileSync(leftover, "a fix nobody committed\n");
		assert.equal(run.node("git-config").status, 0);
		assert.equal(existsSync(join(run.artifacts, "standards-left-changes")), true, "the first pass notes the uncommitted leftovers");
		rmSync(leftover);

		assert.equal(run.node("git-config").status, 0, "git-config reruns and works the note out afresh");
		assert.equal(existsSync(join(run.artifacts, "standards-left-changes")), false, "the old note is cleared");
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0, "the recheck runs on the committed version, not on the stale note");
	} finally {
		run.remove();
	}
});

/** One factory-epic-review node as its YAML declares it. */
const declaredNode = (id: string): EpicReviewNode => {
	const node = epicReviewNodes().find((candidate) => candidate.id === id);
	assert.ok(node, `factory-epic-review has a ${id} node`);

	return node;
};

void test("stand-on-joined, restore-worktree and record-verdict rerun on every resumed pass", () => {
	const alwaysRun = ["stand-on-joined", "restore-worktree", "record-verdict"].map((id) => declaredNode(id).alwaysRun);

	assert.deepEqual(alwaysRun, [true, true, true]);
});

void test("the checks and both reviews wait for stand-on-joined", () => {
	for (const id of ["checks", "spec", "standards"]) {
		assert.ok(declaredNode(id).dependsOn.includes("stand-on-joined"), `${id} waits for stand-on-joined`);
	}
});

void test("the standards review waits for the worktree saved after the spec review, and a resumed Run keeps that saved list", () => {
	const saved = declaredNode("save-worktree-before-standards");

	assert.deepEqual(saved.dependsOn, ["spec"], "the worktree is saved after the spec review, whose own tests can leave files");
	assert.equal(saved.alwaysRun, false, "a resumed Run keeps the list saved before its first standards review, instead of saving the failed review's edits as already standing");
	assert.ok(declaredNode("standards").dependsOn.includes("save-worktree-before-standards"), "the standards review waits for the saved list");
	assert.match(yamlBlock("save-worktree-before-standards", "bash"), /epic-review-worktree-state/, "the saving node makes its list through the one helper");
	assert.match(yamlBlock("git-config", "bash"), /epic-review-worktree-state/, "git-config makes the same list through the same helper");
});

void test("standards-withheld waits for git-config and still runs when it fails", () => {
	const withheld = declaredNode("standards-withheld");

	assert.ok(withheld.dependsOn.includes("git-config"), "standards-withheld waits for the node that saves the fix commit");
	assert.equal(withheld.triggerRule, "one_success", "it still runs when git-config fails, the standards review having completed");
});

void test("git-config and restore-worktree save the fix commit through the one saver", () => {
	assert.match(yamlBlock("git-config", "bash"), /epic-review-save-fix/);
	assert.match(yamlBlock("restore-worktree", "bash"), /epic-review-save-fix/);
});

void test("a fix that renames a file with uncommitted edits in the Epic Manager's worktree is refused before anything is pushed", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		git(run.repo, ["mv", "epic.txt", "renamed.txt"]);
		git(run.repo, ["commit", "-qm", "standards review fixes for fac-9"]);
		const fix = git(run.repo, ["rev-parse", "HEAD"]).trim();
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		writeFileSync(join(managerWorktree, "epic.txt"), "the Epic Manager's own edit to the renamed file\n");

		const refused = run.node("approve-epic");
		assert.notEqual(refused.status, 0, "approve-epic refuses a fast-forward over the renamed file's uncommitted edits");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed before the refusal: the remote Epic branch still stands at the reviewed head");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /Epic Manager's worktree cannot take the fast-forward/, "the verdict names the worktree");
		assert.match(run.comments()[0], new RegExp(fix), "the verdict names the fix commit kept by the refused move");
		assert.ok(keptFixCommand(run.comments()[0]), "the verdict names the command that brings the fix commit onto the Epic branch");
	} finally {
		run.remove();
	}
});

void test("an Epic Manager's worktree with an unfinished merge sees nothing pushed, labelled or landed", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
		// The Epic Manager's worktree stands mid-merge: a merge of a side branch into the
		// Epic branch stopped on a conflict in epic.txt and was never concluded.
		git(managerWorktree, ["checkout", "-q", "-b", "side-merge"]);
		writeFileSync(join(managerWorktree, "epic.txt"), "the side branch's epic\n");
		git(managerWorktree, ["add", "epic.txt"]);
		git(managerWorktree, ["commit", "-qm", "side work"]);
		git(managerWorktree, ["checkout", "-q", epicBranch]);
		writeFileSync(join(managerWorktree, "epic.txt"), "the Epic branch's own epic\n");
		git(managerWorktree, ["add", "epic.txt"]);
		git(managerWorktree, ["commit", "-qm", "epic branch work"]);
		const merging = spawnSync("git", ["-C", managerWorktree, "merge", "side-merge"], { encoding: "utf8" });
		assert.notEqual(merging.status, 0, "the merge stops on its conflict");
		assert.equal(spawnSync("git", ["-C", managerWorktree, "rev-parse", "--verify", "-q", "MERGE_HEAD"]).status, 0, "the worktree holds an unfinished merge");

		const refused = run.node("approve-epic");
		assert.notEqual(refused.status, 0, "approve-epic refuses a worktree mid-merge");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed before the refusal");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /Epic Manager's worktree cannot take the fast-forward/, "the verdict names the worktree");
	} finally {
		run.remove();
	}
});

void test("a refused push puts the Epic Manager's worktree back at its earlier head with its uncommitted work intact", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const fix = runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
		writeFileSync(join(managerWorktree, "scratch.txt"), "work the fixes do not touch\n");
		// The bare remote refuses every push now, after its adoption of the Epic branch:
		// the fast-forward into the worktree succeeds, the push does not.
		writeFileSync(join(run.remote, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });

		const refused = run.node("approve-epic");
		assert.notEqual(refused.status, 0, "approve-epic refuses when the push is refused");
		assert.equal(remoteHead(run), reviewed, "the refused push left the remote Epic branch at the reviewed head");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree was put back at its earlier head");
		assert.equal(readFileSync(join(managerWorktree, "scratch.txt"), "utf8"), "work the fixes do not touch\n", "its uncommitted work survived the put-back");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], new RegExp(`put back to ${reviewed}`), "the verdict says where the worktree was put back to");
		assert.match(run.comments()[0], new RegExp(fix), "the verdict names the fix commit");
		assert.ok(keptFixCommand(run.comments()[0]), "the verdict names the command that brings the fix commit onto the Epic branch");
	} finally {
		run.remove();
	}
});

void test("a Run stopped between the worktree fast-forward and the push resumes onto the push at the fix commit", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const fix = runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
		// The stopped pass already fast-forwarded the worktree and stopped before its push:
		// the worktree stands at the fix commit while origin's Epic branch stands at the
		// reviewed head.
		git(managerWorktree, ["merge", "--ff-only", fix]);
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix);
		assert.notEqual(remoteHead(run), fix);

		assert.equal(run.node("approve-epic").status, 0, "the resumed approve-epic carries on to the push");
		assert.equal(remoteHead(run), fix, "the Epic branch on the bare remote stands at the fix commit");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree stands at the fix commit");
		assert.ok(run.labels().includes(`epic-review-approved:${fix}`), "the approval labels name the fix commit");
	} finally {
		run.remove();
	}
});

void test("fixes committed alongside uncommitted leftovers are named in the verdict with the command that brings them onto the Epic branch, and that command works", () => {
	const run = makeRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		const fix = commitStandardsFix(run);
		writeFileSync(join(run.repo, "leftover.txt"), "a fix nobody committed\n");
		assert.equal(run.node("git-config").status, 0);

		assert.notEqual(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0, "the recheck stops before running on the leftovers");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		const comment = run.comments()[0];
		assert.match(comment, /left uncommitted changes/, "the verdict names the uncommitted leftovers");
		assert.match(comment, new RegExp(fix), "the verdict names the fix commit committed alongside them");
		const command = keptFixCommand(comment);
		const ran = spawnSync("bash", ["-c", command], { cwd: managerWorktree, encoding: "utf8" });
		assert.equal(ran.status, 0, `${command} -> ${ran.stdout} ${ran.stderr}`);
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "running the named command brings the fix commit onto the Epic branch in the Epic Manager's worktree");
	} finally {
		run.remove();
	}
});

void test("standards-withheld still comments and names the fix commit when the git-config restore fails after saving it", () => {
	const run = makeRun();

	try {
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		const fix = commitStandardsFix(run);
		// The git-config node's restore fails with its recorded config gone, after the
		// node saved the fix commit: Archon's one_success trigger runs standards-withheld
		// next (the standards review completed), which this harness runs explicitly.
		rmSync(join(run.artifacts, "git-config.before"));
		assert.notEqual(run.node("git-config").status, 0, "the git-config node fails at its restore");

		assert.equal(run.node("standards-withheld", {}, { "$standards.output.feedback": "The standards review withheld approval." }).status, 0, "the withheld comment still lands");
		assert.equal(run.comments().length, 1, "the withheld ending leaves one comment on the Epic");
		assert.match(run.comments()[0], new RegExp(fix), "the comment names the fix commit the failed git-config saved");
		assert.ok(keptFixCommand(run.comments()[0]), "the comment names the command that brings the fix commit onto the Epic branch");
		assert.equal(remoteHead(run), reviewed, "the Epic branch on the bare remote did not move");
	} finally {
		run.remove();
	}
});

void test("a refused push with no worktree holding the Epic branch puts the local branch back at its earlier head", () => {
	const run = makeRun();

	try {
		const reviewed = run.head();
		const fix = runFixThroughRecheck(run, { FACTORY_CHECK: "true" });
		writeFileSync(join(run.remote, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });

		const refused = run.node("approve-epic");
		assert.notEqual(refused.status, 0, "approve-epic refuses when the push is refused");
		assert.equal(remoteHead(run), reviewed, "the refused push left the remote Epic branch at the reviewed head");
		assert.equal(run.head(), reviewed, "the local Epic branch was put back at its earlier head");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], new RegExp(`put back to ${reviewed}`), "the verdict says where the local branch was put back to");
		assert.match(run.comments()[0], new RegExp(fix), "the verdict names the fix commit");
	} finally {
		run.remove();
	}
});


void test("record-verdict comments that the standards review did not finish when it committed a fix and then failed, naming the fix commit and the command", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		const fix = commitStandardsFix(run);
		// The standards review fails after committing; restore-worktree saves its fix
		// before leaving the commit, and git-config never ran, so no
		// standards-finished note exists.
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(existsSync(join(run.artifacts, "standards-finished")), false, "no standards verdict was reached");
		assert.equal(readFileSync(join(run.artifacts, "fix-commit"), "utf8").trim(), fix, "restore-worktree saved the fix commit");

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the unfinished review leaves one comment on the Epic");
		assert.match(run.comments()[0], /standards review did not finish/, "the comment says the standards review did not finish");
		assert.match(run.comments()[0], /Standards review: did not finish\./, "the verdict prefix does not claim the standards review approved");
		assert.doesNotMatch(run.comments()[0], /Standards review: approved/, "the verdict prefix does not claim the standards review approved");
		assert.match(run.comments()[0], new RegExp(fix), "the comment names the fix commit");
		assert.equal(keptFixCommand(run.comments()[0]), `git merge --ff-only ${fix}`, "the comment names the command that brings the fix commit onto the Epic branch");
	} finally {
		run.remove();
	}
});

void test("record-verdict writes nothing when the standards review did not finish and left no fix commit", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("restore-worktree").status, 0);

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 0, "no verdict was reached and no fix exists to name, so nothing is commented");
	} finally {
		run.remove();
	}
});

void test("a resumed record-verdict adds no second copy of the same ending and reports an ending that differs", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		const fix = commitStandardsFix(run);
		assert.equal(run.node("git-config").status, 0);
		assert.notEqual(run.node("recheck", { FACTORY_CHECK: "false" }).status, 0, "the recheck fails on the fixed version");
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the failed recheck leaves one comment");
		assert.match(run.comments()[0], /check after the reviews failed/, "the comment names the failed recheck");
		assert.match(run.comments()[0], new RegExp(fix), "the comment names the fix commit");

		// A resumed pass that ends the same way reruns this node (always_run) but
		// writes no second copy of the comment it already wrote in this Run.
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the same ending adds no second copy");

		// A resumed pass that ends differently is reported: the recheck now passes
		// on the fix commit and the approval completes.
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 2, "the different ending is reported in a second comment");
		assert.match(run.comments()[1], /the Epic is approved at fix commit/, "the second comment reports the approval at the fix commit");
		assert.match(run.comments()[1], new RegExp(fix), "the second comment names the fix commit approved");
	} finally {
		run.remove();
	}
});

void test("record-verdict stands down once an approval comment stands, even after the landing deleted the Epic branch on origin", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the approval leaves one comment");
		assert.match(run.comments()[0], /the Epic is approved/, "the comment says the Epic is approved");

		git(run.remote, ["update-ref", "-d", `refs/heads/${epicBranch}`]);
		git(run.repo, ["branch", "-D", epicBranch]);

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the resumed node adds no second comment after the Epic branch is gone");
	} finally {
		run.remove();
	}
});

void test("git-config refuses when the worktree stands on neither the joined commit nor a commit built on it", () => {
	const run = makeRun();

	try {
		const reviewed = run.head();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		git(run.repo, ["checkout", "-q", reviewed]);

		const refused = run.node("git-config");

		assert.notEqual(refused.status, 0, "git-config refuses a worktree off the joined commit");
		assert.match(refused.stderr, /does not stand on the joined commit or a commit built on it/, "the refusal is one plain sentence");
		assert.match(readFileSync(join(run.artifacts, "refused"), "utf8"), /does not stand on the joined commit/, "the refusal is saved for the verdict");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");
	} finally {
		run.remove();
	}
});

/**
 * record-verdict's ending for every combination of the check after the reviews, a saved
 * fix commit and where the Epic branch stands (fac-as77.43.1, sixth pass): with no
 * `approved` note and no refusal, the comment must match where the branches and labels
 * really stand — it never says the check passed when it did not, never says a fix is on
 * the Epic branch when origin lacks it, never tells the reader to bring over a fix origin
 * already has, and names `recheck-output` whenever the check failed or was stopped, the
 * moved ending excepted because its prefix already names the check result. The seam is
 * the real record-verdict node run against real branch positions, with the artifacts it
 * reads set to the states the earlier nodes save, and the comment, labels and branch
 * heads read back through git and the stand-in `bd`.
 */
void test("record-verdict's comment matches where the Epic branch, the check result and any saved fix commit really stand, for every combination of them", () => {
	type CheckAfterReviews = "PASSED" | "FAILED" | "STOPPED" | "never ran";

	type BranchPosition = "at the reviewed head" | "at the fix commit on the Epic branch" | "at the fix commit locally only" | "at another head";

	const runCase = (options: { noOrigin: boolean; check: CheckAfterReviews; hasFix: boolean; position: BranchPosition }): void => {
		const label = `${options.noOrigin ? "no origin: " : ""}check ${options.check}, ${options.hasFix ? "a saved fix commit" : "no saved fix commit"}, Epic branch ${options.position}`;
		const run = makeRun(epicBranch, { noOrigin: options.noOrigin });

		try {
			const bead = run.node("bead");
			assert.equal(bead.status, 0, `${label}: the bead node saves this Run's starting branch: ${bead.stderr}`);
			const target = run.node("epic-target");
			assert.equal(target.status, 0, `${label}: epic-target saves the reviewed head and joins the trees: ${target.stderr}`);
			const reviewed = run.head();
			const baseCommit = readFileSync(join(run.artifacts, "epic-base-commit"), "utf8").trim();
			const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();

			let fix = "";

			if (options.hasFix) {
				fix = commitStandardsFix(run);
				writeFileSync(join(run.artifacts, "fix-commit"), `${fix}\n`);
			}

			writeFileSync(join(run.artifacts, "standards-finished"), "the standards review finished\n");

			if (options.check === "never ran") {
				writeFileSync(join(run.artifacts, "check-result"), "PASSED\n");
			} else {
				writeFileSync(join(run.artifacts, "check-result"), `${options.check}\n`);
				writeFileSync(join(run.artifacts, "recheck-result"), `${options.check}\n`);

				if (options.check !== "PASSED") {
					writeFileSync(join(run.artifacts, "recheck-output"), "the output of the check after the reviews\n");
				}
			}

			let other = "";

			if (options.position === "at the fix commit on the Epic branch") {
				git(run.repo, ["update-ref", `refs/heads/${epicBranch}`, fix]);

				if (!options.noOrigin) {
					git(run.repo, ["push", "-q", "origin", `${fix}:refs/heads/${epicBranch}`]);
				}
			} else if (options.position === "at the fix commit locally only") {
				git(run.repo, ["update-ref", `refs/heads/${epicBranch}`, fix]);
			} else if (options.position === "at another head") {
				commitOnBranch(run.repo, epicBranch, "other-head.txt", "another head\n");
				other = run.head();

				if (!options.noOrigin) {
					git(run.repo, ["push", "-q", "origin", epicBranch]);
				}
			}

			const expectedLocal = options.position === "at the reviewed head" ? reviewed : options.position === "at another head" ? other : fix;
			const expectedRemote = options.noOrigin ? undefined : options.position === "at the fix commit on the Epic branch" ? fix : options.position === "at another head" ? other : reviewed;
			assert.equal(run.head(), expectedLocal, `${label}: the setup leaves the local Epic branch where the case puts it`);

			if (expectedRemote !== undefined) {
				assert.equal(remoteHead(run), expectedRemote, `${label}: the setup leaves origin's Epic branch where the case puts it`);
			}

			const result = run.node("record-verdict");
			assert.equal(result.status, 0, `${label}: record-verdict runs: ${result.stderr}`);
			assert.equal(run.comments().length, 1, `${label}: record-verdict leaves one comment`);
			const comment = run.comments()[0];

			const prefixCheck = options.check === "never ran" ? "PASSED" : options.check;
			const expectedPrefix = `Epic review verdict in Run run-123 (factory-epic-review): base branch main at ${baseCommit}, Epic branch ${epicBranch} head ${reviewed}, joined tree ${joinedTree}. Check: ${prefixCheck}. Spec review: approved. Standards review: approved.`;

			const fixNote = options.hasFix && options.position !== "at the fix commit on the Epic branch"
				? fixNoteFor(fix)
				: "";

			const recheckOutput = join(run.artifacts, "recheck-output");
			let conclusion: string;

			if (options.position === "at the fix commit on the Epic branch" && options.check === "PASSED") {
				conclusion = `Both reviews approved the joined tree, and fix commit ${fix} passed the check after the reviews and is on Epic branch ${epicBranch}, but the approval was not fully recorded, so the Epic is not approved at fix commit ${fix} against this base and nothing was landed; resuming this Run completes the approval: run 'archon workflow resume run-123 --detach'.`;
			} else if (options.position === "at another head") {
				conclusion = `Both reviews approved the joined tree, but the Epic branch moved since the reviews approved head ${reviewed} (it now stands at ${other}), so that approval labels nothing; a fresh epic review must approve the new head.`;
			} else if (options.check === "FAILED") {
				conclusion = `Both reviews approved the joined tree, but the check after the reviews failed, so the Epic is not approved at this head against this base and nothing was landed. The whole output of the check after the reviews is saved at ${recheckOutput}.`;
			} else if (options.check === "STOPPED") {
				conclusion = `Both reviews approved the joined tree, but the check after the reviews was stopped before it finished, so the check never ran to a result and the Epic is not approved at this head against this base and nothing was landed. The whole output of the check after the reviews is saved at ${recheckOutput}.`;
			} else if (options.check === "PASSED") {
				conclusion = "Both reviews approved the joined tree and the check after the reviews passed, but the approval was not fully recorded, so the Epic is not approved at this head against this base and nothing was landed.";
			} else {
				conclusion = "Both reviews approved the joined tree, but the git-config node failed, so the check after the reviews never ran and the Epic is not approved at this head against this base and nothing was landed.";
			}

			assert.equal(comment, `${expectedPrefix} ${conclusion}${fixNote}`, `${label}: the whole comment:\n--- comment ---\n${comment}\n--- expected ---\n${expectedPrefix} ${conclusion}${fixNote}`);

			if (options.check !== "PASSED") {
				assert.doesNotMatch(comment, /passed the check after the reviews/, `${label}: the comment never says the check after the reviews passed`);
				assert.doesNotMatch(comment, /check after the reviews passed/, `${label}: the comment never says the check after the reviews passed`);
			}

			if (options.position !== "at the fix commit on the Epic branch") {
				assert.doesNotMatch(comment, /passed the check after the reviews and is on Epic branch/, `${label}: the comment never says the fix is on the Epic branch`);
			}

			if (options.hasFix && options.position === "at the fix commit on the Epic branch") {
				assert.doesNotMatch(comment, new RegExp(`git merge --ff-only ${fix}`), `${label}: the comment never tells the reader to bring over a fix the Epic branch already has`);
			}

			if ((options.check === "FAILED" || options.check === "STOPPED") && options.position !== "at another head") {
				assert.ok(comment.includes(recheckOutput), `${label}: the comment names recheck-output`);
			}

			if (options.position === "at another head") {
				assert.ok(comment.includes(`Check: ${prefixCheck}.`), `${label}: the moved ending's prefix names the check result`);
			}

			assert.equal(run.labels().some((entry) => entry.startsWith("epic-review-approved")), false, `${label}: no approval label stands beside the comment`);
			assert.equal(run.head(), expectedLocal, `${label}: record-verdict moves no local branch`);

			if (expectedRemote !== undefined) {
				assert.equal(remoteHead(run), expectedRemote, `${label}: record-verdict moves no origin branch`);
			}
		} finally {
			run.remove();
		}
	};

	const checkOutcomes: Array<CheckAfterReviews> = ["PASSED", "FAILED", "STOPPED", "never ran"];

	for (const check of checkOutcomes) {
		for (const hasFix of [false, true]) {
			const positions: Array<BranchPosition> = hasFix
				? ["at the reviewed head", "at the fix commit on the Epic branch", "at the fix commit locally only", "at another head"]
				: ["at the reviewed head", "at another head"];

			for (const position of positions) {
				runCase({ noOrigin: false, check, hasFix, position });
			}
		}
	}

	for (const check of checkOutcomes) {
		for (const hasFix of [false, true]) {
			const positions: Array<BranchPosition> = hasFix
				? ["at the reviewed head", "at the fix commit on the Epic branch", "at another head"]
				: ["at the reviewed head", "at another head"];

			for (const position of positions) {
				runCase({ noOrigin: true, check, hasFix, position });
			}
		}
	}
});

void test("after a failed recheck, an Epic Manager who brings the fix commit onto the Epic branch and resumes a still-failing check is told the check failed, with or without a push", () => {
	for (const pushed of [false, true]) {
		const label = pushed ? "the Epic Manager pushed the fix" : "the Epic Manager did not push the fix";
		const run = makeRun();

		try {
			const managerWorktree = addEpicManagerWorktree(run);
			const reviewed = run.head();
			const failingEnv = flaggedCheck(run.dir);
			const { CHECK_LOG: log, CHECK_FAIL: failFlag } = failingEnv;

			assert.equal(run.node("bead").status, 0, `${label}: the bead node runs`);
			assert.equal(run.node("epic-target").status, 0, `${label}: epic-target joins the trees`);
			assert.equal(run.node("stand-on-joined").status, 0, `${label}: stand-on-joined stands on the joined commit`);
			assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0, `${label}: the joined tree's check passes`);
			const fix = commitStandardsFix(run);
			assert.equal(run.node("git-config").status, 0, `${label}: git-config saves the fix commit`);
			writeFileSync(failFlag, "fail\n");
			assert.notEqual(run.node("recheck", failingEnv).status, 0, `${label}: the recheck fails on the fixed version`);
			assert.equal(run.node("restore-worktree").status, 0, `${label}: restore-worktree runs after the failed recheck`);
			assert.equal(run.node("record-verdict").status, 0, `${label}: record-verdict comments the failed recheck`);
			assert.equal(run.comments().length, 1, `${label}: the failed recheck leaves one comment`);

			const firstComment = run.comments()[0];
			const fixNote = fixNoteFor(fix);
			const failedConclusion = `Both reviews approved the joined tree, but the check after the reviews failed, so the Epic is not approved at this head against this base and nothing was landed. The whole output of the check after the reviews is saved at ${join(run.artifacts, "recheck-output")}.`;
			assert.ok(firstComment.endsWith(`${failedConclusion}${fixNote}`), `${label}: the first comment tells the Epic Manager the check failed and names the command:\n--- comment ---\n${firstComment}`);
			assert.equal(remoteHead(run), reviewed, `${label}: origin still stands at the reviewed head after the first pass`);

			const command = keptFixCommand(firstComment);
			const namedFix = command.split(" ").at(-1);
			assert.equal(namedFix, fix, `${label}: the named command brings the saved fix commit`);
			git(managerWorktree, ["merge", "--ff-only", namedFix ?? ""]);
			assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, `${label}: the Epic Manager's worktree stands at the fix commit`);
			assert.equal(run.head(), fix, `${label}: the local Epic branch stands at the fix commit`);

			if (pushed) {
				git(managerWorktree, ["push", "-q", "origin", epicBranch]);
				assert.equal(remoteHead(run), fix, `${label}: origin stands at the fix commit`);
			} else {
				assert.equal(remoteHead(run), reviewed, `${label}: origin still stands at the reviewed head`);
			}

			const completed = new Set(["bead", "epic-target", "stand-on-joined", "checks", "code-map", "spec", "save-worktree-before-standards", "standards", "git-config", "restore-worktree", "record-verdict"]);

			const execute = (id: string): NodeOutcome => {
				switch (id) {
					case "bead":
					case "epic-target":
					case "stand-on-joined":
					case "save-worktree-before-standards":
					case "restore-worktree":
					case "record-verdict": {
						return nodeOutcomeOf(run.node(id));
					}

					case "checks": {
						return nodeOutcomeOf(run.node("checks", { FACTORY_CHECK: "true" }));
					}

					case "code-map":
					case "spec":
					case "standards": {
						return "success";
					}

					case "git-config": {
						return nodeOutcomeOf(run.node("git-config"));
					}

					case "recheck": {
						return nodeOutcomeOf(run.node("recheck", failingEnv));
					}

					case "approve-epic": {
						return nodeOutcomeOf(run.node("approve-epic"));
					}

					default: {
						throw new Error(`${label}: unmodelled node ${id} reached the modelled pass`);
					}
				}
			};

			const resumed = runModelledPass(completed, modelledNodes, epicReviewNodes(), execute);
			assert.ok(resumed.ran.includes("stand-on-joined"), `${label}: stand-on-joined reruns on the resume`);
			assert.ok(resumed.ran.includes("recheck"), `${label}: the recheck reruns on the resume`);
			assert.ok(resumed.ran.includes("record-verdict"), `${label}: record-verdict reruns on the resume`);
			assert.equal(resumed.ran.includes("checks"), false, `${label}: the completed checks node is skipped on the resume`);
			assert.equal(resumed.ran.includes("standards"), false, `${label}: the completed standards review is skipped on the resume`);
			assert.equal(resumed.ran.includes("git-config"), false, `${label}: the completed git-config node is skipped on the resume`);
			assert.equal(resumed.ran.includes("approve-epic"), false, `${label}: approve-epic is skipped while the recheck fails`);
			assert.equal(readFileSync(log, "utf8").trim().split("\n").at(-1), fix, `${label}: the resumed recheck ran on the fix commit`);

			// With a push the resumed ending differs from the first pass's (the fix note
			// drops away, since origin now has the fix), so record-verdict reports it in
			// a second comment. Without a push the resumed pass ends the same way the
			// first did — the check failed and origin still lacks the fix — so the
			// comment it already wrote stands and no second copy is added; the latest
			// comment is the one judged below either way.
			assert.equal(run.comments().length, pushed ? 2 : 1, `${label}: the resumed still-failing pass leaves the comments its ending earns`);
			const secondComment = run.comments().at(-1) ?? "";
			const expectedSecondConclusion = pushed ? failedConclusion : `${failedConclusion}${fixNote}`;
			assert.ok(secondComment.endsWith(expectedSecondConclusion), `${label}: the latest comment tells the check failed again:\n--- comment ---\n${secondComment}\n--- expected conclusion ---\n${expectedSecondConclusion}`);
			assert.match(secondComment, /Check: FAILED/, `${label}: the latest comment's prefix names the failed check`);
			assert.doesNotMatch(secondComment, /passed the check after the reviews and is on Epic branch/, `${label}: the latest comment never says the fix passed the check and is on the Epic branch`);
			assert.doesNotMatch(secondComment, /Epic branch moved/, `${label}: the latest comment never calls this Run's fix commit a moved branch`);
			assert.ok(secondComment.includes(join(run.artifacts, "recheck-output")), `${label}: the latest comment names recheck-output`);
			assert.equal(run.labels().some((entry) => entry.startsWith("epic-review-approved")), false, `${label}: nothing is labelled while the check fails`);
			assert.equal(remoteHead(run), pushed ? fix : reviewed, `${label}: origin stands where the Epic Manager left it`);
			assert.equal(run.head(), fix, `${label}: the local Epic branch stands at the fix commit`);
			assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, `${label}: the Epic Manager's worktree still stands at the fix commit`);
		} finally {
			run.remove();
		}
	}
});

void test("recheck clears an earlier recheck-result when it starts, so a pass that writes no new result is never read as that earlier pass's", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target").status, 0);
		assert.equal(run.node("checks", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("git-config").status, 0);
		writeFileSync(join(run.artifacts, "recheck-result"), "PASSED\n");

		const failed = run.node("recheck", { FACTORY_CHECK: "" });

		assert.notEqual(failed.status, 0, "the recheck fails before any check runs");
		assert.equal(existsSync(join(run.artifacts, "recheck-result")), false, "the earlier recheck-result was cleared when the recheck started");
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the ending leaves one comment");
		assert.ok(run.comments()[0].endsWith("Both reviews approved the joined tree, but the git-config node failed, so the check after the reviews never ran and the Epic is not approved at this head against this base and nothing was landed."), "the comment reads as a pass whose check never ran, not as the earlier pass's PASSED");
		assert.doesNotMatch(run.comments()[0], /check after the reviews passed/, "the comment never says the check after the reviews passed");
	} finally {
		run.remove();
	}
});
