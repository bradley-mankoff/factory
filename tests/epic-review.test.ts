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
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
	when?: string;
	/** The loop_group this node stands inside, or undefined at the Workflow's own level. */
	loopOf?: string;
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

	let loopOf: string | undefined;

	for (const [at, line] of lines.entries()) {
		const loopStart = /^ {2}- id: (\S+)\s*$/.exec(line);

		if (loopStart && lines.slice(at + 1, at + 4).some((following) => following.includes("loop_group:"))) {loopOf = loopStart[1];}

		const id = /^(\s*)- id: (\S+)\s*$/.exec(line);

		if (id) {
			const indent = id[1].length;
			current = { id: id[2], dependsOn: [], alwaysRun: false, triggerRule: "all_success", loopOf: indent >= 8 ? loopOf : undefined };
			nodes.push(current);
			continue;
		}

		if (!current) {continue;}

		const depends = /^\s*depends_on: \[([^\]]*)\]/.exec(line);

		if (depends) {current.dependsOn = depends[1].split(",").map((part) => part.trim()).filter(Boolean);}

		if (line.trim() === "always_run: true") {current.alwaysRun = true;}

		const when = /^\s*when: (.+)$/.exec(line);

		if (when) {current.when = when[1];}

		const trigger = /^\s*trigger_rule: (\S+)/.exec(line);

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

	for (const name of ["bead", "epic-branch-fetch", "factory", "epic-branch-move", "git-config-guard", "epic-review-artifact", "epic-review-save-fix", "epic-review-clean-worktree", "epic-review-moved-head", "epic-review-verdict-prefix", "epic-review-fix-note", "review-findings", "review-verdict", "protected-target", "full-check", "full-check-record"]) {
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
 * A copy of a Run past its review and the cleaning before its mending builder: no check ran
 * before the review, so the joined tree stands as epic-target left it, and stand-on-joined
 * saved the not-run check note.
 */
const afterReviewRun = (ground: Ground = {}): Run => runIn(copyOf(`after-review ${JSON.stringify(ground)}`, () => {
	const run = joinedRun(ground);
	assert.equal(run.node("stand-on-joined").status, 0);
	assert.equal(run.node("review-approved-note").status, 0);
	assert.equal(run.node("clean-before-mend").status, 0);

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
 * The nodes from the joined tree to the builder: stand-on-joined, then the node that cleans
 * the worktree directly before the builder. The review between the two is an agent, so a test
 * that needs its leftovers leaves them itself before the cleaning. No check runs here.
 */
const runCleanBeforeMend = (run: Run): void => {
	assert.equal(run.node("stand-on-joined").status, 0);
	assert.equal(run.node("review-approved-note").status, 0);
	assert.equal(run.node("clean-before-mend").status, 0);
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
	"rounds",
	"round-open",
	"code-map",
	"clean-before-repair",
	"repair",
	"repair-config",
	"spec",
	"round-next",
	"verdict",
	"review-approved-note",
	"handed-findings",
	"spec-notes",
	"clean-before-mend",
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
		assert.equal(run.node("clean-before-mend").status, 0);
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

void test("an approval that lists a broken written rule is a refusal: the verdict program comments the Epic and leaves no withheld note while a repair round follows, record-verdict adds none, and nothing is labelled or pushed", () => {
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

		assert.equal(existsSync(join(run.artifacts, "withheld")), false, "no withheld note stands while another round follows: bin/review-verdict writes it only when no round follows, and the loop repairs this refusal next");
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

void test("a check that fails after the review approves is settled by the verdict as a refusal naming Check: FAILED and the saved output, and a third such round leaves bin/finish the full check's name", () => {
	const run = afterReviewRun({ base: "review-base" });

	try {
		const baseCommit = git(run.repo, ["rev-parse", "refs/heads/review-base"]).trim();
		const joinedTree = readFileSync(join(run.artifacts, "epic-joined-tree"), "utf8").trim();
		assert.equal(run.node("mend-config").status, 0);

		// As Archon runs a round: the full check after the review fails but ends no node,
		// and the verdict step after it settles the round from that failure. This run
		// stands in its third round, so no round follows the refusal it settles.
		writeFileSync(join(run.artifacts, "spec-refusal-count"), "2\n");
		const recheck = run.node("recheck", { FACTORY_CHECK: "false" });

		assert.equal(recheck.status, 0, "a failed check records its failure and ends no node, so the verdict can settle it");
		assert.equal(readFileSync(join(run.artifacts, "check-result"), "utf8"), "FAILED\n", "the saved check result is the recheck's failure");
		assert.equal(run.comments().length, 0, "no verdict comment exists before the verdict runs");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "no approval label is written");

		const settled = run.node("verdict", {}, {
			"$spec.output.approved": "true",
			"$spec.output.feedback": "Approved.",
			"$spec.output.findings": "[]",
		});

		assert.equal(settled.status, 0, settled.stderr);
		const verdict: unknown = JSON.parse(settled.stdout);
		assert.ok(isSettledVerdict(verdict), "the verdict node prints its verdict as JSON");
		assert.equal(verdict.next, "rework", "the failed full check sends the round back even though the review approved");
		assert.ok(settled.stdout.includes(join(run.artifacts, "recheck-output")), "the repair brief the verdict prints names where the whole output is saved");
		assert.equal(run.comments().length, 1, "the refusal leaves one comment on the Epic, in its round");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "FAILED",
			reviewVerdict: "withheld",
		});
		assert.ok(comment.includes("The full check failed, although the review approved it."), "the comment says the full check failed after the review approved it");
		assert.ok(comment.includes(join(run.artifacts, "recheck-output")), "the comment names where the whole output is saved");
		assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the full check\n", "a third failed round leaves bin/finish the full check's name, written by the verdict program itself");
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "record-verdict adds no second comment to the withheld ending");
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
		assert.equal(run.node("clean-before-mend").status, 0);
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

void test("a failed full check settles no approval from stale labels an earlier Run left on the same head", () => {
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
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);

		// As Archon runs a round: the recheck fails and ends no node, and the verdict
		// settles that failure as a refusal, so approve-epic never runs and labels
		// nothing in this Run; only the earlier Run's labels stand.
		assert.equal(run.node("recheck", { FACTORY_CHECK: "false" }).status, 0, "the recheck records FAILED without failing its node");
		writeFileSync(join(run.artifacts, "spec-refusal-count"), "2\n");

		const settled = run.node("verdict", {}, {
			"$spec.output.approved": "true",
			"$spec.output.feedback": "Approved.",
			"$spec.output.findings": "[]",
		});

		assert.equal(settled.status, 0, settled.stderr);

		const result = run.node("record-verdict");

		assert.equal(result.status, 0, result.stderr);
		assert.equal(run.comments().length, 1, "the failed-check refusal leaves one verdict comment on the Epic and record-verdict adds none");
		const comment = run.comments()[0];
		assertVerdictComment(comment, {
			baseBranch: "review-base",
			baseCommit,
			epicHead: run.head(),
			joinedTree,
			checkResult: "FAILED",
			reviewVerdict: "withheld",
		});
		assert.match(comment, /withheld approval/, "the settled round is no approval, whatever an earlier Run labelled");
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
		assert.equal(run.node("clean-before-mend").status, 0);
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
		assert.equal(run.node("clean-before-mend").status, 0);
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
			runCleanBeforeMend(run);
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

		runNodes(run, ["clean-before-mend", "review-approved-note", "mend-config", "recheck", "approve-epic", "restore-worktree", "record-verdict", "land-epic"], env);

		assert.equal(checkedCommits(run).length, 1);
		assert.equal(run.status(), "closed", "the Epic landed");
		const aside = readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8");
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

		runNodes(run, ["clean-before-mend", "review-approved-note", "mend-config", "recheck", "approve-epic", "restore-worktree", "record-verdict", "land-epic"], env);

		assert.equal(checkedCommits(run).length, 1, "the full check ran once in all, landing included, though the review left files behind");
		assert.equal(run.status(), "closed", "the Epic landed");
		const aside = readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8");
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
		runCleanBeforeMend(run);

		const verdict = run.node("verdict", env, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "Half is missing.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "Half is missing." }]),
		});

		assert.equal(verdict.status, 0, verdict.stderr);
		// The review-approved note the ground helper ran stands in for an approving
		// round; a refused round never writes it, and round-open clears it at a
		// round's start, so the refused round here reads with it gone.
		rmSync(join(run.artifacts, "review-finished"), { force: true });
		runNodes(run, ["restore-worktree", "record-verdict"], env);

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

void test("no full check runs in a refused round because the recheck and the builder's mends wait for the review to approve in effect", () => {
	assert.equal(nodeField(workflowFile, "recheck", "when").scalar, `"$round-next.output == 'done'"`);
	assert.equal(nodeField(workflowFile, "mend", "when").scalar.includes("$round-next.output == 'done'"), true);
	assert.equal(nodeField(workflowFile, "handed-findings", "when").scalar, `"$round-next.output == 'done'"`);
	assert.equal(nodeField(workflowFile, "approve-epic", "when").scalar, '"$rounds.output.approved == true"', "the approval after the loop runs only on a round the verdict settled as done");
});

void test("in a project that names a Bead check, a failing full check is settled as a refusal that lands nothing, and the comment and the repair brief name its saved output", () => {
	const run = joinedRun();

	try {
		const reviewed = run.head();
		const base = git(run.remote, ["rev-parse", "main"]);
		const env = { ...withBeadCheck(run), FACTORY_CHECK: "echo 'not ok 7 - the broken test'; exit 1" };
		runCleanBeforeMend(run, env);

		// As Archon runs the round: the recheck records FAILED and ends no node, and
		// the verdict after it settles the failure as a refusal. A repair round
		// follows in the same Run, so no withheld note stands yet.
		assert.equal(run.node("mend-config", env).status, 0);
		assert.equal(run.node("recheck", env).status, 0, "the failed check ends no node, so the verdict can settle it");

		const settled = run.node("verdict", env, {
			"$spec.output.approved": "true",
			"$spec.output.feedback": "Approved.",
			"$spec.output.findings": "[]",
		});

		assert.equal(settled.status, 0, settled.stderr);
		const verdict: unknown = JSON.parse(settled.stdout);
		assert.ok(isSettledVerdict(verdict), "the verdict node prints its verdict as JSON");
		assert.equal(verdict.next, "rework", "a failed full check goes to the next round's builder");

		assertNothingApproved(run, reviewed, "a failed full check");
		assert.equal(git(run.remote, ["rev-parse", "main"]), base, "nothing landed");
		const saved = join(run.artifacts, "recheck-output");
		assert.equal(run.comments().length, 1, "the refusal leaves its comment in its round");
		assert.match(run.comments()[0], /Check: FAILED/);
		assert.ok(run.comments()[0].includes(saved), "the comment names the saved output");
		assert.ok(settled.stdout.includes(saved), "the brief for the repair builder names where the whole output is saved");
		assert.match(readFileSync(saved, "utf8"), /not ok 7 - the broken test/);
		assert.equal(existsSync(join(run.artifacts, "withheld")), false, "no withheld note stands while the repair round follows");
	} finally {
		run.remove();
	}
});

void test("in a project that names a Bead check, a resumed Run does not repeat the full check that passed on the same commit", () => {
	const run = joinedRun();

	try {
		addEpicManagerWorktree(run);
		const env = withBeadCheck(run);
		runCleanBeforeMend(run, env);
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
			runCleanBeforeMend(run);
			assert.deepEqual(checkedCommits(run), [], withBead ? "with a Bead check, no check ran before the review" : "without a Bead check, no check ran before the review");
			assert.equal(epicReviewNodes().some((node) => node.id === "checks"), false, "the Workflow has no node that checks before the review");
			assert.match(readFileSync(join(run.artifacts, "no-check-note"), "utf8"), /No check ran before the review\. The full check runs after an approval/, "the note the verdict comment carries says why");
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
		assert.equal(run.node("clean-before-mend").status, 0);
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
			assert.equal(run.node("clean-before-mend").status, 0);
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
			const aside = readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8");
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
			assert.equal(run.node("clean-before-mend").status, 0);
			assert.equal(run.node("review-approved-note").status, 0);
			const expected = builderMends(run);

			assert.equal(run.node("mend-config").status, 0, `${label}: mend-config allows the file the review rewrote`);
			assert.equal(run.node("recheck", env).status, 0, `${label}: the recheck passes on the committed version`);
			assert.equal(run.node("approve-epic").status, 0, `${label}: approve-epic approves`);
			assertApprovedLabels(run, expected);
			const stoodOn = git(run.repo, ["rev-parse", "HEAD"]).trim();

			const aside = readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8");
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

void test("after a recheck fails on a check that rewrites a file the Epic changed, the next round's repair is checked again and approves on the repair commit", () => {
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

		const approving = {
			"$spec.output.approved": "true",
			"$spec.output.feedback": "Approved.",
			"$spec.output.findings": "[]",
		};

		assert.equal(run.node("stand-on-joined").status, 0);
		writeFileSync(join(run.repo, "epic.txt"), "rewritten by the review\n");
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		const fix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0, "mend-config allows the file the review rewrote");

		// The round's full check fails: it records FAILED and ends no node, and the
		// verdict settles it as a refusal whose comment names the saved output.
		writeFileSync(failFlag, "fail\n");
		assert.equal(run.node("recheck", env).status, 0, "the failed check records its failure for the verdict");
		assert.equal(readFileSync(join(run.artifacts, "recheck-result"), "utf8"), "FAILED\n");
		const refused = run.node("verdict", {}, approving);
		assert.equal(refused.status, 0, refused.stderr);
		assert.equal(run.comments().length, 1, "the refusal leaves its comment in its round");
		assert.match(run.comments()[0], /Check: FAILED/, "the comment names the failed check");
		assert.ok(run.comments()[0].includes(join(run.artifacts, "recheck-output")), "the comment names the saved output");

		const restored = run.node("restore-worktree");
		assert.equal(restored.status, 0, `restore-worktree runs: ${restored.stderr}`);
		assert.match(restored.stdout, /epic\.txt/, "restore-worktree names the file that blocks its checkout");
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), fix, "restore-worktree stays on the fix commit");

		// The next round, as Archon runs it: round-open, the repair builder's commit,
		// repair-config saving it, then the approval path with the check passing.
		assert.equal(run.node("round-open").status, 0);
		const repairFix = commitMendFix(run, "repair-fix.txt", "the repair\n", "builder's repairs for fac-9");
		const repaired = run.node("repair-config", {}, { "$repair.output": "'Repaired the broken check.'" });
		assert.equal(repaired.status, 0, repaired.stderr);
		assert.equal(readFileSync(join(run.artifacts, "fix-commit"), "utf8").trim(), repairFix, "repair-config saves the repair commit over the mend commit");

		rmSync(failFlag);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0, "mend-config allows the file the review rewrote again");
		assert.equal(run.node("recheck", env).status, 0, "the recheck passes on the repair commit");
		const settled = run.node("verdict", {}, approving);
		assert.equal(settled.status, 0, settled.stderr);
		assert.equal(run.node("approve-epic").status, 0, "approve-epic approves the repair commit");
		assertApprovedLabels(run, repairFix);
		assert.equal(remoteHead(run), repairFix, "the Epic branch on the bare remote stands at the repair commit");
		assert.equal(run.node("restore-worktree").status, 0, "restore-worktree runs again");
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), repairFix, "restore-worktree still stays on the repair commit");
		assert.equal(run.node("record-verdict").status, 0, "record-verdict reports the approval");
		assert.equal(run.comments().length, 2, "the approval leaves its own comment after the refusal");
		assert.match(run.comments()[1], /Epic is approved at fix commit/, "the approval comment approves the repair commit");
		assert.match(run.comments()[1], new RegExp(repairFix), "the approval comment names the repair commit");
		assert.doesNotMatch(run.comments()[1], /left uncommitted changes/, "no comment blames the builder for the review's files");
		assert.equal(readFileSync(join(run.repo, "epic.txt"), "utf8"), "rewritten by the review\n", "the review's rewrite still stands after the approval");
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
	const run = joinedRun();

	try {
		const managerWorktree = addEpicManagerWorktree(run);
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		writeFileSync(join(run.repo, "review-leftover.txt"), "left by the review\n");
		assert.equal(run.node("clean-before-mend").status, 0, "the worktree is cleaned after the review, so the review's file goes into the patch, not the builder's tree");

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

			assert.equal(run.node("clean-before-mend").status, 0);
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
 * pass. The caller then runs the resumed round's opening and cleanings, as
 * Archon does, before the repeated builder acts. Returns the edit's path.
 */
const failMendAndResume = (run: Run): string => {
	runCleanBeforeMend(run);
	const leftover = join(run.repo, "mend-leftover.txt");
	writeFileSync(leftover, "a fix nobody committed\n");
	assert.equal(run.node("restore-worktree").status, 0, "restore-worktree runs after the failed review");
	assert.equal(run.node("stand-on-joined").status, 0, "the resumed pass stands on the joined commit again");

	return leftover;
};

/** The resumed round's opening and the cleanings before its builders, in Archon's order. */
const resumeCleanings = (run: Run): void => {
	assert.equal(run.node("round-open").status, 0, "the resumed round opens again");
	assert.equal(run.node("clean-before-repair").status, 0, "the resumed round cleans before its repair builder");
	assert.equal(run.node("review-approved-note").status, 0);
	assert.equal(run.node("clean-before-mend").status, 0, "the resumed round cleans before its mending builder");
};

void test("a resumed Run cleans a failed pass's uncommitted edits into the patch before the repeated builder, and approves without them", () => {
	const run = joinedRun();

	try {
		addEpicManagerWorktree(run);
		const reviewed = run.head();
		const log = join(run.dir, "check.log");
		const env = { FACTORY_CHECK: 'printf c >> "$CHECK_LOG"', CHECK_LOG: log };
		const leftover = failMendAndResume(run);
		resumeCleanings(run);

		assert.equal(existsSync(leftover), false, "the failed pass's edit is out of the worktree before the repeated builder starts");
		assert.match(readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8"), /a fix nobody committed/, "the failed pass's edit is kept in the patch");
		assert.equal(run.node("mend-config").status, 0, "mend-config sees the clean worktree the repeated builder started from");
		assert.equal(existsSync(join(run.artifacts, "mend-left-changes")), false, "no builder is blamed for the cleaned edit");
		assert.equal(run.node("recheck", env).status, 0, "the recheck runs on the committed version");
		assert.equal(checkLog(log), "c", "the full check after the review ran once");
		assert.equal(run.node("approve-epic").status, 0, "approve-epic approves the joined commit");
		assertApprovedLabels(run, reviewed);
		assert.equal(remoteHead(run), reviewed, "nothing but the reviewed head was pushed");
		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments()[0], /Epic is approved at this head/, "the verdict approves without the cleaned edit");
		assert.doesNotMatch(run.comments()[0], /left uncommitted changes/, "no comment blames a builder");
		assert.doesNotMatch(run.comments()[0], /mend-leftover/, "the approval names no file the patch holds");
	} finally {
		run.remove();
	}
});

void test("a resumed Run whose builder removes or commits a failed pass's uncommitted edits is approved", () => {
	const cases: Array<{ label: string; settle: (run: Run, leftover: string) => string }> = [
		{
			label: "the resumed builder removes them",
			settle: (run, leftover) => {
				rmSync(leftover, { force: true });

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
			const leftover = failMendAndResume(run);
			resumeCleanings(run);
			const expected = settle(run, leftover);

			assert.equal(run.node("mend-config").status, 0, `${label}: mend-config sees only what the repeated builder left`);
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
		assert.equal(failed.status, 0, "the failed check records FAILED and ends no node, so the verdict settles it");
		writeFileSync(join(run.artifacts, "spec-refusal-count"), "2\n");

		const settled = run.node("verdict", {}, {
			"$spec.output.approved": "true",
			"$spec.output.feedback": "Approved.",
			"$spec.output.findings": "[]",
		});

		assert.equal(settled.status, 0, settled.stderr);
		assert.equal(run.node("restore-worktree").status, 0);

		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 2, "the third-round refusal and the repairs it left behind each leave a comment");
		assert.match(run.comments()[0], /Check: FAILED/, "the refusal comment names the failed check");
		const comment = run.comments()[1];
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

	assert.match(prompt, /\$prompts\.output\.work/, "the mend prompt opens with the builder's convention");
	assert.match(prompt, /Mend each one in\s+this pass/, "the mend prompt tells it to mend each listed small thing");
	assert.match(prompt, /one commit whose message names the Epic/, "the mend prompt keeps the one-commit convention, naming the Epic");
	assert.match(prompt, /change\s+only names, comments and documents, never what the program does/, "the mend prompt bounds it to small things");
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

void test("when epic-review-clean-worktree fails, the node cleaning before the builder fails with its exit code and removes nothing", () => {
	const run = afterReviewRun();

	try {
		const helper = join(run.factoryBin, "epic-review-clean-worktree");
		rmSync(helper);
		writeFileSync(helper, "#!/bin/sh\nexit 7\n", { mode: 0o755 });
		writeFileSync(join(run.repo, "review-leftover.txt"), "left by the review\n");

		const result = run.node("clean-before-mend");

		assert.equal(result.status, 7, "the cleaning node fails with the failing helper's exit code");
		assert.equal(readFileSync(join(run.repo, "review-leftover.txt"), "utf8"), "left by the review\n", "a cleaning that did not finish took nothing out of the worktree");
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
		assert.equal(run.node("clean-before-mend").status, 0);
		const fix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0);
		writeFileSync(failFlag, "fail\n");
		assert.equal(run.node("recheck", env).status, 0, "the recheck records FAILED without failing its node while the check fails on the fix");
		assert.equal(readFileSync(join(run.artifacts, "recheck-result"), "utf8"), "FAILED\n");
		// The restore the Run does before a resume puts this worktree back on its starting branch,
		// standing on neither the joined commit nor the fix.
		assert.equal(run.node("restore-worktree").status, 0);
		assert.notEqual(git(run.repo, ["rev-parse", "HEAD"]).trim(), fix, "the restored worktree no longer stands on the fix commit");

		assert.equal(run.node("recheck", env).status, 0, "the resumed recheck records FAILED again while the check fails");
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
	loopVerdictNext?: () => string,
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

	const byLayer = (list: Array<EpicReviewNode>): Array<EpicReviewNode> => list
		.map((node, at) => ({ node, at }))
		.sort((a, b) => layerOf(a.node.id) - layerOf(b.node.id) || a.at - b.at)
		.map(({ node }) => node);

	const innerNodes = byLayer(inFileOrder.filter((node) => node.loopOf !== undefined));
	const ordered = byLayer(inFileOrder.filter((node) => node.loopOf === undefined));

	const state = new Map<string, "success" | "failure" | "skipped">();
	const ran: Array<string> = [];
	let stoppedAt: string | undefined;

	// One pass through the loop group the way Archon runs it: the repair step is
	// skipped in the first round and runs from the second, every round reruns the
	// steps inside, three rounds at most, and a round whose verdict sends work back
	// only ends the loop when the rounds run out. `completed` is what a resume in a
	// later pass starts from: the first round continues where it stopped, later
	// rounds start their steps afresh. Returns true when a step stopped the pass.
	const runLoop = (loopNode: EpicReviewNode): boolean => {
		if (priorSuccess.has(loopNode.id)) {
			state.set(loopNode.id, "success");

			return false;
		}

		for (let iteration = 1; iteration <= 3; iteration++) {
			if (iteration > 1) {
				for (const inner of innerNodes) {completed.delete(inner.id);}
			}

			const iterState = new Map<string, "success" | "failure" | "skipped">();
			let failed = false;

			for (const inner of innerNodes) {
				if (iteration === 1 && priorSuccess.has(inner.id) && !inner.alwaysRun) {
					iterState.set(inner.id, "success");
					continue;
				}

				if (inner.id === "repair" && iteration === 1) {
					iterState.set(inner.id, "skipped");
					continue;
				}

				const deps = inner.dependsOn.filter((dep) => modelled.has(dep));
				const outcomeOf = (dep: string) => iterState.get(dep) ?? state.get(dep);

				const eligible = inner.triggerRule === "all_done"
					? deps.every((dep) => outcomeOf(dep) !== undefined)
					: inner.triggerRule === "one_success"
						? deps.some((dep) => outcomeOf(dep) === "success")
						: inner.triggerRule === "none_failed_min_one_success"
							? deps.every((dep) => outcomeOf(dep) !== "failure") && deps.some((dep) => outcomeOf(dep) === "success")
							: deps.every((dep) => outcomeOf(dep) === "success");

				if (!eligible) {
					iterState.set(inner.id, "skipped");
					continue;
				}

				ran.push(inner.id);
				const outcome = execute(inner.id);

				if (outcome === "stopped") {
					stoppedAt = inner.id;

					return true;
				}

				if (outcome === "success") {
					completed.add(inner.id);
					iterState.set(inner.id, "success");
				} else {
					completed.delete(inner.id);
					iterState.set(inner.id, "failure");
					failed = true;
					break;
				}
			}

			if (failed) {
				completed.delete(loopNode.id);
				state.set(loopNode.id, "failure");

				return false;
			}

			if ((loopVerdictNext?.() ?? "done") !== "rework" || iteration === 3) {
				completed.add(loopNode.id);
				state.set(loopNode.id, "success");

				return false;
			}
		}

		return false;
	};

	for (const node of ordered) {
		if (innerNodes.some((inner) => inner.loopOf === node.id)) {
			if (runLoop(node)) {break;}

			continue;
		}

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
		let verdictNext = "";
		let failFlagWritten = false;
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

				case "clean-before-repair": {
					return nodeOutcomeOf(run.node("clean-before-repair"));
				}

				case "clean-before-mend": {
					return nodeOutcomeOf(run.node("clean-before-mend"));
				}

				case "round-open": {
					return nodeOutcomeOf(run.node("round-open"));
				}

				case "round-next": {
					const next = run.node("round-next", {}, {
						"$spec.output.approved": "true",
						"$spec.output.findings": "[]",
					});

					assert.equal(next.status, 0, next.stderr);
					assert.equal(next.stdout.trim(), "done", "the modelled review approved in effect");

					return "success";
				}

				case "repair": {
					// The repair builder in a later round: it commits its repair on the
					// commit the round stood on, and its repair settles the failing
					// check, so the flag that fails the recheck goes with it.
					if (!resumedFix) {resumedFix = commitMendFix(run, "mend-fix-resumed.txt", "more repairs after the refusal\n", "builder's repairs for fac-9\n\nThe repairs settle the refusal.");}

					rmSync(failFlag, { force: true });

					return "success";
				}

				case "repair-config": {
					return nodeOutcomeOf(run.node("repair-config", {}, { "$repair.output": "'Repaired it and committed it.'" }));
				}

				case "verdict": {
					const settled = run.node("verdict", {}, {
						"$spec.output.approved": "true",
						"$spec.output.feedback": "Approved.",
						"$spec.output.findings": "[]",
					});

					if (settled.status === 0) {
						const parsed: unknown = JSON.parse(settled.stdout);
						assert.ok(isSettledVerdict(parsed), "the verdict node prints its verdict as JSON");
						verdictNext = parsed.next;
					}

					return nodeOutcomeOf(settled);
				}

				case "review-approved-note": {
					return nodeOutcomeOf(run.node("review-approved-note"));
				}

				case "handed-findings":
				case "spec-notes": {
					return nodeOutcomeOf(run.node(id, {}, { "$spec.output.findings": "[]" }));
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
					// The modelled pass runs this step in every round it is eligible for;
					// the builder's mends are committed once, in the round that first
					// reaches it, and a later round's pass finds nothing new to mend.
					if (phase === "resume") {
						if (!resumedFix) {resumedFix = commitMendFix(run, "mend-fix-resumed.txt", "more mends after the resume\n", "builder's mends for fac-9\n\nThe resumed mends move the example.");}

						return "success";
					}

					if (current.fixBefore && !fixBefore) {fixBefore = commitMendFix(run, "mend-fix.txt", "a builder's mend\n", "builder's mends for fac-9\n\nThe first mends rename the heading.");}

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
					// The failing check's flag is written once per first pass: a repair
					// in a later round of the same pass removes it, and this step must
					// not write it back ahead of the recheck that judges the repair.
					if (phase === "first" && current.stopAt === "recheck" && !failFlagWritten) {
						writeFileSync(failFlag, "fail\n");
						failFlagWritten = true;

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
		const first = runModelledPass(completed, modelledNodes, nodes, execute, () => verdictNext);
		assert.equal(first.stoppedAt, current.way === "stops" ? current.stopAt : undefined, `${label}: the first pass ends at ${current.stopAt}`);

		if (current.way === "fails") {
			assert.ok(first.ran.includes("restore-worktree") && first.ran.includes("record-verdict"), `${label}: restore-worktree and record-verdict run after the failed node`);
		} else {
			assert.equal(first.ran.includes("restore-worktree"), false, `${label}: no later node runs after the Run stops dead`);
			assert.equal(first.ran.includes("record-verdict"), false, `${label}: no later node runs after the Run stops dead`);
		}

		// A first pass whose recheck fails now repairs inside the same Run and
		// approves there: its refusal comment and its approval comment both stand.
		const expectedFirstComments = current.stopAt === "recheck" && current.way === "fails" ? 2 : current.way === "stops" || current.stopAt === "spec" ? 0 : 1;
		assert.equal(run.comments().length, expectedFirstComments, `${label}: the first pass leaves the comments its ending earns`);

		// The first pass's comment, when it fails and leaves one, ends with the
		// full conclusion its ending earns — checked against where the remote
		// branch, the Epic Manager's worktree and the labels really stand after
		// the pass, so a conclusion the state contradicts fails beside it.

		const assertConclusion = (comment: string, expected: string, what: string): void => {
			assert.ok(comment.endsWith(expected), `${label}: ${what}:\n--- comment ---\n${comment}\n--- expected conclusion ---\n${expected}`);
		};

		const pushedFix = current.stopAt === "approve-epic" && current.way === "fails" && fixBefore ? fixBefore : "";
		const firstPassHead = current.stopAt === "recheck" && current.way === "fails" ? resumedFix : pushedFix || reviewed;
		assert.equal(remoteHead(run), firstPassHead, `${label}: after the first pass the remote Epic branch stands where the ending leaves it`);
		assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), firstPassHead, `${label}: after the first pass the Epic Manager's worktree stands where the ending leaves it`);

		if (!(current.stopAt === "recheck" && current.way === "fails")) {
			assert.equal(run.labels().some((entry) => entry.startsWith("epic-review-approved")), false, `${label}: after the first pass no approval stands, whole or half`);
		}

		if (current.way === "fails") {
			const firstComment = run.comments().at(-1) ?? "";

			if (current.stopAt === "mend" && fixBefore) {
				assertConclusion(firstComment, `The review approved the joined tree, but the builder's mends did not finish, so the full check after the review never ran and the Epic is not approved at this head against this base and nothing was landed.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the first pass comments the unfinished mends naming its fix, the review having approved");
			} else if (current.stopAt === "mend-config") {
				assertConclusion(firstComment, `The review approved the joined tree, but the mend-config node failed, so the full check after the review never ran and the Epic is not approved at this head against this base and nothing was landed.${(fixBefore ? fixNoteFor(fixBefore) : "")}`, "the first pass comments the failed mend-config node");
			} else if (current.stopAt === "recheck") {
				// The first pass went on to repair and approve, so its last comment is
				// the approval; the failed check's refusal is the first comment.
				assert.match(run.comments()[0], /Check: FAILED/, `${label}: the first pass's refusal names the failed check`);
				assertConclusion(run.comments()[0], `The whole output of the failed full check is saved at ${join(run.artifacts, "recheck-output")}.`, "the first pass's refusal names the saved output");
			} else if (current.stopAt === "approve-epic" && fixBefore) {
				assertConclusion(firstComment, `The review approved the joined tree, and fix commit ${fixBefore} passed the full check after the review and is on Epic branch ${epicBranch}, but the approval was not fully recorded, so the Epic is not approved at fix commit ${fixBefore} against this base and nothing was landed; resuming this Run completes the approval: run 'archon workflow resume run-123 --detach'.`, "the first pass comments the push that stood while labelling failed");
				assert.doesNotMatch(firstComment, /Epic branch moved/, `${label}: the comment does not call this Run's own push a moved branch`);
			} else if (current.stopAt === "approve-epic") {
				assertConclusion(firstComment, "The review approved the joined tree and the full check after the review passed, but the approval was not fully recorded, so the Epic is not approved at this head against this base and nothing was landed.", "the first pass comments the approval labelling failed");
			}
		}

		phase = "resume";
		const resumed = runModelledPass(completed, modelledNodes, nodes, execute, () => verdictNext);
		assert.ok(resumed.ran.includes("stand-on-joined"), `${label}: stand-on-joined reruns on the resume`);
		assert.ok(resumed.ran.includes("record-verdict"), `${label}: record-verdict reruns on the resume`);
		assert.equal(resumed.ran.includes("checks"), false, `${label}: no node checks before the review on the resume either, there being none`);

		if (current.stopAt === "mend-config") {
			assert.ok(resumed.ran.indexOf("stand-on-joined") < resumed.ran.indexOf("mend-config"), `${label}: stand-on-joined finishes before the resumed mend-config runs`);
		}

		if (current.stopAt === "recheck") {
			// Fails way: the first pass already repaired and approved in its second
			// round, so the resume reruns only the always-run nodes and adds no
			// comment. Stops way: the resumed pass continues the stopped round, its
			// recheck fails again while the flag stands, the verdict refuses, and
			// the next round's repair settles it and approves -- two new comments.
			assert.equal(run.comments().length, current.way === "fails" ? expectedFirstComments : 2, `${label}: the resumed pass leaves the comments its ending earns`);
			assert.equal(readFileSync(log, "utf8").trim().split("\n").at(-1), resumedFix, `${label}: the last recheck ran on the repair commit, not the restored HEAD`);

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
			...(fixBefore ? [{ commit: fixBefore, file: "mend-fix.txt" }] : []),
			...(resumedFix ? [{ commit: resumedFix, file: "mend-fix-resumed.txt" }] : []),
		].map((part) => `- ${git(run.repo, ["rev-parse", "--short", part.commit]).trim()}: ${git(run.repo, ["log", "-1", "--format=%B", part.commit]).trim()}\n  Changed files: ${part.file}`).join("\n");

		assertConclusion(verdict, expectedApproved === reviewed ? "The review approved the joined tree and the check passed, so the Epic is approved at this head against this base." : `The review approved the joined tree and the check passed, so the Epic is approved at fix commit ${expectedApproved} against this base; the reviewed head was ${reviewed}. The builder's commits were:\n${fixDetail}`, "the last comment reports the approval, naming each fix commit's whole message and changed files");

		if (fixBefore && resumedFix) {
			const mendsList = verdict.slice(verdict.indexOf("The builder's commits were:"));
			const firstShort = git(run.repo, ["rev-parse", "--short", fixBefore]).trim();
			const resumedShort = git(run.repo, ["rev-parse", "--short", resumedFix]).trim();
			assert.ok(mendsList.indexOf(firstShort) < mendsList.indexOf(resumedShort), `${label}: the approval verdict names the mends oldest first, every commit's body included`);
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

void test("the loop waits for stand-on-joined, the code map and the review hang from the round's opening step, and no node checks before the review", () => {
	assert.ok(declaredNode("rounds").dependsOn.includes("stand-on-joined"), "the loop waits for the worktree standing on the joined commit");
	assert.ok(declaredNode("code-map").dependsOn.includes("round-open"), "the code map opens its round after the step that always succeeds");
	assert.ok(declaredNode("spec").dependsOn.includes("round-open"), "the review depends on the opening step as well, so it runs in the first round when the repair is skipped");
	assert.ok(declaredNode("spec").dependsOn.includes("repair-config"), "the review waits for the repair's commit to be saved");
	assert.equal(epicReviewNodes().some((node) => node.id === "checks"), false, "no checks node stands before the review");
});

void test("each builder waits for the worktree cleaned directly before it, and a resumed Run cleans the stopped builder's edits into the patch", () => {
	const cleaning = declaredNode("clean-before-mend");
	const beforeRepair = declaredNode("clean-before-repair");

	assert.deepEqual(cleaning.dependsOn, ["handed-findings", "spec-notes", "round-next"], "the worktree is cleaned after the approval path's steps and directly before the builder");
	assert.ok(declaredNode("mend").dependsOn.includes("clean-before-mend"), "the mending builder waits for the cleaning");
	assert.deepEqual(beforeRepair.dependsOn, ["code-map"], "the repair builder's cleaning hangs from the code map");
	assert.ok(declaredNode("repair").dependsOn.includes("clean-before-repair"), "the repair builder waits for its cleaning");
	assert.match(yamlBlock("clean-before-mend", "bash"), /epic-review-clean-worktree/, "the mending builder's cleaning goes through the one program");
	assert.match(yamlBlock("clean-before-repair", "bash"), /epic-review-clean-worktree/, "the repair builder's cleaning goes through the same program");
	assert.match(yamlBlock("recheck", "bash"), /epic-review-clean-worktree/, "the full check cleans through the same program");

	// The cleaning in the order a resume runs its steps: Archon starts the failed
	// round again from round-open, so the cleaning before the builder runs again
	// with the first builder's uncommitted edits already in the worktree. They go
	// into the patch, the repeated builder starts clean, and mend-config blames
	// no builder for them.
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		writeFileSync(join(run.repo, "review-leftover.txt"), "left by the review\n");
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(existsSync(join(run.repo, "review-leftover.txt")), false, "what the review left is out of the worktree before the builder starts");
		assert.match(readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8"), /left by the review/, "what the review left is kept in the patch");
		writeFileSync(join(run.repo, "leftover.txt"), "the builder's uncommitted edit\n");
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(existsSync(join(run.artifacts, "mend-left-changes")), true, "mend-config flags the builder's uncommitted edit");

		assert.equal(run.node("round-open").status, 0, "the resumed round opens again");
		assert.equal(run.node("clean-before-repair").status, 0, "the cleaning before the builders runs again on the resume");
		assert.equal(run.node("clean-before-mend").status, 0, "the cleaning before the mending builder runs again on the resume");
		assert.equal(existsSync(join(run.repo, "leftover.txt")), false, "the stopped builder's edit is out of the worktree for the repeated builder");
		assert.match(readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8"), /the builder's uncommitted edit/, "the stopped builder's edit is kept in the patch");
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(existsSync(join(run.artifacts, "mend-left-changes")), false, "mend-config blames no builder for an edit the cleaning already took away");
	} finally {
		run.remove();
	}
});

void test("no node of its own writes the withheld note: the verdict program leaves it when no round follows, and the loop ends on its verdict", () => {
	assert.equal(epicReviewNodes().some((node) => node.id === "review-withheld"), false, "the Workflow has no review-withheld node");
	assert.equal(declaredNode("rounds").loopOf, undefined, "rounds is the loop itself");
	assert.equal(declaredNode("verdict").loopOf, "rounds", "the verdict that settles a round stands inside the loop");
	assert.equal(declaredNode("repair").loopOf, "rounds", "the repair stands inside the loop");
	assert.equal(nodeField(workflowFile, "repair", "when").scalar, `"$LOOP_PREV.verdict.output.next == 'rework'"`, "the repair runs only when the round before sent work back");
});

void test("repair-config, mend-config and restore-worktree save the fix commit through the one saver", () => {
	assert.match(yamlBlock("repair-config", "bash"), /epic-review-save-fix/);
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
		assert.equal(run.node("clean-before-mend").status, 0);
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
		assert.equal(run.node("recheck", { FACTORY_CHECK: "false" }).status, 0, "the recheck records FAILED without failing its node");
		assert.equal(readFileSync(join(run.artifacts, "recheck-result"), "utf8"), "FAILED\n");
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

void test("after a failed recheck ends the Run withheld, an Epic Manager who brings the fix commit onto the Epic branch and resumes is told the check failed and where the fix stands, with or without a push", () => {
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
			assert.equal(run.node("clean-before-mend").status, 0, `${label}: the worktree is cleaned before the builder`);
			const fix = commitMendFix(run);
			assert.equal(run.node("mend-config").status, 0, `${label}: mend-config saves the fix commit`);
			writeFileSync(failFlag, "fail\n");
			assert.equal(run.node("recheck", failingEnv).status, 0, `${label}: the recheck records FAILED on the fixed version`);
			// This refusal stands in the third round, so the loop ends withheld and
			// the verdict program leaves bin/finish the full check's name.
			writeFileSync(join(run.artifacts, "spec-refusal-count"), "2\n");

			const settled = run.node("verdict", {}, {
				"$spec.output.approved": "true",
				"$spec.output.feedback": "Approved.",
				"$spec.output.findings": "[]",
			});

			assert.equal(settled.status, 0, settled.stderr);
			assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the full check\n", `${label}: the withheld note names the full check`);
			assert.equal(run.node("restore-worktree").status, 0, `${label}: restore-worktree runs after the loop`);
			assert.equal(run.node("record-verdict").status, 0, `${label}: record-verdict names the repairs the withheld ending left`);
			assert.equal(run.comments().length, 2, `${label}: the refusal and the repairs it left behind each leave a comment`);
			assert.match(run.comments()[0], /Check: FAILED/, `${label}: the refusal's prefix names the failed check`);
			assert.ok(run.comments()[0].includes(join(run.artifacts, "recheck-output")), `${label}: the refusal names where the whole output is saved`);
			const fixNote = fixNoteFor(fix);
			assert.ok(run.comments()[1].endsWith(fixNote), `${label}: the repairs comment names the command that brings the fix over:\n--- comment ---\n${run.comments()[1]}`);
			assert.equal(remoteHead(run), reviewed, `${label}: origin still stands at the reviewed head`);

			const command = keptFixCommand(run.comments()[1]);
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

			// The resume: the loop is complete and withheld, so only the always-run
			// nodes rerun. stand-on-joined puts the worktree back on the saved fix
			// commit, and record-verdict names the fix again only while origin lacks
			// it -- with a push, the comment it already wrote stands and none is added.
			assert.equal(run.node("stand-on-joined").status, 0, `${label}: stand-on-joined reruns on the resume`);
			assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), fix, `${label}: the resumed pass stands on the saved fix commit`);
			assert.equal(run.node("record-verdict").status, 0, `${label}: record-verdict reruns on the resume`);
			assert.equal(run.comments().length, 2, `${label}: the resumed pass adds no comment: ${pushed ? "origin now has the fix, so there is no repairs comment left to write" : "the ending it already wrote is the same ending"}`);
			const latest = run.comments().at(-1) ?? "";
			assert.match(latest, /Check: FAILED/, `${label}: the latest comment's prefix names the failed check`);
			assert.doesNotMatch(latest, /passed the full check after the review and is on Epic branch/, `${label}: no comment says the fix passed the check and is on the Epic branch`);
			assert.doesNotMatch(latest, /Epic branch moved/, `${label}: no comment calls this Run's fix commit a moved branch`);
			assert.equal(run.labels().some((entry) => entry.startsWith("epic-review-approved")), false, `${label}: nothing is labelled while the check fails`);
			assert.equal(remoteHead(run), pushed ? fix : reviewed, `${label}: origin stands where the Epic Manager left it`);
			assert.equal(run.head(), fix, `${label}: the local Epic branch stands at the fix commit`);
			assert.equal(git(managerWorktree, ["rev-parse", "HEAD"]).trim(), fix, `${label}: the Epic Manager's worktree still stands at the fix commit`);
			assert.equal(readFileSync(log, "utf8").trim().split("\n").at(-1), fix, `${label}: no check ran on the resume, so the log still ends at the fix commit the recheck ran on`);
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

void test("a refusal goes to a repair builder, its repair committed on the joined commit is judged again with no check between, and a resumed second round goes on from its own last commit (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		const flagged = flaggedCheck(run.dir);

		const approving = {
			"$spec.output.approved": "true",
			"$spec.output.feedback": "Approved.",
			"$spec.output.findings": "[]",
		};

		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		// Round one: the repair step is skipped, and repair-config still runs clean.
		const firstConfig = run.node("repair-config", {}, { "$repair.output": "" });
		assert.equal(firstConfig.status, 0, firstConfig.stderr);

		const refused = run.node("verdict", {}, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "Half is missing.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "fix1-marker: half is missing" }]),
		});

		assert.equal(refused.status, 0, refused.stderr);
		const refusal: unknown = JSON.parse(refused.stdout);
		assert.ok(isSettledVerdict(refusal), "the verdict node prints its verdict as JSON");
		assert.equal(refusal.next, "rework");
		assert.ok(refused.stdout.includes("fix1-marker: half is missing"), "the repair brief holds every finding of the refusal");
		assert.equal(run.comments().length, 1, "the refusal stands on the Epic when it happens, before any repair");
		assert.ok(run.comments()[0].includes("fix1-marker: half is missing"), "the refusal comment holds the finding");

		// Round two: the repair builder commits on the joined commit, repair-config
		// saves that commit, and no check has run before the next review.
		assert.equal(run.node("round-open").status, 0);
		const repairFix = commitMendFix(run, "repair-fix.txt", "the repair\n", "builder's repairs for fac-9");
		const repaired = run.node("repair-config", {}, { "$repair.output": "Repaired the half and committed it." });
		assert.equal(repaired.status, 0, repaired.stderr);
		assert.equal(readFileSync(join(run.artifacts, "fix-commit"), "utf8").trim(), repairFix, "the repair commit is saved as this Run's fix commit");
		assert.equal(checkLog(flagged.CHECK_LOG), "", "no check ran between the repair and the next review");

		// A resume in the second round: restore-worktree put the worktree back on its
		// starting branch, and stand-on-joined puts it back on its own last commit.
		assert.equal(run.node("restore-worktree").status, 0);
		assert.notEqual(git(run.repo, ["rev-parse", "HEAD"]).trim(), repairFix, "the restored worktree no longer stands on the repair commit");
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), repairFix, "the resumed pass stands on the repair commit");

		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(run.node("recheck", flagged).status, 0, "the full check runs only after the second review approves");
		assert.deepEqual(checkLog(flagged.CHECK_LOG).trim().split("\n"), [repairFix], "the full check ran once, on the repair commit");
		const settled = run.node("verdict", {}, approving);
		assert.equal(settled.status, 0, settled.stderr);
		assert.equal(run.node("approve-epic").status, 0);
		assertApprovedLabels(run, repairFix);
		assert.equal(remoteHead(run), repairFix, "the repair commit reached the Epic branch only on approval");
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 2, "the approval leaves its comment after the refusal's");
		assert.match(run.comments()[1], /Epic is approved at fix commit/, "the approval comment names the repair commit");
	} finally {
		run.remove();
	}
});

void test("a repair that changes no file ends the Run and puts the builder's reasons on the Epic (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0);
		// The verdict that sent this repair judged the joined commit, and wrote
		// it as reviewed-commit before the repair ran. The repair session ran --
		// its flows checks kept a start tree -- and its builder committed
		// nothing, saying why in its last message.
		writeFileSync(join(run.artifacts, "reviewed-commit"), `${git(run.repo, ["rev-parse", "HEAD"]).trim()}\n`);
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repair started from\n");
		const reasons = "Every finding is wrong because each criterion already holds. No file change can settle it.";
		const refused = run.node("repair-config", {}, { "$repair.output": reasons });

		assert.notEqual(refused.status, 0, "repair-config fails the round when the repair committed nothing");
		assert.equal(run.comments().length, 1, "the reasons go on the Epic");
		assert.ok(run.comments()[0].includes("committed no repair"), "the comment says the repair committed nothing");
		assert.ok(run.comments()[0].includes(reasons), "the comment holds the builder's reasons from its last message");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");
		assert.equal(remoteHead(run), run.head(), "nothing was pushed");
	} finally {
		run.remove();
	}
});

void test("a full check that was stopped ends the Run unfinished and is no refusal (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		// The stopped helper's documented contract, stood in for at the edge: its
		// last line begins "full-check: stopped" and it exits 128 plus the signal.
		rmSync(join(run.factoryBin, "full-check"));
		writeFileSync(join(run.factoryBin, "full-check"), "#!/bin/sh\nprintf 'some check output\\nfull-check: stopped by signal 15\\n'\nexit 143\n", { mode: 0o755 });
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);

		const stopped = run.node("recheck", { FACTORY_CHECK: "true" });

		assert.notEqual(stopped.status, 0, "a stopped check fails the recheck node, so no verdict settles it");
		assert.equal(readFileSync(join(run.artifacts, "check-result"), "utf8"), "STOPPED\n", "the saved check result says the check was stopped");
		assert.equal(readFileSync(join(run.artifacts, "recheck-result"), "utf8"), "STOPPED\n");
		assert.deepEqual(run.comments(), [], "no refusal comment was left: a stopped check is no refusal");
		assert.equal(existsSync(join(run.artifacts, "withheld")), false, "no withheld note stands for a stopped check");
		assert.equal(existsSync(join(run.artifacts, "spec-refusal-count")), false, "no refusal was counted");
		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "record-verdict leaves the stopped ending on the Epic");
		assert.match(run.comments()[0], /was stopped before it finished/, "the comment says the check was stopped and never ran to a result");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");
	} finally {
		run.remove();
	}
});

void test("when a step between the approval and the full check fails before the builder, the comment does not blame the builder's mends (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		const failed = run.node("handed-findings", {}, { "$spec.output.findings": "not json" });
		assert.notEqual(failed.status, 0, "handed-findings fails the round before the builder runs");
		assert.equal(existsSync(join(run.artifacts, "mend-next")), false, "the mends-next note was never written, so no mend was ever next");

		assert.equal(run.node("record-verdict").status, 0);
		assert.equal(run.comments().length, 1, "the ending leaves one comment on the Epic");
		assert.match(run.comments()[0], /a step between the approval and the full check failed/, "the comment blames the step, not the builder");
		assert.doesNotMatch(run.comments()[0], /builder's mends did not finish/, "the comment never says the builder's mends did not finish");
	} finally {
		run.remove();
	}
});

void test("the repair step's flows ask for a changed file and the mending pass has no flows file, so a builder may leave every small thing standing (fac-as77.206.3, fac-as77.206.4)", () => {
	const flows = join(root, "workflows", "factory", "factory-epic-review", "flows");

	assert.equal(readFileSync(join(flows, "repair"), "utf8"), "changed-files\n", "a repair must change a file before its builder may finish");
	assert.equal(existsSync(join(flows, "mend")), false, "the mending pass has no flows file asking for nothing");
});

void test("every step's when names only steps it depends on, so Archon has their output when it judges the condition (fac-as77.206.3)", () => {
	for (const node of epicReviewNodes()) {
		if (!node.when) {continue;}

		for (const ref of node.when.matchAll(/\$([A-Za-z0-9_-]+)\.output/g)) {
			if (ref[1] === "LOOP_PREV") {continue;}

			assert.ok(node.dependsOn.includes(ref[1]), `${node.id}'s when reads $${ref[1]}.output but ${node.id} does not depend on ${ref[1]}: Archon judges when before that output exists and skips the step`);
		}
	}
});

void test("a Run resumed in its second round repeats the round-open but not its repair, and goes on from the repair commit it already made (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);

		const refused = run.node("verdict", {}, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "Half is missing.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "fix1-marker: half is missing" }]),
		});

		assert.equal(refused.status, 0, refused.stderr);

		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0);
		const judgedCommit = readFileSync(join(run.artifacts, "reviewed-commit"), "utf8");
		const repairFix = commitMendFix(run, "repair-fix.txt", "the repair\n", "builder's repairs for fac-9");
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repair started from\n");
		assert.equal(run.node("repair-config", {}, { "$repair.output": "Repaired the half and committed it." }).status, 0);

		// The resume, in Archon's order: restore-worktree ran, stand-on-joined put the
		// worktree back on the saved repair commit, and the failed round starts again
		// from round-open. The repeated builder finds everything already repaired,
		// changes nothing, and its flows checks fail it for that.
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), repairFix);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0, "the resumed round cleans before its builder again");
		assert.equal(readFileSync(join(run.artifacts, "reviewed-commit"), "utf8"), judgedCommit, "the repeated round-open keeps the commit the last settled review judged");
		assert.notEqual(judgedCommit.trim(), repairFix, "the repair already committed stands beyond the judged commit");
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repeated repair started from\n");
		writeFileSync(join(run.artifacts, "flows-failed.txt"), "repair: changed-files: the tree is unchanged\n");
		const repeated = run.node("repair-config", {}, { "$repair.output": "Everything is already repaired; there is nothing to change." });

		assert.equal(repeated.status, 0, repeated.stderr);
		assert.equal(run.comments().length, 1, "no second refusal is commented: the repair already committed stands");
		assert.equal(readFileSync(join(run.artifacts, "fix-commit"), "utf8").trim(), repairFix, "the Run goes on from its own last commit");
	} finally {
		run.remove();
	}
});

void test("in round two, a mend that does not finish is blamed on the mends, not on a mend-config note round one left standing (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0, "round one's mend-config leaves its reached note");
		assert.equal(run.node("recheck", { FACTORY_CHECK: "false" }).status, 0, "round one's full check fails");

		const refused = run.node("verdict", {}, {
			"$spec.output.approved": "true",
			"$spec.output.feedback": "Approved.",
			"$spec.output.findings": "[]",
		});

		assert.equal(refused.status, 0, refused.stderr);

		assert.equal(run.node("round-open").status, 0);
		assert.equal(existsSync(join(run.artifacts, "mend-config-reached")), false, "round-open clears the reached note a round leaves");
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0, "round two's builder is next, and its mends never finish");

		assert.equal(run.node("record-verdict").status, 0);
		assert.match(run.comments().at(-1) ?? "", /builder's mends did not finish/, "the comment blames the builder's mends in round two");
		assert.doesNotMatch(run.comments().at(-1) ?? "", /mend-config node failed/, "the comment never blames a mend-config that never ran in round two");
	} finally {
		run.remove();
	}
});

void test("a repair that commits part of its repair and leaves the rest uncommitted ends the Run naming the uncommitted edits (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		commitMendFix(run, "repair-fix.txt", "part of the repair\n", "builder's repairs for fac-9");
		writeFileSync(join(run.repo, "repair-leftover.txt"), "the uncommitted rest\n");
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repair started from\n");
		const refused = run.node("repair-config", {}, { "$repair.output": "Committed part of the repair; the rest is still here." });

		assert.notEqual(refused.status, 0, "repair-config ends the round on uncommitted edits the repair left");
		assert.equal(run.comments().length, 1, "the reasons go on the Epic");
		assert.ok(run.comments()[0].includes("uncommitted"), "the comment says edits were left uncommitted");
		assert.ok(run.comments()[0].includes("Committed part of the repair"), "the comment holds the builder's reasons");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");
	} finally {
		run.remove();
	}
});

void test("a Run resumed after a repair builder left edits and committed nothing starts the next builder clean, with those edits kept in the patch (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);

		const refused = run.node("verdict", {}, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "Half is missing.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "half is missing" }]),
		});

		assert.equal(refused.status, 0, refused.stderr);

		// Round two: the repair builder edits a file and commits nothing.
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0, "the worktree is cleaned directly before the repair builder");
		writeFileSync(join(run.repo, "half.txt"), "half of the repair, never committed\n");
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repair started from\n");
		const noRepair = run.node("repair-config", {}, { "$repair.output": "I edited half.txt but committed nothing." });
		assert.notEqual(noRepair.status, 0, "the first repair ends the round: it committed nothing and left its edit behind");

		// The resume, in Archon's order: the failed round starts again from its
		// first step, and the cleaning before the builder takes the stopped
		// builder's edit out of the worktree into the patch.
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0, "the resumed round cleans before its builder again");
		assert.equal(existsSync(join(run.repo, "half.txt")), false, "the next builder starts in a clean worktree");
		assert.match(readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8"), /half of the repair, never committed/, "the stopped builder's edit is kept in the patch");

		// The next builder commits the other half only. Judged against the commit
		// the last settled review judged, that is a repair, and the approval
		// names only what it committed.
		const repairFix = commitMendFix(run, "other.txt", "the other half of the repair\n", "builder's repairs for fac-9");
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repeated repair started from\n");
		const repaired = run.node("repair-config", {}, { "$repair.output": "Committed the other half." });
		assert.equal(repaired.status, 0, repaired.stderr);
		assert.equal(readFileSync(join(run.artifacts, "fix-commit"), "utf8").trim(), repairFix, "the Run goes on from the repair the next builder committed");

		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(run.node("recheck", { FACTORY_CHECK: "true" }).status, 0);
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		const comment = run.comments().at(-1) ?? "";
		assert.match(comment, /Epic is approved at fix commit/, "the resumed Run approves the committed repair");
		assert.doesNotMatch(comment, /half\.txt/, "the approval names only the committed repair, never the edit kept in the patch");
	} finally {
		run.remove();
	}
});

/** A full-check stand-in at the edge that, while its flag stands, leaves a file behind and stops the way the real check stops. */
const stoppedCheckStandIn = (run: Run): void => {
	rmSync(join(run.factoryBin, "full-check"));
	writeFileSync(join(run.factoryBin, "full-check"), `#!/bin/sh\nif [ -e "$STOP_FLAG" ]; then printf 'left by the stopped check\\n' > check-left.txt; printf 'some check output\\nfull-check: stopped by signal 15\\n'; exit 143; fi\nexec '${join(root, "bin", "full-check")}' "$@"\n`, { mode: 0o755 });
};

void test("a Run resumed after a stopped full check in round one goes on without blaming a builder for the file the check left (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		const flag = join(run.dir, "check.stop");
		stoppedCheckStandIn(run);
		const env = { FACTORY_CHECK: "true", STOP_FLAG: flag };

		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);
		writeFileSync(flag, "stop\n");
		const stopped = run.node("recheck", env);
		assert.notEqual(stopped.status, 0, "the stopped check ends the pass unfinished");
		assert.equal(existsSync(join(run.repo, "check-left.txt")), true, "the stopped check left its file in the worktree");
		rmSync(flag);

		// The resume, in Archon's order: the round starts again, the cleaning
		// before the builders takes the check's file away, and no builder is
		// blamed for it.
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0, "the resumed round cleans before its builder again");
		assert.equal(existsSync(join(run.repo, "check-left.txt")), false, "the file the stopped check left is out of the worktree");
		assert.match(readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8"), /left by the stopped check/, "the check's file is kept in the patch");
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(existsSync(join(run.artifacts, "mend-left-changes")), false, "no builder is blamed for the check's file");
		assert.equal(run.node("recheck", env).status, 0, "the resumed round checks again and passes");
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		const comment = run.comments().at(-1) ?? "";
		assert.match(comment, /Epic is approved at/, "the resumed Run approves");
		assert.doesNotMatch(comment, /left uncommitted changes/, "no comment blames a builder for the file the stopped check left");
	} finally {
		run.remove();
	}
});

void test("a Run resumed after a stopped full check in round two goes on from its repair commit without blaming a builder (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		const flag = join(run.dir, "check.stop");
		stoppedCheckStandIn(run);
		const env = { FACTORY_CHECK: "true", STOP_FLAG: flag };

		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);

		const refused = run.node("verdict", {}, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "Half is missing.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "half is missing" }]),
		});

		assert.equal(refused.status, 0, refused.stderr);

		// Round two repairs and commits, the review approves, and the full
		// check is stopped after leaving a file behind.
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0);
		const repairFix = commitMendFix(run, "repair-fix.txt", "the repair\n", "builder's repairs for fac-9");
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repair started from\n");
		assert.equal(run.node("repair-config", {}, { "$repair.output": "Repaired the half and committed it." }).status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);
		writeFileSync(flag, "stop\n");
		assert.notEqual(run.node("recheck", env).status, 0, "the stopped check ends the pass unfinished");
		assert.equal(existsSync(join(run.repo, "check-left.txt")), true, "the stopped check left its file in the worktree");
		rmSync(flag);

		// The resume, in Archon's order: stand-on-joined puts the worktree back
		// on the repair commit, the repeated round cleans before its builder,
		// and the repeated builder -- which finds everything repaired and
		// commits nothing -- is judged against the commit the last settled
		// review judged, so the repair already committed still stands.
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(git(run.repo, ["rev-parse", "HEAD"]).trim(), repairFix, "the resumed pass stands on the repair commit");
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0, "the resumed round cleans before its builder again");
		assert.equal(existsSync(join(run.repo, "check-left.txt")), false, "the file the stopped check left is out of the worktree");
		assert.match(readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8"), /left by the stopped check/, "the check's file is kept in the patch");
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repeated repair started from\n");
		const repeated = run.node("repair-config", {}, { "$repair.output": "Everything is already repaired; there is nothing to change." });
		assert.equal(repeated.status, 0, repeated.stderr);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		assert.equal(run.node("mend-config").status, 0);
		assert.equal(existsSync(join(run.artifacts, "mend-left-changes")), false, "no builder is blamed for the check's file");
		assert.equal(run.node("recheck", env).status, 0, "the resumed round checks the repair commit again and passes");
		assert.equal(run.node("approve-epic").status, 0);
		assert.equal(run.node("restore-worktree").status, 0);
		assert.equal(run.node("record-verdict").status, 0);
		const comment = run.comments().at(-1) ?? "";
		assert.match(comment, /Epic is approved at fix commit/, "the resumed Run approves the repair commit");
		assert.doesNotMatch(comment, /left uncommitted changes/, "no comment blames a builder for the file the stopped check left");
	} finally {
		run.remove();
	}
});

void test("the cleaning before a builder does not fail when git ignores the code map folder by path, and leaves the folder standing (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		mkdirSync(join(run.repo, ".code-review-graph"), { recursive: true });
		writeFileSync(join(run.repo, ".code-review-graph", "map.db"), "the code map\n");
		writeFileSync(join(run.repo, ".git", "info", "exclude"), ".code-review-graph/\n");
		writeFileSync(join(run.repo, "leftover.txt"), "left behind\n");
		writeFileSync(join(run.repo, "one.txt"), "one\nchanged and left behind\n");

		const cleaned = run.node("clean-before-repair");

		assert.equal(cleaned.status, 0, `the cleaning names no ignored path to git add: ${cleaned.stderr}`);
		assert.equal(existsSync(join(run.repo, "leftover.txt")), false, "the leftover file is out of the worktree");
		assert.equal(readFileSync(join(run.repo, "one.txt"), "utf8"), "one\n", "the changed tracked file is back to the committed version");
		assert.equal(readFileSync(join(run.repo, ".code-review-graph", "map.db"), "utf8"), "the code map\n", "the ignored map folder is left standing");
		const patch = readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8");
		assert.match(patch, /left behind/, "the leftover file is kept in the patch");
		assert.match(patch, /changed and left behind/, "the tracked change is kept in the patch");
		assert.doesNotMatch(patch, /map\.db/, "the patch holds no map folder content");

		// With nothing ignoring the folder, the same cleaning still leaves it
		// standing and takes only the builder's predecessor's leftovers away.
		writeFileSync(join(run.repo, ".git", "info", "exclude"), "");
		writeFileSync(join(run.repo, "leftover.txt"), "left behind again\n");

		const cleanedAgain = run.node("clean-before-mend");

		assert.equal(cleanedAgain.status, 0, cleanedAgain.stderr);
		assert.equal(existsSync(join(run.repo, "leftover.txt")), false, "the second leftover is out of the worktree");
		assert.equal(readFileSync(join(run.repo, ".code-review-graph", "map.db"), "utf8"), "the code map\n", "the unignored map folder is still left standing");
		assert.match(readFileSync(join(run.artifacts, "left-uncommitted.patch"), "utf8"), /left behind again/, "the second leftover is kept in the same patch");
	} finally {
		run.remove();
	}
});

void test("a repair builder that amends the earlier repair commit ends the Run in round three, naming the amended commit (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		const reviewed = run.head();

		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);

		const refused = run.node("verdict", {}, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "Half is missing.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "fix1-marker: half is missing" }]),
		});

		assert.equal(refused.status, 0, refused.stderr);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0);
		writeFileSync(join(run.repo, "f.txt"), "broken\n");
		git(run.repo, ["add", "f.txt"]);
		git(run.repo, ["commit", "-qm", "builder's repairs for fac-9"]);
		const repairFix = git(run.repo, ["rev-parse", "HEAD"]).trim();
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repair started from\n");
		assert.equal(run.node("repair-config", {}, { "$repair.output": "Repaired the half and committed it." }).status, 0, "round two's repair is saved");

		const refusedAgain = run.node("verdict", {}, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "The repair is broken.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "fix2-marker: the repair itself is broken" }]),
		});

		assert.equal(refusedAgain.status, 0, refusedAgain.stderr);

		// Round three: the builder amends round two's repair commit instead of
		// adding a commit on it. The saver cannot take a commit that does not
		// contain the saved fix, so the round ends here naming the amended
		// commit, and the refused repair is never checked out and pushed as
		// though it were the repair the review approved.
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0);
		writeFileSync(join(run.repo, "f.txt"), "repaired\n");
		git(run.repo, ["add", "f.txt"]);
		git(run.repo, ["commit", "-q", "--amend", "-m", "builder's repairs for fac-9"]);
		const amended = git(run.repo, ["rev-parse", "HEAD"]).trim();
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the round three repair started from\n");

		const ended = run.node("repair-config", {}, { "$repair.output": "Amended the repair commit." });

		assert.notEqual(ended.status, 0, "repair-config ends the round on an amended commit");
		const comment = run.comments().at(-1) ?? "";
		assert.match(comment, /amended/, "the comment on the Epic says the repair was amended");
		assert.ok(comment.includes(amended), "the comment names the amended commit, so it is not lost");
		assert.ok(comment.includes("Amended the repair commit."), "the comment holds the builder's reasons");
		assert.equal(readFileSync(join(run.artifacts, "fix-commit"), "utf8").trim(), repairFix, "the saved fix is still round two's refused repair");
		assert.equal(remoteHead(run), reviewed, "nothing was pushed");
		assert.equal(run.labels().some((label) => label.startsWith("epic-review-approved")), false, "nothing was labelled");
	} finally {
		run.remove();
	}
});

void test("a mending builder that amends its earlier mend commit is refused by mend-config, naming the amended commit (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		const mendFix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0, "the first mend commit is saved");
		writeFileSync(join(run.repo, "mend-fix.txt"), "the amended mend\n");
		git(run.repo, ["add", "mend-fix.txt"]);
		git(run.repo, ["commit", "-q", "--amend", "-m", "builder's mends for fac-9"]);
		const amended = git(run.repo, ["rev-parse", "HEAD"]).trim();

		const refused = run.node("mend-config");

		assert.notEqual(refused.status, 0, "mend-config refuses a worktree that does not stand on the saved fix commit");
		const reason = readFileSync(join(run.artifacts, "refused"), "utf8");
		assert.ok(reason.includes(amended), "the refusal names the amended commit");
		assert.ok(reason.includes(mendFix), "the refusal names the saved fix commit it superseded");
		assert.equal(readFileSync(join(run.artifacts, "fix-commit"), "utf8").trim(), mendFix, "the saved fix did not move to the amended commit");
	} finally {
		run.remove();
	}
});

void test("a mending builder that amended an earlier commit and changed the shared git config has that config put back before mend-config refuses (fac-as77.206.4)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("review-approved-note").status, 0);
		assert.equal(run.node("clean-before-mend").status, 0);
		const mendFix = commitMendFix(run);
		assert.equal(run.node("mend-config").status, 0, "the first mend commit is saved");
		writeFileSync(join(run.repo, "mend-fix.txt"), "the amended mend\n");
		git(run.repo, ["add", "mend-fix.txt"]);
		git(run.repo, ["commit", "-q", "--amend", "-m", "builder's mends for fac-9"]);
		const amended = git(run.repo, ["rev-parse", "HEAD"]).trim();
		git(run.repo, ["config", "user.name", "Changed By The Builder"]);
		assert.equal(git(run.repo, ["config", "user.name"]).trim(), "Changed By The Builder", "the setup leaves the shared config changed");

		const refused = run.node("mend-config");

		assert.notEqual(refused.status, 0, "mend-config refuses a worktree that does not stand on the saved fix commit");
		const reason = readFileSync(join(run.artifacts, "refused"), "utf8");
		assert.ok(reason.includes(amended), "the refusal names the amended commit");
		assert.ok(reason.includes(mendFix), "the refusal names the saved fix commit it superseded");
		assert.equal(git(run.repo, ["config", "user.name"]).trim(), "A Run", "the shared git config is put back before the step refuses");
	} finally {
		run.remove();
	}
});

void test("a repair that commits nothing but an empty commit ends the Run (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);

		const refused = run.node("verdict", {}, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "Half is missing.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "half is missing" }]),
		});

		assert.equal(refused.status, 0, refused.stderr);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0);
		git(run.repo, ["commit", "-q", "--allow-empty", "-m", "builder's repairs for fac-9"]);
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repair started from\n");

		const ended = run.node("repair-config", {}, { "$repair.output": "Committed, but changed no file." });

		assert.notEqual(ended.status, 0, "repair-config ends the round on a commit that changed no file");
		assert.match(run.comments().at(-1) ?? "", /changed no file/, "the comment says the repair changed no file");
	} finally {
		run.remove();
	}
});

void test("a repair builder that amends the joined commit itself ends the Run in round two, naming the amended commit (fac-as77.206.3)", () => {
	const run = joinedRun();

	try {
		assert.equal(run.node("stand-on-joined").status, 0);
		assert.equal(run.node("round-open").status, 0);

		const refused = run.node("verdict", {}, {
			"$spec.output.approved": "false",
			"$spec.output.feedback": "Half is missing.",
			"$spec.output.findings": JSON.stringify([{ class: "unmet_criterion", needs_manager: false, text: "half is missing" }]),
		});

		assert.equal(refused.status, 0, refused.stderr);
		assert.equal(run.node("round-open").status, 0);
		assert.equal(run.node("clean-before-repair").status, 0);
		writeFileSync(join(run.repo, "amended-joined.txt"), "the repair, amended onto the join\n");
		git(run.repo, ["add", "amended-joined.txt"]);
		git(run.repo, ["commit", "-q", "--amend", "-m", "builder's repairs for fac-9"]);
		const amended = git(run.repo, ["rev-parse", "HEAD"]).trim();
		writeFileSync(join(run.artifacts, "flows-start-tree"), "the tree the repair started from\n");

		const ended = run.node("repair-config", {}, { "$repair.output": "Amended the joined commit." });

		assert.notEqual(ended.status, 0, "repair-config ends the round on a commit the saver did not save");
		const comment = run.comments().at(-1) ?? "";
		assert.match(comment, /does not descend from the joined commit/, "the comment says why the saver did not save the commit");
		assert.ok(comment.includes(amended), "the comment names the amended commit, so it is not lost");
		assert.equal(existsSync(join(run.artifacts, "fix-commit")), false, "no fix commit was saved");
	} finally {
		run.remove();
	}
});
