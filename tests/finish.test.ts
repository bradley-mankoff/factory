/**
 * bin/finish is how a Run's last node reports how the Run ended (GLOSSARY.md, `Notice`).
 * It reads the notes the Run leaves in its artifacts folder — bin/land's `landing` and
 * `held`, the gated Workflow's `rejected` with the Human's reason, a withheld review's
 * `withheld` naming the review, an approved spec review's `spec-notes` count, pi-flows'
 * `flows-failed.txt`, a task's `no-commits` and
 * research's `findings.md` — composes the one Notice line and leaves it with bin/tell-pm.
 * A withheld build's Notice also counts the refusal comments on its Bead through bd
 * (fac-as77.45.2), so the harness stands in for bd there as well. The seam is the command:
 * a temporary home that receives the Notice file, a temporary artifacts folder holding the
 * notes, and the environment a Run gives its last node. Nothing here looks inside bin/finish.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { archonAnsweringWorkflowLogs } from "./fixtures/archon-logs.ts";
import { putProgram, putStandInBd } from "./fixtures/copy-template.ts";
import { herdrStandIn, recordManagers, stopManager } from "./fixtures/factory-home.ts";
import type { Bead } from "./fixtures/factory-home.ts";
import { scratchDir, trackScratch } from "./fixtures/scratch.ts";
import { commitHome, nodeBody, shellQuote } from "./fixtures/workflow.ts";

const repoRoot = join(import.meta.dirname, "..");
const finish = join(repoRoot, "bin", "finish");

// This Mac's Archon, which install.sh puts in the Factory's root: its binary and the
// provider plugins that `archon workflow test` and a live scratch run need, the same
// assumption tests/install-workflows.test.ts and tests/nodes-md.test.ts already make.
const macArchon = process.env.ARCHON_HOME ?? join(homedir(), ".local", "share", "factory", "archon");

type Harness = {
	artifacts: string;
	/** Makes the folder bin/finish runs in a git worktree on this branch, as a Run's is. */
	branch: (name: string) => void;
	/** Writes a file in the folder bin/finish runs in, uncommitted, as an agent's edit is. */
	writeUncommitted: (name: string, text: string) => void;
	/** Commits a file on the current branch, as a node's own commit is. */
	commit: (name: string, text: string) => void;
	/**
	 * Makes the folder a worktree on this branch whose head is already on a remote:
	 * the Epic branch is pushed, and this branch is cut from its head and never pushed,
	 * as an epic review Run's branch is. The worktree is clean and carries no commit
	 * that is on no remote.
	 */
	branchAtPushedHead: (name: string) => void;
	/**
	 * Makes the folder a worktree on this branch tracking a local branch at the same
	 * head, with no remote at all: `@{upstream}..HEAD` counts 0 while the commit is
	 * on no remote branch.
	 */
	branchTrackingLocalBranchAtHead: (name: string, upstream: string) => void;
	note: (name: string, text?: string) => void;
	/** Sets a note's modification time, as a note an earlier pass left it: older than a later resume. */
	ageNote: (name: string, when: Date) => void;
	/** The environment of a pass whose node outcomes file names this failed node, as Archon gives the finish node. */
	outcomes: (failedNode: string | null) => Record<string, string>;
	/** The environment of a pass with this Run transcript, which the stand-in `archon workflow logs` prints. */
	archonLogs: (lines: Array<string>) => Record<string, string>;
	/** The environment of a pass on a project with these Beads, which the stand-in bd answers from. */
	beads: (beads: Array<Bead>) => Record<string, string>;
	/** The environment of a pass on a project whose Bead fac-1 holds comments of these texts. */
	beadComments: (texts: Array<string>) => Record<string, string>;
	/** The environment of a pass on a project whose Beads database cannot be read. */
	unreadableBeads: () => Record<string, string>;
	/** Stands in for herdr on PATH, listing these panes as running with an agent in each. */
	runningPanes: (labels: Array<string>) => Record<string, string>;
	/** Records these Managers and stops their processes, as closed Managers stand in the record. */
	stoppedPanes: (labels: Array<string>) => Promise<void>;
	/** What the stand-in herdr was asked, or nothing when it was asked nothing. */
	herdrLog: () => string;
	/** The pane bin/pm-pane names for this Epic's Epic Manager (role `em`, its default), or its pane under the pre-rename label where `eo` is given. */
	managerPane: (epic: string, role?: "em" | "eo") => string;
	/** The pane bin/pm-pane names for this project's Project Manager. */
	projectManagerPane: () => string;
	/** Whether any Notice line has been left for this pane. */
	hasNotice: (pane: string) => boolean;
	run: (workflow: string, extraEnv?: Record<string, string>) => { status: number | null; stdout: string; stderr: string };
	notice: (pane: string) => string;
};

/** A temporary Mac: a home whose notices folder bin/tell-pm writes, and a Run's artifacts. */
function makeHarness(): Harness {
	const dir = scratchDir("factory-finish-");
	const home = join(dir, "home");
	const artifacts = join(dir, "artifacts");
	mkdirSync(home, { recursive: true });
	mkdirSync(artifacts, { recursive: true });
	const noticesDir = join(home, ".local", "share", "factory", "notices");

	const branch = (name: string) => {
		execFileSync("git", ["init", "-q", "-b", name, dir]);
		execFileSync("git", ["-C", dir, "config", "user.email", "test@example.com"]);
		execFileSync("git", ["-C", dir, "config", "user.name", "Test"]);
		writeFileSync(join(dir, "file.txt"), "one\n");
		// The harness keeps its home and artifacts inside this folder, where a real
		// Run's artifacts sit outside its worktree: ignore that scaffolding so a
		// clean worktree reads clean under git status --porcelain.
		writeFileSync(join(dir, ".gitignore"), "home/\nartifacts/\n.beads/\n");
		execFileSync("git", ["-C", dir, "add", "file.txt", ".gitignore"]);
		execFileSync("git", ["-C", dir, "commit", "-qm", "first"]);
	};

	const writeUncommitted = (name: string, text: string) => writeFileSync(join(dir, name), text);

	const commit = (name: string, text: string) => {
		writeFileSync(join(dir, name), text);
		execFileSync("git", ["-C", dir, "add", name]);
		execFileSync("git", ["-C", dir, "commit", "-qm", `add ${name}`]);
	};

	const branchAtPushedHead = (name: string) => {
		branch(name);
		// The harness folder is the repo, so its remote sits beside it: a bare repo
		// under the same scratch prefix, holding the branch's head as the pushed
		// Epic branch holds it. Pushing teaches this repo's origin/<name> ref, so
		// the branch's commits are on a remote while the branch itself is not.
		const remote = trackScratch(`${dir}-remote.git`);
		execFileSync("git", ["init", "-q", "--bare", remote]);
		execFileSync("git", ["-C", dir, "remote", "add", "origin", remote]);
		execFileSync("git", ["-C", dir, "push", "-q", "origin", `HEAD:${name}`]);
	};

	const branchTrackingLocalBranchAtHead = (name: string, upstream: string) => {
		branch(name);
		execFileSync("git", ["-C", dir, "branch", upstream, "HEAD"]);
		execFileSync("git", ["-C", dir, "branch", `--set-upstream-to=${upstream}`, name]);
	};

	const note = (name: string, text = "") => writeFileSync(join(artifacts, name), text);

	const ageNote = (name: string, when: Date) => utimesSync(join(artifacts, name), when, when);

	const outcomes = (failedNode: string | null) => {
		const path = join(artifacts, "node-outcomes.json");
		writeFileSync(path, JSON.stringify({ run_id: "run-123", first_failed_node: failedNode, nodes: [] }));

		return { NODE_OUTCOMES_FILE: path };
	};

	const testBin = join(home, "test-bin");
	const transcript = join(home, "transcript.jsonl");
	const beadsFile = join(home, "beads.json");
	const standIns = { PATH: `${testBin}:${process.env.PATH ?? ""}`, BD_STATE: beadsFile, STAND_INS: testBin };

	// Archon and bd as this Mac has them know no run-123 and no fac-1, so a test that names none asks
	// these, which know none either.
	putProgram(join(testBin, "archon"), archonAnsweringWorkflowLogs);
	putProgram(join(testBin, "herdr"), herdrStandIn);
	putStandInBd(testBin);

	const archonLogs = (lines: Array<string>) => {
		writeFileSync(transcript, `${lines.join("\n")}\n`);

		return standIns;
	};

	const beads = (held: Array<Bead>) => {
		writeFileSync(beadsFile, JSON.stringify({ beads: held }));

		return standIns;
	};

	beads([]);

	const beadComments = (texts: Array<string>) =>
		beads([{ id: "fac-1", comments: texts.map((text) => ({ text, created_at: "2026-12-25T00:00:00Z" })) }]);

	const unreadableBeads = () => {
		mkdirSync(join(dir, ".beads"), { recursive: true });
		writeFileSync(join(dir, ".beads", "broken"), "");

		return standIns;
	};

	/** The Managers running, as the Factory's own record names them. */
	const runningPanes = (labels: Array<string>): Record<string, string> => {
		recordManagers(home, labels.map((label) => ({ label, role: label.slice(0, 2), folder: dir, epic: label.startsWith("pm-") ? "" : "fac-1" })));

		return {};
	};

	const stoppedPanes = async (labels: Array<string>): Promise<void> => {
		const standing = recordManagers(home, labels.map((label) => ({ label, role: label.slice(0, 2), folder: dir, epic: label.startsWith("pm-") ? "" : "fac-1" })));

		await Promise.all(standing.map((proc) => stopManager(proc)));
	};

	const herdrLog = (): string => {
		const path = join(testBin, "herdr.log");

		return existsSync(path) ? readFileSync(path, "utf8") : "";
	};

	const managerPane = (epic: string, role?: "em" | "eo") => {
		const args = [dir, epic, role ?? "em"];

		return execFileSync(join(repoRoot, "bin", "pm-pane"), args, { encoding: "utf8" }).trim();
	};

	const projectManagerPane = () => execFileSync(join(repoRoot, "bin", "pm-pane"), [dir], { encoding: "utf8" }).trim();

	const hasNotice = (pane: string) => existsSync(join(noticesDir, `${pane}.md`));

	const run = (workflow: string, extraEnv: Record<string, string> = {}) => {
		const env: NodeJS.ProcessEnv = {
			...process.env,
			...standIns,
			HOME: home,
			ARTIFACTS_DIR: artifacts,
			WORKFLOW_ID: "run-123",
			ARGUMENTS: "pm-factory · fac-1",
		};
		// The outcomes file is the Run's, given by Archon to this pass's finish node: a test
		// harness run under Archon inherits that Run's file unless it is cleared here.

		delete env.NODE_OUTCOMES_FILE;
		Object.assign(env, extraEnv);

		return spawnSync(finish, [workflow], { cwd: dir, encoding: "utf8", env });
	};

	const notice = (pane: string) => readFileSync(join(noticesDir, `${pane}.md`), "utf8");

	return { artifacts, branch, writeUncommitted, commit, branchAtPushedHead, branchTrackingLocalBranchAtHead, note, ageNote, outcomes, archonLogs, beads, beadComments, unreadableBeads, runningPanes, stoppedPanes, herdrLog, managerPane, projectManagerPane, hasNotice, run, notice };
}

/** The sentence bin/finish adds after a bare `archon complete`, naming every refusal cause. */
const REFUSAL = "A refusal means the work still has an open pull request, unpushed commits, commits found only on its branch, or uncommitted changes, or the pull request check itself failed.";

/** Asserts the one thing these Notices share: the bare command, the refusal sentence, and no --force. */
function assertBareRemoval(line: string, branch: string): void {
	assert.ok(line.includes(`archon complete ${branch}. ${REFUSAL}`), `the Notice gives the bare command for ${branch} with the refusal sentence: ${line}`);
	assert.doesNotMatch(line, /--force/, "the Notice hands over no forced removal");
	assert.doesNotMatch(line, /adopt or drop/, "the Notice gives no adopt-or-drop instruction");
	assert.doesNotMatch(line, /goes with the Run/, "the Notice does not predict the worktree goes with the Run");
}

/** Every Notice line a Run left, without the dates bin/tell-pm adds, oldest first. */
function noticeLines(h: Harness, pane = "pm-factory"): Array<string> {
	return h
		.notice(pane)
		.split("\n")
		.filter(Boolean)
		.map((line) => line.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} /, ""));
}

/** The one Notice line a Run left, without the date bin/tell-pm adds. */
function noticeText(h: Harness, pane = "pm-factory"): string {
	const lines = h.notice(pane).split("\n").filter(Boolean);
	assert.equal(lines.length, 1, "a Run leaves one Notice line");

	return lines[0].replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} /, "");
}

/** factory-build's Workflow file, whose `rejected` step saves the Human's reason for turning a demo down. */
const buildWorkflow = join(repoRoot, "workflows", "factory", "factory-build", "factory-build.yaml");

/**
 * The Notice bin/finish leaves after factory-build's own `rejected` step saves a reason
 * spliced the way `splice` says. Before the gate, bin/land --hold has left its `held` and
 * `landing` notes, as a gated Run has them. This helper reads the step's shell from the
 * Workflow file, with `splice` in place of `$taste.output.text` as Archon splices a node's
 * output into a bash node, and bin/finish then reads the note it left. A test that writes
 * the note by hand misses a fault in how the step saves the words.
 */
function rejectedNotice(h: Harness, splice: string): string {
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	const step = nodeBody(buildWorkflow, "rejected", "bash").replaceAll("$taste.output.text", () => splice);
	const ran = spawnSync("bash", ["-c", step], { cwd: h.artifacts, encoding: "utf8", env: { ...process.env, ARTIFACTS_DIR: h.artifacts } });
	assert.equal(ran.status, 0, ran.stderr);
	const result = h.run("factory-build");
	assert.equal(result.status, 0, result.stderr);

	return noticeText(h);
}

/**
 * The identifiers epic-target saved for one epic review, as bin/finish reads them back
 * beside the notes: the base branch and commit, the Epic head and the joined tree.
 */
function epicIdentifiers(h: Harness): void {
	h.note("epic-target", "review-base\n");
	h.note("epic-base-commit", "base-commit-1\n");
	h.note("epic-head", "epic-head-1\n");
	h.note("epic-joined-tree", "joined-tree-1\n");
}

void test("a landed build Run's Notice names the Run, the Workflow, the Bead and the landing", () => {
	const h = makeHarness();
	h.note("landing", "merged pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landed", "yes\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 merged pull request https://github.com/example/factory/pull/7 into main.",
	);
	assert.match(result.stdout, /merged pull request https:\/\/github\.com\/example\/factory\/pull\/7 into main/);
});

void test("finish opens the closed Manager its Notice goes to, from inside a Run", async () => {
	// The Run gives finish WORKFLOW_ID and ARTIFACTS_DIR, so an agent there would be refused
	// herdr; finish is a fixed program, so its Notice opens the stopped Project Manager it
	// goes to, on the stand-in herdr, and says so (fac-as77.179.5).
	const h = makeHarness();
	h.note("landing", "merged pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landed", "yes\n");
	await h.stoppedPanes(["pm-factory"]);

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(noticeText(h), "Run run-123 (factory-build) for Bead fac-1 merged pull request https://github.com/example/factory/pull/7 into main.");
	assert.match(result.stdout, /started pm-factory in pane new-pane/, "tell-pm says the closed Manager was opened");
	assert.match(h.herdrLog(), /^workspace create/m);
	assert.match(h.herdrLog(), /^pane run new-pane/m);
});

void test("a landed build Run whose approved spec review left notes says in its whole Notice how many notes there are and names the Bead holding them (fac-as77.47.2)", () => {
	const h = makeHarness();
	h.note("landing", "squashed onto main and pushed it\n");
	h.note("landed", "yes\n");
	h.note("spec-notes", "2\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 squashed onto main and pushed it; the spec review left 2 notes on Bead fac-1.",
	);
});

void test("a landed build Run whose approved spec review left one note says so in its whole Notice with the singular (fac-as77.47.2)", () => {
	const h = makeHarness();
	h.note("landing", "merged pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landed", "yes\n");
	h.note("spec-notes", "1\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 merged pull request https://github.com/example/factory/pull/7 into main; the spec review left 1 note on Bead fac-1.",
	);
});

void test("a held landing in the gated Workflow's Notice names what the gate decides", () => {
	// bin/land --hold leaves `held` for the gate's question and a `landing` saying it holds
	// the Run there; the Notice names that landing, as the gated Workflow's last node did.
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides.",
	);

	// When only the hold's own note is there, the Notice names what the gate held rather
	// than claiming a node failed without saying what is waiting.
	const heldOnly = makeHarness();
	heldOnly.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	const heldOnlyResult = heldOnly.run("factory-build");
	assert.equal(heldOnlyResult.status, 0, heldOnlyResult.stderr);
	assert.equal(
		noticeText(heldOnly),
		"Run run-123 (factory-build) for Bead fac-1 held the pull request https://github.com/example/factory/pull/7 into main and did not land it; archon workflow get run-123 names the node that failed or the gate's answer.",
	);
});

void test("a gated Run whose demo left neither slideshow nor video says the demo failed and the Human gate did not open", () => {
	// bin/land --hold leaves `held` and `landing` before the gate, and ask-human writes
	// `demo-failed` and fails instead of asking the Human. The Notice must report the failed
	// demo, not the landing the gate never decided.
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("demo-failed", "the demo node failed to leave a demo\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 ended because the demo node failed to leave a demo, so the Human gate did not open; archon workflow get run-123 names the demo's failure.",
	);
});

void test("a gated Run whose gate question could not be read says the gate did not open because the question could not be read, and never that the work is held", () => {
	// gate-question writes `gate-question-failed` and fails before any gate opens, while
	// bin/land --hold has already left `held` and `landing`. The Notice must report the
	// unread question, not the hold the gate was to decide (fac-as77.170.2).
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("gate-question-failed", "the gate's question could not be read\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const notice = noticeText(h);
	assert.equal(
		notice,
		"Run run-123 (factory-build) for Bead fac-1 ended because the gate's question could not be read, so the Human gate did not open; archon workflow get run-123 names the gate-question node's failure.",
	);
	assert.doesNotMatch(notice, /\bheld\b/, "the Notice never says the work is held for a gate that did not open");
});

void test("a rejected gated Run's Notice says the gate rejected it, names the Human's reason and says it did not land", () => {
	// A reject skips the land node, so the `landing` and `held` notes bin/land --hold left
	// before the gate are still there. The gate's own answer is the `rejected` note, and it
	// is the ending to report: nothing landed. The reason is the words the Human gave.
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("rejected", "The output format feels wrong.\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 was rejected at the gate and did not land: The output format feels wrong.",
	);
});

void test("a rejected gated Run whose Human gave no reason still says it was rejected and did not land", () => {
	// A reject needs no words, and the note is written either way. The Notice cannot name a
	// reason the Human did not give, and it must still not report the pre-gate hold as a
	// landing.
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("rejected", "\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 was rejected at the gate and did not land.",
	);
});

void test("a reason holding an apostrophe, double quotes and a dollar sign arrives in the Notice exactly as the Human typed it, through factory-build's rejected step and bin/finish", () => {
	// Archon splices the reason shell-quoted into the step, as shellQuote does here. The
	// Notice holds those words with no added quote marks or backslashes.
	const h = makeHarness();

	const notice = rejectedNotice(h, shellQuote(`we don't want "that" $HOME`));

	assert.equal(notice, `Run run-123 (factory-build) for Bead fac-1 was rejected at the gate and did not land: we don't want "that" $HOME.`);
});

void test("an empty reason arrives in the Notice with no reason and no quote marks, through factory-build's rejected step and bin/finish", () => {
	// Archon splices an empty reason as two quote marks, shellQuote("") here. The Notice
	// still says the demo was rejected at the gate and did not land, and names no reason.
	const h = makeHarness();

	const notice = rejectedNotice(h, shellQuote(""));

	assert.equal(notice, "Run run-123 (factory-build) for Bead fac-1 was rejected at the gate and did not land.");
});

void test("a reason Archon hands over as a command reading a file arrives as the file's whole text, through factory-build's rejected step and bin/finish", () => {
	// A reason too long for Archon to put in the command arrives as $(cat '<file>'), which
	// the step runs to read the words the Human typed from that file.
	const h = makeHarness();
	const reasonFile = join(h.artifacts, "reason.txt");
	writeFileSync(reasonFile, `we don't want "that" $HOME in the footer, not now, not after the heading moves, and not beside the sign-in either`);

	const notice = rejectedNotice(h, `$(cat ${shellQuote(reasonFile)})`);

	assert.equal(notice, `Run run-123 (factory-build) for Bead fac-1 was rejected at the gate and did not land: we don't want "that" $HOME in the footer, not now, not after the heading moves, and not beside the sign-in either.`);
});

/**
 * A gated Run of this workflow, started from the Epic Manager pane of Epic fac-1 for its Bead
 * fac-1.1 (the building program starts it there, fac-as77.189.8), run through bin/finish while
 * the Epic Manager's pane runs, with the Project Manager's too when `running` is "both". Returns
 * the result and the pane names.
 */
function runGatedUnderEpic(h: Harness, workflow: string, running: "both" | "manager") {
	const managerPane = h.managerPane("fac-1");
	const pmPane = h.projectManagerPane();

	h.runningPanes(running === "both" ? [managerPane, pmPane] : [managerPane]);

	const result = h.run(workflow, {
		ARGUMENTS: `${managerPane} \u00b7 fac-1.1`,
		...h.beads([
			{ id: "fac-1", issue_type: "epic" },
			{ id: "fac-1.1", issue_type: "task", parent: "fac-1" },
		]),
	});

	return { result, managerPane, pmPane };
}

void test("a rejected gated Run's Notice goes to its Epic's running Epic Manager and nothing to its Project Manager", () => {
	// A rejection needs judgment about the rework, so it goes to the Epic Manager, the one agent
	// of the Epic that started the Run, and the Project Manager hears nothing (fac-as77.81.4,
	// fac-as77.189.8).
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("rejected", "The output format feels wrong.\n");

	const { result, managerPane, pmPane } = runGatedUnderEpic(h, "factory-build", "both");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h, managerPane),
		"Run run-123 (factory-build) for Bead fac-1.1 was rejected at the gate and did not land: The output format feels wrong.",
	);
	assert.equal(h.hasNotice(pmPane), false, "the Project Manager gets no copy of its rejected Run's Notice");
});

void test("an approved gated Run's Notice goes to the Epic Manager that started it, even while its Project Manager runs", () => {
	// An approval needs no judgment about rework, so the ending goes to the pane that started
	// the Run -- the Epic Manager, the program having started it there -- and the Project Manager
	// gets no copy (fac-as77.81.4, fac-as77.189.8). The gate approved, the land node landed,
	// and the landing note is the ending the Notice reports.
	const h = makeHarness();
	h.note("landing", "merged pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landed", "yes\n");

	const { result, managerPane, pmPane } = runGatedUnderEpic(h, "factory-build", "both");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h, managerPane),
		"Run run-123 (factory-build) for Bead fac-1.1 merged pull request https://github.com/example/factory/pull/7 into main.",
	);
	assert.equal(h.hasNotice(pmPane), false, "the Project Manager gets no copy of an approved Run's Notice");
});

void test("a rejected gated Run's Notice goes to its Epic's stopped Epic Manager and opens it", async () => {
	// The rejection needs the Manager's judgment whether he runs or has stopped: finish
	// addresses the stopped Manager whose record stands, and tell-pm opens him from inside
	// the Run, as a fixed program may (fac-as77.179.5).
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("rejected", "The output format feels wrong.\n");
	const managerPane = h.managerPane("fac-1");
	const pmPane = h.projectManagerPane();
	await h.stoppedPanes([managerPane]);

	const result = h.run("factory-build", {
		ARGUMENTS: `${managerPane} \u00b7 fac-1.1`,
		...h.beads([
			{ id: "fac-1", issue_type: "epic" },
			{ id: "fac-1.1", issue_type: "task", parent: "fac-1" },
		]),
	});

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h, managerPane),
		"Run run-123 (factory-build) for Bead fac-1.1 was rejected at the gate and did not land: The output format feels wrong.",
	);
	assert.equal(h.hasNotice(pmPane), false, "the Project Manager gets no copy of its rejected Run's Notice");
	assert.match(result.stdout, new RegExp(`started ${managerPane} in pane`), "the stopped Manager was opened");
	assert.match(h.herdrLog(), /^pane run /m);
});

void test("a rejected gated Run's Notice goes to the pane that started it when its Epic is closed, though its Manager has run and stopped", async () => {
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("rejected", "The output format feels wrong.\n");
	const managerPane = h.managerPane("fac-1");
	const pmPane = h.projectManagerPane();
	await h.stoppedPanes([managerPane]);

	const result = h.run("factory-build", {
		ARGUMENTS: `${managerPane} \u00b7 fac-1.1`,
		...h.beads([
			{ id: "fac-1", issue_type: "epic", status: "closed" },
			{ id: "fac-1.1", issue_type: "task", parent: "fac-1" },
		]),
	});

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h, managerPane),
		"Run run-123 (factory-build) for Bead fac-1.1 was rejected at the gate and did not land: The output format feels wrong.",
	);
	assert.equal(h.hasNotice(pmPane), false, "the Project Manager gets no copy of a closed Epic's rejected Run's Notice");
});

void test("a rejected gated Run's Notice goes to the pane that started it when only that pane runs", () => {
	// Only the pane that started the Run runs -- the Epic Manager's, the program having
	// started it there -- so the rejection goes to that pane (fac-as77.81.4, fac-as77.189.8).
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("rejected", "The output format feels wrong.\n");

	const { result, managerPane, pmPane } = runGatedUnderEpic(h, "factory-build", "manager");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h, managerPane),
		"Run run-123 (factory-build) for Bead fac-1.1 was rejected at the gate and did not land: The output format feels wrong.",
	);
	assert.equal(h.hasNotice(pmPane), false, "the Project Manager gets no copy of its rejected Run's Notice");
});

void test("a rejected Run of a person's own gated Workflow leaves its Notice for its Epic's running Epic Manager", () => {
	// A project may write its own gated Workflow, ending with bin/finish under its own name
	// and leaving the same `rejected` note at its gate: the rejection still needs the Manager's
	// judgment, so the note, not the Workflow's name, routes the Notice (fac-as77.81.4).
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("rejected", "The output format feels wrong.\n");

	const { result, managerPane, pmPane } = runGatedUnderEpic(h, "calc-build-gated", "both");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h, managerPane),
		"Run run-123 (calc-build-gated) for Bead fac-1.1 was rejected at the gate and did not land: The output format feels wrong.",
	);
	assert.equal(h.hasNotice(pmPane), false, "the Project Manager gets no copy of its rejected Run's Notice");
});

void test("a build whose spec review withheld approval for the first time says so and points at the findings on the Bead", () => {
	// A withheld review ends the Run before the landing, so no `landing` or `held` note is
	// there. Its own node writes `withheld`, naming the review, and its findings go on the
	// Bead as a comment. The Notice has to tell a review stop apart from a broken Run, and
	// say that this refusal was the Bead's first attempt (fac-as77.45.2).
	const h = makeHarness();
	h.note("withheld", "the spec review\n");

	const result = h.run("factory-build", h.beadComments([
		"Spec review withheld approval in Run run-123; the commits stay on its branch:\nNo test.\nThe whole output of the checks step is saved at /tmp/checks-output.",
	]));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 ended at the spec review, which withheld approval (its first attempt on this Bead); the findings are on Bead fac-1.",
	);
});

void test("the final review's withholding names that review", () => {
	const h = makeHarness();
	h.note("withheld", "the spec review\n");

	const result = h.run("factory-epic-review", h.beadComments([
		"Spec review withheld approval in Run run-123; the Epic branch stays unlanded:\nA wrong sentence.\nNo check ran before the review.",
	]));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-epic-review) for Bead fac-1 ended at the spec review, which withheld approval; the findings are on Bead fac-1.",
	);
});

void test("a Bead refused twice in one Run and once in an earlier one gives a withheld Notice that says attempt 3 (fac-as77.45.2)", () => {
	// Each round's refusal is a comment on the Bead as it happens, opening with the words
	// the build Workflow gives it, so the attempts on the Bead are counted from those
	// comments over every Run: one refusal an earlier version's standards review
	// left, and two spec refusals in this one, make this the third attempt.
	const h = makeHarness();
	h.note("withheld", "the spec review\n");

	const result = h.run("factory-build", h.beadComments([
		"Standards review withheld approval in Run earlier-run; the commits stay on its branch:\nEarlier findings.",
		"Spec review withheld approval in Run run-123; the commits stay on its branch:\nNo test.",
		"Spec review withheld approval in Run run-123; the commits stay on its branch:\nStill no test.",
	]));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 ended at the spec review, which withheld approval (attempt 3 on this Bead); the findings are on Bead fac-1.",
	);
});

void test("only a comment that opens with a refusal's words counts as an attempt (fac-as77.45.2)", () => {
	const h = makeHarness();
	h.note("withheld", "the spec review\n");

	const result = h.run("factory-build", h.beadComments([
		"Spec review notes in Run run-123; the spec review approved the Run, and these notes do not withhold approval:\n- note (needs_manager=false): an extra flag.",
		"The earlier round was answered: Spec review withheld approval in Run run-123 concerned that round.",
		"Spec review withheld approval in Run run-123; the commits stay on its branch:\nNo test.",
	]));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 ended at the spec review, which withheld approval (its first attempt on this Bead); the findings are on Bead fac-1.",
	);
});

void test("a landed build Run's Notice names no attempts, though its Bead was refused before (fac-as77.45.2)", () => {
	// A Run refused in an earlier round and then approved and landed holds refusal
	// comments too, but only a Run that ends withheld names its attempt: a landed
	// Notice names the landing and no attempt.
	const h = makeHarness();
	h.note("landing", "squashed onto main and pushed it\n");
	h.note("landed", "yes\n");

	const result = h.run("factory-build", h.beadComments([
		"Spec review withheld approval in Run run-123; the commits stay on its branch:\nNo test.",
		"Standards review withheld approval in Run earlier-run; the commits stay on its branch:\nEarlier findings.",
	]));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 squashed onto main and pushed it.",
	);
});

void test("a withheld build Run whose Bead comments cannot be read still gets its Notice, without a number (fac-as77.45.2)", () => {
	// Counting the attempts reads the Bead's comments through bd. When that read fails,
	// the Notice still goes to its Manager as it did before attempts were named, only
	// without the number nobody could read.
	const h = makeHarness();
	h.note("withheld", "the spec review\n");

	const result = h.run("factory-build", h.unreadableBeads());

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 ended at the spec review, which withheld approval; the findings are on Bead fac-1.",
	);
});

void test("a withheld epic review's Notice names no attempts (fac-as77.45.2)", () => {
	// The final review of an Epic is not a build Run's attempt on a Bead: its Notice
	// names what it judged and where its findings are, and no attempt, even where the
	// comments on its Epic open with a build refusal's words.
	const h = makeHarness();
	h.note("withheld", "the spec review\n");
	epicIdentifiers(h);

	const result = h.run("factory-epic-review", h.beadComments([
		"Spec review withheld approval in Run run-123; the commits stay on its branch:\nNo test.",
		"Standards review withheld approval in Run earlier-run; the commits stay on its branch:\nEarlier findings.",
	]));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-epic-review) for Bead fac-1 ended at the spec review, which withheld approval, so nothing was landed (base branch review-base at commit base-commit-1, Epic head epic-head-1, joined tree joined-tree-1); the findings are on Bead fac-1.",
	);
});

void test("a withheld note naming the full check says the check failed, not that a review withheld approval (fac-as77.206.1)", () => {
	const h = makeHarness();
	h.note("withheld", "the full check\n");
	epicIdentifiers(h);

	const result = h.run("factory-epic-review", h.beadComments([
		"Epic review verdict in Run run-123 (factory-epic-review): base branch review-base at commit base-commit-1. Spec review withheld approval in Run run-123; the Epic branch stays unlanded:\nThe full check failed, although the review approved it.",
	]));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-epic-review) for Bead fac-1 ended at the full check, which failed, so nothing was landed (base branch review-base at commit base-commit-1, Epic head epic-head-1, joined tree joined-tree-1); the findings are on Bead fac-1.",
	);
});

void test("a task that changed nothing says its answer is the task node's output", () => {
	const h = makeHarness();
	// The task Workflow's checks node leaves this marker instead of running the check when
	// the Run made no commits, and its land node skips, so no landing note follows.
	h.note("no-commits", "");

	const result = h.run("factory-task");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-task) for Bead fac-1 finished without changing files; its answer is the task node's output in archon workflow get run-123.",
	);
});

void test("a task whose shared git config keys were restored names them in its Notice", () => {
	// factory-task has no work-finished node to comment a leak on the Bead, so the
	// Project Manager hears of it from the Notice: bin/finish names the restored keys
	// git-config-changed.txt lists (fac-as77.3).
	const h = makeHarness();
	h.note("no-commits", "");
	h.note(
		"git-config-changed.txt",
		'user.name "bradley-mankoff" -> "Bradley Mankoff"\ncore.hookspath "--show-origin" -> unset\n',
	);

	const result = h.run("factory-task");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-task) for Bead fac-1 finished without changing files; its answer is the task node's output in archon workflow get run-123. During this Run, these shared git config keys changed and were restored: user.name, core.hookspath.",
	);
});

void test("a build whose work finished with failed checks ends without a landing, and the failures are in the Run's log", () => {
	// pi-flows leaves the checks the work node finished with still failing. bin/work-finished
	// comments them on the Bead and fails, so nothing lands; the Notice keeps the Workflows'
	// sentence for a Run with no landing and the failures stay beside it in the Run's log.
	const h = makeHarness();

	const failures = [
		"work: changed-files: the work changed no files; an empty commit does not count.",
		"work: closing-account: the final message has no closing account; end it with \"Acceptance criteria:\".",
	].join("\n");

	h.note("flows-failed.txt", `${failures}\n`);

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; archon workflow get run-123 names the node that failed.",
	);
	assert.match(result.stdout, /changed-files: the work changed no files/);
});

void test("a Run that left no notes ended without a landing, and one that asked for the Human's eyes may have ended on the answer", () => {
	const plain = makeHarness();
	assert.equal(plain.run("factory-build").status, 0);
	assert.equal(noticeText(plain), "Run run-123 (factory-build) for Bead fac-1 ended without a landing; archon workflow get run-123 names the node that failed.");

	const gated = makeHarness();
	gated.note("held", "the squash of its commits\n");
	assert.equal(gated.run("factory-build").status, 0);
	assert.equal(noticeText(gated), "Run run-123 (factory-build) for Bead fac-1 held the squash of its commits and did not land it; archon workflow get run-123 names the node that failed or the gate's answer.");
});

void test("a research Run's Notice names the findings file its answer opens", () => {
	// A research Run has no Bead and does not land: its combine node writes the answer to
	// findings.md, and the Notice opens with "Research Run" instead of the build shape.
	const h = makeHarness();
	h.note("findings.md", "# The answer\n\nYes, and here is why.\n");

	const result = h.run("factory-research");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		`Research Run run-123 answered; the answer opens ${join(h.artifacts, "findings.md")}`,
	);
});

void test("a research Run with no findings ends without them", () => {
	const h = makeHarness();
	h.note("flows-failed.txt", "combine: file-exists: findings.md is not there.\n");

	const result = h.run("factory-research");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Research Run run-123 ended without findings; archon workflow get run-123 names the node that failed",
	);
});

// A landed Run's content is already proven: bin/land put it into the destination
// seconds earlier, so the Notice names the removal directly and cites that landing
// as the proof, with no worktrees invocation and no DEAD vocabulary (fac-dpn).
// Archon 0.14.0 refuses a bare `archon complete` for a squash of two or more
// commits even after it landed, so the direct command carries --force by construction.
void test("a landed build's Notice names the direct removal and cites the landing as proof", () => {
	const h = makeHarness();
	h.branch("factory-build-1795000000020");
	h.note("landing", "merged pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landed", "yes\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assert.equal(
		line,
		"Run run-123 (factory-build) for Bead fac-1 merged pull request https://github.com/example/factory/pull/7 into main. " +
			"When you no longer need it, remove its worktree: archon complete --force factory-build-1795000000020. " +
			"The landing above proves its content is in its destination.",
	);
	assert.doesNotMatch(line, /worktrees/);
	assert.doesNotMatch(line, /DEAD/);
});

void test("a refused landing's Notice names no force removal and claims no proof", () => {
	// bin/land writes the landing note even when it refused to land (fac-dpn review):
	// refuse() leaves "refused to land: ...". That Run never landed and its branch was
	// never pushed, so the branch is the only copy of the work: the Notice must not hand
	// over the destructive command or claim a landing proves anything. It gives the bare
	// command and says what a refusal means, as a withheld Run's Notice does.
	const h = makeHarness();
	h.branch("factory-build-1795000000030");
	h.note("landing", "refused to land: the check failed on the squashed tree, so main is not pushed\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-build-1795000000030");
	assert.doesNotMatch(line, /proves/);
});

void test("a held pull request's Notice names no force removal and claims no proof", () => {
	// bin/land --hold leaves both notes: landing "opened ..., which the gate decides"
	// and held naming the pull request. The gate has not decided, so nothing landed
	// and the pull request is still open: --force would delete the remote branch and
	// close it, so the Notice gives the bare command and the refusal sentence.
	const h = makeHarness();
	h.branch("factory-build-1795000000031");
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-build-1795000000031");
	assert.doesNotMatch(line, /proves/);
});

void test("a held squash's Notice names no force removal and claims no proof", () => {
	// bin/land --hold under the squash landing leaves landing "squashed onto ... and
	// checked it, and holds it for the gate". It shares the "squashed onto" opening
	// with a real squash landing but ends differently, and nothing reached the base.
	const h = makeHarness();
	h.branch("factory-build-1795000000032");
	h.note("held", "the squash onto main, held for the gate\n");
	h.note("landing", "squashed onto main and checked it, and holds it for the gate\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-build-1795000000032");
	assert.doesNotMatch(line, /proves/);
});

void test("a squashed landing's Notice names the direct removal and cites the landing as proof", () => {
	// The squash landing's success line ends "and pushed it"; it proves the content
	// into the base just as a merged pull request does, so it earns the same direct
	// --force removal. This locks the second half of bin/finish's real-landing match.
	const h = makeHarness();
	h.branch("factory-build-1795000000033");
	h.note("landing", "squashed onto main and pushed it\n");
	h.note("landed", "yes\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assert.equal(
		line,
		"Run run-123 (factory-build) for Bead fac-1 squashed onto main and pushed it. " +
			"When you no longer need it, remove its worktree: archon complete --force factory-build-1795000000033. " +
			"The landing above proves its content is in its destination.",
	);
});

void test("an epic review's landed Notice names the direct removal and cites the landing as proof", () => {
	// factory-epic-review's land-epic node lands through `factory land`, which gives
	// its bin/land call this Run's artifacts folder, so bin/land's own notes stand
	// there. On a landing that happened the node still leaves factory land's last
	// line in the landing note, without its `factory:` prefix, in place of bin/land's
	// own line there. That line reports
	// a landing that happened, so it earns the same direct --force removal as bin/land's
	// own lines, and the Notice reads as one sentence.
	const h = makeHarness();
	h.branch("factory-epic-review-1795000000040");
	h.note(
		"landing",
		"landed fac-1 on develop (squashed onto develop and pushed it), closed the Epic Bead, and removed its worktree at /somewhere/epics/repo/fac-1.\n",
	);
	h.note("landed", "yes\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assert.equal(
		line,
		"Run run-123 (factory-epic-review) for Bead fac-1 landed fac-1 on develop (squashed onto develop and pushed it), closed the Epic Bead, and removed its worktree at /somewhere/epics/repo/fac-1. " +
			"When you no longer need it, remove its worktree: archon complete --force factory-epic-review-1795000000040. " +
			"The landing above proves its content is in its destination.",
	);
});

void test("an epic review's landed Notice carries the steps factory land left, from the one last line land-epic kept", () => {
	// factory land now ends with one last line naming the landing's reason, the outcome and
	// every step left, because land-epic keeps only that line: bin/finish carries it whole
	// into the Notice, so the Project Manager reads what is left there, not a bare landing.
	const h = makeHarness();
	h.branch("factory-epic-review-1795000000041");
	h.note(
		"landing",
		"landed fac-1 on develop (squashed onto develop and pushed it), left the Epic Bead fac-1 open, and removed its worktree at /somewhere/epics/repo/fac-1, but marking fac-1's epic review approval used failed and closing the Epic Bead fac-1 failed, so those steps are left for the Manager that started the review.\n",
	);
	h.note("landed", "yes\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-epic-review) for Bead fac-1 landed fac-1 on develop (squashed onto develop and pushed it), left the Epic Bead fac-1 open, and removed its worktree at /somewhere/epics/repo/fac-1, but marking fac-1's epic review approval used failed and closing the Epic Bead fac-1 failed, so those steps are left for the Manager that started the review. " +
			"When you no longer need it, remove its worktree: archon complete --force factory-epic-review-1795000000041. " +
			"The landing above proves its content is in its destination.",
	);
});

void test("a landed epic review whose approved spec review left notes says in its whole Notice how many notes there are and names the Epic holding them (fac-as77.47.4)", () => {
	const h = makeHarness();
	h.branch("factory-epic-review-1795000000061");
	h.note(
		"landing",
		"landed fac-1 on develop (squashed onto develop and pushed it), closed the Epic Bead, and removed its worktree at /somewhere/epics/repo/fac-1.\n",
	);
	h.note("landed", "yes\n");
	h.note("spec-notes", "2\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-epic-review) for Bead fac-1 landed fac-1 on develop (squashed onto develop and pushed it), closed the Epic Bead, and removed its worktree at /somewhere/epics/repo/fac-1; the spec review left 2 notes on Bead fac-1. " +
			"When you no longer need it, remove its worktree: archon complete --force factory-epic-review-1795000000061. " +
			"The landing above proves its content is in its destination.",
	);
});

void test("a landed epic review started from an Epic Manager pane that no longer runs leaves its Notice for the Project Manager", () => {
	// factory land closes the Manager's tab, and with it the pane the review started
	// from, before the review's last node runs, so no session would read a Notice left
	// there: the Project Manager hears the Epic landed, and the steps its last line
	// names, through its own Notice file instead (fac-as77.81.8).
	const h = makeHarness();
	h.branch("factory-epic-review-1795000000042");
	const managerPane = h.managerPane("fac-1");
	const pmPane = h.projectManagerPane();
	h.note("landing", "landed fac-1 on develop (squashed onto develop and pushed it), but the merged branch is left on origin.\n");
	h.note("landed", "yes\n");

	const result = h.run("factory-epic-review", {
		ARGUMENTS: `${managerPane} \u00b7 fac-1`,
		...h.runningPanes([pmPane]),
	});

	assert.equal(result.status, 0, result.stderr);
	assert.match(noticeText(h, pmPane), /^Run run-123 \(factory-epic-review\) for Bead fac-1 landed fac-1 on develop .* the merged branch is left on origin\./);
	assert.equal(h.hasNotice(managerPane), false, "the closed Manager pane gets no Notice nobody reads");
});

void test("a landed epic review whose Epic Manager pane still runs under its pre-rename label because closing the tab failed leaves its Notice for the Project Manager", () => {
	// The failed tab close is itself a step the landing leaves, so the Project Manager
	// must hear of it even though the Manager's pane still runs. The pane still carries
	// its pre-rename eo- label, as one open at the install does until it restarts, and
	// that kind routes the landed review's Notice to the Project Manager too
	// (fac-as77.81.8, fac-as77.189.9).
	const h = makeHarness();
	h.branch("factory-epic-review-1795000000044");
	const managerPane = h.managerPane("fac-1", "eo");
	const pmPane = h.projectManagerPane();
	h.note("landing", "landed fac-1 on develop (squashed onto develop and pushed it), but closing the Epic's tab failed.\n");
	h.note("landed", "yes\n");

	const result = h.run("factory-epic-review", {
		ARGUMENTS: `${managerPane} \u00b7 fac-1`,
		...h.runningPanes([pmPane, managerPane]),
	});

	assert.equal(result.status, 0, result.stderr);
	assert.match(noticeText(h, pmPane), /^Run run-123 \(factory-epic-review\) for Bead fac-1 landed fac-1 on develop .* closing the Epic's tab failed\./);
	assert.equal(h.hasNotice(managerPane), false, "the Manager's pane, still running, gets no copy of a Notice its Project Manager finishes");
});

const resolverEndings: Array<{ ending: string; notes: Record<string, string>; says: RegExp; landed?: boolean }> = [
	{ ending: "failed", notes: {}, says: /^Run run-123 \(factory-resolver\) for Bead fac-1 ended without a landing;/ },
	{
		ending: "asked the person",
		notes: { "resolver-ending": "put one decision Ask on Bead fac-1 and landed nothing, with the Epic branch and develop as they were; the Ask words what each side would change for the person, and the question is to be shown in full in the Manager's pane\n" },
		says: /^Run run-123 \(factory-resolver\) for Bead fac-1 put one decision Ask on Bead fac-1 and landed nothing/,
	},
	{
		ending: "landed", landed: true,
		notes: { landing: "landed fac-1 on develop (squashed onto develop and pushed it), closed the Epic Bead, and removed its worktree.\n", landed: "yes\n" },
		says: /^Run run-123 \(factory-resolver\) for Bead fac-1 landed fac-1 on develop/,
	},
];

for (const { ending, notes, says, landed } of resolverEndings) {
	void test(`a resolver that ${ending} is heard of by ${landed ? "the Project Manager, because the landing closed its Manager's tab" : "the Epic's Manager, who lands the Epic, or by the Project Manager where the Epic has no Manager that has run"}`, () => {
		for (const managerRuns of [true, false]) {
			const h = makeHarness();
			h.branch("factory-resolver-1795000000045");

			for (const [name, text] of Object.entries(notes)) {h.note(name, text);}

			const [starter, manager, projectManager] = [h.projectManagerPane(), h.managerPane("fac-1"), h.projectManagerPane()];

			const result = h.run("factory-resolver", {
				ARGUMENTS: `${starter} \u00b7 fac-1`,
				...h.beads([{ id: "fac-1", issue_type: "epic" }]),
				...h.runningPanes(managerRuns ? [starter, manager] : [starter]),
			});

			assert.equal(result.status, 0, result.stderr);
			const hears = managerRuns && !landed ? manager : projectManager;
			assert.match(noticeText(h, hears), says);

			if (ending === "asked the person") {
				assert.match(noticeText(h, hears), /the question is to be shown in full in the Manager's pane/, "the Notice carries the ending note's words saying the question is to be shown in full in the Manager's pane, to the Epic Manager or, where the Epic has no Manager that has run, to the Project Manager");
			}

			assert.deepEqual([manager, projectManager].filter((pane) => h.hasNotice(pane)), [hears]);
		}
	});
}

void test("a resolver that did not land leaves its Notice for its Epic's stopped Epic Manager and opens it", async () => {
	// The Manager lands the Epic whether he runs or has stopped: finish addresses the stopped
	// Manager whose record stands, and tell-pm opens him from inside the Run (fac-as77.179.5).
	const h = makeHarness();
	h.branch("factory-resolver-1795000000046");
	h.note("resolver-ending", "put one decision Ask on Bead fac-1 and landed nothing, with the Epic branch and develop as they were; the Ask words what each side would change for the person, and the question is to be shown in full in the Manager's pane\n");
	const [starter, manager, projectManager] = [h.projectManagerPane(), h.managerPane("fac-1"), h.projectManagerPane()];
	await h.stoppedPanes([manager]);

	const result = h.run("factory-resolver", {
		ARGUMENTS: `${starter} \u00b7 fac-1`,
		...h.beads([{ id: "fac-1", issue_type: "epic" }]),
	});

	assert.equal(result.status, 0, result.stderr);
	assert.match(noticeText(h, manager), /^Run run-123 \(factory-resolver\) for Bead fac-1 put one decision Ask on Bead fac-1 and landed nothing/);
	assert.match(noticeText(h, manager), /the question is to be shown in full in the Manager's pane/, "the Manager's Notice carries the words saying the question is to be shown in full in the Manager's pane");
	assert.equal(h.hasNotice(projectManager), false, "the Project Manager gets no copy where the Manager stands in the record");
	assert.match(result.stdout, new RegExp(`started ${manager} in pane`), "the stopped Manager was opened");
	assert.match(h.herdrLog(), /^pane run /m);
});

void test("a resolver that did not land leaves its Notice for the Project Manager where its Epic is closed, though its Manager has run and stopped", async () => {
	const h = makeHarness();
	h.branch("factory-resolver-1795000000047");
	h.note("resolver-ending", "put one decision Ask on Bead fac-1 and landed nothing, with the Epic branch and develop as they were; the Ask words what each side would change for the person, and the question is to be shown in full in the Manager's pane\n");
	const [starter, manager, projectManager] = [h.projectManagerPane(), h.managerPane("fac-1"), h.projectManagerPane()];
	await h.stoppedPanes([manager]);

	const result = h.run("factory-resolver", {
		ARGUMENTS: `${starter} \u00b7 fac-1`,
		...h.beads([{ id: "fac-1", issue_type: "epic", status: "closed" }]),
		...h.runningPanes([starter]),
	});

	assert.equal(result.status, 0, result.stderr);
	assert.match(noticeText(h, projectManager), /^Run run-123 \(factory-resolver\) for Bead fac-1 put one decision Ask on Bead fac-1 and landed nothing/);
	assert.match(noticeText(h, projectManager), /the question is to be shown in full in the Manager's pane/, "the Project Manager's Notice, where its Epic is closed, carries the words saying the question is to be shown in full in the Manager's pane");
	assert.equal(h.hasNotice(manager), false, "a closed Epic's stopped Manager is not addressed");
});

void test("a withheld epic review whose Epic Manager pane still runs leaves its Notice for that Manager", () => {
	// A withheld review ends before any landing, so its Manager's tab is open and the
	// Manager reads the findings and decides the next step; the Project Manager hears
	// nothing from this Run.
	const h = makeHarness();
	h.branch("factory-epic-review-1795000000043");
	const managerPane = h.managerPane("fac-1");
	const pmPane = h.projectManagerPane();
	h.note("withheld", "the spec review\n");

	const result = h.run("factory-epic-review", {
		ARGUMENTS: `${managerPane} \u00b7 fac-1`,
		...h.runningPanes([pmPane, managerPane]),
	});

	assert.equal(result.status, 0, result.stderr);
	assert.match(noticeText(h, managerPane), /^Run run-123 \(factory-epic-review\) for Bead fac-1 ended at the spec review, which withheld approval/);
	assert.equal(h.hasNotice(pmPane), false, "the Project Manager gets no copy of a Notice its Manager reads");
});

void test("a withheld Run's Notice says to adopt or drop its work, as the answer Notice names, before removing the worktree (fac-as77.81.7)", () => {
	const h = makeHarness();
	h.branch("factory-build-1795000000021");
	h.note("withheld", "the spec review\n");

	const result = h.run("factory-build", h.beadComments([
		"Spec review withheld approval in Run run-123; the commits stay on its branch:\nA wrong sentence.",
	]));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 ended at the spec review, which withheld approval (its first attempt on this Bead); " +
			"the findings are on Bead fac-1. When you no longer need it, adopt or drop the work on its branch first, as the answer Notice names, " +
			"then remove its worktree: archon complete factory-build-1795000000021. " +
			REFUSAL,
	);
});

void test("a research Run's Notice also names the branch whose worktree is removed", () => {
	const h = makeHarness();
	h.branch("factory-research-1795000000022");
	h.note("findings.md", "# The answer\n\nYes.\n");

	const result = h.run("factory-research");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		`Research Run run-123 answered; the answer opens ${join(h.artifacts, "findings.md")}. ` +
			"When you no longer need it, remove its worktree: archon complete --force factory-research-1795000000022.",
	);
});

void test("a task that changed nothing names the force removal, because its branch carries nothing to lose", () => {
	// The no-commits note means the Run made no commits, so nothing unlanded sits on
	// its branch: the bare command used to succeed there, and --force preserves that
	// removal under Archon 0.19.0, which refuses a bare complete when it cannot tell
	// whether a pull request is still open.
	const h = makeHarness();
	h.branch("factory-task-1795000000023");
	h.note("no-commits", "");

	const result = h.run("factory-task");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-task) for Bead fac-1 finished without changing files; its answer is the task node's output in archon workflow get run-123. " +
			"When you no longer need it, remove its worktree: archon complete --force factory-task-1795000000023.",
	);
});

void test("a task that changed nothing but left uncommitted work names the bare removal, because --force would destroy those edits", () => {
	// The no-commits marker comes from an empty git log, which does not check that the
	// worktree is clean: an agent that edited files and never committed still leaves it.
	// A bare complete refuses uncommitted changes, so the Notice keeps the bare command
	// with the refusal sentence, and --force is earned only by an empty porcelain.
	const h = makeHarness();
	h.branch("factory-task-1795000000034");
	h.note("no-commits", "");
	h.writeUncommitted("file.txt", "edited and never committed\n");

	const result = h.run("factory-task");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-task-1795000000034");
});

void test("a research Run that left an untracked file names the bare removal, because --force would destroy it", () => {
	// A research Run commits nothing, but its look nodes run bash and can leave an
	// uncommitted file behind. The same clean check as a no-commits task's applies:
	// untracked files count, so the Notice falls back to the bare command.
	const h = makeHarness();
	h.branch("factory-research-1795000000035");
	h.note("findings.md", "# The answer\n\nYes.\n");
	h.writeUncommitted("notes.txt", "never committed\n");

	const result = h.run("factory-research");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-research-1795000000035");
});

void test("a rejected Run's Notice names the bare removal, because its held pull request is still open", () => {
	// A reject skips the landing, so the branch still carries the held pull request
	// bin/land --hold opened before the gate. Following the Notice word for word with
	// --force would delete the remote branch and close that pull request, so the
	// Notice gives the bare command and says what a refusal means.
	const h = makeHarness();
	h.branch("factory-build-1795000000024");
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("rejected", "The output format feels wrong.\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-build-1795000000024");
});

void test("a demo-failed Run's Notice names the bare removal, because its held work never landed", () => {
	// The demo failed before the gate opened, so the landing bin/land --hold prepared
	// never happened and its commits are still only on the branch. The Notice gives
	// the bare command and the refusal sentence, never the forced one.
	const h = makeHarness();
	h.branch("factory-build-1795000000025");
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("demo-failed", "the demo node failed to leave a demo\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-build-1795000000025");
});

void test("a failed Run that ended without a landing names the bare removal, because its commits may be only on its branch", () => {
	// With no landed, no-commits and no research note, bin/finish cannot know the
	// branch carries nothing unlanded, and a failed Run's commits are often only
	// there. The safe default is the bare command with the refusal sentence: a
	// refusal leaves the worktree in place, while --force would destroy the work.
	const h = makeHarness();
	h.branch("factory-build-1795000000026");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-build-1795000000026");
});

void test("a clean epic review with nothing unpushed says its worktree goes with the Run and names no removal", () => {
	// The c85dbad3 shape (fac-as77.26.1): a withheld epic review, clean, on a branch
	// cut from the pushed Epic branch at its head, so no commit sits on no remote.
	// Archon removes a completed Run's worktree when it is clean and has no unpushed
	// commits, and that removal starts after bin/finish runs, so the Notice predicts
	// it: the worktree goes with the Run. Naming `archon complete` instead sends the
	// Project Manager racing that removal, which answers "1 not found" or fails
	// half-way through the tree.
	const h = makeHarness();
	h.branchAtPushedHead("factory-epic-review-1795000000050");
	h.note("withheld", "the spec review\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assert.equal(
		line,
		"Run run-123 (factory-epic-review) for Bead fac-1 ended at the spec review, which withheld approval; " +
			"the findings are on Bead fac-1. Its worktree goes with the Run, so no removal is needed.",
	);
	assert.doesNotMatch(line, /archon complete/);
});

void test("a failed epic review names the bare removal, because Archon releases only a completed Run's worktree", () => {
	// Clean and pushed is not enough (fac-as77.26.1, second review): Archon 0.19.0 sends
	// a Run with a failed node down its failure path, which never calls the completed-Run
	// assessment or release — only a completed Run's worktree is released, and all 60 failed
	// Runs since 2026-12-01 carry no worktree_disposition in archon.db. factory-epic-review's
	// tell-project-manager runs with trigger_rule: all_done, so bin/finish also runs after
	// approve-epic, land-epic or recheck fails, or a review agent times out, leaving a clean
	// tree at the pushed Epic head and no notes. Promising "goes with the Run" there names no
	// removal command for a worktree that stays, so the prediction is earned only by a
	// withheld note or a real landing, the endings that complete the Run.
	const h = makeHarness();
	h.branchAtPushedHead("factory-epic-review-1795000000054");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-epic-review-1795000000054");
});

void test("a landed epic review with nothing unpushed says its worktree goes with the Run, as a withheld one does", () => {
	// The other ending that completes the Run (fac-as77.26.1): factory land landed
	// the Epic, so Archon's completed-Run assessment releases the clean worktree
	// after bin/finish, exactly as for a withheld review. The landing note's real
	// landing line earns the prediction, and the Notice names no removal command
	// to race it.
	const h = makeHarness();
	h.branchAtPushedHead("factory-epic-review-1795000000055");
	h.note("landing", "landed fac-1 on develop (squashed onto develop and pushed it)\n");
	h.note("landed", "yes\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assert.equal(
		line,
		"Run run-123 (factory-epic-review) for Bead fac-1 landed fac-1 on develop (squashed onto develop and pushed it). " +
			"Its worktree goes with the Run, so no removal is needed.",
	);
	assert.doesNotMatch(line, /archon complete/);
});

void test("an epic review whose landing was refused names the bare removal, because a refusal completes no Run", () => {
	// bin/land writes the landing note for a refusal too (fac-as77.26.1): a refused
	// landing — factory land refusing in land-epic, say — is neither a withheld note
	// nor a real landing, so it earns no release prediction even on a clean, pushed
	// tree. The Notice keeps the bare command, with no adopt-or-drop instruction,
	// because the branch duplicates the Epic head by construction.
	const h = makeHarness();
	h.branchAtPushedHead("factory-epic-review-1795000000056");
	h.note("landing", "refused to land: the Epic branch has moved since the review approved it\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-epic-review-1795000000056");
});

void test("a refused epic landing's Notice carries bin/land's refusal reason, because land-epic exits before it overwrites the landing note", () => {
	// `factory land` gives its bin/land call this Run's artifacts folder, so
	// bin/land's refusal stands in the Run's `landing` note itself. When the
	// landing is refused, land-epic exits before it writes factory land's last
	// line over that note, so bin/finish reports bin/land's reason — here the
	// squash check failing — instead of "ended without a landing". A refusal
	// completes no Run, so even on a clean tree at the pushed Epic head the
	// Notice keeps the bare removal and claims no proof.
	const h = makeHarness();
	h.branchAtPushedHead("factory-epic-review-1795000000058");
	h.note("landing", "refused to land: the check failed on the squashed tree, so develop is not pushed\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assert.equal(
		line,
		"Run run-123 (factory-epic-review) for Bead fac-1 refused to land: the check failed on the squashed tree, so develop is not pushed. " +
			"When you no longer need it, remove its worktree: archon complete factory-epic-review-1795000000058. " +
			REFUSAL,
	);
	assert.doesNotMatch(line, /ended without a landing/);
	assert.doesNotMatch(line, /--force/, "a refused landing hands over no forced removal");
	assert.doesNotMatch(line, /proves/, "a refused landing claims no proof");
});

void test("a dirty epic review's Notice names the bare removal, because Archon keeps a worktree with uncommitted changes", () => {
	// Archon retains a completed Run's worktree with uncommitted changes for the
	// Project Manager's look (Run d628900f: retained, reason uncommitted_changes),
	// so the worktree is still there to remove: the Notice names the bare command
	// with the refusal sentence, never --force word for word. The branch holds
	// nothing to adopt or drop, so no adopt-or-drop instruction rides along.
	const h = makeHarness();
	h.branchAtPushedHead("factory-epic-review-1795000000051");
	h.note("withheld", "the spec review\n");
	h.writeUncommitted("file.txt", "edited and never committed\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-epic-review-1795000000051");
});

void test("an epic review with an unpushed commit names the bare removal, because Archon keeps that worktree too", () => {
	// Clean is only half of Archon's release rule: a commit on no remote also keeps
	// the worktree (retained, reason unpushed_commits), and it may be the only copy
	// of that commit, so the Notice keeps the bare command and its refusal sentence.
	const h = makeHarness();
	h.branchAtPushedHead("factory-epic-review-1795000000052");
	h.note("withheld", "the spec review\n");
	h.commit("extra.txt", "committed here and nowhere else\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-epic-review-1795000000052");
});

void test("a clean epic review whose branch tracks a local branch at its head names the bare removal, because its commit is on no remote", () => {
	// A stale or local upstream must not earn the release prediction (fac-as77.26.2):
	// counting `@{upstream}..HEAD` gives 0 here, because the branch tracks a local
	// branch at the same head, yet the commit sits on no remote branch, so Archon
	// keeps the worktree. Counting commits on no remote (`HEAD --not --remotes`)
	// keeps the bare command, the safe side.
	const h = makeHarness();
	h.branchTrackingLocalBranchAtHead("factory-epic-review-1795000000057", "epic-head-1795000000057");
	h.note("withheld", "the spec review\n");

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-epic-review-1795000000057");
});

void test("a clean build Run with nothing unpushed still names the bare removal, because the prediction is the epic review's", () => {
	// The release prediction belongs to factory-epic-review, whose branch duplicates
	// the Epic branch head by construction (fac-as77.26.1). Another Workflow's clean
	// tree proves nothing about its branch, so its Notice keeps the bare command.
	const h = makeHarness();
	h.branchAtPushedHead("factory-build-1795000000053");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assertBareRemoval(line, "factory-build-1795000000053");
});

void test("an approved review-only epic review's Notice says the review approved, that nothing was landed, and names the base commit, Epic head and joined tree", () => {
	// land-epic leaves `review-only` instead of calling factory land when the base is
	// one the Profile protects: the Run completes with its verdict recorded and
	// nothing landed, and the Notice has to tell that ending apart from a landing
	// and from a failed Run (fac-as77.51.3).
	const h = makeHarness();
	h.note("review-only", "the Profile protects repo's review-base in PROTECTED_TARGETS\n");
	epicIdentifiers(h);

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-epic-review) for Bead fac-1 ended review-only after the review approved the joined tree and the check passed, but nothing was landed (the Profile protects repo's review-base in PROTECTED_TARGETS: base branch review-base at commit base-commit-1, Epic head epic-head-1, joined tree joined-tree-1).",
	);
});

void test("a withheld epic review's Notice says the review withheld, that nothing was landed, and names the base commit, Epic head and joined tree", () => {
	// The other review-only ending: a withholding review stops the Run before any
	// landing, and its Notice names the same three identifiers beside the withholding,
	// so the Project Manager knows exactly what was judged even though nothing landed.
	const h = makeHarness();
	h.note("withheld", "the spec review\n");
	epicIdentifiers(h);

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-epic-review) for Bead fac-1 ended at the spec review, which withheld approval, so nothing was landed (base branch review-base at commit base-commit-1, Epic head epic-head-1, joined tree joined-tree-1); the findings are on Bead fac-1.",
	);
});

void test("a clean approved review-only epic review says its worktree goes with the Run, as a withheld one does", () => {
	// A review-only ending completes the Run (no failed node), so Archon's completed-Run
	// assessment releases a clean worktree at the pushed Epic head exactly as it does for
	// a withheld review or a landing: the Notice predicts that removal and names none.
	const h = makeHarness();
	h.branchAtPushedHead("factory-epic-review-1795000000060");
	h.note("review-only", "the Profile protects repo's review-base in PROTECTED_TARGETS\n");
	epicIdentifiers(h);

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	const line = noticeText(h);
	assert.equal(
		line,
		"Run run-123 (factory-epic-review) for Bead fac-1 ended review-only after the review approved the joined tree and the check passed, but nothing was landed (the Profile protects repo's review-base in PROTECTED_TARGETS: base branch review-base at commit base-commit-1, Epic head epic-head-1, joined tree joined-tree-1). Its worktree goes with the Run, so no removal is needed.",
	);
	assert.doesNotMatch(line, /archon complete/);
});

void test("a review-only approved epic review whose spec review left one note says so in its whole Notice with the singular, and names the Epic (fac-as77.47.4)", () => {
	const h = makeHarness();
	h.note("review-only", "the Profile protects repo's review-base in PROTECTED_TARGETS\n");
	h.note("spec-notes", "1\n");
	epicIdentifiers(h);

	const result = h.run("factory-epic-review");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-epic-review) for Bead fac-1 ended review-only after the review approved the joined tree and the check passed, but nothing was landed (the Profile protects repo's review-base in PROTECTED_TARGETS: base branch review-base at commit base-commit-1, Epic head epic-head-1, joined tree joined-tree-1); the spec review left 1 note on Bead fac-1.",
	);
});

// The transcript lines bin/finish reads, shaped as Archon writes them: a node's start
// and its exec output name the step, and a resume is its own event (fac-as77.69.1).
const workflowStarted = '{"type":"workflow_start","workflow_id":"run-123"}';
const finishStarted = '{"type":"node_start","step":"tell-project-manager","workflow_id":"run-123"}';
const finishOutput = '{"type":"exec_output","step":"tell-project-manager","content":"<bash>","exit_code":0,"workflow_id":"run-123"}';
const workflowResumed = '{"type":"workflow_resume","workflow_id":"run-123"}';

// A resume event stamped when Archon wrote it, as its transcript lines are (`ts`), so a note can be older or newer than the resume.
const workflowResumedAt = (when: Date) => `{"type":"workflow_resume","workflow_id":"run-123","ts":"${when.toISOString()}"}`;
const gateSuspended = '{"type":"node_suspended","step":"taste","workflow_id":"run-123"}';

// The transcript of a Manager resuming a Run whose finish node already ran in the pass
// the resume ended, and runs again in the pass the resume starts.
const managerResumedTranscript = [workflowStarted, finishStarted, finishOutput, workflowResumed, finishStarted];
const managerResumedTranscriptAt = (when: Date) => [workflowStarted, finishStarted, finishOutput, workflowResumedAt(when), finishStarted];

void test("a resumed pass that fails again sends exactly one Notice naming the node that failed and saying it is the resumed pass", () => {
	// A Manager resumes a failed Run at the node that failed. Archon reruns the finish
	// node on the resumed pass (every core Workflow's finish node carries
	// always_run: true, fac-as77.69.1), and bin/finish reads that pass's outcomes file
	// and the Run's transcript: the finish node started and produced output in the
	// first pass, before the workflow_resume event, and starts again in this pass
	// after it, so the second ending's Notice names the recheck node and says it is
	// the resumed pass. Without always_run Archon counted the finish node done from
	// the first pass and the resumed ending sent nothing at all.
	const h = makeHarness();

	const first = h.run("factory-build");
	assert.equal(first.status, 0, first.stderr);

	const resumed = h.run("factory-build", { ...h.archonLogs(managerResumedTranscript), ...h.outcomes("recheck") });
	assert.equal(resumed.status, 0, resumed.stderr);

	assert.deepEqual(noticeLines(h), [
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; archon workflow get run-123 names the node that failed.",
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; the recheck node failed on the resumed pass.",
	]);
});

void test("a gated Run the Human approved is not reported as a resumed pass when land then fails", () => {
	// Archon also writes a workflow_resume event when a gate's answer lets a Run
	// continue: the taste wait suspends (node_suspended), the Human approves, Archon
	// resumes the Run and land runs. No Manager resumed this Run and no earlier pass
	// sent an ending, so calling this a resumed pass would mistake the first and
	// only Notice for an ending already handled, and drop the gated sentence's gate
	// answer. A pass counts as resumed only when the finish node already started
	// before the latest workflow_resume; here its only start follows that event, as
	// this pass's own finish node starting (fac-as77.69.1).
	const h = makeHarness();
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	// The held note is land-hold's, written before the gate suspended the Run, so it is
	// older than the gate's resume event and is still this pass's own note: a gate's
	// answer sets no cutoff, as a Manager's resume does in the stale-note tests below.
	h.ageNote("held", new Date(Date.now() - 120_000));

	const result = h.run("factory-build", { ...h.archonLogs([workflowStarted, gateSuspended, workflowResumedAt(new Date(Date.now() - 60_000)), finishStarted]), ...h.outcomes("land") });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 held the pull request https://github.com/example/factory/pull/7 into main and did not land it; archon workflow get run-123 names the node that failed or the gate's answer.",
	);
});

void test("a resumed gated pass that fails at land names land and says it failed on the resumed pass", () => {
	// The gated Workflow's own resumed-pass wording, as factory-build's test above:
	// the finish node ran in the first pass, before the resume, so the second
	// ending's Notice names the land node and says it failed on the resumed pass
	// instead of sending the Manager to the gate's answer (fac-as77.69.1).
	const h = makeHarness();

	const first = h.run("factory-build");
	assert.equal(first.status, 0, first.stderr);

	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	const resumed = h.run("factory-build", { ...h.archonLogs(managerResumedTranscript), ...h.outcomes("land") });
	assert.equal(resumed.status, 0, resumed.stderr);

	assert.deepEqual(noticeLines(h), [
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; archon workflow get run-123 names the node that failed.",
		"Run run-123 (factory-build) for Bead fac-1 held the pull request https://github.com/example/factory/pull/7 into main and did not land it; the land node failed on the resumed pass.",
	]);
});

void test("a resumed research pass that fails again names the node that failed and says it is the resumed pass", () => {
	// The research Workflow's own resumed-pass wording: the finish node ran in the
	// first pass, before the resume, so the second ending's Notice names the combine
	// node that failed this pass (fac-as77.69.1).
	const h = makeHarness();

	const first = h.run("factory-research");
	assert.equal(first.status, 0, first.stderr);

	const resumed = h.run("factory-research", { ...h.archonLogs(managerResumedTranscript), ...h.outcomes("combine") });
	assert.equal(resumed.status, 0, resumed.stderr);

	assert.deepEqual(noticeLines(h), [
		"Research Run run-123 ended without findings; archon workflow get run-123 names the node that failed",
		"Research Run run-123 ended without findings; the combine node failed on the resumed pass",
	]);
});

void test("a resumed pass whose land node refuses names land and says it failed on the resumed pass", () => {
	// bin/land's refuse leaves the landing note and exits 1, so this ending takes the
	// landing branch, not the fallback sentence the resumed wording already reached.
	// The second Notice must still say it is the resumed pass, naming land, so the
	// Manager does not mistake this refusal for the first ending it already handled
	// (fac-as77.69.1).
	const h = makeHarness();

	const first = h.run("factory-build");
	assert.equal(first.status, 0, first.stderr);

	const resumedAt = new Date(Date.now() - 60_000);
	h.note("landing", "refused to land: could not fetch main from origin\n");
	const resumed = h.run("factory-build", { ...h.archonLogs(managerResumedTranscriptAt(resumedAt)), ...h.outcomes("land") });
	assert.equal(resumed.status, 0, resumed.stderr);

	assert.deepEqual(noticeLines(h), [
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; archon workflow get run-123 names the node that failed.",
		"Run run-123 (factory-build) for Bead fac-1 refused to land: could not fetch main from origin; the land node failed on the resumed pass.",
	]);
});

void test("a resumed pass whose demo left neither slideshow nor video names ask-human and says it failed on the resumed pass", () => {
	// The gated Workflow's ask-human node leaves demo-failed and fails, a resumed-pass
	// ending that did not land like a land refusal, so its Notice carries the same
	// resumed-pass wording rather than only naming the demo's failure
	// (fac-as77.69.1).
	const h = makeHarness();

	const first = h.run("factory-build");
	assert.equal(first.status, 0, first.stderr);

	const resumedAt = new Date(Date.now() - 60_000);
	h.note("held", "the pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landing", "opened the pull request https://github.com/example/factory/pull/7 into main, which the gate decides\n");
	h.note("demo-failed", "the demo node failed to leave a demo\n");
	const resumed = h.run("factory-build", { ...h.archonLogs(managerResumedTranscriptAt(resumedAt)), ...h.outcomes("ask-human") });
	assert.equal(resumed.status, 0, resumed.stderr);

	assert.deepEqual(noticeLines(h), [
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; archon workflow get run-123 names the node that failed.",
		"Run run-123 (factory-build) for Bead fac-1 ended because the demo node failed to leave a demo, so the Human gate did not open; the ask-human node failed on the resumed pass.",
	]);
});

void test("a resumed pass does not read an earlier pass's landing refusal as its own ending", () => {
	// The first pass's land refused and left its note; no node clears it. On the resumed
	// pass land dies without writing a note (it is killed before it reaches one), so
	// the earlier refusal is older than the resume and must not be read
	// as this pass's reason: this ending is the plain sentence naming the land node
	// on the resumed pass (fac-as77.69.1).
	const h = makeHarness();
	h.note("landing", "refused to land: could not fetch main from origin\n");

	const first = h.run("factory-build");
	assert.equal(first.status, 0, first.stderr);

	h.ageNote("landing", new Date(Date.now() - 120_000));
	const resumedAt = new Date(Date.now() - 60_000);
	const resumed = h.run("factory-build", { ...h.archonLogs(managerResumedTranscriptAt(resumedAt)), ...h.outcomes("land") });
	assert.equal(resumed.status, 0, resumed.stderr);

	assert.deepEqual(noticeLines(h), [
		"Run run-123 (factory-build) for Bead fac-1 refused to land: could not fetch main from origin.",
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; the land node failed on the resumed pass.",
	]);
});

void test("a resumed research pass does not read an earlier pass's findings as its answer", () => {
	// As the stale landing note above, for the findings file a research pass leaves:
	// the earlier pass's answer is older than the resume, so a resumed pass whose
	// combine node fails again ends without findings, naming combine on the resumed
	// pass, rather than reporting the earlier answer again (fac-as77.69.1).
	const h = makeHarness();
	h.note("findings.md", "# The answer\n\nYes.\n");

	const first = h.run("factory-research");
	assert.equal(first.status, 0, first.stderr);

	h.ageNote("findings.md", new Date(Date.now() - 120_000));
	const resumedAt = new Date(Date.now() - 60_000);
	const resumed = h.run("factory-research", { ...h.archonLogs(managerResumedTranscriptAt(resumedAt)), ...h.outcomes("combine") });
	assert.equal(resumed.status, 0, resumed.stderr);

	assert.deepEqual(noticeLines(h), [
		`Research Run run-123 answered; the answer opens ${join(h.artifacts, "findings.md")}`,
		"Research Run run-123 ended without findings; the combine node failed on the resumed pass",
	]);
});

void test("a resumed epic review still names what it judged when its identifiers were written before the resume", () => {
	// The epic-target node writes the identifiers near the start of the first pass, and
	// does not run again when a Manager resumes the Run from recheck or a timed-out
	// review, so they always predate the resume. They describe the Run, not this pass's
	// ending, so the cutoff that drops an earlier pass's ending notes must not drop
	// them: the review-only note is this pass's ending, written after the resume, and
	// the Notice still names the four identifiers it judged (fac-as77.69.1).
	const h = makeHarness();
	epicIdentifiers(h);

	for (const name of ["epic-target", "epic-base-commit", "epic-head", "epic-joined-tree"]) {
		h.ageNote(name, new Date(Date.now() - 120_000));
	}

	const resumedAt = new Date(Date.now() - 60_000);
	h.note("review-only", "the Profile protects repo's review-base in PROTECTED_TARGETS\n");

	const result = h.run("factory-epic-review", { ...h.archonLogs(managerResumedTranscriptAt(resumedAt)) });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-epic-review) for Bead fac-1 ended review-only after the review approved the joined tree and the check passed, but nothing was landed (the Profile protects repo's review-base in PROTECTED_TARGETS: base branch review-base at commit base-commit-1, Epic head epic-head-1, joined tree joined-tree-1).",
	);
});

void test("a resumed pass that lands sends exactly one Notice for that ending", () => {
	// What this test proves, plainly: bin/finish adds one Notice for a landing ending
	// and no second one, so the Manager acts on the landing once, not twice. What it
	// does not prove on its own: that Archon reruns the finish node on a resumed pass
	// at all. This test would pass without always_run, because a landing completes
	// nodes after the resume point and Archon reran the finish node then even before
	// fac-as77.69.1; that Archon runs the finish node once for this ending is proved
	// by the live Archon resume tests below, which is where the change lives.
	const h = makeHarness();

	const first = h.run("factory-build");
	assert.equal(first.status, 0, first.stderr);

	h.note("landing", "merged pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landed", "yes\n");
	const resumed = h.run("factory-build", { ...h.archonLogs(managerResumedTranscript), ...h.outcomes(null) });
	assert.equal(resumed.status, 0, resumed.stderr);

	assert.deepEqual(noticeLines(h), [
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; archon workflow get run-123 names the node that failed.",
		"Run run-123 (factory-build) for Bead fac-1 merged pull request https://github.com/example/factory/pull/7 into main.",
	]);
});

void test("a Run resumed twice, failing each time, sends one Notice per ending naming that pass's node", () => {
	// Each resume is a new ending with its own Notice. The second resumed pass fails at
	// a new node, and its Notice names that node, not the node that failed the pass
	// before it, because NODE_OUTCOMES_FILE is this pass's own (fac-as77.69.1).
	const h = makeHarness();

	const first = h.run("factory-build");
	assert.equal(first.status, 0, first.stderr);
	const second = h.run("factory-build", { ...h.archonLogs(managerResumedTranscript), ...h.outcomes("recheck") });
	assert.equal(second.status, 0, second.stderr);

	const third = h.run("factory-build", {
		...h.archonLogs([...managerResumedTranscript, finishOutput, workflowResumed, finishStarted]),
		...h.outcomes("land"),
	});

	assert.equal(third.status, 0, third.stderr);

	assert.deepEqual(noticeLines(h), [
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; archon workflow get run-123 names the node that failed.",
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; the recheck node failed on the resumed pass.",
		"Run run-123 (factory-build) for Bead fac-1 ended without a landing; the land node failed on the resumed pass.",
	]);
});

/** Every core Workflow that sends a Notice; factory-register sends none and has no finish node. */
const workflowsSendingNotice = ["factory-build", "factory-epic-review", "factory-research", "factory-resolver", "factory-task"];

/** A temporary Archon home: links to this Mac's Archon binary and provider plugins, and an empty Workflow library. */
function makeArchonHome(prefix: string) {
	const home = scratchDir(prefix);
	mkdirSync(join(home, "bin"), { recursive: true });
	mkdirSync(join(home, "workflows"), { recursive: true });
	symlinkSync(join(macArchon, "bin", "archon"), join(home, "bin", "archon"));
	symlinkSync(join(macArchon, "plugins"), join(home, "plugins"));

	return { home, archon: join(home, "bin", "archon") };
}

/**
 * The environment for an Archon command in a temporary home, as
 * tests/install-workflows.test.ts runs its own: this Run's LIBRARY names the
 * live Mac's library, never the temporary home's, so it is struck here; a live
 * run also gets its own HOME.
 */
function archonHomeEnv(home: string, live: boolean): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env, ARCHON_HOME: home, ARCHON_TELEMETRY_DISABLED: "1", DO_NOT_TRACK: "1", PI_SKIP_VERSION_CHECK: "1" };
	delete env.LIBRARY;
	delete env.DEFAULT_AI_ASSISTANT;

	if (live) {env.HOME = join(home, "home");}

	return env;
}

/** One core Workflow's tell-project-manager node block, as lines, from its id line to the next node's. */
function finishNodeBlock(workflow: string): Array<string> {
	const lines = readFileSync(join(repoRoot, "workflows", "factory", workflow, `${workflow}.yaml`), "utf8").split("\n");
	const start = lines.findIndex((line) => line.trim() === "- id: tell-project-manager");
	assert.ok(start >= 0, `${workflow} has a tell-project-manager finish node`);

	let end = start + 1;

	while (end < lines.length && !/^ {2}- id: \S+/.test(lines[end])) {end++;}

	return lines.slice(start, end);
}

/** How many times a scratch finish node ran, from its counter file. */
function finishRuns(counter: string): number {
	return existsSync(counter) ? readFileSync(counter, "utf8").split("\n").filter(Boolean).length : 0;
}

void test("Archon parses every core Workflow that sends a Notice and simulates its fixtures", () => {
	// Archon's own parse is the seam the Spec names for this route: `archon workflow
	// test` loads each core Workflow and simulates every dry-run fixture, finish node
	// included, in a temporary Archon home holding this repo's core group, as
	// tests/install-workflows.test.ts installs it (fac-as77.69.1). A Workflow Archon
	// cannot parse, or whose finish node a fixture no longer reaches, fails here.
	const { home, archon } = makeArchonHome("factory-finish-archon-");

	try {
		cpSync(join(repoRoot, "workflows", "factory"), join(home, "workflows", "factory"), { recursive: true });
		commitHome(home);

		const result = spawnSync(archon, ["workflow", "test"], { cwd: home, encoding: "utf8", timeout: 120_000, env: archonHomeEnv(home, false) });

		assert.equal(result.status, 0, result.stdout + result.stderr);

		for (const workflow of workflowsSendingNotice) {
			assert.match(result.stdout, new RegExp(`→ ${workflow}$`, "m"), `${workflow} loaded and simulated in Archon`);
		}

		assert.match(result.stdout, /, 0 failed$/m, "no fixture failed");
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

void test("Archon reruns each core Workflow's finish node once per ending on a resumed pass", () => {
	// Archon 0.19.0 reports no node's always_run value back: its dry-run trace passes
	// identically without the setting, and its validator only warns on a key it does
	// not know. The one proof Archon itself can give is behavioural, the live scratch
	// resume the Spec asks for: one scratch Workflow carries each core Workflow's own
	// finish node block as a node of its own, word for word apart from its id (unique
	// in the scratch), its depends_on (land and start, land hanging off the flaky
	// node, so a plain finish node would be reused as prior success on a resumed
	// failure rather than rerun as stale) and its bash (a counter),
	// so every other key on each node, always_run included, is core's own. Archon then
	// decides run or skip per node on resume: a fresh failure, a resumed failure and a
	// resumed pass that lands must each run every finish node exactly once. Remove
	// always_run, set it false or misspell it in a core Workflow and that node's
	// counter stays behind here, naming that Workflow.
	const { home, archon } = makeArchonHome("factory-finish-live-");
	const repo = scratchDir("factory-finish-live-repo-");

	try {
		mkdirSync(join(home, "home"), { recursive: true });
		mkdirSync(join(home, "probe"), { recursive: true });
		execFileSync("git", ["init", "-q", "-b", "main", repo]);
		execFileSync("git", ["-C", repo, "config", "user.email", "test@example.com"]);
		execFileSync("git", ["-C", repo, "config", "user.name", "Test"]);
		writeFileSync(join(repo, "file.txt"), "one\n");
		execFileSync("git", ["-C", repo, "add", "file.txt"]);
		execFileSync("git", ["-C", repo, "commit", "-qm", "first"]);

		const env = archonHomeEnv(home, true);
		const modeFile = join(home, "probe", "mode");

		const runArchon = (args: Array<string>) => {
			const result = spawnSync(archon, args, { cwd: repo, encoding: "utf8", timeout: 120_000, env });
			assert.equal(result.error, undefined, `archon ${args.join(" ")} starts: ${String(result.error)}`);

			return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
		};

		const counters = new Map<string, string>();
		const finishNodes: Array<string> = [];

		for (const workflow of workflowsSendingNotice) {
			const short = workflow.replace("factory-", "");
			const counter = join(home, "probe", `${short}.log`);
			counters.set(workflow, counter);

			for (const line of finishNodeBlock(workflow)) {
				if (/^ {4}depends_on:/.test(line)) {finishNodes.push("    depends_on: [land, start]");}
				else if (/^ {4}bash:/.test(line)) {finishNodes.push("    bash: |", `      echo finish >> ${counter}`, "      echo finish-ok");}
				else if (line.trim() === "- id: tell-project-manager") {finishNodes.push(`  - id: finish-${short}`);}
				else {finishNodes.push(line);}
			}
		}

		const folder = join(home, "workflows", "factory", "resume-finishes");
		mkdirSync(folder, { recursive: true });
		writeFileSync(
			join(folder, "resume-finishes.yaml"),
			[
				"name: resume-finishes",
				"description: A scratch Workflow carrying every core Workflow's finish node, so a live resume shows whether Archon reruns each node (fac-as77.69.1).",
				"provider: pi",
				"nodes:",
				"  - id: start",
				"    bash: echo start-ok",
				"  - id: flaky",
				"    depends_on: [start]",
				"    bash: |",
				`      if [ "$(cat ${modeFile})" = fail ]; then echo flaky-failed >&2; exit 1; fi`,
				"      echo flaky-ok",
				"  - id: land",
				"    depends_on: [flaky]",
				"    bash: echo land-ok",
				...finishNodes,
				"",
			].join("\n"),
		);

		const everyFinishNodeRan = (times: number, ending: string): void => {
			for (const workflow of workflowsSendingNotice) {
				const counter = counters.get(workflow);
				assert.ok(counter, `${workflow}: the scratch Workflow carries its finish node`);
				assert.equal(finishRuns(counter), times, `${workflow}: ${ending}`);
			}
		};

		writeFileSync(modeFile, "fail\n");
		const fresh = runArchon(["workflow", "run", "resume-finishes", "pm-probe · fac-1"]);
		everyFinishNodeRan(1, "the finish node runs once on the fresh failure");
		const runId = /\/logs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl/.exec(fresh.stdout + fresh.stderr)?.[1];
		assert.ok(runId, `the fresh run names its transcript and Run id: ${fresh.stdout}${fresh.stderr}`);

		runArchon(["workflow", "resume", runId]);
		everyFinishNodeRan(2, "the finish node runs again on the resumed failure, not skipped as done");

		writeFileSync(modeFile, "pass\n");
		runArchon(["workflow", "resume", runId]);
		everyFinishNodeRan(3, "the finish node runs once more when the resumed pass lands");
	} finally {
		rmSync(home, { recursive: true, force: true });
		rmSync(repo, { recursive: true, force: true });
	}
});

void test("a Run's Notice reaches a pane whose Manager has not started yet", () => {
	// bin/finish passes the pane the Run started from, taken from FACTORY_PM_AGENT at
	// Run start, so tell-pm must not refuse it for having no .status file and no
	// running pane yet: the Manager's next session delivers what landed (fac-mre8.26).
	const h = makeHarness();
	h.note("landing", "merged pull request https://github.com/example/factory/pull/7 into main\n");
	h.note("landed", "yes\n");

	const result = h.run("factory-build");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		noticeText(h),
		"Run run-123 (factory-build) for Bead fac-1 merged pull request https://github.com/example/factory/pull/7 into main.",
	);
});
