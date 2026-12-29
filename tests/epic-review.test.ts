/**
 * factory-epic-review's shell nodes (fac-mre8.28, review of Run
 * 85480c52-4872-4aa5-a70a-2a241aafd213): the approval a review records must name the head
 * the review judged, so a commit that lands on the Epic branch while the review runs
 * cannot be landed by its approval. The seam is the Workflow's own nodes as the YAML
 * writes them, read out and run in a real repository the way Archon runs them, with the
 * real bin/bead and a stand-in `bd` at the Beads edge holding its labels in one file, so
 * a test reads back what approve-epic wrote through that edge. The land-epic node runs
 * the real `factory land` at that same seam — its own seam in tests/land-epic.test.ts
 * covers the refusals — so a test reads back what its landing did through the bare remote and
 * the Beads edge, never through a stand-in for a command this repo owns.
 *
 * fac-as77.51.1: the review compares against the base the Run was started with
 * ($BASE_BRANCH) and takes that base's commit from origin's tip where the repo has an
 * origin, not from a possibly stale local branch. It joins the base commit and the Epic
 * head with `git merge-tree --write-tree` without moving any branch, stands detached on
 * a local commit of the joined tree while the review runs, and puts the
 * worktree back on the branch the Run started on once they are done, leaving its HEAD
 * at the Epic head the way Archon found it. A join that conflicts records a failure
 * comment naming the conflicting paths and approves nothing. Every ending that reached
 * the review leaves one verdict comment naming the Run, base branch and commit, Epic
 * head, joined tree, check result and the one review's verdict: `record-verdict` runs with
 * `trigger_rule: all_done` after `approve-epic` and the withheld node, so Archon runs
 * it when `approve-epic` was skipped because the full check after the review failed or the
 * mend-config node failed, and when `approve-epic` failed because the Epic head moved.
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
import { copyOf, putStandInBd } from "./fixtures/copy-template.ts";
import { promised } from "./fixtures/factory-home.ts";
import { fullCheckEvents } from "./fixtures/full-check-events.ts";
import { scratchDir } from "./fixtures/scratch.ts";
import { nodeBody, nodeField } from "./fixtures/workflow.ts";

const root = join(import.meta.dirname, "..");
const workflowFile = join(root, "workflows", "factory", "factory-epic-review", "factory-epic-review.yaml");
const epic = "fac-9";
const epicBranch = "fac-9-epic-work";

/** Puts a stand-in in the place of `factory land` alone, so a test reads what a step asked of it: every other question goes to the real command. */
const standInForLand = (run: { factoryBin: string }, lands: string): void => {
	const command = join(run.factoryBin, "factory");
	// The link goes first, or this would write through it into the repo's own command.
	rmSync(command);
	writeFileSync(command, `#!/bin/sh\nif [ "$1" != land ]; then exec '${join(root, "bin", "factory")}' "$@"; fi\n${lands}`, { mode: 0o755 });
};

/**
 * The dedented body of one node's `bash: |` or `prompt: |` block in factory-epic-review's
 * YAML: the block runs to the next line at the Workflow's own level. One reader for both
 * block kinds, so a test that reads either back crosses the YAML the same way.
 */
const yamlBlock = (
	id: string,
	key: "bash" | "prompt",
	workflow = workflowFile,
): string => nodeBody(workflow, id, key);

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
	const lines = readFileSync(workflowFile, "utf8").split("\n");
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

/** The one Epic the stand-in bd holds, as far as a test reads it. */
type EpicBead = { labels: Array<string>; comments: Array<{ text: string }>; status: string; close_reason?: string };

/** The stand-in bd's state held in one file: the Epic alone. */
const readBdState = (statePath: string): { beads: [EpicBead] } => promised<{ beads: [EpicBead] }>(readFileSync(statePath, "utf8"));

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
	/** Takes the Epic's comments out of the stand-in bd, so the next ending is read alone. */
	clearComments: () => void;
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
 * exist in the repo (`head()` still reads the repo's own Epic branch). Built once for each
 * shape and copied for every test by `makeRun`.
 */
const buildRun = (labelledBranch: string, noOrigin: boolean): string => {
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

	for (const name of ["bead", "epic-branch-fetch", "factory", "epic-branch-move", "git-config-guard", "epic-review-artifact", "epic-review-save-fix", "epic-review-worktree-state", "epic-review-moved-head", "epic-review-verdict-prefix", "epic-review-fix-note", "review-findings", "review-verdict", "protected-target", "full-check", "full-check-record"]) {
		symlinkSync(join(root, "bin", name), join(factoryBin, name));
	}

	writeFileSync(stateFile, JSON.stringify({ beads: [{ id: epic, issue_type: "epic", title: "Build the Epic work", status: "open", labels: [`epic-branch:${labelledBranch}`], comments: [] }] }));
	// The Profile and projects file a real `factory land` reads in this HOME: this Mac
	// lands by squash, and the squash landing reaches the repo named `repo`, which is
	// this scratch repo's folder name.
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "projects"), `${repo}\n`);
	writeFileSync(join(home, ".config", "factory", "profile"), 'LANDING=squash\nPROTECTED_TARGETS="repo"\n');

	// Beads, at the edge: the one stand-in the tests share, its state in this ground's own file.
	putStandInBd(stubBin);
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

	if (!noOrigin) {
		git(repo, ["remote", "add", "origin", remote]);
		git(repo, ["push", "-q", "origin", "main", epicBranch]);
	}

	mkdirSync(join(repo, ".archon"), { recursive: true });
	writeFileSync(join(repo, ".archon", ".env"), "FACTORY_LANDING=squash\n");
	writeFileSync(join(repo, ".git", "info", "exclude"), ".archon/.env\n");

	return dir;
};

/** What a test asks of the Run's ground in one folder. */
const runIn = (dir: string): Run => {
	const home = join(dir, "home");
	const factoryBin = join(home, ".local", "share", "factory", "bin");
	const stubBin = join(dir, "bin");
	const repo = join(dir, "repo");
	const remote = join(dir, "remote.git");
	const artifacts = join(dir, "artifacts");
	const stateFile = join(dir, "beads.json");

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
	delete env.FACTORY_BEAD_CHECK;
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
		node: (id, extraEnv = {}, splices = {}) => {
			let script = yamlBlock(id, "bash");

			for (const [placeholder, value] of Object.entries(splices)) {
				script = script.replaceAll(placeholder, `'${value.replaceAll("'", String.raw`'\''`)}'`);
			}

			const result = spawnSync("bash", ["-c", script], { cwd: repo, encoding: "utf8", env: { ...env, ...extraEnv } });

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
		labels: () => readBdState(stateFile).beads[0].labels,
		comments: () => readBdState(stateFile).beads[0].comments.map((comment) => comment.text),
		clearComments: () => {
			const state = readBdState(stateFile);
			state.beads[0].comments = [];
			writeFileSync(stateFile, JSON.stringify(state));
		},
		status: () => readBdState(stateFile).beads[0].status,
		closeReason: () => readBdState(stateFile).beads[0].close_reason ?? "",
		advanceEpicBranch: () => commitOnBranch(repo, epicBranch, "late.txt", "a late commit\n"),
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
};

/** One Run's ground for a test: a copy of the one `buildRun` made. */
const makeRun = (labelledBranch: string = epicBranch, options: { noOrigin?: boolean } = {}): Run => {
	const noOrigin = options.noOrigin ?? false;

	return runIn(copyOf(JSON.stringify([labelledBranch, noOrigin]), () => buildRun(labelledBranch, noOrigin)).dir);
};

/** A repo with no origin, and a base branch other than main, made here with a commit of its own. */
type Ground = { noOrigin?: boolean; base?: string };

/**
 * A copy of a Run that stands on the joined tree. The bead and epic-target nodes ran for real, once
 * in this file for each ground, because most tests here start after them; so do the stages below.
 */
const joinedRun = ({ base, ...options }: Ground = {}): Run => runIn(copyOf(`joined ${JSON.stringify([base, options])}`, () => {
	const run = makeRun(epicBranch, options);

	if (base !== undefined) {addBranchWithFile(run.repo, base, "named.txt", "from the named base\n");}

	assert.equal(run.node("bead").status, 0);
	assert.equal(run.node("epic-target", base === undefined ? {} : { BASE_BRANCH: base }).status, 0);

	return run.dir;
}).dir);

/**
 * A copy of a Run past its review's save of the worktree: no check ran before the review, so the
 * joined tree stands as epic-target left it, and stand-on-joined saved the not-run check note.
 */
const afterReviewRun = (ground: Ground = {}): Run => runIn(copyOf(`after-review ${JSON.stringify(ground)}`, () => {
	const run = joinedRun(ground);
	assert.equal(run.node("stand-on-joined").status, 0);
	assert.equal(run.node("review-approved-note").status, 0);
	assert.equal(run.node("save-worktree-before-mend").status, 0);

	return run.dir;
}).dir);

/** A copy of a Run past its recheck, whose builder committed no mends. */
const recheckedRun = (ground: Ground = {}): Run => runIn(copyOf(`rechecked ${JSON.stringify(ground)}`, () => {
	const run = afterReviewRun(ground);
	assert.equal(run.node("mend-config").status, 0);
	assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);

	return run.dir;
}).dir);

/** The settled fields of the verdict document a verdict step prints. */
type SettledVerdict = { next: string; approved: boolean };

/** A guard that checks parsed verdict output before its fields are read. */
function isSettledVerdict(value: unknown): value is SettledVerdict {
	return typeof value === "object" && value !== null && "next" in value && "approved" in value
		&& typeof value.next === "string" && typeof value.approved === "boolean";
}

/**
 * What one Epic review verdict comment must name, in the Bead's words: the Run, the base
 * branch and commit, the Epic head, the joined tree, the check result and the one
 * review's verdict. Every ending that reached the review leaves that one comment, so every test
 * of an ending reads the same fields back through this one place.
 */
const assertVerdictComment = (
	comment: string,
	expected: {
		baseBranch: string;
		baseCommit: string;
		epicHead: string;
		joinedTree: string;
		checkResult: "PASSED" | "FAILED" | "not run";
		reviewVerdict: "approved" | "withheld" | "did not finish";
	},
): void => {
	assert.match(comment, /run-123/, "the comment names the Run");
	assert.match(comment, new RegExp(expected.baseBranch), "the comment names the base branch");
	assert.match(comment, new RegExp(expected.baseCommit), "the comment names the base commit");
	assert.match(comment, new RegExp(expected.epicHead), "the comment names the Epic head");
	assert.match(comment, new RegExp(expected.joinedTree), "the comment names the joined tree");
	assert.match(comment, new RegExp(`Check: ${expected.checkResult}`), "the comment names the check result");
	assert.match(comment, new RegExp(`Review: ${expected.reviewVerdict}`, "i"), "the comment names the one review's verdict");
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
	standInForLand(run, "printf '%s\\n' \"$*\" >> \"$FACTORY_CALLS\"\nprintf 'factory: landed %s\\n' \"$*\"\n");
};

/**
 * One approved review of a fresh base branch, run node by node as Archon runs them up to
 * and through record-verdict: the review approved and the full check passed, so the Epic
 * carries its approval labels and its one verdict comment when the landing node is next.
 */
const approvedReview = (base: string) => {
	const run = recheckedRun({ base });
	const baseCommit = git(run.repo, ["rev-parse", `refs/heads/${base}`]).trim();
	const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
	assert.equal(run.node("approve-epic").status, 0);
	assert.equal(run.node("record-verdict").status, 0);

	return { run, baseCommit, joinedTree };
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
 * One commit by the builder on the joined commit this Run stands on, the way the
 * mend prompt tells it to commit all its mends as one. A test may give the commit a
 * whole message, body included, the way the mend prompt's generic subject leaves
 * the explanation in the body. Returns the fix commit's hash, read back through git.
 */
const commitMendFix = (
	run: Run,
	file = "mend-fix.txt",
	content = "a builder's mend\n",
	message = "builder's mends for fac-9",
): string => {
	writeFileSync(join(run.repo, file), content);
	git(run.repo, ["add", file]);
	git(run.repo, ["commit", "-qm", message]);

	return git(run.repo, ["rev-parse", "HEAD"]).trim();
};

/**
 * A copy of a Run whose builder committed mends, taken through the recheck: the mend sits on
 * the joined commit, and the recheck passed the mended version. Each node ran for real, once in
 * this file for each shape.
 */
const mendedRun = ({ file, content, ...options }: { noOrigin?: boolean; file?: string; content?: string } = {}) => {
	const run = runIn(copyOf(`mended ${JSON.stringify([file, content, options])}`, () => {
		const first = afterReviewRun(options);
		commitMendFix(first, file, content);
		assert.equal(first.node("mend-config").status, 0);
		assert.equal(first.node("recheck", { FACTORY_CHECK: "true" }).status, 0);

		return first.dir;
	}).dir);

	return { run, fix: git(run.repo, ["rev-parse", "HEAD"]).trim() };
};

/**
 * The nodes from the joined tree to the builder: stand-on-joined, then the node that saves the
 * worktree's differences from HEAD. The review between the two is an agent, so a test that needs
 * its leftovers saves after leaving them itself. No check runs here.
 */
const runSaveWorktree = (run: Run): void => {
	assert.equal(run.node("stand-on-joined").status, 0);
	assert.equal(run.node("review-approved-note").status, 0);
	assert.equal(run.node("save-worktree-before-mend").status, 0);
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

/** A builder that commits nothing: the reviewed head, the Epic branch's own, is the one to approve. */
const noMendFix = (run: Run): string => run.head();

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

/** The chain from the review to the verdict comment that `runModelledPass` runs. */
const modelledNodes: ReadonlySet<string> = new Set([
	"bead",
	"epic-target",
	"stand-on-joined",
	"code-map",
	"spec",
	"verdict",
	"review-approved-note",
	"handed-findings",
	"spec-notes",
	"save-worktree-before-mend",
	"mend",
	"mend-config",
	"recheck",
	"approve-epic",
	"restore-worktree",
	"record-verdict",
]);

/** Run one of the review's check nodes on a named base, and read the base words its check printed. */
const assertSeesJoinedBase = (node: string) => {
	const run = joinedRun({ base: "review-base" });

	try {
		// A detached joined tree names no local base ref, so the commit a project's
		// check compares with must be the one epic-target joined (fac-as77.58).
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		const result = run.node(node, { FACTORY_CHECK: String.raw`printf '%s %s\n' "$FACTORY_BASE_BRANCH" "$FACTORY_BASE_COMMIT"` });
		assert.equal(result.status, 0, `the ${node}: ${result.stderr}`);
		assert.ok(result.stdout.includes(`review-base ${baseCommit}`), `the ${node} printed the joined base: ${result.stdout}`);
	} finally {
		run.remove();
	}
};

void test("the full check after the review sees the base branch and the exact commit the Epic was joined with", () => {
	assertSeesJoinedBase("recheck");
});

void test("epic-target saves the branch, target and head together for the review and the approval node", () => {
	const run = makeRun();

	try {
		const result = run.node("epic-target");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(run.artifacts, "epic-branch"), "utf8"), `${epicBranch}\n`);
		assert.equal(readFileSync(join(run.artifacts, "epic-target"), "utf8"), "main\n", "with no develop in the repo, the landing target is main");
		assert.equal(readFileSync(join(run.artifacts, "epic-head"), "utf8"), `${run.head()}\n`, "the saved head is the branch's head");
		assert.match(result.stdout, new RegExp(run.head()), "the review is shown the same head");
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
		assert.match(result.stdout, new RegExp(originTip), "the review is shown origin's tip");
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
		assert.equal(run.node("epic-target").status, 0, "origin's tip is the head the review judges");
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("save-worktree-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);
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
		assert.equal(readFileSync(join(run.artifacts, "epic-head"), "utf8"), `${run.head()}\n`, "with no origin remote, the local Epic branch is the head the review judges");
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

void test("a resumed Run's recheck skips the full check when the tree and command match the pass it already recorded, so the tree is checked once", () => {
	const run = makeRun();

	try {
		standOnEpicTree(run);
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf ran >> "$CHECK_LOG"', CHECK_LOG: log };

		const first = run.node("recheck", env);
		assert.equal(first.status, 0, first.stderr);
		assert.equal(checkLog(log), "ran", "the full check ran once, after the review");

		const resumed = run.node("recheck", env);
		assert.equal(resumed.status, 0, resumed.stderr);
		assert.match(resumed.stdout, /skipping the full check because this tree and check command already passed/, "the resumed recheck says it skipped for that reason");
		assert.equal(checkLog(log), "ran", "the resumed recheck did not run the full check again on the same tree and command");
	} finally {
		run.remove();
	}
});

void test("factory-epic-review's recheck runs the full check when the command differs from the one that passed", () => {
	const run = makeRun();

	try {
		standOnEpicTree(run);
		const log = join(run.dir, "check.log");

		const first = run.node("recheck", { FACTORY_CHECK: 'printf one >> "$CHECK_LOG"', CHECK_LOG: log });
		assert.equal(first.status, 0, first.stderr);
		assert.equal(checkLog(log), "one", "the first pass passed its command");

		const recheck = run.node("recheck", { FACTORY_CHECK: 'printf two >> "$CHECK_LOG"', CHECK_LOG: log });
		assert.equal(recheck.status, 0, recheck.stderr);
		assert.equal(checkLog(log), "onetwo", "the recheck ran its different command instead of skipping");
		assert.doesNotMatch(recheck.stdout, /skipping the full check/, "nothing was skipped");
	} finally {
		run.remove();
	}
});

void test("factory-epic-review's recheck runs the full check when the tree differs from the tree that passed", () => {
	const run = makeRun();

	try {
		standOnEpicTree(run);
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf ran >> "$CHECK_LOG"', CHECK_LOG: log };

		const first = run.node("recheck", env);
		assert.equal(first.status, 0, first.stderr);
		assert.equal(checkLog(log), "ran", "the first pass passed the tree then standing");

		// The tree moves after that pass, as the builder's mends would move it.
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

void test("approve-epic labels the head epic-target saved for the review", () => {
	const run = recheckedRun();

	try {
		const result = run.node("approve-epic");

		assert.equal(result.status, 0, result.stderr);
		assert.ok(run.labels().includes(`epic-review-approved:${run.head()}`), "the approval names the reviewed head");
		assert.equal(run.comments().length, 0, "approve-epic itself writes no verdict comment");
	} finally {
		run.remove();
	}
});

void test("record-verdict comments the approved head on the Epic", () => {
	const run = recheckedRun();

	try {
		assert.equal(run.node("approve-epic").status, 0);

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "record-verdict leaves one verdict comment");
		assert.ok(run.comments().some((comment) => comment.includes(run.head())), "the comment names the reviewed head");
	} finally {
		run.remove();
	}
});

void test("approve-epic refuses when the Epic branch moved after the review judged its head", () => {
	const run = makeRun();

	try {
		assert.equal(run.node("epic-target").status, 0);
		const reviewed = run.head();
		run.advanceEpicBranch();

		const result = run.node("approve-epic");

		assert.notEqual(result.status, 0, "a head nobody reviewed is not approved");
		assert.match(result.stderr, /moved since the review/, "the refusal says the branch moved in a plain sentence");
		assert.match(result.stderr, new RegExp(reviewed), "the refusal names the reviewed head");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved:")), false, "no approval label is written");
		assert.equal(run.comments().length, 0, "no approval comment is written");
	} finally {
		run.remove();
	}
});

/**
 * Stand up what a real `factory land` needs beside a Run past its recheck: the Epic Manager's
 * worktree on the Epic branch under this HOME, and the approval this Workflow's own approve-epic node
 * records. The landing that follows is the real command's, at the seam the Workflow crosses.
 */
const prepareRealLanding = (run: Run): void => {
	addEpicManagerWorktree(run);
	assert.equal(run.node("approve-epic").status, 0, "approve-epic labelled the reviewed head");
};

void test("land-epic passes the check --input check_command gives it to the real factory land, ahead of FACTORY_CHECK, so its squash check runs that check", () => {
	const run = recheckedRun();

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
	const run = recheckedRun();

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

void test("land-epic names this Run's full-check pass record to the real factory land, so its squash check skips on the recheck's pass", () => {
	const run = joinedRun();

	try {
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf ran >> "$CHECK_LOG"', CHECK_LOG: log };

		assert.equal(run.node("mend-config").status, 0);
		const recheck = run.node("recheck", env);
		assert.equal(recheck.status, 0, recheck.stderr);
		assert.equal(checkLog(log), "ran", "the recheck passed the joined tree once, the only full check of the Run");
		writeFileSync(log, "");
		prepareRealLanding(run);

		const result = run.node("land-epic", env);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(checkLog(log), "", "the squash check did not run again: the record the recheck wrote reached the real landing's bin/land");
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
		standInForLand(run, "printf 'factory: landed args %s\\n' \"$*\"\n");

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
		assert.match(result.stdout, new RegExp(baseCommit), "the review is shown the base commit");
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

void test("the one review prompt names the base commit, the Epic head and the joined tree as the diff to judge, and says it alone judges and changes nothing", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		const result = run.node("epic-target", { BASE_BRANCH: "review-base" });
		assert.equal(result.status, 0, result.stderr);
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();

		const prompt = yamlBlock("spec", "prompt");
		assert.match(prompt, /\$epic-target\.output/, "spec splices in what epic-target printed");
		const rendered = prompt.replace("$epic-target.output", result.stdout);
		assert.match(rendered, new RegExp(baseCommit), "spec's prompt names the base commit");
		assert.match(rendered, new RegExp(run.head()), "spec's prompt names the Epic head");
		assert.match(rendered, new RegExp(joinedTree), "spec's prompt names the joined tree");
		assert.match(rendered, /diff from the base commit to the joined tree/, "spec's prompt says the change under review is that diff");
		assert.match(prompt, /only reviewer of this Epic, and you change nothing/, "spec's prompt says it is the only reviewer and changes nothing");
		assert.doesNotMatch(prompt, /second reviewer/, "spec's prompt names no second reviewer");
		assert.match(prompt, /No check ran before this review/, "spec's prompt says no check ran before it");
	} finally {
		run.remove();
	}
});

void test("approve-epic labels the head with the base branch it was reviewed against", () => {
	const run = recheckedRun({ base: "team/review-base" });

	try {
		const result = run.node("approve-epic");

		assert.equal(result.status, 0, result.stderr);
		assert.ok(run.labels().includes(`epic-review-approved:${run.head()}`), "the approval label names the reviewed head");
		assert.ok(run.labels().includes(`epic-review-approved-on:team/review-base:${run.head()}`), "a second label names the head and the base branch together for factory land to read back");
	} finally {
		run.remove();
	}
});

void test("record-verdict leaves one verdict comment naming what was approved", () => {
	const { run, baseCommit, joinedTree } = approvedReview("team/review-base");

	try {
		assert.equal(run.comments().length, 1, "the verdict is one comment on the Epic");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "team/review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "PASSED",
			reviewVerdict: "approved",
		});
	} finally {
		run.remove();
	}
});

void test("an approval that lists a broken written rule is a refusal: the verdict program comments the Epic, review-withheld leaves bin/finish its note, record-verdict adds none, and nothing is labelled or pushed", () => {
	const run = makeRun();

	try {
		addBranchWithFile(run.repo, "review-base", "named.txt", "from the named base\n");
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		assert.equal(run.node("stand-on-joined").status, 0);
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		const reviewedHead = run.head();

		const result = run.node("verdict", {}, {
			"$spec.output.approved": "true",
			"$spec.output.feedback": "Approves, but a broken written rule stands.",
			"$spec.output.findings": JSON.stringify([{ class: "broken_rule", needs_manager: false, text: "AGENTS.md:12 asks for one reader; the change adds a second." }]),
		});

		assert.equal(result.status, 0, result.stderr);
		const verdict: unknown = JSON.parse(result.stdout);
		assert.ok(isSettledVerdict(verdict), "the verdict node prints its verdict as JSON");
		assert.equal(verdict.next, "rework", "the program settles an approving review that lists a broken rule as a refusal");
		assert.equal(verdict.approved, false, "the settled round is not approved");
		assert.equal(run.comments().length, 1, "the refusal leaves one comment on the Epic");
		const comment = run.comments()[0];
		assert.ok(comment.includes("Spec review withheld approval in Run run-123; the Epic branch stays unlanded:"), "the comment names the withholding");
		assert.ok(comment.includes("- broken_rule (needs_manager=false): AGENTS.md:12 asks for one reader; the change adds a second."), "the comment holds the finding with its class");
		assert.ok(comment.includes("No check ran before the review."), "the comment says no check ran before the review");
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: reviewedHead,
			joinedTree,
			checkResult: "not run",
			reviewVerdict: "withheld",
		});

		assert.equal(run.node("review-withheld").status, 0);
		assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the spec review\n", "bin/finish still reads which review withheld");
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "record-verdict adds no second comment to a withheld ending");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");
		assert.equal(remoteHead(run), reviewedHead, "nothing was pushed");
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

void test("a check that fails after the review approves leaves a verdict comment naming Check: FAILED", () => {
	const run = afterReviewRun({ base: "review-base" });

	try {
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		assert.equal(run.node("mend-config").status, 0);

		// As Archon runs it: the full check after the review fails the node, so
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
			reviewVerdict: "approved",
		});
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "the verdict comment approves nothing");
	} finally {
		run.remove();
	}
});

void test("record-verdict records the approval when the Epic head moved during the review", () => {
	const run = recheckedRun({ base: "review-base" });

	try {
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		const reviewed = run.head();
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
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
			reviewVerdict: "approved",
		});
		assert.match(comment, new RegExp(run.head()), "the comment names the head the Epic branch moved to");
		assert.match(comment, /moved/, "the comment says the Epic branch moved");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "the verdict comment labels nothing");
	} finally {
		run.remove();
	}
});

void test("record-verdict names origin's tip as the head the Epic branch moved to when origin moved and the local branch did not", () => {
	const run = recheckedRun();

	try {
		const reviewed = run.head();
		// Origin moves while the review runs and the local branch stands still:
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

void test("record-verdict records the approval when the mend-config node fails before the recheck", () => {
	const run = afterReviewRun({ base: "review-base" });

	try {
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();

		// As Archon runs it: the mend-config node after the review fails here
		// because the recorded config it restores from is gone, so the recheck
		// and approve-epic that depend on it are skipped and write nothing;
		// record-verdict's all_done trigger still runs it next, which this
		// harness runs explicitly. The verdict's approval already left its
		// review-finished note, and mend-config leaves its reached note before
		// the restore, so both stand beside the failure.
		assert.equal(run.node("review-approved-note").status, 0);
		rmSync(join(run.artifacts, "git-config.before"));
		const failed = run.node("mend-config");

		assert.notEqual(failed.status, 0, "the mend-config node fails without its recorded config");
		assert.equal(readFileSync(join(run.artifacts, "review-finished"), "utf8"), "the review finished\n", "the review-finished note stands beside the failure");
		assert.equal(readFileSync(join(run.artifacts, "mend-config-reached"), "utf8"), "mend-config reached\n", "the mend-config-reached note stands beside the failure");

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the mend-config ending leaves one verdict comment on the Epic");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "not run",
			reviewVerdict: "approved",
		});
		assert.match(comment, /mend-config node failed/, "the comment says the mend-config node is why nothing was approved");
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
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("save-worktree-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);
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
		state.beads[0].labels.push(`epic-review-approved:${run.head()}`, `epic-review-approved-on:review-base:${run.head()}`);
		writeFileSync(statePath, JSON.stringify(state) + "\n");
		assert.equal(run.node("bead").status, 0);
		assert.equal(run.node("epic-target", { BASE_BRANCH: "review-base" }).status, 0);
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("save-worktree-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);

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
			reviewVerdict: "approved",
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
	const { run, baseCommit, joinedTree } = approvedReview("review-base");

	try {
		// This scratch repo's name is `repo`, the name its PROTECTED_TARGETS entry carries.
		writeProfile(run, 'PROTECTED_TARGETS="repo:review-base"\n');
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
			reviewVerdict: "approved",
		});
		assert.match(readFileSync(join(run.artifacts, "review-only"), "utf8"), /protects/, "the review-only note bin/finish reads names the protection that stopped the landing");
		assert.match(result.stdout, /nothing was landed/, "the landing node says nothing was landed");
		assert.equal(existsSync(join(run.artifacts, "landing")), false, "no landing note stands for bin/finish to report a landing");
	} finally {
		run.remove();
	}
});

void test("with a base no Profile entry protects the review lands as before, through factory land onto the reviewed base", () => {
	const { run, baseCommit, joinedTree } = approvedReview("review-base");

	try {
		writeProfile(run, "LANDING=pull-request\n");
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
			reviewVerdict: "approved",
		});
	} finally {
		run.remove();
	}
});

void test("a builder's mends are checked once, moved to the Epic branch on the bare remote and in the Epic Manager's worktree, labelled at the fix commit and landed with no further full check", () => {
	const run = joinedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const baseCommit = readFileSync(join(run.artifacts, "epic-base-commit"), "utf8").trim();
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf c >> "$CHECK_LOG"', CHECK_LOG: log };
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("save-worktree-before-mend").status, 0);
		assert.deepEqual(checkLog(log), "", "no check ran before the mends");

		const fix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(run.node("recheck", env).status, 0);
		assert.equal(checkLog(log), "c", "the full check ran once, on the mended version that would land");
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
			reviewVerdict: "approved",
		});
		assert.match(comment, new RegExp(fix), "the approval verdict names the fix commit that was approved");
		assert.match(comment, /builder's mends for fac-9/, "the approval verdict names the fix commit's message");
		assert.match(comment, /mend-fix\.txt/, "the approval verdict names the files the fix changed");

		const landed = run.node("land-epic", env);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(checkLog(log), "c", "the landing ran no further full check: it reused the recheck's pass on the mended version");
		assert.equal(git(run.remote, ["show", "main:mend-fix.txt"]), "a builder's mend\n", "the landing landed the fix on the base");
		assert.equal(run.status(), "closed", "the real landing closed the Epic");
	} finally {
		run.remove();
	}
});

void test("a builder that commits nothing sees one full check, no push and the reviewed head approved", () => {
	const run = joinedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf c >> "$CHECK_LOG"', CHECK_LOG: log };
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("save-worktree-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(run.node("recheck", env).status, 0);
		assert.equal(checkLog(log), "c", "the full check ran once when the builder committed nothing");

		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(remoteHead(run), reviewed, "nothing was pushed: the Epic branch on the bare remote still stands at the reviewed head");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), reviewed, "the Epic Manager's worktree did not move");
		assert.ok(run.labels().includes(`epic-review-approved:${reviewed}`), "the reviewed head is approved as today");
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.doesNotMatch(run.comments()[0], /fix commit/, "the approval verdict names no fix commit");

		const landed = run.node("land-epic", env);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(checkLog(log), "c", "the landing ran no further full check: it reused the recheck's pass on the joined tree");
		assert.equal(run.status(), "closed", "the real landing closed the Epic");
	} finally {
		run.remove();
	}
});

/**
 * A project that names a Bead check (ADR 006). Its full check writes down the commit it ran on, and
 * its Bead check, which has no part in a final review, would write `bead`.
 */
const withBeadCheck = (run: Run) => ({ ...flaggedCheck(run.dir), FACTORY_BEAD_CHECK: 'echo bead >> "$CHECK_LOG"' });

/** The commits the checks of `withBeadCheck` ran on, in order. */
const checkedCommits = (run: Run): Array<string> => checkLog(join(run.dir, "check.log")).split("\n").filter(Boolean);

/** Runs `ids` in order, each of which must succeed. */
const runNodes = (run: Run, ids: ReadonlyArray<string>, env: Record<string, string>, splices: Record<string, string> = {}): void => {
	for (const id of ids) {
		const result = run.node(id, env, splices);
		assert.equal(result.status, 0, `${id}: ${result.stderr || result.stdout}`);
	}
};

const approvedEndings = [
	{ did: "changed a file", landing: commitMendFix },
	{ did: "changed nothing", landing: (run: Run) => git(run.repo, ["rev-parse", "HEAD"]).trim() },
];

for (const { did, landing } of approvedEndings) {
	void test(`in a project that names a Bead check, an Epic the review approves gets one full check, on the commit that lands, when the builder ${did}`, () => {
		const run = joinedRun();

		try {
			addEpicManagerWorktree(run);
			const env = withBeadCheck(run);
			runSaveWorktree(run);
			assert.deepEqual(checkedCommits(run), [], "no check runs before the reviews");

			const wouldLand = landing(run);

			runNodes(run, ["mend-config", "recheck", "approve-epic", "restore-worktree", "record-verdict", "land-epic"], env);

			assert.deepEqual(checkedCommits(run), [wouldLand]);
			assert.match(run.comments()[0], /Check: PASSED\. Review: approved\./);
			assert.equal(run.status(), "closed", "the Epic landed");
		} finally {
			run.remove();
		}
	});
}

void test("in a project that names a Bead check, files the review left are set aside for the one full check, so the landing needs no second one", () => {
	const run = joinedRun();

	try {
		addEpicManagerWorktree(run);
		const env = { ...withBeadCheck(run), FACTORY_CHECK: 'git rev-parse HEAD >> "$CHECK_LOG"; test ! -e left.txt && test "$(cat one.txt)" = one' };
		assert.equal(run.node("stand-on-joined").status, 0);
		writeFileSync(join(run.repo, "left.txt"), "left by the review\n");
		writeFileSync(join(run.repo, "one.txt"), "changed by the review\n");

		runNodes(run, ["save-worktree-before-mend", "review-approved-note", "mend-config", "recheck", "approve-epic", "restore-worktree", "record-verdict", "land-epic"], env);

		assert.equal(checkedCommits(run).length, 1);
		assert.equal(run.status(), "closed", "the Epic landed");
		const aside = readFileSync(join(run.artifacts, "left-by-review.patch"), "utf8");
		assert.match(aside, /\+left by the review/, "a new file's text is kept");
		assert.match(aside, /\+changed by the review/, "a changed file's text is kept");
	} finally {
		run.remove();
	}
});

void test("in a project without a Bead check, files the review left are set aside for the one full check, so the landing needs no second one", () => {
	const run = joinedRun();

	try {
		addEpicManagerWorktree(run);
		const env = { ...flaggedCheck(run.dir), FACTORY_CHECK: 'git rev-parse HEAD >> "$CHECK_LOG"; test ! -e left.txt && test "$(cat one.txt)" = one' };
		assert.equal(run.node("stand-on-joined").status, 0);
		writeFileSync(join(run.repo, "left.txt"), "left by the review\n");
		writeFileSync(join(run.repo, "one.txt"), "changed by the review\n");

		runNodes(run, ["save-worktree-before-mend", "review-approved-note", "mend-config", "recheck", "approve-epic", "restore-worktree", "record-verdict", "land-epic"], env);

		assert.equal(checkedCommits(run).length, 1, "the full check ran once in all, landing included, though the review left files behind");
		assert.equal(run.status(), "closed", "the Epic landed");
		const aside = readFileSync(join(run.artifacts, "left-by-review.patch"), "utf8");
		assert.match(aside, /\+left by the review/, "a new file's text is kept in the patch");
		assert.match(aside, /\+changed by the review/, "a changed file's text is kept in the patch");
	} finally {
		run.remove();
	}
});

void test("in a project that names a Bead check, a final review that withholds runs no full check, and its comment says no check ran and points to no output", () => {
	const run = joinedRun();

	try {
		const env = withBeadCheck(run);
		runSaveWorktree(run);

		const verdict = run.node("verdict", env, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "Half is missing.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "Half is missing." }]),
		});

		assert.equal(verdict.status, 0, verdict.stderr);
		runNodes(run, ["review-withheld", "restore-worktree", "record-verdict"], env);

		assert.deepEqual(checkedCommits(run), [], "no full check ran");
		assert.equal(run.comments().length, 1, "the refusal's comment is the only one");
		assert.match(run.comments()[0], /Check: not run\./);
		assert.match(run.comments()[0], /Half is missing\./);
		assert.match(run.comments()[0], /No check ran before the review\./);
		assert.doesNotMatch(run.comments()[0], /checks-output/, "no output was saved, so none is named");
	} finally {
		run.remove();
	}
});

void test("no full check runs for a withheld review because the recheck and the builder's mends wait for the verdict's approval", () => {
	assert.equal(nodeField(workflowFile, "recheck", "when").scalar, '"$verdict.output.approved == true"');
	assert.equal(nodeField(workflowFile, "mend", "when").scalar.includes("$verdict.output.approved == true"), true);
	assert.equal(nodeField(workflowFile, "handed-findings", "when").scalar, '"$verdict.output.approved == true"');
});

void test("in a project that names a Bead check, a failing full check approves and lands nothing, and the comment names its saved output", () => {
	const run = joinedRun();

	try {
		const reviewed = run.head();
		const base = git(run.remote, ["rev-parse", "main"]);
		const env = { ...withBeadCheck(run), FACTORY_CHECK: "echo 'not ok 7 - the broken test'; exit 1" };
		runSaveWorktree(run, env);

		// Every node from the recheck on, as Archon runs them: it skips approve-epic after a failed recheck.
		const completed = new Set([...modelledNodes].filter((id) => !["recheck", "approve-epic", "restore-worktree", "record-verdict"].includes(id)));
		assert.equal(run.node("mend-config", env).status, 0);
		const { ran } = runModelledPass(completed, new Set([...modelledNodes, "land-epic"]), epicReviewNodes(), (id) => nodeOutcomeOf(run.node(id, env)));

		assert.deepEqual(ran.filter((id) => id !== "stand-on-joined"), ["recheck", "restore-worktree", "record-verdict"], "neither the approval nor the landing ran");
		assertNothingApproved(run, reviewed, "a failed full check");
		assert.equal(git(run.remote, ["rev-parse", "main"]), base, "nothing landed");
		const saved = join(run.artifacts, "recheck-output");
		assert.match(run.comments()[0], /Check: FAILED/);
		assert.ok(run.comments()[0].includes(saved), "the comment names the saved output");
		assert.match(readFileSync(saved, "utf8"), /not ok 7 - the broken test/);
	} finally {
		run.remove();
	}
});

void test("in a project that names a Bead check, a resumed Run does not repeat the full check that passed on the same commit", () => {
	const run = joinedRun();

	try {
		addEpicManagerWorktree(run);
		const env = withBeadCheck(run);
		runSaveWorktree(run, env);
		const fix = commitMendFix(run);
		assert.equal(run.node("mend-config", env).status, 0);
		assert.equal(run.node("recheck", env).status, 0);
		// The Run stopped before Archon noted that the recheck had ended, so the resumed one starts it again.
		assert.equal(run.node("restore-worktree", env).status, 0);

		runNodes(run, ["stand-on-joined", "recheck", "approve-epic", "restore-worktree", "record-verdict", "land-epic"], env);

		assert.deepEqual(checkedCommits(run), [fix]);
		assert.equal(run.status(), "closed", "the Epic landed");
	} finally {
		run.remove();
	}
});

void test("no check runs before the review in a project with a Bead check or without one, and the review is told why and that it is no finding", () => {
	for (const withBead of [true, false]) {
		const run = joinedRun();

		try {
			const env = withBead ? withBeadCheck(run) : flaggedCheck(run.dir);
			runSaveWorktree(run);
			assert.deepEqual(checkedCommits(run), [], withBead ? "with a Bead check, no check ran before the review" : "without a Bead check, no check ran before the review");
			assert.equal(epicReviewNodes().some((node) => node.id === "checks"), false, "the Workflow has no node that checks before the review");
			assert.match(readFileSync(join(run.artifacts, "no-check-note"), "utf8"), /No check ran before the review\. The full check runs once, after the review approves/, "the note the verdict comment carries says why");
			assert.equal(run.node("mend-config", env).status, 0);
			assert.equal(run.node("recheck", env).status, 0);
			assert.equal(checkedCommits(run).length, 1, "the full check ran exactly once, after the review");
		} finally {
			run.remove();
		}
	}

	const prompt = yamlBlock("spec", "prompt").replaceAll(/\s+/g, " ");
	assert.match(prompt, /No check ran before this review, in any project/, "the review is told none ran");
	assert.match(prompt, /missing check is no finding/, "the review is told what follows from it");
	assert.match(prompt, /full check runs once, after an approval/, "the review is told when the full check runs");
});

void test("a remote Epic branch that moved during the review sees nothing pushed, labelled or landed, and the verdict names the move", () => {
	const { run, fix } = mendedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		// Another clone moves the Epic branch on the bare remote while the review runs.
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
	const { run } = mendedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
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
	const { run, fix } = mendedRun({ file: "epic.txt", content: "fixed epic\n" });

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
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
	const { run, fix } = mendedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		writeFileSync(join(managerWorktree, "scratch.txt"), "work the fixes do not touch\n");

		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(remoteHead(run), fix, "the Epic branch on the bare remote stands at the fix commit");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree fast-forwarded to the fix commit");
		assert.equal(readFileSync(join(managerWorktree, "scratch.txt"), "utf8"), "work the fixes do not touch\n", "the untouched uncommitted work still stands there");
	} finally {
		run.remove();
	}
});

void test("a builder that left uncommitted changes stops before the full check, sees nothing pushed, labelled or landed, and the verdict names the changes", () => {
	const run = joinedRun();

	try {
		const reviewed = run.head();
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf c >> "$CHECK_LOG"', CHECK_LOG: log };
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("save-worktree-before-mend").status, 0);
		writeFileSync(join(run.repo, "epic.txt"), "a fix nobody committed\n");
		assert.equal(run.node("mend-config").status, 0);

		const stopped = run.node("recheck", env);
		assert.notEqual(stopped.status, 0, "the recheck stops before running on uncommitted changes");
		assert.equal(checkLog(log), "", "the full check after the review ran nothing");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /left uncommitted changes/, "the verdict comment names the uncommitted changes");
	} finally {
		run.remove();
	}
});

void test("with files the review left behind, they are set aside for the full check, the reviewed head or the builder's mends are approved, and no verdict blames the builder for them", () => {
	// The review's own running leaves both kinds of file: one git does not know, and one it does, changed.
	const cases: Array<{ label: string; builderMends: (run: Run) => string }> = [
		{ label: "no mends", builderMends: noMendFix },
		{ label: "the builder's mends", builderMends: (run) => commitMendFix(run) },
	];

	for (const current of cases) {
		const run = joinedRun();

		try {
			const managerWorktree = addEpicManagerWorktree(run);
			const env = { FACTORY_CHECK: "true" };
			assert.equal(run.node("stand-on-joined").status, 0);
			writeFileSync(join(run.repo, "coverage-report.txt"), "coverage\n");
			writeFileSync(join(run.repo, "one.txt"), "one\nleft by the review\n");
			assert.equal(run.node("save-worktree-before-mend").status, 0);
			assert.equal(run.node("review-approved-note").status, 0);
			const expected = current.builderMends(run);

			assert.equal(run.node("mend-config").status, 0, `${current.label}: mend-config allows the files the review left`);
			const rechecked = run.node("recheck", env);
			assert.equal(rechecked.status, 0, `${current.label}: the recheck runs and passes on the committed version: ${rechecked.stderr}`);
			const approved = run.node("approve-epic");
			assert.equal(approved.status, 0, `${current.label}: approve-epic approves: ${approved.stderr}`);
			assertApprovedLabels(run, expected);
			assert.equal(remoteHead(run), expected, `${current.label}: the Epic branch on the bare remote stands at the approved commit`);
			assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), expected, `${current.label}: the Epic Manager's worktree stands at the approved commit`);

			assert.equal(run.node("restore-worktree").status, 0, `${current.label}: restore-worktree runs`);
			const aside = readFileSync(join(run.artifacts, "left-by-review.patch"), "utf8");
			assert.match(aside, /coverage/, `${current.label}: the untracked file the review left is kept in the patch the full check set aside`);
			assert.match(aside, /left by the review/, `${current.label}: the tracked file the review changed is kept in that patch`);
			assert.equal(existsSync(join(run.repo, "coverage-report.txt")), false, `${current.label}: the set-aside took the untracked file out of the worktree`);
			assert.equal(readFileSync(join(run.repo, "one.txt"), "utf8"), "one\n", `${current.label}: the set-aside put the tracked file back to the committed version`);
			assert.equal(run.node("record-verdict").status, 0, `${current.label}: record-verdict runs`);
			const comment = run.comments()[0];
			assert.match(comment, /Epic is approved at/, `${current.label}: the verdict approves a commit`);
			assert.doesNotMatch(comment, /left uncommitted changes/, `${current.label}: no comment blames the builder for the review's files`);
		} finally {
			run.remove();
		}
	}
});

void test("a review that rewrites a file the Epic changed has the rewrite set aside for the full check, then lands through restore-worktree and land-epic, with and without the builder's mends", () => {
	const cases: Array<{ label: string; builderMends: (run: Run) => string }> = [
		{ label: "with no mends", builderMends: noMendFix },
		{ label: "with the builder's mends", builderMends: (run) => commitMendFix(run) },
	];

	for (const { label, builderMends } of cases) {
		const run = joinedRun();

		try {
			const managerWorktree = addEpicManagerWorktree(run);
			const env = { FACTORY_CHECK: "true" };
			assert.equal(run.node("stand-on-joined").status, 0);
			writeFileSync(join(run.repo, "epic.txt"), "rewritten by the review\n");
			assert.equal(run.node("save-worktree-before-mend").status, 0);
			assert.equal(run.node("review-approved-note").status, 0);
			const expected = builderMends(run);

			assert.equal(run.node("mend-config").status, 0, `${label}: mend-config allows the file the review rewrote`);
			assert.equal(run.node("recheck", env).status, 0, `${label}: the recheck passes on the committed version`);
			assert.equal(run.node("approve-epic").status, 0, `${label}: approve-epic approves`);
			assertApprovedLabels(run, expected);
			const stoodOn = git(run.repo, ["rev-parse", "HEAD"]).trim();

			const aside = readFileSync(join(run.artifacts, "left-by-review.patch"), "utf8");
			assert.match(aside, /rewritten by the review/, `${label}: the full check set the review's rewrite aside in the patch, keeping its text`);
			assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "the Epic's work\n", `${label}: the set-aside put epic.txt back to the committed version, the tree the check judged`);

			const restored = run.node("restore-worktree");
			assert.equal(restored.status, 0, `${label}: restore-worktree runs on the clean worktree: ${restored.stderr}`);
			assert.equal(git(run.repo, ["branch", "--show-current"]).trim(), "main", `${label}: restore-worktree put the worktree back on its starting branch`);
			assert.notEqual(git(run.repo, ["rev-parse", "HEAD"]).trim(), stoodOn, `${label}: the worktree no longer stands on the approved commit`);

			assert.equal(run.node("record-verdict").status, 0, `${label}: record-verdict runs from the starting branch`);
			assert.match(run.comments()[0], /Epic is approved at/, `${label}: the verdict approves a commit`);
			assert.doesNotMatch(run.comments()[0], /left uncommitted changes/, `${label}: no comment blames the builder for the review's files`);

			const landed = run.node("land-epic", env);
			assert.equal(landed.status, 0, `${label}: land-epic lands: ${landed.stderr} ${landed.stdout}`);
			assert.equal(git(run.remote, ["show", "main:epic.txt"]), "the Epic's work\n", `${label}: the Epic landed with its own epic.txt, not the review's rewrite`);
			assert.equal(git(run.remote, ["rev-parse", "main^{tree}"]), git(run.repo, ["rev-parse", `${expected}^{tree}`]), `${label}: what landed is the approved version's tree`);
			assert.equal(run.status(), "closed", `${label}: the real landing closed the Epic`);
			assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "the Epic's work\n", `${label}: in this worktree epic.txt holds the committed version the landing landed, never the review's rewrite`);
			assert.equal(existsSync(managerWorktree), false, `${label}: the landing removed the Epic Manager's worktree`);
		} finally {
			run.remove();
		}
	}
});

void test("after a recheck fails on a check that rewrites a file the Epic changed, a resumed Run whose recheck passes approves from the commit restore-worktree stayed on", () => {
	const run = joinedRun();

	try {
		addEpicManagerWorktree(run);
		const log = join(run.dir, "check.log");
		const failFlag = join(run.dir, "check.fail");

		const env = {
			FACTORY_CHECK: String.raw`printf 'rewritten by the review\n' > epic.txt; printf "%s\n" "$(git rev-parse HEAD)" >> "$CHECK_LOG"; test ! -f "$CHECK_FAIL"`,
			CHECK_LOG: log,
			CHECK_FAIL: failFlag,
		};

		assert.equal(run.node("stand-on-joined").status, 0);
		writeFileSync(join(run.repo, "epic.txt"), "rewritten by the review\n");
		assert.equal(run.node("save-worktree-before-mend").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		const fix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0, "mend-config allows the file the review rewrote");

		writeFileSync(failFlag, "fail\n");
		assert.notEqual(run.node("recheck", env).status, 0, "the recheck fails on the fixed version");
		const restored = run.node("restore-worktree");
		assert.equal(restored.status, 0, `restore-worktree runs after the failed recheck: ${restored.stderr}`);
		assert.match(restored.stdout, /epic\.txt/, "restore-worktree names the file that blocks its checkout");
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), fix, "restore-worktree stays on the fix commit");
		assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "rewritten by the review\n", "nothing deleted or reset the review's rewrite");
		assert.equal(run.node("record-verdict").status, 0, "record-verdict comments the failed recheck");
		assert.equal(run.comments().length, 1, "the failed recheck leaves one comment");
		assert.match(run.comments()[0], /full check after the review failed/, "the comment names the failed recheck");

		// The resumed pass: stand-on-joined and the always_run nodes rerun, the
		// completed mend-config does not, and the recheck now passes.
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
		assert.doesNotMatch(run.comments()[1], /left uncommitted changes/, "no comment blames the builder for the review's files");
		assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "rewritten by the review\n", "the review's rewrite still stands after the resumed approval");
	} finally {
		run.remove();
	}
});

void test("restore-worktree stays where it stood and shows git's reason when its checkout fails with nothing uncommitted standing here", () => {
	const run = joinedRun();

	try {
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
			label: "the Epic removed gone and the review wrote gone/x",
			takeGone: (_repo: string): void => {},
			check: String.raw`mkdir -p gone; printf 'left by the review\n' > gone/x`,
			leftover: "gone/x",
		},
		{
			label: "the Epic replaced gone with a directory and the review wrote gone/report",
			takeGone: (repo: string): void => {
				mkdirSync(join(repo, "gone"));
				writeFileSync(join(repo, "gone", "keep"), "the Epic's directory\n");
				git(repo, ["add", "gone/keep"]);
			},
			check: String.raw`printf 'left by the review\n' > gone/report`,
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
			execFileSync("bash", ["-c", variant.check], { cwd: run.repo });
			assert.equal(readFileSync(join(run.repo, variant.leftover), "utf8"), "left by the review\n", `${variant.label}: the review's own run left its file`);
			const stoodOn = git(run.repo, ["rev-parse", "HEAD"]).trim();

			const restored = run.node("restore-worktree");

			assertStayedPut(restored, variant.label);
			assert.match(restored.stdout, /would lose untracked files in them:\s+gone/, `${variant.label}: restore-worktree shows git's own reason naming the directory`);
			assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), stoodOn, `${variant.label}: restore-worktree stays on the commit it stood on`);
			assert.equal(readFileSync(join(run.repo, variant.leftover), "utf8"), "left by the review\n", `${variant.label}: nothing deleted the file the check left`);
		} finally {
			run.remove();
		}
	}
});

void test("restore-worktree still fails when bin/epic-review-save-fix fails, because that one can lose a fix", () => {
	const run = joinedRun();

	try {
		const fix = commitMendFix(run);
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

void test("a review that leaves an untracked file approves the builder's mends the same way", () => {
	const run = afterReviewRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		writeFileSync(join(run.repo, "review-leftover.txt"), "left by the review\n");
		assert.equal(run.node("save-worktree-before-mend").status, 0, "the saved list is taken after the review, so it holds the review's file");

		const fix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("approve-epic").status, 0);
		assertApprovedLabels(run, fix);
		assert.equal(remoteHead(run), fix, "the Epic branch on the bare remote stands at the fix commit");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree stands at the fix commit");

		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		const comment = run.comments()[0];
		assert.match(comment, /Epic is approved at fix commit/, "the verdict approves the fix commit");
		assert.doesNotMatch(comment, /left uncommitted changes/, "no comment blames the builder for the review's file");
	} finally {
		run.remove();
	}
});

void test("a builder that leaves changes of its own stops the Run with nothing pushed or labelled", () => {
	const cases: Array<{ label: string; checkAhead: boolean; mendFile: string; mendContent: string }> = [
		{
			label: "leaves a new file",
			checkAhead: false,
			mendFile: "mend-leftover.txt",
			mendContent: "a fix nobody committed\n",
		},
		{
			label: "edits again a file the review had already modified",
			checkAhead: true,
			mendFile: "one.txt",
			mendContent: "one\nedited again by the builder\n",
		},
	];

	for (const current of cases) {
		const run = joinedRun();

		try {
			const reviewed = run.head();
			const log = join(run.dir, "check.log");

			const env = {
				FACTORY_CHECK: 'printf c >> "$CHECK_LOG"',
				CHECK_LOG: log,
			};

			assert.equal(run.node("stand-on-joined").status, 0);

			if (current.checkAhead) {writeFileSync(join(run.repo, "one.txt"), "one\nleft by the review\n");}

			assert.equal(run.node("save-worktree-before-mend").status, 0);
			assert.equal(run.node("review-approved-note").status, 0);
			writeFileSync(join(run.repo, current.mendFile), current.mendContent);
			assert.equal(run.node("mend-config").status, 0, `${current.label}: mend-config notes the builder's own changes`);

			const stopped = run.node("recheck", env);
			assert.notEqual(stopped.status, 0, `${current.label}: the recheck stops before running`);
			assert.equal(checkLog(log), "", `${current.label}: the full check after the review ran nothing`);
			assertNothingApproved(run, reviewed, current.label);

			assert.equal(run.node("record-verdict").status, 0);
			assert.match(run.comments()[0], /left uncommitted changes/, `${current.label}: the verdict names the builder's changes`);
		} finally {
			run.remove();
		}
	}
});

/**
 * A first builder's pass that failed with an edit uncommitted, and the resume
 * after it: restore-worktree and stand-on-joined carry the Run into its second
 * pass, which does not save the worktree list again. Returns the edit's path.
 */
const failMendAndResume = (run: Run): string => {
	runSaveWorktree(run);
	const leftover = join(run.repo, "mend-leftover.txt");
	writeFileSync(leftover, "a fix nobody committed\n");
	assert.equal(run.node("restore-worktree").status, 0, "restore-worktree runs after the failed review");
	assert.equal(run.node("stand-on-joined").status, 0, "the resumed pass stands on the joined commit again");

	return leftover;
};

void test("a resumed Run whose builder leaves a failed pass's uncommitted edits standing still stops the Run", () => {
	const run = joinedRun();

	try {
		addEpicManagerWorktree(run);
		const reviewed = run.head();
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf c >> "$CHECK_LOG"', CHECK_LOG: log };
		failMendAndResume(run);

		assert.equal(run.node("mend-config").status, 0, "mend-config judges the edits against the list saved before the first mend");
		assert.notEqual(run.node("recheck", env).status, 0, "the recheck stops on the failed pass's edits");
		assert.equal(checkLog(log), "", "the full check after the review ran nothing");
		assertNothingApproved(run, reviewed, "the stopped Run");
		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /left uncommitted changes/, "the verdict names the uncommitted changes");
	} finally {
		run.remove();
	}
});

void test("a resumed Run whose builder removes or commits a failed pass's uncommitted edits is approved", () => {
	const cases: Array<{ label: string; settle: (run: Run, leftover: string) => string }> = [
		{
			label: "the resumed builder removes them",
			settle: (run, leftover) => {
				rmSync(leftover);

				return run.head();
			},
		},
		{
			label: "the resumed builder commits them",
			settle: (run) => commitMendFix(run, "mend-leftover.txt", "a fix nobody committed\n"),
		},
	];

	for (const { label, settle } of cases) {
		const run = joinedRun();

		try {
			addEpicManagerWorktree(run);
			const env = { FACTORY_CHECK: "true" };
			const expected = settle(run, failMendAndResume(run));

			assert.equal(run.node("mend-config").status, 0, `${label}: mend-config judges the edits against the list saved before the first mend`);
			assert.equal(run.node("recheck", env).status, 0, `${label}: the recheck runs on the committed version`);
			assert.equal(run.node("approve-epic").status, 0, `${label}: approve-epic approves`);
			assertApprovedLabels(run, expected);
			assert.equal(remoteHead(run), expected, `${label}: the Epic branch on the bare remote stands at the approved commit`);
			assert.equal(run.node("record-verdict").status, 0);
			assert.match(run.comments()[0], /Epic is approved at/, `${label}: the verdict approves`);
			assert.doesNotMatch(run.comments()[0], /left uncommitted changes/, `${label}: no comment blames the builder`);
		} finally {
			run.remove();
		}
	}
});

const removeNote = (_run: Run, notePath: string): void => {
	rmSync(notePath);
};

const nameJoinedCommit = (run: Run, notePath: string): void => {
	writeFileSync(notePath, readFileSync(join(run.artifacts, "epic-joined-commit"), "utf8"));
};

void test("approve-epic refuses when the recheck's passed-commit note is missing or names another commit", () => {
	const cases: Array<{ label: string; makeVersion: () => Run; tamper: (run: Run, notePath: string) => void }> = [
		{ label: "a fix commit and a missing note", makeVersion: () => mendedRun().run, tamper: removeNote },
		{ label: "a fix commit and a note naming the joined commit", makeVersion: () => mendedRun().run, tamper: nameJoinedCommit },
		{ label: "no fix and a missing note", makeVersion: () => recheckedRun(), tamper: removeNote },
	];

	for (const current of cases) {
		const run = current.makeVersion();

		try {
			addEpicManagerWorktree(run);
			const reviewed = run.head();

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

void test("a mended version's approval comment holds the fix commit's short id, whole message and changed files, and a resume adds no second comment", () => {
	const run = afterReviewRun();

	try {
		addEpicManagerWorktree(run);
		const fix = commitMendFix(run, "mend-fix.txt", "a builder's mend\n", "builder's mends for fac-9\n\nREADME now says two labels, not one.");
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		const short = git(run.repo, ["rev-parse", "--short", fix]).trim();
		assert.ok(run.comments()[0].includes(`- ${short}: builder's mends for fac-9\n\nREADME now says two labels, not one.\n  Changed files: mend-fix.txt`), "the comment holds the fix commit's short id, whole message and changed files");

		assert.equal(run.node("record-verdict").status, 0, "a resumed record-verdict runs");
		assert.equal(run.comments().length, 1, "the resumed record-verdict adds no second comment");
	} finally {
		run.remove();
	}
});

void test("a mend-config node that fails after saving the builder's commit leaves the Epic branch unmoved, and the verdict names the fix commit and the command that brings it onto the Epic branch, and that command works in the Epic Manager's worktree", () => {
	const run = afterReviewRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const fix = commitMendFix(run);
		// The recorded config mend-config restores from is gone, so it fails at
		// its restore, after saving the fix commit through the one saver.
		assert.equal(run.node("bead").status, 0);
		rmSync(join(run.artifacts, "git-config.before"));
		assert.notEqual(run.node("mend-config").status, 0, "mend-config fails at its restore");
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the ending leaves one comment on the Epic");
		const comment = run.comments()[0];
		assert.match(comment, /mend-config node failed/, "the comment names the mend-config failure");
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

void test("a failed recheck after mends leaves the Epic branch unmoved, names the fix commit and the command that brings it onto the Epic branch, and that command works in the Epic Manager's worktree", () => {
	const run = afterReviewRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const fix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0);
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
	const { run } = mendedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const fix = git(run.repo, ["rev-parse", "HEAD"]).trim();

		const firstPass = run.node("approve-epic", { BD_FAIL_LABEL_PREFIX: "epic-review-approved-on:" });
		assert.notEqual(firstPass.status, 0, "the first pass fails where its second label cannot be written");
		assert.equal(remoteHead(run), fix, "the push stood before the labelling failed");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree took the fix commit");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "no half of an approval stands");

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
	const { run, fix } = mendedRun({ noOrigin: true });

	try {
		const managerWorktree = addEpicManagerWorktree(run);

		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(run.head(), fix, "the local Epic branch stands at the fix commit");
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, "the Epic Manager's worktree stands at the fix commit");
		assert.ok(run.labels().includes(`epic-review-approved:${fix}`), "the approval label names the fix commit");
	} finally {
		run.remove();
	}
});

void test("a fix moves the Epic branch with no worktree holding it, on the remote and locally", () => {
	const { run, fix } = mendedRun();

	try {
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(remoteHead(run), fix, "the Epic branch on the bare remote stands at the fix commit");
		assert.equal(run.head(), fix, "the local Epic branch stands at the fix commit");
		assert.ok(run.labels().includes(`epic-review-approved:${fix}`), "the approval label names the fix commit");
	} finally {
		run.remove();
	}
});

void test("the final review's mend prompt lets a fresh builder on the work role mend the small things and commit, and runs no check", () => {
	const prompt = yamlBlock("mend", "prompt");

	assert.match(prompt, /\$prompts\.output\.marker_mend/, "the mend prompt carries its flows marker");
	assert.match(prompt, /\$prompts\.output\.work/, "the mend prompt opens with the builder's convention");
	assert.match(prompt, /Mend each one in\s+this pass/, "the mend prompt tells it to mend each listed small thing");
	assert.match(prompt, /one commit whose message names the Epic/, "the mend prompt keeps the one-commit convention, naming the Epic");
	assert.match(prompt, /change\s+only names, comments and documents, never what the program does/, "the mend prompt bounds it to small things");
	assert.match(prompt, /Run no check required by a flows file/, "the mend prompt runs no required check");
	assert.equal(nodeField(workflowFile, "mend", "model").scalar.includes("@work"), true, "the mend runs on the builder's role");
	assert.equal(nodeField(workflowFile, "mend", "context").scalar, "fresh", "the mend runs in a fresh session");
	assert.equal(nodeField(workflowFile, "spec", "context").scalar, "fresh", "the review runs in a fresh session");
	assert.doesNotMatch(prompt, /second reviewer/, "the mend prompt names no second reviewer");
});

void test("the final review's mend prompt receives the small findings handed to it and not the review's whole feedback", () => {
	const mendPrompt = yamlBlock("mend", "prompt");
	assert.match(mendPrompt, /\$handed-findings\.output/, "the mend prompt receives the findings left to it");
	assert.doesNotMatch(mendPrompt, /\$spec\.output\.feedback/, "the mend prompt does not receive the review's whole feedback");
	assert.doesNotMatch(mendPrompt, /\$verdict\.output/, "the mend prompt does not read the verdict step");
});

void test("when epic-review-worktree-state fails, mend-config fails with its exit code and leaves no temporary file behind", () => {
	const run = afterReviewRun();

	try {
		const helper = join(run.factoryBin, "epic-review-worktree-state");
		rmSync(helper);
		writeFileSync(helper, "#!/bin/sh\nexit 7\n", { mode: 0o755 });
		const tmpdir = join(run.dir, "tmpdir");
		mkdirSync(tmpdir, { recursive: true });

		const result = run.node("mend-config", { TMPDIR: tmpdir });

		assert.equal(result.status, 7, "mend-config fails with the failing helper's exit code");
		assert.deepEqual(readdirSync(tmpdir), [], "mend-config leaves no temporary file behind");
	} finally {
		run.remove();
	}
});

void test("a resumed recheck checks out the fix commit again, so a fix whose check fails is checked on its own tree and is never approved or pushed while it fails", () => {
	const run = joinedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const env = flaggedCheck(run.dir);
		const { CHECK_LOG: log, CHECK_FAIL: failFlag } = env;

		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("save-worktree-before-mend").status, 0);
		const fix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0);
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
	const { run } = mendedRun();

	try {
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
 * harness models the chain from the review to the verdict comment, and the landing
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
const resumedCases: Array<{ stopAt: "spec" | "mend" | "mend-config" | "recheck" | "approve-epic"; way: "fails" | "stops"; fixBefore: boolean }> = [
	{ stopAt: "spec", way: "fails", fixBefore: false },
	{ stopAt: "spec", way: "stops", fixBefore: false },
	{ stopAt: "mend", way: "fails", fixBefore: true },
	{ stopAt: "mend", way: "fails", fixBefore: false },
	{ stopAt: "mend", way: "stops", fixBefore: true },
	{ stopAt: "mend", way: "stops", fixBefore: false },
	{ stopAt: "mend-config", way: "fails", fixBefore: true },
	{ stopAt: "mend-config", way: "fails", fixBefore: false },
	{ stopAt: "mend-config", way: "stops", fixBefore: true },
	{ stopAt: "mend-config", way: "stops", fixBefore: false },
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
	// Every case starts past epic-target and the worktree save, as a Run whose
	// review approved would: no check has run yet, and the recheck is the only one.
	const startsChecked = true;
	const run = afterReviewRun();
	const label = `${current.stopAt} ${current.way} ${current.fixBefore ? "with a fix" : "without a fix"}`;

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		// The helper ran the approval note for real before this copy; the modelled
		// pass runs it again when its verdict approves, and a spec failure must
		// leave no finished-review note standing.
		rmSync(join(run.artifacts, "review-finished"), { force: true });
		const reviewed = run.head();
		const flagged = flaggedCheck(run.dir);
		const { CHECK_LOG: log, CHECK_FAIL: failFlag } = flagged;
		const guardBeforePath = join(run.artifacts, "git-config.before");

		// No check ran before the recheck, so none of its passes can skip on an earlier pass
		// of another node; the fail flag alone decides when it fails.
		const recheckEnv = current.stopAt === "recheck" ? flagged : { FACTORY_CHECK: "true" };

		const assertApprovedAt = (expected: string, contained: Array<string>): void => {
			assert.ok(run.labels().includes(`epic-review-approved:${expected}`), `${label}: the labels name the approved commit`);
			assert.ok(run.labels().includes(`epic-review-approved-on:main:${expected}`), `${label}: the base label names the approved commit`);
			assert.equal(readFileSync(join(run.artifacts, "approved"), "utf8").trim(), expected, `${label}: the approved note names the approved commit`);

			for (const ancestor of contained) {
				assert.equal(isAncestor(run.repo, ancestor, expected), true, `${label}: the approved commit contains ${ancestor}`);
			}
		};

		// What one pass's execute callback does for each modelled node. Shell
		// nodes run for real; the review is an agent, so a review ending is the
		// commit it made before it ended (it approves here, unless the
		// case stops it in the first pass), and code-map is a synthetic success
		// this harness never builds. Faults injected for the first pass only
		// (the git-config guard record gone, approve-epic's second label
		// failing) are cleared for the resumed passes, the way a resumed Run in
		// a healthy environment would find them; the recheck's fail flag is a
		// failing project check, so it stays until the case below clears it
		// between resumed passes.
		let joined = startsChecked ? readFileSync(join(run.artifacts, "epic-joined-commit"), "utf8").trim() : "";
		let fixBefore = "";
		let resumedFix = "";
		let guardBeforeSaved = "";
		let phase: "first" | "resume" = "first";

		const execute = (id: string): NodeOutcome => {
			// These ran for real before the Run was copied.
			if (startsChecked && phase === "first" && ["bead", "epic-target"].includes(id)) {return "success";}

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

				case "save-worktree-before-mend": {
					return nodeOutcomeOf(run.node("save-worktree-before-mend"));
				}

				case "verdict": {
					return nodeOutcomeOf(run.node("verdict", {}, {
						"$spec.output.approved": "true",
						"$spec.output.feedback": "Approved.",
						"$spec.output.findings": "[]",
					}));
				}

				case "review-approved-note": {
					return nodeOutcomeOf(run.node("review-approved-note"));
				}

				case "handed-findings":
				case "spec-notes": {
					return nodeOutcomeOf(run.node(id, {}, { "$verdict.output.findings": "[]" }));
				}

				case "code-map": {
					return "success";
				}

				case "spec": {
					return phase === "first" && current.stopAt === "spec"
						? current.way === "fails" ? "failure" : "stopped"
						: "success";
				}

				case "mend": {
					if (phase === "resume") {
						resumedFix = commitMendFix(run, "mend-fix-resumed.txt", "more mends after the resume\n", "builder's mends for fac-9\n\nThe resumed mends move the example.");

						return "success";
					}

					if (current.fixBefore) {fixBefore = commitMendFix(run, "mend-fix.txt", "a builder's mend\n", "builder's mends for fac-9\n\nThe first mends rename the heading.");}

					return current.stopAt === "mend"
						? current.way === "fails" ? "failure" : "stopped"
						: "success";
				}

				case "mend-config": {
					if (phase === "first" && current.stopAt === "mend-config") {
						if (current.way === "stops") {return "stopped";}

						guardBeforeSaved = readFileSync(guardBeforePath, "utf8");
						rmSync(guardBeforePath);

						return nodeOutcomeOf(run.node("mend-config"));
					}

					if (guardBeforeSaved && !existsSync(guardBeforePath)) {writeFileSync(guardBeforePath, guardBeforeSaved);}

					return nodeOutcomeOf(run.node("mend-config"));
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

						return nodeOutcomeOf(run.node("approve-epic", { BD_FAIL_LABEL_PREFIX: "epic-review-approved-on:" }));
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

		const expectedFirstComments = current.way === "stops" || current.stopAt === "spec" ? 0 : 1;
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
		assert.equal(run.labels().some((entry) => entry.startsWith("epic-review-approved")), false, `${label}: after the first pass no approval stands, whole or half`);

		if (current.way === "fails") {
			const firstComment = run.comments().at(-1) ?? "";

			if (current.stopAt === "mend" && fixBefore) {
				assertConclusion(firstComment, `The review approved the joined tree, but the builder's mends did not finish, so the full check after the review never ran and the Epic is not approved at this head against this base and nothing was landed.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the first pass comments the unfinished mends naming its fix, the review having approved");
			} else if (current.stopAt === "mend-config") {
				assertConclusion(firstComment, `The review approved the joined tree, but the mend-config node failed, so the full check after the review never ran and the Epic is not approved at this head against this base and nothing was landed.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the first pass comments the failed mend-config node");
			} else if (current.stopAt === "recheck") {
				assertConclusion(firstComment, `The review approved the joined tree, but the full check after the review failed, so the Epic is not approved at this head against this base and nothing was landed. The whole output of the full check after the review is saved at ${join(run.artifacts, "recheck-output")}.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the first pass comments the failed recheck");
			} else if (current.stopAt === "approve-epic" && fixBefore) {
				assertConclusion(firstComment, `The review approved the joined tree, and fix commit ${fixBefore} passed the full check after the review and is on Epic branch ${epicBranch}, but the approval was not fully recorded, so the Epic is not approved at fix commit ${fixBefore} against this base and nothing was landed; resuming this Run completes the approval: run 'archon workflow resume run-123 --detach'.`, "the first pass comments the push that stood while labelling failed");
				assert.doesNotMatch(firstComment, /Epic branch moved/, `${label}: the comment does not call this Run's own push a moved branch`);
			} else if (current.stopAt === "approve-epic") {
				assertConclusion(firstComment, "The review approved the joined tree and the full check after the review passed, but the approval was not fully recorded, so the Epic is not approved at this head against this base and nothing was landed.", "the first pass comments the approval labelling failed");
			}
		}

		phase = "resume";
		const resumed = runModelledPass(completed, modelledNodes, nodes, execute);
		assert.ok(resumed.ran.includes("stand-on-joined"), `${label}: stand-on-joined reruns on the resume`);
		assert.ok(resumed.ran.includes("record-verdict"), `${label}: record-verdict reruns on the resume`);
		assert.equal(resumed.ran.includes("checks"), false, `${label}: no node checks before the review on the resume either, there being none`);

		if (current.stopAt === "mend-config") {
			assert.ok(resumed.ran.indexOf("stand-on-joined") < resumed.ran.indexOf("mend-config"), `${label}: stand-on-joined finishes before the resumed mend-config runs`);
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
			assertConclusion(run.comments().at(-1) ?? "", `The review approved the joined tree, but the full check after the review failed, so the Epic is not approved at this head against this base and nothing was landed. The whole output of the full check after the review is saved at ${join(run.artifacts, "recheck-output")}.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the resumed pass comments the failed recheck");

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
			...(fixBefore ? [{ commit: fixBefore, file: "mend-fix.txt", message: "builder's mends for fac-9\n\nThe first mends rename the heading." }] : []),
			...(resumedFix ? [{ commit: resumedFix, file: "mend-fix-resumed.txt", message: "builder's mends for fac-9\n\nThe resumed mends move the example." }] : []),
		].map((part) => `- ${git(run.repo, ["rev-parse", "--short", part.commit]).trim()}: ${part.message}\n  Changed files: ${part.file}`).join("\n");

		assertConclusion(verdict, expectedApproved === reviewed ? "The review approved the joined tree and the check passed, so the Epic is approved at this head against this base." : `The review approved the joined tree and the check passed, so the Epic is approved at fix commit ${expectedApproved} against this base; the reviewed head was ${reviewed}. The builder's mends were:\n${fixDetail}`, "the last comment reports the approval, naming each fix commit's whole message and changed files");

		if (fixBefore && resumedFix) {
			assert.ok(verdict.indexOf("The first mends rename the heading.") < verdict.indexOf("The resumed mends move the example."), `${label}: the approval verdict names the mends oldest first, every commit's body included`);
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
	const run = afterReviewRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		git(run.repo, ["checkout", "-q", reviewed]);
		const divergentFix = commitMendFix(run);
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
	const run = joinedRun();

	try {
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

void test("mend-config clears a mend-left-changes note an earlier pass left when it works the note out afresh", () => {
	const run = afterReviewRun();

	try {
		commitMendFix(run);
		const leftover = join(run.repo, "leftover.txt");
		writeFileSync(leftover, "a fix nobody committed\n");
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(existsSync(join(run.artifacts, "mend-left-changes")), true, "the first pass notes the uncommitted leftovers");
		rmSync(leftover);

		assert.equal(run.node("mend-config").status, 0, "mend-config reruns and works the note out afresh");
		assert.equal(existsSync(join(run.artifacts, "mend-left-changes")), false, "the old note is cleared");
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

void test("the review and the code map wait for stand-on-joined, and no node checks before the review", () => {
	for (const id of ["spec", "code-map"]) {
		assert.ok(declaredNode(id).dependsOn.includes("stand-on-joined"), `${id} waits for stand-on-joined`);
	}

	assert.equal(epicReviewNodes().some((node) => node.id === "checks"), false, "no checks node stands before the review");
});

void test("the builder waits for the worktree saved after the verdict, and a resumed Run keeps that saved list", () => {
	const saved = declaredNode("save-worktree-before-mend");

	assert.deepEqual(saved.dependsOn, ["verdict"], "the worktree is saved after the review, whose own tests can leave files");
	assert.equal(saved.alwaysRun, false, "a resumed Run keeps the list saved before its first mend, instead of saving the failed pass's edits as already standing");
	assert.ok(declaredNode("mend").dependsOn.includes("save-worktree-before-mend"), "the builder waits for the saved list");
	assert.match(yamlBlock("save-worktree-before-mend", "bash"), /epic-review-worktree-state/, "the saving node makes its list through the one helper");
	assert.match(yamlBlock("mend-config", "bash"), /epic-review-worktree-state/, "mend-config makes the same list through the same helper");
});

void test("review-withheld waits for the verdict and runs when the round was refused", () => {
	const withheld = declaredNode("review-withheld");

	assert.ok(withheld.dependsOn.includes("verdict"), "review-withheld waits for the verdict that settled the round");
	assert.equal(nodeField(workflowFile, "review-withheld", "when").scalar, `"$verdict.output.next != 'done'"`, "it runs only on a refusal");
});

void test("mend-config and restore-worktree save the fix commit through the one saver", () => {
	assert.match(yamlBlock("mend-config", "bash"), /epic-review-save-fix/);
	assert.match(yamlBlock("restore-worktree", "bash"), /epic-review-save-fix/);
});

void test("a fix that renames a file with uncommitted edits in the Epic Manager's worktree is refused before anything is pushed", () => {
	const run = afterReviewRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		git(run.repo, ["mv", "epic.txt", "renamed.txt"]);
		git(run.repo, ["commit", "-qm", "builder's mends for fac-9"]);
		const fix = git(run.repo, ["rev-parse", "HEAD"]).trim();
		assert.equal(run.node("mend-config").status, 0);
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
	const { run } = mendedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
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
	const { run, fix } = mendedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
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
	const { run, fix } = mendedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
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
	const run = afterReviewRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		const reviewed = run.head();
		const fix = commitMendFix(run);
		writeFileSync(join(run.repo, "leftover.txt"), "a fix nobody committed\n");
		assert.equal(run.node("mend-config").status, 0);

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

void test("a refused push with no worktree holding the Epic branch puts the local branch back at its earlier head", () => {
	const { run, fix } = mendedRun();

	try {
		const reviewed = run.head();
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


void test("record-verdict comments that the builder's mends did not finish when the builder committed mends and then failed, naming the fix commit and the command, the review having approved", () => {
	const run = afterReviewRun();

	try {
		const fix = commitMendFix(run);
		// The verdict approved, so its note stands; the builder fails after
		// committing, mend-config never runs, and restore-worktree saves its fix
		// before leaving the commit.
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(existsSync(join(run.artifacts, "mend-config-reached")), false, "mend-config never ran");
		assert.equal(readFileSync(join(run.artifacts, "fix-commit"), "utf8").trim(), fix, "restore-worktree saved the fix commit");

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the unfinished mends leave one comment on the Epic");
		assert.match(run.comments()[0], /builder's mends did not finish/, "the comment says the builder's mends did not finish");
		assert.match(run.comments()[0], /Review: approved\./, "the verdict prefix says the review approved");
		assert.doesNotMatch(run.comments()[0], /Review: did not finish/, "the verdict prefix does not claim the review did not finish");
		assert.match(run.comments()[0], new RegExp(fix), "the comment names the fix commit");
		assert.equal(keptFixCommand(run.comments()[0]), `git merge --ff-only ${fix}`, "the comment names the command that brings the fix commit onto the Epic branch");
	} finally {
		run.remove();
	}
});

void test("record-verdict comments that the builder's mends did not finish when the builder failed and committed nothing, the review having approved", () => {
	const run = afterReviewRun();

	try {
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("restore-worktree").status, 0);

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the unfinished mends leave one comment on the Epic, though no fix commit exists to name");
		assert.match(run.comments()[0], /builder's mends did not finish/, "the comment says the builder's mends did not finish");
		assert.match(run.comments()[0], /Review: approved\./, "the verdict prefix says the review approved");
		assert.doesNotMatch(run.comments()[0], /git merge --ff-only/, "no fix commit exists, so no bringing command is named");
	} finally {
		run.remove();
	}
});

void test("record-verdict writes nothing when the review did not finish and left no fix commit", () => {
	const run = joinedRun();

	try {
		// No verdict approved in this harness run, so no review-approved-note ran:
		// the review itself never finished, which is the ending this test judges.
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("save-worktree-before-mend").status, 0);
		assert.equal(run.node("restore-worktree").status, 0);

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 0, "no verdict was reached and no fix exists to name, so nothing is commented");
	} finally {
		run.remove();
	}
});

void test("a resumed record-verdict adds no second copy of the same ending and reports an ending that differs", () => {
	const run = afterReviewRun();

	try {
		const fix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0);
		assert.notEqual(run.node("recheck", { FACTORY_CHECK: "false" }).status, 0, "the recheck fails on the fixed version");
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the failed recheck leaves one comment");
		assert.match(run.comments()[0], /full check after the review failed/, "the comment names the failed recheck");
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
	const run = recheckedRun();

	try {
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

void test("mend-config refuses when the worktree stands on neither the joined commit nor a commit built on it", () => {
	const run = afterReviewRun();

	try {
		const reviewed = run.head();
		git(run.repo, ["checkout", "-q", reviewed]);

		const refused = run.node("mend-config");

		assert.notEqual(refused.status, 0, "mend-config refuses a worktree off the joined commit");
		assert.match(refused.stderr, /does not stand on the joined commit or a commit built on it/, "the refusal is one plain sentence");
		assert.match(readFileSync(join(run.artifacts, "refused"), "utf8"), /does not stand on the joined commit/, "the refusal is saved for the verdict");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");
	} finally {
		run.remove();
	}
});

/**
 * record-verdict's ending for every combination of the full check after the review, a saved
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

	const checkOutcomes: Array<CheckAfterReviews> = ["PASSED", "FAILED", "STOPPED", "never ran"];

	// The branches are put in place once, and each outcome of the check, which is only files the
	// node reads, is then judged on them.
	const runCase = (options: { noOrigin: boolean; hasFix: boolean; position: BranchPosition }): void => {
		const place = `${options.noOrigin ? "no origin: " : ""}${options.hasFix ? "a saved fix commit" : "no saved fix commit"}, Epic branch ${options.position}`;
		const run = joinedRun({ noOrigin: options.noOrigin });

		try {
			const reviewed = run.head();
			const baseCommit = readFileSync(join(run.artifacts, "epic-base-commit"), "utf8").trim();
			const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();

			let fix = "";

			if (options.hasFix) {
				fix = commitMendFix(run);
				writeFileSync(join(run.artifacts, "fix-commit"), `${fix}\n`);
			}

			writeFileSync(join(run.artifacts, "review-finished"), "the review finished\n");
			writeFileSync(join(run.artifacts, "mend-config-reached"), "mend-config reached\n");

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
			assert.equal(run.head(), expectedLocal, `${place}: the setup leaves the local Epic branch where the case puts it`);

			if (expectedRemote !== undefined) {
				assert.equal(remoteHead(run), expectedRemote, `${place}: the setup leaves origin's Epic branch where the case puts it`);
			}

			for (const check of checkOutcomes) {
				const label = `check ${check}, ${place}`;
				run.clearComments();

				for (const name of ["recheck-result", "recheck-output"]) {rmSync(join(run.artifacts, name), { force: true });}

				if (check === "never ran") {
					writeFileSync(join(run.artifacts, "check-result"), "PASSED\n");
				} else {
					writeFileSync(join(run.artifacts, "check-result"), `${check}\n`);
					writeFileSync(join(run.artifacts, "recheck-result"), `${check}\n`);

					if (check !== "PASSED") {
						writeFileSync(join(run.artifacts, "recheck-output"), "the output of the full check after the review\n");
					}
				}

				const result = run.node("record-verdict");
				assert.equal(result.status, 0, `${label}: record-verdict runs: ${result.stderr}`);
				assert.equal(run.comments().length, 1, `${label}: record-verdict leaves one comment`);
				const comment = run.comments()[0];

				const prefixCheck = check === "never ran" ? "PASSED" : check;
				const expectedPrefix = `Epic review verdict in Run run-123 (factory-epic-review): base branch main at ${baseCommit}, Epic branch ${epicBranch} head ${reviewed}, joined tree ${joinedTree}. Check: ${prefixCheck}. Review: approved.`;

				const fixNote = options.hasFix && options.position !== "at the fix commit on the Epic branch"
					? fixNoteFor(fix)
					: "";

				const recheckOutput = join(run.artifacts, "recheck-output");
				let conclusion: string;

				if (options.position === "at the fix commit on the Epic branch" && check === "PASSED") {
					conclusion = `The review approved the joined tree, and fix commit ${fix} passed the full check after the review and is on Epic branch ${epicBranch}, but the approval was not fully recorded, so the Epic is not approved at fix commit ${fix} against this base and nothing was landed; resuming this Run completes the approval: run 'archon workflow resume run-123 --detach'.`;
				} else if (options.position === "at another head") {
					conclusion = `The review approved the joined tree, but the Epic branch moved since the review approved head ${reviewed} (it now stands at ${other}), so that approval labels nothing; a fresh epic review must approve the new head.`;
				} else if (check === "FAILED") {
					conclusion = `The review approved the joined tree, but the full check after the review failed, so the Epic is not approved at this head against this base and nothing was landed. The whole output of the full check after the review is saved at ${recheckOutput}.`;
				} else if (check === "STOPPED") {
					conclusion = `The review approved the joined tree, but the full check after the review was stopped before it finished, so the check never ran to a result and the Epic is not approved at this head against this base and nothing was landed. The whole output of the full check after the review is saved at ${recheckOutput}.`;
				} else if (check === "PASSED") {
					conclusion = "The review approved the joined tree and the full check after the review passed, but the approval was not fully recorded, so the Epic is not approved at this head against this base and nothing was landed.";
				} else {
					conclusion = "The review approved the joined tree, but the mend-config node failed, so the full check after the review never ran and the Epic is not approved at this head against this base and nothing was landed.";
				}

				assert.equal(comment, `${expectedPrefix} ${conclusion}${fixNote}`, `${label}: the whole comment:\n--- comment ---\n${comment}\n--- expected ---\n${expectedPrefix} ${conclusion}${fixNote}`);

				if (check !== "PASSED") {
					assert.doesNotMatch(comment, /passed the full check after the review/, `${label}: the comment never says the full check after the review passed`);
					assert.doesNotMatch(comment, /full check after the review passed/, `${label}: the comment never says the full check after the review passed`);
				}

				if (options.position !== "at the fix commit on the Epic branch") {
					assert.doesNotMatch(comment, /passed the full check after the review and is on Epic branch/, `${label}: the comment never says the fix is on the Epic branch`);
				}

				if (options.hasFix && options.position === "at the fix commit on the Epic branch") {
					assert.doesNotMatch(comment, new RegExp(`git merge --ff-only ${fix}`), `${label}: the comment never tells the reader to bring over a fix the Epic branch already has`);
				}

				if ((check === "FAILED" || check === "STOPPED") && options.position !== "at another head") {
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
			}
		} finally {
			run.remove();
		}
	};

	for (const noOrigin of [false, true]) {
		for (const hasFix of [false, true]) {
			const positions: Array<BranchPosition> = [
				"at the reviewed head",
				...(hasFix ? ["at the fix commit on the Epic branch" as const] : []),
				...(hasFix && !noOrigin ? ["at the fix commit locally only" as const] : []),
				"at another head",
			];

			for (const position of positions) {runCase({ noOrigin, hasFix, position });}
		}
	}
});

void test("after a failed recheck, an Epic Manager who brings the fix commit onto the Epic branch and resumes a still-failing check is told the check failed, with or without a push", () => {
	for (const pushed of [false, true]) {
		const label = pushed ? "the Epic Manager pushed the fix" : "the Epic Manager did not push the fix";
		const run = joinedRun();

		try {
			const managerWorktree = addEpicManagerWorktree(run);
			const reviewed = run.head();
			const failingEnv = flaggedCheck(run.dir);
			const { CHECK_LOG: log, CHECK_FAIL: failFlag } = failingEnv;

			assert.equal(run.node("stand-on-joined").status, 0, `${label}: stand-on-joined stands on the joined commit`);
			assert.equal(run.node("review-approved-note").status, 0);
			assert.deepEqual(run.node("save-worktree-before-mend").status, 0, `${label}: the worktree is saved before the builder`);
			const fix = commitMendFix(run);
			assert.equal(run.node("mend-config").status, 0, `${label}: mend-config saves the fix commit`);
			writeFileSync(failFlag, "fail\n");
			assert.notEqual(run.node("recheck", failingEnv).status, 0, `${label}: the recheck fails on the fixed version`);
			assert.equal(run.node("restore-worktree").status, 0, `${label}: restore-worktree runs after the failed recheck`);
			assert.equal(run.node("record-verdict").status, 0, `${label}: record-verdict comments the failed recheck`);
			assert.equal(run.comments().length, 1, `${label}: the failed recheck leaves one comment`);

			const firstComment = run.comments()[0];
			const fixNote = fixNoteFor(fix);
			const failedConclusion = `The review approved the joined tree, but the full check after the review failed, so the Epic is not approved at this head against this base and nothing was landed. The whole output of the full check after the review is saved at ${join(run.artifacts, "recheck-output")}.`;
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

			const completed = new Set(["bead", "epic-target", "stand-on-joined", "code-map", "spec", "verdict", "handed-findings", "spec-notes", "save-worktree-before-mend", "mend", "mend-config", "restore-worktree", "record-verdict"]);

			const execute = (id: string): NodeOutcome => {
				switch (id) {
					case "bead":
					case "epic-target":
					case "stand-on-joined":
					case "save-worktree-before-mend":
					case "restore-worktree":
					case "record-verdict": {
						return nodeOutcomeOf(run.node(id));
					}

					case "code-map":
					case "spec":
					case "verdict":
					case "review-approved-note":
					case "handed-findings":
					case "spec-notes":
					case "mend": {
						return "success";
					}

					case "mend-config": {
						return nodeOutcomeOf(run.node("mend-config"));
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
			assert.equal(resumed.ran.includes("checks"), false, `${label}: no checks node ran on the resume, there being none`);
			assert.equal(resumed.ran.includes("mend"), false, `${label}: the completed builder's pass is skipped on the resume`);
			assert.equal(resumed.ran.includes("verdict"), false, `${label}: the completed verdict is skipped on the resume`);
			assert.equal(resumed.ran.includes("mend-config"), false, `${label}: the completed mend-config node is skipped on the resume`);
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
			assert.doesNotMatch(secondComment, /passed the full check after the review and is on Epic branch/, `${label}: the latest comment never says the fix passed the check and is on the Epic branch`);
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
	const run = afterReviewRun();

	try {
		assert.equal(run.node("mend-config").status, 0);
		writeFileSync(join(run.artifacts, "recheck-result"), "PASSED\n");

		const failed = run.node("recheck", { FACTORY_CHECK: "" });

		assert.notEqual(failed.status, 0, "the recheck fails before any check runs");
		assert.equal(existsSync(join(run.artifacts, "recheck-result")), false, "the earlier recheck-result was cleared when the recheck started");
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the ending leaves one comment");
		assert.ok(run.comments()[0].endsWith("The review approved the joined tree, but the mend-config node failed, so the full check after the review never ran and the Epic is not approved at this head against this base and nothing was landed."), "the comment reads as a pass whose check never ran, not as the earlier pass's PASSED");
		assert.doesNotMatch(run.comments()[0], /full check after the review passed/, "the comment never says the full check after the review passed");
	} finally {
		run.remove();
	}
});
