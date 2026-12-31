/**
 * factory quiet: the hold check a Manager's pi-herdr-ding runs at a turn's end
 * (fac-as77.37.2, fac-as77.37.3). It exits nonzero only when this Manager's own pane —
 * the pane FACTORY_PM_AGENT names — has a new open Ask waiting on the Human it has not
 * sounded for yet and the person is at the computer, and exits 0 in every other case:
 * no Ask, another pane's Ask, a Run moving or ending, a folder with no Beads project
 * such as the GM's projects folder, and a new Ask seen while the person is away —
 * the console locked, or keyboard or mouse input older than the quiet window, the
 * Heeler quiet path's presence rule. An Ask seen while away is remembered, so
 * returning to the Mac does not sound for it. A Human gate in Archon's attention
 * queue counts as this pane's Ask when the Run's message names this pane. The seam
 * is bin/factory's own `main` dispatch to its `quiet` subcommand, run by python3
 * on the Factory's own modules, against a
 * temporary project with stand-ins for `bd`, `archon` and the presence read
 * `ioreg` first on PATH, a temporary HOME holding a
 * fixture Heeler notify.json when a test writes one, and a scratch state folder:
 * each stand-in answers its reads from a fixture a test can rewrite between runs,
 * and the bd and archon stand-ins write down every call, so a test puts and answers
 * Asks and gates, names the pane quiet asks for, locks the console, ages the last
 * input, names the quiet window, makes a read fail, and counts the reads a turn
 * makes, without a real Beads
 * database, Archon, presence read or the Mac's own sounded-Asks record. An
 * ordinary turn names a read budget and hard deadline far past any delay
 * parallel load puts between its spawns, through the environment bin/factory
 * reads, so ordinary turns never race the wall clock; a deliberate timing turn
 * names short seconds instead, or slows a stand-in read past the deadline it
 * names, and the controlled-clock cases below take the production defaults
 * back. The read budget a batch of new Asks is read inside is also checked
 * directly, at the module seam bin/report-pm uses: python3 loads bin/factory
 * as a module with a controlled clock, so no test waits for real time to
 * pass, and the cut-off case runs one sleeping child only until its deadline
 * cuts it off.
 * Those cases read back through ReadBudget.claim_new_read and run_bounded,
 * the one owner every bounded read shares. Every whole quiet turn also runs
 * through that same loaded module, `factory.main(["quiet", "--project", repo])`, with
 * a controlled clock: an ordinary turn's clock never advances, so the 1.2
 * second read budget and 1.65 second hard deadline pi-herdr-ding's 2-second
 * kill allows never expire mid-turn however slow the Mac runs under the
 * check's parallel test files — running those turns against the real clock
 * made a loaded Mac expire the budget between stand-in reads, so a turn that
 * should have sounded stayed quiet for no reason the test meant to check.
 * The budget cases advance that clock by a named step on each stand-in read
 * answer, so a batch of new Asks stops partway through a turn and the next
 * turn carries on, with no test waiting for real time to pass. The stand-ins
 * are the only `bd`, `archon` and `ioreg` on the child's PATH, so the Mac's own state is
 * never read.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const factoryCommand = path.join(repoRoot, "bin", "factory");
const python = fs.realpathSync(execFileSync("which", ["python3"], { encoding: "utf8" }).trim());

/**
 * The read budget and hard deadline an ordinary real-process turn names through the
 * environment: far past any delay parallel load puts between a turn's spawns, so the
 * ordinary turns check Ask behaviour and never race the wall clock. The production
 * defaults (1.2 and 1.65 seconds) stay what pi-herdr-ding runs; the deliberate
 * timing cases below either name short seconds through the same environment or take
 * those defaults back and drive a controlled clock (fac-as77.50).
 */
const ORDINARY_READ_BUDGET_SECONDS = 60;
const ORDINARY_HARD_DEADLINE_SECONDS = 120;

/**
 * The environment names bin/factory reads for the two quiet deadline moments: the one
 * place this file spells them, so naming a deadline, or taking the naming away, never
 * needs hunting through every driver below.
 */
const QUIET_READ_BUDGET_ENVIRONMENT = "FACTORY_QUIET_READ_BUDGET_SECONDS";
const QUIET_HARD_DEADLINE_ENVIRONMENT = "FACTORY_QUIET_HARD_DEADLINE_SECONDS";
const QUIET_DEADLINE_ENVIRONMENTS = [QUIET_READ_BUDGET_ENVIRONMENT, QUIET_HARD_DEADLINE_ENVIRONMENT];

/**
 * The given environment with no quiet deadline named in it, so the production seconds
 * stand however the shell that launched the check was set.
 */
const withoutNamedQuietDeadlines = (env: NodeJS.ProcessEnv): void => {
	for (const name of QUIET_DEADLINE_ENVIRONMENTS) {delete env[name];}
};

/**
 * How long a python3 driver child may run before spawnSync stops it: a spawn guard far
 * past the delays parallel load puts between spawns, never a wait on the wall clock for
 * an answer (fac-as77.50).
 */
const MODULE_DRIVER_TIMEOUT_MS = 60_000;

/**
 * The lines both drivers below use to take the Factory's own modules in hand, so a test can put a
 * clock of its own in the one that reads the time, and count the reads every module makes.
 */
const loadFactoryModules = `sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(sys.argv[1]))
from factory_core import asks, projects, quiet, reads, runs
modules = (asks, projects, quiet, reads, runs)`;

/** One Ask a test puts on a Bead, as `factory ask` writes its comment. */
type AskSpec = {
	kind?: string;
	question?: string;
	asked?: string;
	/** The pane recorded as asking it; absent, the Ask carries no pane. */
	askedBy?: string;
};

type Machine = {
	repo: string;
	/**
	 * Runs `factory quiet --project <folder>` as one turn through bin/factory loaded
	 * as a module, its controlled clock never advancing, so the read budget cannot
	 * expire mid-turn however slow the Mac is under the check's parallel files.
	 */
	run: (folder?: string) => { status: number | null; stdout: string; stderr: string };
	/**
	 * Runs `factory quiet --project <folder>` as a real bin/factory process, its
	 * real clock running, for the one case that proves a read is cut off at the
	 * hard deadline the turn names in seconds (fac-as77.50): the module driver's
	 * controlled clock cannot cut a real read off.
	 */
	runRealProcess: (folder?: string) => { status: number | null; stdout: string; stderr: string };
	/** Starts `factory quiet --project <folder>` as a real process without waiting, so a test can signal it while its threaded reads run. */
	startRealProcess: (folder?: string) => { child: ChildProcess; done: Promise<{ status: number | null; stdout: string; stderr: string }> };
	/** The file the stand-in bd writes its pid to before a sleeping label read. */
	bdPidFile: string;
	/** The file the stand-in bd appends each sleeping comments read's pid to, one per line. */
	bdCommentsPidFile: string;
	/** The file the stand-in bd writes its sleeping child's pid to, for the child that holds a cut-off read's output. */
	bdChildPidFile: string;
	/**
	 * Runs one quiet turn through bin/factory loaded as a module, its clock advancing
	 * `stepSeconds` on each stand-in read, so the read budget runs out mid-turn
	 * without any real waiting. The answer reads back as the subcommand's exit
	 * status and stderr, the way `run` answers.
	 */
	runWithClockAdvancingPerRead: (stepSeconds: number) => { status: number | null; stdout: string; stderr: string };
	/** Lists the open Asks in the order named, as the label read answers them. */
	orderOpenAsks: (beads: Array<string>) => void;
	/** Makes only one Bead's `bd comments` read fail, or answers again when null. */
	failCommentsOn: (bead: string | null) => void;
	/** Puts an open Ask on a Bead: the label read lists it and its comments hold the Ask. */
	ask: (bead: string, spec?: AskSpec) => void;
	/** Answers an Ask the way `factory answer` leaves it: its label is gone. */
	answer: (bead: string) => void;
	/** Adds a plain comment to a Bead while its Ask still waits, the way a Manager's note does. */
	comment: (bead: string, text: string) => void;
	/** Puts a Human gate in Archon's queue, its Run's message naming the pane that started it. */
	gate: (
		runId: string,
		startedBy: string,
		bead?: string,
		spec?: { pausedAt?: string; message?: string },
	) => void;
	/** Answers a Human gate: Archon's queue no longer lists its Run. */
	clearGate: (runId: string) => void;
	/** Whether Archon lists a Run of the project as still moving. */
	setRunning: (running: boolean) => void;
	/** Names the pane `factory quiet` asks for, or none when null. */
	setPane: (pane: string | null) => void;
	/** Makes the bd label-list read sleep for the seconds named before it answers. */
	setBdLabelSleepSeconds: (seconds: number) => void;
	/** Makes the bd label-list read spawn a child that sleeps for the seconds named holding the read's stdout and stderr, as a bd that left a child behind does. */
	setBdLabelChildSleepSeconds: (seconds: number) => void;
	/** Seconds the stand-in bd sleeps before it answers a comments read, its pid appended to `bdCommentsPidFile` first. */
	setBdCommentsSleepSeconds: (seconds: number) => void;
	/** Makes every `bd` read fail, the way a Beads database bd cannot read fails. */
	failBd: (fail: boolean) => void;
	/** Makes only the `workflow get` read of a Run fail, leaving the attention queue answering. */
	failRunGet: (fail: boolean) => void;
	/** Locks or unlocks the console the presence read reports. */
	setConsoleLocked: (locked: boolean) => void;
	/** Ages the last keyboard or mouse input the presence read reports, in seconds. */
	setIdleSeconds: (seconds: number) => void;
	/** Makes every presence read fail, the way a read Heeler counts as away fails. */
	failPresenceRead: (fail: boolean) => void;
	/** Names the quiet window in the fixture notify.json, or no window when null. */
	setQuietWindow: (seconds: number | null) => void;
	/** Names the read budget and hard deadline, in seconds, the next real-process turns run under. */
	setQuietDeadlines: (budgetSeconds: number, hardDeadlineSeconds: number) => void;
	/** Stops naming the scratch state folder, so the record lives under the scratch HOME. */
	useHomeState: () => void;
	/** Every `bd` call, in the words the stand-in was given. */
	bdCalls: () => Array<string>;
	/** Every `archon` call, in the words the stand-in was given. */
	archonCalls: () => Array<string>;
	/** The folder each `archon` call ran in, in the order the calls came. */
	archonFolders: () => Array<string>;
};

/** The lines one stand-in wrote to its log, in the order it wrote them. */
const logLines = (file: string): Array<string> =>
	fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];

/** The text of one Ask's comment, as `factory ask` writes it and `factory asks` reads it. */
const askComment = (bead: string, spec: AskSpec): string =>
	[
		`Ask: ${spec.kind ?? "decision"}`,
		`Asked: ${spec.asked ?? "2026-12-15 09:00"}`,
		...(spec.askedBy ? [`Asked by: ${spec.askedBy}`] : []),
		`How to answer: factory answer ${bead} "<your answer>"`,
		`Question: ${spec.question ?? "Which screen?"}`,
	].join("\n");

/** Writes a stand-in's failure status file, or removes it so the stand-in answers again. */
const setStatus = (file: string, fail: boolean): void => {
	if (fail) {fs.writeFileSync(file, "1\n");} else {fs.rmSync(file, { force: true });}
};

/** One temporary Mac for one test: a project repo, a HOME, a state folder and the stand-ins. */
function makeMachine(): Machine {
	const root = scratchDir("factory-quiet-");
	const repo = path.join(root, "project");
	const home = path.join(root, "home");
	const stateDir = path.join(root, "state");
	const bin = path.join(root, "bin");
	const commentsDir = path.join(root, "comments");
	const runsDir = path.join(root, "runs");
	fs.mkdirSync(path.join(repo, ".beads"), { recursive: true });
	fs.mkdirSync(path.join(repo, ".archon"), { recursive: true });
	// The project's own Manager pane, as install writes it for a project: an Ask with no
	// recorded pane belongs to this pane, the way `factory asks` reads it.
	fs.writeFileSync(path.join(repo, ".archon", ".env"), "FACTORY_PM_AGENT=pm-test\n");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	fs.mkdirSync(commentsDir, { recursive: true });
	fs.mkdirSync(runsDir, { recursive: true });
	const asksFile = path.join(root, "asks.json");
	const attentionFile = path.join(root, "attention.json");
	const runningFile = path.join(root, "running.json");
	const bdLog = path.join(root, "bd.log");
	const bdPidFile = path.join(root, "bd.pid");
	const bdCommentsPidFile = path.join(root, "bd-comments.pid");
	const bdChildPidFile = path.join(root, "bd-child.pid");
	const archonLog = path.join(root, "archon.log");
	const bdStatus = path.join(root, "bd.status");
	const runGetStatus = path.join(root, "run-get.status");
	const ioregStatus = path.join(root, "ioreg.status");
	const hidFile = path.join(root, "hid.txt");
	const rootFile = path.join(root, "root.txt");
	// The person starts at the computer: the console unlocked and input just arrived,
	// the way Heeler's presence read reports it, so a test that says nothing about
	// presence sees the sound the earlier Ask cases already expect.
	fs.writeFileSync(hidFile, '"HIDIdleTime" = 0\n');
	fs.writeFileSync(rootFile, '"IOConsoleLocked" = No\n');
	let openAsks: Array<{ id: string }> = [];

	const commentCount = (bead: string): number => {
		const file = path.join(commentsDir, `${bead}.json`);

		if (!fs.existsSync(file)) {return 0;}

		const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));

		if (!Array.isArray(parsed)) {
			throw new Error(`the comments file for ${bead} holds no comment list`);
		}

		return parsed.length;
	};

	let gates: Array<{ run: { id: string; workflow?: string }; kind: string; form: string; message: string; pausedAt: string }> = [];

	// The label read carries each Bead's comment count, as the real `bd list` does:
	// the count is how a later turn tells the same waiting Ask from a changed one
	// without reading its comments again.
	const writeAsks = () =>
		fs.writeFileSync(
			asksFile,
			`${JSON.stringify(openAsks.map((ask) => ({ id: ask.id, comment_count: commentCount(ask.id) })))}\n`,
		);

	const writeAttention = () =>
		fs.writeFileSync(
			attentionFile,
			`${JSON.stringify({ ok: true, action: "attention", scope: { kind: "project" }, items: gates })}\n`,
		);

	// A Bead's comments only ever grow: `factory ask` and `factory answer` each add one, so
	// putting and answering an Ask appends to the Bead's history rather than replacing it.
	const appendComment = (bead: string, text: string) => {
		const file = path.join(commentsDir, `${bead}.json`);

		const existing: Array<{ text: string }> = fs.existsSync(file)
			? JSON.parse(fs.readFileSync(file, "utf8"))
			: [];

		existing.push({ text });
		fs.writeFileSync(file, `${JSON.stringify(existing)}\n`);
	};

	writeAsks();
	writeAttention();
	fs.writeFileSync(runningFile, `${JSON.stringify({ runs: [] })}\n`);

	// The stand-in answers the waiting-on-human label read from its fixture, the comments
	// read from one file per Bead, and every other bd verb with an empty list; a test can
	// make it fail instead, the way a Beads database bd cannot read does.
	putProgram(
		path.join(bin, "bd"),
		`#!/bin/sh
printf '%s\\n' "$*" >> "$QUIET_BD_LOG"
[ -s "$QUIET_BD_STATUS" ] && exit "$(cat "$QUIET_BD_STATUS")"
if [ -n "$QUIET_FAIL_COMMENTS_BEAD" ]; then
	case "$*" in
		*comments*)
			for a in "$@"; do
				if [ "$a" = "$QUIET_FAIL_COMMENTS_BEAD" ]; then exit 1; fi
			done ;;
	esac
fi
case "$*" in
	*"--label waiting-on-human"*)
		[ -n "$QUIET_BD_PID" ] && printf '%s' "$$" > "$QUIET_BD_PID"
		if [ -n "$QUIET_BD_LIST_CHILD_SLEEP" ]; then sleep "$QUIET_BD_LIST_CHILD_SLEEP" & printf '%s' "$!" > "$QUIET_BD_CHILD_PID"; [ -n "$QUIET_BD_LIST_SLEEP" ] && exec sleep "$QUIET_BD_LIST_SLEEP" </dev/null >/dev/null 2>&1; fi
		[ -n "$QUIET_BD_LIST_SLEEP" ] && sleep "$QUIET_BD_LIST_SLEEP" </dev/null >/dev/null 2>&1
		cat "$QUIET_ASKS" ;;
	*comments*)
		if [ -n "$QUIET_BD_COMMENTS_SLEEP" ]; then printf '%s\\n' "$$" >> "$QUIET_BD_COMMENTS_PID"; exec sleep "$QUIET_BD_COMMENTS_SLEEP"; fi
		for a in "$@"; do
			if [ -f "$QUIET_COMMENTS/$a.json" ]; then cat "$QUIET_COMMENTS/$a.json"; exit 0; fi
		done
		printf '[]\\n' ;;
	*) printf '[]\\n' ;;
esac
`,
	);

	// The stand-in answers Archon's reads by subcommand, in the folder it ran in: the
	// attention queue and the running Runs from their fixtures, and one Run by its id
	// from its own file, the way `workflow get` answers the message naming its pane.
	putProgram(
		path.join(bin, "archon"),
		`#!/bin/sh
printf '%s\\t%s\\n' "$(pwd -P)" "$*" >> "$QUIET_ARCHON_LOG"
case "$1 $2" in
	"workflow attention") cat "$QUIET_ATTENTION" ;;
	"workflow runs") cat "$QUIET_RUNNING" ;;
	"workflow get")
		[ -s "$QUIET_RUN_GET_STATUS" ] && exit "$(cat "$QUIET_RUN_GET_STATUS")"
		if [ -f "$QUIET_RUNS/$3.json" ]; then cat "$QUIET_RUNS/$3.json"; else printf '{}\\n'; fi ;;
esac
`,
	);

	// The stand-in answers the presence reads from their fixtures: the idle time from
	// one file and the console lock from another, the way ioreg answers its two reads;
	// a test can rewrite either file between runs or make the read fail instead.
	putProgram(
		path.join(bin, "ioreg"),
		`#!/bin/sh
[ -s "$QUIET_IOREG_STATUS" ] && exit "$(cat "$QUIET_IOREG_STATUS")"
case "$*" in
	*IOHIDSystem*) cat "$QUIET_HID" ;;
	*Root*) cat "$QUIET_ROOT" ;;
esac
`,
	);

	// The python3 the Factory runs on. The system's own is another version, for which nothing is compiled.
	fs.symlinkSync(python, path.join(bin, "python3"));

	// Only the stand-ins, that python3, the system's own commands, and nothing else: no
	// Mac `bd` or `archon` can answer a read the test left out, and the scratch HOME and
	// state folder hold every record bin/factory writes. No inherited HERDR_ variable
	// reaches bin/factory either: a Run inherits its Project Manager's pane id, and
	// factory new calls herdr itself (fac-v8yg).
	const env: NodeJS.ProcessEnv = {
		...process.env,
		PATH: [bin, "/usr/bin", "/bin"].join(":"),
		HOME: home,
		FACTORY_PM_AGENT: "pm-test",
		FACTORY_QUIET_STATE_DIR: stateDir,
		[QUIET_READ_BUDGET_ENVIRONMENT]: String(ORDINARY_READ_BUDGET_SECONDS),
		[QUIET_HARD_DEADLINE_ENVIRONMENT]: String(ORDINARY_HARD_DEADLINE_SECONDS),
		QUIET_BD_LOG: bdLog,
		QUIET_BD_PID: bdPidFile,
		QUIET_BD_STATUS: bdStatus,
		QUIET_FAIL_COMMENTS_BEAD: "",
		QUIET_BD_LIST_SLEEP: "",
		QUIET_BD_LIST_CHILD_SLEEP: "",
		QUIET_BD_COMMENTS_SLEEP: "",
		QUIET_BD_COMMENTS_PID: bdCommentsPidFile,
		QUIET_BD_CHILD_PID: bdChildPidFile,
		QUIET_ASKS: asksFile,
		QUIET_COMMENTS: commentsDir,
		QUIET_ARCHON_LOG: archonLog,
		QUIET_RUN_GET_STATUS: runGetStatus,
		QUIET_IOREG_STATUS: ioregStatus,
		QUIET_HID: hidFile,
		QUIET_ROOT: rootFile,
		QUIET_ATTENTION: attentionFile,
		QUIET_RUNNING: runningFile,
		QUIET_RUNS: runsDir,
	};

	for (const key of Object.keys(env)) {
		if (key.startsWith("HERDR_")) {delete env[key];}
	}

	// One quiet turn through bin/factory loaded as a module, the way bin/report-pm
	// loads it. Its clock never moves on its own: the driver below puts a step-clock
	// in factory.time and wraps run_bounded, the one helper every stand-in read goes
	// through, so each read that answers advances the clock by the step named. The
	// turn starts at 100 seconds, with _PROCESS_STARTED_AT set to match, so the 1.2
	// second read budget and the 1.65 second hard deadline fall where the module
	// tests below place them, and a turn stops claiming new reads mid-batch the way
	// a slow Mac stops it in life. The turn's exit answers back as one JSON line.
	const quietTurnScript = `
import json
import os
import sys
import threading
${loadFactoryModules}
started_at = 100.0
step = float(sys.argv[3])


class StepClock:
    def __init__(self, now):
        self.now = now
        self.lock = threading.Lock()

    def monotonic(self):
        return self.now

    def advance(self, seconds):
        with self.lock:
            self.now += seconds


clock = StepClock(started_at)
reads.time = clock
quiet._PROCESS_STARTED_AT = started_at
real_run_bounded = reads.run_bounded


def advancing_run_bounded(command, hard_deadline=None, cwd=None, default_timeout=None, limits=None):
    # The step clock decides the budget: a read whose deadline the step clock has
    # passed never starts, as run_bounded itself decides, and every read that
    # starts answers however long parallel load delays its spawn. Passing the
    # fake deadline on as a real timeout would cut a load-delayed spawn off at
    # the fake seconds remaining, so the wall clock spent the budget instead of
    # the step clock; the real timeout here is a spawn guard only (fac-as77.50).
    if hard_deadline is not None and hard_deadline - clock.monotonic() <= 0:
        clock.advance(step)
        return None
    result = real_run_bounded(command, hard_deadline=None, cwd=cwd, default_timeout=60)
    clock.advance(step)
    return result


for module in modules:
    if hasattr(module, "run_bounded"):
        module.run_bounded = advancing_run_bounded
try:
    quiet.quiet(["--project", sys.argv[2]])
except SystemExit as exit:
    code = exit.code
    answer = {"status": 0, "stderr": ""} if code in (None, 0) else {"status": 1, "stderr": str(code)}
else:
    answer = {"status": 0, "stderr": ""}
print(json.dumps(answer))
`;

	const runTurn = (folder: string, stepSeconds: number, stripNamedDeadlines = false) => {
		const childEnv: NodeJS.ProcessEnv = { ...env, PYTHONDONTWRITEBYTECODE: "1" };

		if (stripNamedDeadlines) {
			// The controlled clock stands at the production defaults, so the generous
			// seconds an ordinary turn names leave this child's environment: the step
			// clock, not the wall clock, is what spends the budget here. The spawn guard
			// stands far past the delays parallel load puts between spawns, for the
			// same reason an ordinary turn names generous seconds (fac-as77.50).
			withoutNamedQuietDeadlines(childEnv);
		}

		const result = spawnSync(
			"python3",
			["-I", "-c", quietTurnScript, factoryCommand, folder, String(stepSeconds)],
			{ encoding: "utf8", timeout: MODULE_DRIVER_TIMEOUT_MS, env: childEnv },
		);

		assert.equal(result.status, 0, result.stderr || String(result.error ?? ""));
		const parsed: unknown = JSON.parse(result.stdout ?? "");

		if (!isTurnAnswer(parsed)) {
			throw new Error("the clock driver printed no turn answer");
		}

		const answer = parsed;

		return { status: answer.status, stdout: "", stderr: answer.stderr };
	};

	// An ordinary turn's controlled clock never advances (step 0), so neither the
	// read budget nor the hard deadline can expire between its stand-in reads,
	// however long those reads really take while the check's other files run
	// beside this one; the budget cases below advance it deliberately instead.
	const run = (folder: string = repo) => runTurn(folder, 0);

	const runRealProcess = (folder: string = repo) =>
		spawnSync(factoryCommand, ["quiet", "--project", folder], { encoding: "utf8", env });

	const startRealProcess = (folder: string = repo) => {
		const child = spawn(factoryCommand, ["quiet", "--project", folder], { env });
		let stdout = "";
		let stderr = "";
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => { stdout += chunk; });
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => { stderr += chunk; });

		const done = new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
			child.on("close", (status) => resolve({ status, stdout, stderr }));
			child.on("error", () => resolve({ status: null, stdout, stderr }));
		});

		return { child, done };
	};

	const runWithClockAdvancingPerRead = (stepSeconds: number) => runTurn(repo, stepSeconds, true);

	return {
		repo,
		run,
		runRealProcess,
		startRealProcess,
		bdPidFile,
		bdCommentsPidFile,
		bdChildPidFile,
		runWithClockAdvancingPerRead,
		orderOpenAsks: (beads) => {
			openAsks = beads.flatMap((bead) => openAsks.filter((ask) => ask.id === bead));
			writeAsks();
		},
		failCommentsOn: (bead) => {
			env.QUIET_FAIL_COMMENTS_BEAD = bead ?? "";
		},
		ask: (bead, spec = {}) => {
			appendComment(bead, askComment(bead, spec));

			if (!openAsks.some((ask) => ask.id === bead)) {openAsks.push({ id: bead });}

			writeAsks();
		},
		comment: (bead, text) => {
			appendComment(bead, text);
			writeAsks();
		},
		answer: (bead) => {
			openAsks = openAsks.filter((ask) => ask.id !== bead);
			writeAsks();
			appendComment(bead, "The Human's answer, 2026-12-15 09:00: the second one");
		},
		gate: (runId, startedBy, bead = "fac-9", spec = {}) => {
			gates = gates.filter((gate) => gate.run.id !== runId);
			gates.push({
				run: { id: runId, workflow: "factory-build" },
				kind: "attention",
				form: "approval",
				message: spec.message ?? "Does this look right?",
				pausedAt: spec.pausedAt ?? "2026-12-15T09:00:00.000Z",
			});
			writeAttention();
			fs.writeFileSync(
				path.join(runsDir, `${runId}.json`),
				`${JSON.stringify({ user_message: `${startedBy} · ${bead}` })}\n`,
			);
		},
		clearGate: (runId) => {
			gates = gates.filter((gate) => gate.run.id !== runId);
			writeAttention();
		},
		setRunning: (running) =>
			fs.writeFileSync(runningFile, `${JSON.stringify({ runs: running ? [{ id: "run-b", status: "running" }] : [] })}\n`),
		setPane: (pane) => {
			if (pane === null) {delete env.FACTORY_PM_AGENT;} else {env.FACTORY_PM_AGENT = pane;}
		},
		setBdLabelSleepSeconds: (seconds) => {
			env.QUIET_BD_LIST_SLEEP = String(seconds);
		},
		setBdLabelChildSleepSeconds: (seconds) => {
			env.QUIET_BD_LIST_CHILD_SLEEP = String(seconds);
		},
		setBdCommentsSleepSeconds: (seconds) => {
			env.QUIET_BD_COMMENTS_SLEEP = String(seconds);
		},
		failBd: (fail) => setStatus(bdStatus, fail),
		failRunGet: (fail) => setStatus(runGetStatus, fail),
		setConsoleLocked: (locked) =>
			fs.writeFileSync(rootFile, `"IOConsoleLocked" = ${locked ? "Yes" : "No"}\n`),
		setIdleSeconds: (seconds) =>
			fs.writeFileSync(hidFile, `"HIDIdleTime" = ${seconds * 1_000_000_000}\n`),
		failPresenceRead: (fail) => setStatus(ioregStatus, fail),
		setQuietDeadlines: (budgetSeconds, hardDeadlineSeconds) => {
			env[QUIET_READ_BUDGET_ENVIRONMENT] = String(budgetSeconds);
			env[QUIET_HARD_DEADLINE_ENVIRONMENT] = String(hardDeadlineSeconds);
		},
		setQuietWindow: (seconds) => {
			const dir = path.join(home, ".config", "herdr", "plugins", "config", "heeler");
			fs.mkdirSync(dir, { recursive: true });
			const config = seconds === null ? {} : { quiet_while_active_seconds: seconds };
			fs.writeFileSync(path.join(dir, "notify.json"), `${JSON.stringify(config)}\n`);
		},
		useHomeState: () => delete env.FACTORY_QUIET_STATE_DIR,
		bdCalls: () => logLines(bdLog),
		archonCalls: () => logLines(archonLog).map((line) => line.split("\t").slice(1).join("\t")),
		archonFolders: () => logLines(archonLog).map((line) => line.split("\t")[0]),
	};
}

void test("a new Ask for this pane is not quiet", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /new Ask waiting on the Human/);
});

void test("an Ask that has sounded is quiet while it still waits", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });

	assert.notEqual(machine.run().status, 0, "the first turn with the new Ask sounds");
	const second = machine.run();

	assert.equal(second.status, 0, second.stderr);
	assert.equal(second.stdout, "", "quiet says nothing");
	assert.equal(second.stderr, "", "quiet stays silent");
});

void test("another pane's Ask is quiet", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-other" });

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, "", "quiet stays silent");
});

void test("a Human gate counts as this pane's Ask", () => {
	const machine = makeMachine();
	machine.gate("run-a", "pm-test");

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /new Ask waiting on the Human/);
});

void test("a Human gate that has sounded is quiet while it still waits", () => {
	const machine = makeMachine();
	machine.gate("run-a", "pm-test");

	assert.notEqual(machine.run().status, 0, "the first turn with the new gate sounds");
	assert.equal(machine.run().status, 0, "the same gate waiting again stays silent");
});

void test("another pane's Human gate is quiet", () => {
	const machine = makeMachine();
	machine.gate("run-a", "pm-other");

	assert.equal(machine.run().status, 0);
});

void test("a Human gate whose Run cannot be read is not the project's Manager's Ask", () => {
	const machine = makeMachine();
	machine.gate("run-a", "em-test");
	machine.failRunGet(true);

	const result = machine.run();

	assert.equal(result.status, 0, "an unreadable Run names no pane, so the gate is no pane's Ask");
	assert.equal(result.stderr, "", "quiet stays silent");
});

void test("a failed Run read does not forget a gate that has sounded", () => {
	const machine = makeMachine();
	machine.setPane("em-test");
	machine.gate("run-a", "em-test");

	assert.notEqual(machine.run().status, 0, "the new gate sounds for the pane that started its Run");
	machine.failRunGet(true);
	assert.equal(machine.run().status, 0, "a Run that cannot be read sounds for nothing");
	machine.failRunGet(false);

	assert.equal(machine.run().status, 0, "the gate still waiting has already sounded");
});

void test("a second Human gate on the same Run sounds again when the first was answered with no turn between", () => {
	const machine = makeMachine();
	machine.gate("run-a", "pm-test");

	assert.notEqual(machine.run().status, 0, "the first gate sounds");
	machine.clearGate("run-a");
	machine.gate("run-a", "pm-test", "fac-9", {
		pausedAt: "2026-12-15T09:05:00.000Z",
		message: "Does the rework look right?",
	});

	assert.notEqual(machine.run().status, 0, "the new gate on the same Run sounds again");
});

void test("an identical Ask asked again in the same minute sounds again with no turn between", () => {
	const machine = makeMachine();
	const spec = { askedBy: "pm-test", asked: "2026-12-15 09:00", question: "Which screen?" };
	machine.ask("fac-1", spec);

	assert.notEqual(machine.run().status, 0, "the first Ask sounds");
	machine.answer("fac-1");
	machine.ask("fac-1", spec);

	assert.notEqual(machine.run().status, 0, "the Ask asked again in the same minute sounds again");
});

void test("an Ask answered and asked again sounds again", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test", asked: "2026-12-15 09:00", question: "Which screen?" });

	assert.notEqual(machine.run().status, 0, "the first Ask sounds");
	machine.answer("fac-1");
	assert.equal(machine.run().status, 0, "the answered Ask stays silent");
	machine.ask("fac-1", { askedBy: "pm-test", asked: "2026-12-15 09:05", question: "Which screen now?" });

	assert.notEqual(machine.run().status, 0, "the Ask asked again sounds again");
});

void test("an Ask with no recorded pane belongs to the project's Manager", () => {
	const machine = makeMachine();
	machine.ask("fac-1");

	assert.notEqual(machine.run().status, 0, "the project's Manager pane sounds for its unrecorded Ask");
});

void test("an Ask with no recorded pane is not another pane's Ask", () => {
	const machine = makeMachine();
	machine.ask("fac-1");
	machine.setPane("em-test");

	assert.equal(machine.run().status, 0);
});

void test("with nothing waiting a turn is quiet, whatever its Runs do", () => {
	const machine = makeMachine();

	machine.setRunning(true);
	assert.equal(machine.run().status, 0, "a Run still moving with no Ask is quiet");
	machine.setRunning(false);
	const ended = machine.run();

	assert.equal(ended.status, 0, "a Run ending with no Ask is quiet");
	assert.equal(ended.stderr, "", "quiet stays silent");
});

void test("a folder with no Beads project is quiet and holds", () => {
	// The GM's projects folder holds no Beads database, so bd fails there the way it
	// fails here: the check holds without ever sounding for a turn in that folder.
	const machine = makeMachine();
	machine.setPane("gm");
	machine.failBd(true);
	const projects = path.join(path.dirname(machine.repo), "projects");
	fs.mkdirSync(projects, { recursive: true });

	const result = machine.run(projects);

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, "", "quiet stays silent");
});

void test("with no pane named, an open Ask is quiet", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setPane(null);

	assert.equal(machine.run().status, 0);
});

void test("a failed Beads read does not forget an Ask that has sounded", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });

	assert.notEqual(machine.run().status, 0, "the new Ask sounds");
	machine.failBd(true);
	assert.equal(machine.run().status, 0, "a read that cannot answer sounds for nothing");
	machine.failBd(false);

	assert.equal(machine.run().status, 0, "the Ask still waiting has already sounded");
});

void test("the sounded record lives in the Factory's state under HOME when no folder is named", () => {
	const machine = makeMachine();
	machine.useHomeState();
	machine.ask("fac-1", { askedBy: "pm-test" });

	assert.notEqual(machine.run().status, 0, "the first turn with the new Ask sounds");
	assert.equal(machine.run().status, 0, "the same Ask waiting again stays silent");
});

void test("a new Ask with the console unlocked and recent input is not quiet", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setConsoleLocked(false);
	machine.setIdleSeconds(10);

	const result = machine.run();

	assert.notEqual(result.status, 0, "at the computer, the new Ask sounds");
	assert.match(result.stderr, /new Ask waiting on the Human/);
});

void test("a new Ask at a locked console is quiet and does not sound when the person returns", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setConsoleLocked(true);
	machine.setIdleSeconds(10);

	const away = machine.run();

	assert.equal(away.status, 0, "a locked console holds the sound");
	assert.equal(away.stderr, "", "quiet stays silent");
	machine.setConsoleLocked(false);

	assert.equal(machine.run().status, 0, "returning to the Mac does not sound for it");
});

void test("a new Ask while input is older than the quiet window is quiet and does not sound when input returns", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setIdleSeconds(301);

	const away = machine.run();

	assert.equal(away.status, 0, "input older than the window holds the sound");
	assert.equal(away.stderr, "", "quiet stays silent");
	machine.setIdleSeconds(5);

	assert.equal(machine.run().status, 0, "fresh input on return does not sound for it");
});

void test("a new Human gate at a locked console is quiet and does not sound when the person returns", () => {
	const machine = makeMachine();
	machine.gate("run-a", "pm-test");
	machine.setConsoleLocked(true);

	assert.equal(machine.run().status, 0, "a locked console holds the gate's sound");
	machine.setConsoleLocked(false);

	assert.equal(machine.run().status, 0, "returning to the Mac does not sound for it");
});

void test("a presence read that fails counts as away and remembers the Ask", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.failPresenceRead(true);

	const away = machine.run();

	assert.equal(away.status, 0, "a failed presence read sounds for nothing");
	assert.equal(away.stderr, "", "quiet stays silent");
	machine.failPresenceRead(false);

	assert.equal(machine.run().status, 0, "the Ask seen while away does not sound later");
});

void test("with no notify.json naming a window, input just inside 300 seconds is not quiet", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setIdleSeconds(299);

	const result = machine.run();

	assert.notEqual(result.status, 0, "the 300 second default window still sounds at 299");
	assert.match(result.stderr, /new Ask waiting on the Human/);
});

void test("with no notify.json naming a window, input 300 seconds ago is past the window", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setIdleSeconds(300);

	assert.equal(machine.run().status, 0, "idle at the window is not within it");
});

void test("when notify.json names no window, input past 300 seconds is quiet", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setQuietWindow(null);
	machine.setIdleSeconds(301);

	assert.equal(machine.run().status, 0, "a notify.json naming no window keeps the 300 second default");
});

void test("the quiet window follows notify.json: input past a shorter named window is quiet and remembered", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setQuietWindow(60);
	machine.setIdleSeconds(120);

	assert.equal(machine.run().status, 0, "120 seconds is past the named 60 second window");
	machine.setIdleSeconds(10);

	assert.equal(machine.run().status, 0, "the Ask seen while away does not sound when input returns");
});

void test("the quiet window follows notify.json: input inside a longer named window is not quiet", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setQuietWindow(600);
	machine.setIdleSeconds(400);

	const result = machine.run();

	assert.notEqual(result.status, 0, "400 seconds is inside the named 600 second window");
	assert.match(result.stderr, /new Ask waiting on the Human/);
});

void test("each read asks about the project the caller names", () => {
	// A surface runs quiet from anywhere, and Archon answers for the folder its command
	// runs in, so both Archon reads and the bd reads must name the project, not the caller.
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.gate("run-a", "pm-test");

	assert.notEqual(machine.run().status, 0, "the new Asks sound so the reads finished first");
	const project = fs.realpathSync(machine.repo);
	assert.ok(machine.archonFolders().length > 0, "Archon was read");
	assert.ok(
		machine.archonFolders().every((folder) => folder === project),
		`every Archon read ran in the project: ${machine.archonFolders().join(", ")}`,
	);
	const [askRead] = machine.bdCalls();
	assert.ok(askRead?.includes(project), `the Ask read names the project: ${askRead}`);
});

/** Puts an open Ask asked by pm-test on each Bead named, ready for the next turn. */
const askPmTestOnEach = (machine: Machine, beads: Array<string>) => {
	for (const bead of beads) {machine.ask(bead, { askedBy: "pm-test" });}
};

/** Puts a Human gate asked by pm-test on each Run named, ready for the next turn. */
const gatePmTestOnEach = (machine: Machine, runs: Array<string>) => {
	for (const runId of runs) {machine.gate(runId, "pm-test");}
};

/** The bd and archon calls one turn makes, counted from the stand-ins' logs, using the runner named. */
const turnReads = (machine: Machine, runTurn: () => ReturnType<Machine["run"]>) => {
	const bdBefore = machine.bdCalls().length;
	const archonBefore = machine.archonCalls().length;
	const result = runTurn();

	return {
		result,
		bd: machine.bdCalls().slice(bdBefore),
		archon: machine.archonCalls().slice(archonBefore),
	};
};

/** The bd and archon calls one more run of `factory quiet` makes, counted from the stand-ins' logs. */
const readsOfNextTurn = (machine: Machine) => turnReads(machine, () => machine.run());

/**
 * How far the controlled clock steps on each stand-in read in the budget cases below:
 * half a second, so the two presence reads, the label list and the attention queue
 * and the turn's first new read together pass the 1.2 second read budget, and the
 * next new read of the turn is never claimed. No case waits for real time to pass.
 */
const BUDGET_STEP_SECONDS = 0.5;

/** The bd and archon calls one more budget-clocked run of `factory quiet` makes, counted from the stand-ins' logs. */
const clockedReadsOfNextTurn = (machine: Machine) =>
	turnReads(machine, () => machine.runWithClockAdvancingPerRead(BUDGET_STEP_SECONDS));

/** The Bead ids whose comments the given bd calls read, in the order the calls came. */
const commentReadsOf = (bdCalls: Array<string>): Array<string> =>
	bdCalls.flatMap((call) => (call.includes("comments") ? [call.trim().split(/\s+/).find((word) => word.startsWith("fac-")) ?? ""] : []));

/** The Run ids whose `workflow get` the given archon calls made, sorted, as parallel wave reads answer in no order. */
const gateRunReadsOf = (archonCalls: Array<string>): Array<string> =>
	archonCalls
		.flatMap((call) => (call.includes("workflow get") ? [call.trim().split(/\s+/)[2] ?? ""] : []))
		.sort((a, b) => a.localeCompare(b));

void test("a batch of new Bead Asks stops reading comments once the read budget is spent", () => {
	// The clock steps half a second per stand-in read, so after the presence reads,
	// the two opening lists and the first new Ask's comments it stands past the 1.2
	// second budget: the Bead reader must stop there and leave fac-2 and fac-3 unread
	// for the next turn, however many Asks arrived together (fac-as77.37.4).
	const machine = makeMachine();
	askPmTestOnEach(machine, ["fac-1", "fac-2", "fac-3"]);

	const turn = clockedReadsOfNextTurn(machine);

	assert.deepEqual(commentReadsOf(turn.bd), ["fac-1"], "only the first new Ask's comments are read before the budget stops the turn");
	assert.notEqual(turn.result.status, 0, "the Ask read this turn sounds");
});

void test("the turn after a Bead batch stopped at the budget reads the next Ask and not the one already remembered", () => {
	// The first budget-clocked turn reads and remembers fac-1 only. On the next turn
	// fac-1 is answered for from its record entry, so its comments are not read again
	// and it does not sound again; the turn claims fac-2 as its first new read and
	// the budget stops it before fac-3 (fac-as77.37.4).
	const machine = makeMachine();
	askPmTestOnEach(machine, ["fac-1", "fac-2", "fac-3"]);
	assert.notEqual(clockedReadsOfNextTurn(machine).result.status, 0, "the first turn sounds for the Ask it read");

	const turn = clockedReadsOfNextTurn(machine);

	assert.deepEqual(commentReadsOf(turn.bd), ["fac-2"], "the next turn reads only the next unread Ask");
	assert.notEqual(turn.result.status, 0, "the Ask read this turn sounds");
});

void test("a batch of new Human gates stops reading Run waves once the read budget is spent", () => {
	// Gates are read in waves of six. The clock steps half a second per stand-in read,
	// so the first wave's six Run reads pass the 1.2 second budget between them:
	// the second wave must not start this turn, and its two gates stay unread for
	// the next turn (fac-as77.37.4).
	const machine = makeMachine();
	gatePmTestOnEach(machine, ["run-a", "run-b", "run-c", "run-d", "run-e", "run-f", "run-g", "run-h"]);

	const turn = clockedReadsOfNextTurn(machine);

	assert.deepEqual(
		gateRunReadsOf(turn.archon),
		["run-a", "run-b", "run-c", "run-d", "run-e", "run-f"],
		"only the first wave's Runs are read before the budget stops the turn",
	);
	assert.notEqual(turn.result.status, 0, "the gates read this turn sound");
});

void test("the turn after a gate batch stopped at the budget reads the next wave and not the gates already remembered", () => {
	// The first budget-clocked turn reads the first wave of six gates and remembers
	// them. On the next turn those six are answered for from their record entries,
	// so no Run of theirs is read again; only the two gates the budget left unread
	// have their Runs read (fac-as77.37.4).
	const machine = makeMachine();
	gatePmTestOnEach(machine, ["run-a", "run-b", "run-c", "run-d", "run-e", "run-f", "run-g", "run-h"]);
	assert.notEqual(clockedReadsOfNextTurn(machine).result.status, 0, "the first turn sounds for the gates it read");

	const turn = clockedReadsOfNextTurn(machine);

	assert.deepEqual(gateRunReadsOf(turn.archon), ["run-g", "run-h"], "the next turn reads only the gates the budget left unread");
	assert.notEqual(turn.result.status, 0, "the gates read this turn sound");
});

void test("a remembered Bead Ask listed after the budget break is still remembered on the next turn", () => {
	// fac-9 sounded and is remembered first. The label list then lists the new fac-1
	// and fac-2 ahead of it, so a budget-clocked turn reads fac-1, stops at fac-2
	// and never reaches fac-9 in its list. That turn's read is incomplete, so it
	// forgets nothing it could not see: fac-9 stays remembered, and the next turn
	// answers for it from its record entry instead of reading its comments and
	// sounding for it again (fac-as77.37.4).
	const machine = makeMachine();
	machine.ask("fac-9", { askedBy: "pm-test" });
	assert.notEqual(machine.run().status, 0, "fac-9 sounds, so it is remembered");
	askPmTestOnEach(machine, ["fac-1", "fac-2"]);
	machine.orderOpenAsks(["fac-1", "fac-2", "fac-9"]);
	assert.notEqual(clockedReadsOfNextTurn(machine).result.status, 0, "the budget-clocked turn sounds for the Ask it read");

	const turn = readsOfNextTurn(machine);

	assert.deepEqual(commentReadsOf(turn.bd), ["fac-2"], "fac-9's comments are not read again: its record entry still answers for it");
	assert.notEqual(turn.result.status, 0, "fac-2, read for the first time this turn, sounds");
});

void test("reads do not grow with remembered Asks: a turn with many remembered Asks reads only the label list and the attention queue", () => {
	// pi-herdr-ding kills the hold check after 2 seconds (fac-as77.37.4), so a turn
	// whose Asks are all already remembered must make only the two reads that can
	// name a new Ask, however many Asks the pane's record already holds.
	const one = makeMachine();
	one.ask("fac-1", { askedBy: "pm-test" });
	assert.notEqual(one.run().status, 0, "the one new Ask sounds, so it is remembered");
	const oneTurn = readsOfNextTurn(one);

	const many = makeMachine();
	askPmTestOnEach(many, ["fac-1", "fac-2", "fac-3", "fac-4"]);
	many.gate("run-a", "pm-test");
	many.gate("run-b", "pm-test");
	assert.notEqual(many.run().status, 0, "the new Asks sound, so they are remembered");
	const manyTurn = readsOfNextTurn(many);

	assert.equal(manyTurn.result.status, 0, manyTurn.result.stderr);
	assert.equal(manyTurn.bd.length, 1, `one bd read with six Asks remembered: ${manyTurn.bd.join("; ")}`);
	assert.match(manyTurn.bd[0] ?? "", /list .*--label waiting-on-human/, "the one bd read is the label list");
	assert.equal(manyTurn.archon.length, 1, `one archon read with six Asks remembered: ${manyTurn.archon.join("; ")}`);
	assert.match(manyTurn.archon[0] ?? "", /workflow attention/, "the one archon read is the attention queue");
	assert.deepEqual(
		{ bd: manyTurn.bd.length, archon: manyTurn.archon.length },
		{ bd: oneTurn.bd.length, archon: oneTurn.archon.length },
		"the read count is the same with one remembered Ask as with six",
	);
});

void test("a new Ask beside remembered ones reads only its own comments and sounds", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	assert.notEqual(machine.run().status, 0, "the first Ask sounds");
	machine.ask("fac-2", { askedBy: "pm-test" });

	const turn = readsOfNextTurn(machine);

	assert.notEqual(turn.result.status, 0, "the new Ask sounds");
	assert.equal(turn.bd.length, 2, `the label list and the new Ask's comments: ${turn.bd.join("; ")}`);
	assert.ok(
		turn.bd.some((call) => call.includes("comments") && call.includes("fac-2")),
		"only the new Ask's comments are read",
	);
	assert.equal(turn.archon.length, 1, "no gate is new, so only the attention queue is read");
});

void test("a new gate beside a remembered gate reads only the new gate's Run", () => {
	const machine = makeMachine();
	machine.gate("run-a", "pm-test");
	assert.notEqual(machine.run().status, 0, "the first gate sounds");
	machine.gate("run-b", "pm-test");

	const turn = readsOfNextTurn(machine);

	assert.notEqual(turn.result.status, 0, "the new gate sounds");
	assert.equal(turn.bd.length, 1, "no Bead Ask is new, so only the label list is read");
	assert.deepEqual(
		turn.archon.map((call) => call.split(" ").slice(0, 3).join(" ")),
		["workflow attention --json", "workflow get run-b"],
		"only the new gate's Run is read",
	);
});

void test("another pane's Ask seen once is not read again while it waits", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-other" });
	assert.equal(machine.run().status, 0, "another pane's Ask is quiet");

	const turn = readsOfNextTurn(machine);

	assert.equal(turn.result.status, 0, "it stays quiet");
	assert.equal(turn.bd.length, 1, `its comments are not read again: ${turn.bd.join("; ")}`);
	assert.equal(turn.archon.length, 1, "only the attention queue is read");
});

void test("a note added to a waiting Ask's Bead does not sound again", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	assert.notEqual(machine.run().status, 0, "the Ask sounds");
	machine.comment("fac-1", "A note added while the Ask waits");

	const noted = readsOfNextTurn(machine);

	assert.equal(noted.result.status, 0, noted.result.stderr);
	assert.equal(noted.bd.length, 2, "the changed Bead's comments are read once to tell a note from a re-ask");
	const settled = readsOfNextTurn(machine);
	assert.equal(settled.result.status, 0, settled.result.stderr);
	assert.equal(settled.bd.length, 1, "once the note is read, the next turn reads only the label list");
	assert.equal(settled.archon.length, 1, "and only the attention queue");
});

void test("several new Asks arriving together sound on that turn", () => {
	const machine = makeMachine();
	askPmTestOnEach(machine, ["fac-1", "fac-2", "fac-3", "fac-4", "fac-5"]);
	machine.gate("run-a", "pm-test");
	machine.gate("run-b", "pm-test");

	const result = machine.run();

	assert.notEqual(result.status, 0, "the several new Asks sound");
});

void test("each new Ask arriving together is read exactly once on that turn", () => {
	// pi-herdr-ding allows the hold check 2 seconds (fac-as77.37.4), so the turn several
	// Asks arrive together must not read any of them twice: every new Bead Ask's comments
	// and every new gate's Run exactly once, beside the two opening lists.
	const machine = makeMachine();
	askPmTestOnEach(machine, ["fac-1", "fac-2", "fac-3", "fac-4", "fac-5"]);
	machine.gate("run-a", "pm-test");
	machine.gate("run-b", "pm-test");

	const first = readsOfNextTurn(machine);

	const commentReads = first.bd
		.filter((call) => call.includes("comments"))
		.map((call) => call.trim().split(/\s+/).find((word) => word.startsWith("fac-")));

	assert.deepEqual(
		[...commentReads].sort((a, b) => String(a).localeCompare(String(b))),
		["fac-1", "fac-2", "fac-3", "fac-4", "fac-5"],
		"each new Bead Ask's comments are read exactly once",
	);
	assert.equal(first.bd.length, 6, "the label list and no more bd reads");
	const gateReads = first.archon.filter((call) => call.includes("workflow get")).sort();
	assert.deepEqual(
		gateReads.map((call) => call.split(" ").slice(0, 3).join(" ")),
		["workflow get run-a", "workflow get run-b"],
		"each new gate's Run is read exactly once",
	);
});

void test("the turn after several new Asks arrived reads only the label list and the attention queue", () => {
	const machine = makeMachine();
	askPmTestOnEach(machine, ["fac-1", "fac-2", "fac-3", "fac-4", "fac-5"]);
	machine.gate("run-a", "pm-test");
	machine.gate("run-b", "pm-test");
	assert.notEqual(machine.run().status, 0, "the several new Asks sound, so they are remembered");

	const settled = readsOfNextTurn(machine);

	assert.equal(settled.result.status, 0, settled.result.stderr);
	assert.equal(settled.bd.length, 1, `the next turn reads only the label list: ${settled.bd.join("; ")}`);
	assert.equal(settled.archon.length, 1, "and only the attention queue");
});

void test("a Bead whose comments cannot be read is left for the next turn, while Asks already read stay remembered", () => {
	// A batch arriving together converges instead of restarting from the beginning: the
	// Asks a turn already read are remembered at once, so when one Bead's comments cannot
	// be read that turn, the next turn reads only that Bead again (fac-as77.37.4).
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.ask("fac-2", { askedBy: "pm-test" });
	machine.ask("fac-3", { askedBy: "pm-test" });
	machine.failCommentsOn("fac-2");

	const first = machine.run();

	assert.notEqual(first.status, 0, "the Asks read before the failed read sound");
	machine.failCommentsOn(null);
	const recovery = readsOfNextTurn(machine);

	assert.notEqual(recovery.result.status, 0, "the Ask that could not be read sounds on the next turn");
	assert.ok(
		recovery.bd.some((call) => call.includes("comments") && call.includes("fac-2")),
		"the Bead whose comments could not be read is read again",
	);
	assert.ok(
		!recovery.bd.some((call) => call.includes("comments") && call.includes("fac-1")),
		"the Ask already read is not read again",
	);
	assert.ok(
		!recovery.bd.some((call) => call.includes("comments") && call.includes("fac-3")),
		"the Ask read after the failed one is not read again",
	);
	const settled = readsOfNextTurn(machine);
	assert.equal(settled.result.status, 0, settled.result.stderr);
	assert.equal(settled.bd.length, 1, "once the failed read answers, the next turn reads only the label list");
});

/**
 * bin/factory loaded as a module by python3, the way bin/report-pm loads it, and
 * one named budget case run against it. The budget cases hand ReadBudget a
 * controlled clock — a turn that started at 100 seconds, with the clock set to
 * the moment each case claims its read — so they check the budget and hard
 * deadline pi-herdr-ding's 2-second kill allows (1.2 and 1.65 seconds from the
 * turn's start, fac-as77.37.4) without any test waiting for real time to pass.
 * The two run_bounded cases keep the real clock: a deadline already passed
 * answers None without starting the read, which a command that does not exist
 * proves, because starting it would raise instead; and a read still running
 * at its deadline is cut off and answers None, run against a child that would
 * sleep for 30 seconds but is cut off at a quarter of a second.
 */
const factoryModuleScript = `
import json
import os
import sys
import time
${loadFactoryModules}
scenario = sys.argv[2]


class ControlledClock:
    def __init__(self, now):
        self.now = now

    def monotonic(self):
        return self.now


def claim_after_first_read(at):
    clock = ControlledClock(100.0)
    reads.time = clock
    budget = reads.ReadBudget(100.0)
    budget.claim_new_read()
    clock.now = at
    print(json.dumps(list(budget.claim_new_read())))


def print_run_bounded(command, hard_deadline):
    print(json.dumps(reads.run_bounded(command, hard_deadline=hard_deadline)))


if scenario == "first-new-read":
    reads.time = ControlledClock(110.0)
    budget = reads.ReadBudget(100.0)
    print(json.dumps(list(budget.claim_new_read())))
elif scenario == "later-read-before-budget-end":
    claim_after_first_read(100.6)
elif scenario == "later-read-after-budget-end":
    claim_after_first_read(101.3)
elif scenario == "read-past-its-deadline":
    print_run_bounded(["no-such-command-fac-as77-37-5"], time.monotonic() - 1)
elif scenario == "read-cut-off-at-its-deadline":
    print_run_bounded(
        [sys.executable, "-c", "import time; time.sleep(30)"], time.monotonic() + 0.25
    )
elif scenario == "hard-deadline-words-not-seconds":
    os.environ["${QUIET_HARD_DEADLINE_ENVIRONMENT}"] = "not-seconds"
    print(json.dumps(reads.ReadBudget(100.0).hard_deadline))
elif scenario == "read-budget-zero-seconds":
    os.environ["${QUIET_READ_BUDGET_ENVIRONMENT}"] = "0"
    os.environ["${QUIET_HARD_DEADLINE_ENVIRONMENT}"] = "9"
    clock = ControlledClock(100.0)
    reads.time = clock
    budget = reads.ReadBudget(100.0)
    budget.claim_new_read()
    clock.now = 100.6
    print(json.dumps(list(budget.claim_new_read())))
else:
    sys.exit(f"unknown scenario {scenario}")
`;

/** One named budget case the module driver above runs against bin/factory. */
type BudgetScenario =
	| "first-new-read"
	| "later-read-before-budget-end"
	| "later-read-after-budget-end"
	| "read-past-its-deadline"
	| "read-cut-off-at-its-deadline"
	| "hard-deadline-words-not-seconds"
	| "read-budget-zero-seconds";

/** A guard that checks the clock driver's one JSON line before the test reads the turn's answer from it. */
function isTurnAnswer(value: unknown): value is { status: number; stderr: string } {
	return (
		typeof value === "object" &&
		value !== null &&
		"status" in value &&
		"stderr" in value &&
		typeof value.status === "number" &&
		typeof value.stderr === "string"
	);
}

/** What one named budget case answers: nothing, one deadline it ran to, or whether its read started and the deadline it ran to. */
type BudgetAnswer = null | boolean | number | Array<boolean | number | null>;

/** A guard that checks one word of a budget case's answer before the test compares it whole. */
function isBudgetWord(value: unknown): value is boolean | number | null {
	return value === null || typeof value === "boolean" || typeof value === "number";
}

/** A guard that checks a budget case's answer before the test compares it whole. */
function isBudgetAnswer(value: unknown): value is BudgetAnswer {
	return isBudgetWord(value) || (Array.isArray(value) && value.every(isBudgetWord));
}

/** The one JSON line the named budget case printed, parsed. */
const factoryModuleAnswer = (scenario: BudgetScenario): BudgetAnswer => {
	const childEnv: NodeJS.ProcessEnv = { ...process.env, PYTHONDONTWRITEBYTECODE: "1" };

	// No inherited HERDR_ variable reaches the loaded bin/factory, as in makeMachine,
	// and no inherited quiet deadline either: these deliberate cases stand on the
	// production defaults, however the shell that launched the check was set.
	for (const key of Object.keys(childEnv)) {
		if (key.startsWith("HERDR_")) {delete childEnv[key];}
	}

	withoutNamedQuietDeadlines(childEnv);

	const result = spawnSync("python3", ["-I", "-c", factoryModuleScript, factoryCommand, scenario], {
		encoding: "utf8",
		timeout: MODULE_DRIVER_TIMEOUT_MS,
		env: childEnv,
	});

	assert.equal(result.status, 0, result.stderr || String(result.error ?? ""));

	const parsed: unknown = JSON.parse(result.stdout ?? "");

	if (!isBudgetAnswer(parsed)) {
		throw new Error("the budget case printed no answer");
	}

	return parsed;
};

void test("the turn's first new Ask read starts however late it is claimed, and no hard deadline bounds it", () => {
	assert.deepEqual(factoryModuleAnswer("first-new-read"), [true, null]);
});

void test("a later new Ask read claimed before the read budget ends is bounded by the hard deadline", () => {
	assert.deepEqual(factoryModuleAnswer("later-read-before-budget-end"), [true, 101.65]);
});

void test("a later new Ask read claimed after the read budget ends does not start", () => {
	assert.deepEqual(factoryModuleAnswer("later-read-after-budget-end"), [false, null]);
});

void test("a read whose hard deadline has already passed answers None without starting", () => {
	assert.equal(factoryModuleAnswer("read-past-its-deadline"), null);
});

void test("a read the hard deadline cuts off answers None", () => {
	assert.equal(factoryModuleAnswer("read-cut-off-at-its-deadline"), null);
});

void test("hard deadline seconds in the environment that are words keep the production hard deadline", () => {
	// The environment names the two moments for the ordinary turn tests, and words no
	// number reads leave the production hard deadline, so a turn pi-herdr-ding runs keeps
	// its 1.65 seconds however the environment is set (fac-as77.50).
	assert.equal(factoryModuleAnswer("hard-deadline-words-not-seconds"), 101.65);
});

void test("zero read budget seconds in the environment keep the production read budget", () => {
	// Zero is not a positive number of seconds, so it leaves the production 1.2 second
	// read budget (fac-as77.50). The scenario names a valid nine-second hard deadline, so
	// only the budget fallback decides here: at 100.6 seconds a claimed later read still
	// starts, bounded by that named hard deadline at 109, where a zero budget honoured
	// would refuse it.
	assert.deepEqual(factoryModuleAnswer("read-budget-zero-seconds"), [true, 109]);
});

void test("a label read slower than the production hard deadline still sounds on an ordinary turn", () => {
	// The deliberate slow turn, through the real process: the label stand-in sleeps
	// three seconds, past the 1.65 second production hard deadline, the way a label
	// read delayed by parallel load passes it. An ordinary turn names deadlines far
	// past that delay, so the read answers, the Ask sounds and is remembered, and
	// the next turn is quiet (fac-as77.50).
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setBdLabelSleepSeconds(3);

	const result = machine.run();

	assert.notEqual(
		result.status,
		0,
		"the slow label read answers inside the turn's named deadline, so the Ask sounds",
	);
	machine.setBdLabelSleepSeconds(0);
	assert.equal(machine.run().status, 0, "the Ask read on the slow turn is remembered, so the next turn is quiet");
});

void test("opening reads past the hard deadline the turn names leave the Ask for the next turn", () => {
	// The other side of the same race, through the real process: the turn names a
	// three-second hard deadline and the label stand-in sleeps ten, so the
	// opening read is cut off at the deadline. The turn is quiet and silent and
	// remembers nothing for the Ask; once the stand-in answers at the speed it
	// always did, the next turn sounds for it (fac-as77.50).
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setQuietDeadlines(1, 3);
	machine.setBdLabelSleepSeconds(10);

	const cutOff = machine.runRealProcess();

	assert.equal(cutOff.status, 0, "a label read cut off at the named hard deadline sounds for nothing");
	assert.equal(cutOff.stderr, "", "quiet stays silent");
	machine.setBdLabelSleepSeconds(0);
	machine.setQuietDeadlines(ORDINARY_READ_BUDGET_SECONDS, ORDINARY_HARD_DEADLINE_SECONDS);
	assert.notEqual(machine.run().status, 0, "the Ask the cut-off turn never read sounds on the next turn");
});

void test("a label read whose child holds its output still ends at the hard deadline the turn names", () => {
	// The same child-holding stand-in shape as `factory asks`: the label read spawns a
	// child sleeping forty seconds holding its stdout and stderr, then sleeps ten itself.
	// The turn names a three-second hard deadline, so the cut-off opening read ends the
	// turn close to that deadline, not when the child it left behind ends
	// (fac-as77.141.8). The twenty seconds allowed here leave a busy Mac seventeen
	// seconds past the three-second deadline, and the child ends twenty seconds after
	// that allowance, so a busy Mac cannot blur the two ends (fac-as77.225.2). The
	// stand-in writes the child's pid down and the finally ends it; in this
	// child-holding case its own sleep takes the shell's place with exec, so the
	// deadline's kill ends that process too, and no child outlives the test. A
	// label sleep with no child keeps sleeping as a child and answering after,
	// as the slow-label test above needs.
	const machine = makeMachine();

	try {
		machine.ask("fac-1", { askedBy: "pm-test" });
		machine.setQuietDeadlines(1, 3);
		machine.setBdLabelSleepSeconds(10);
		machine.setBdLabelChildSleepSeconds(40);

		const started = Date.now();
		const cutOff = machine.runRealProcess();
		const elapsed = Date.now() - started;

		assert.ok(elapsed < 20_000, `the turn ends close to its hard deadline, not when the child holding the read's output ends (${elapsed}ms)`);
		assert.equal(cutOff.status, 0, "a label read cut off at the named hard deadline sounds for nothing");
		assert.equal(cutOff.stderr, "", "quiet stays silent");
	} finally {
		if (fs.existsSync(machine.bdChildPidFile)) {
			const childPid = Number(fs.readFileSync(machine.bdChildPidFile, "utf8").trim());

			if (Number.isInteger(childPid) && childPid > 0) {
				try {process.kill(childPid, "SIGTERM");} catch {/*the child has already ended*/}
			}
		}
	}
});

/** Waits until the sleeping stand-in bd has written its pid to `file`, and reads that pid back. */
async function waitForSleepingBdPid(file: string): Promise<number> {
	const deadline = Date.now() + 15_000;

	while (Date.now() < deadline) {
		if (fs.existsSync(file)) {
			const pid = Number(fs.readFileSync(file, "utf8").trim());

			if (Number.isInteger(pid) && pid > 0) {return pid;}
		}

		await new Promise((resolve) => { setTimeout(resolve, 20); });
	}

	throw new Error(`the stand-in bd never wrote its pid to ${file}`);
}

/** Waits until `pid` is gone, within `withinMs`, and says whether it was. */
async function waitForPidGone(pid: number, withinMs: number): Promise<boolean> {
	const deadline = Date.now() + withinMs;

	while (Date.now() < deadline) {
		try {
			process.kill(pid, 0);
		} catch {
			return true;
		}

		await new Promise((resolve) => { setTimeout(resolve, 20); });
	}

	try {
		process.kill(pid, 0);

		return false;
	} catch {
		return true;
	}
}

void test("SIGTERM during the quiet check's threaded reads exits 143 and leaves no bd running", async () => {
	// The Bead and gate readers run in two threads: a signal stopping the check
	// must end the sleeping label read in its thread, not leave its bd queued
	// on the project's lock behind the dead check (fac-as77.141).
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setBdLabelSleepSeconds(30);

	const { child, done } = machine.startRealProcess();
	const pid = await waitForSleepingBdPid(machine.bdPidFile);
	child.kill("SIGTERM");
	const result = await done;

	assert.equal(result.status, 143, "the check ends with 128 plus SIGTERM's number");
	assert.ok(await waitForPidGone(pid, 2000), "the bd read running in its thread is gone within two seconds");
	machine.setBdLabelSleepSeconds(0);
});

void test("SIGTERM during a threaded comments read with two Asks ends that read and starts no next read", async () => {
	// The Bead reader runs in its own thread and reads each Ask's comments in
	// turn: a signal stopping the check ends the comments read running, and the
	// reader must not start the next Ask's comments read behind the handler —
	// that read would outlive the check queued on the project's lock
	// (fac-as77.141).
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.ask("fac-2", { askedBy: "pm-test" });
	machine.setBdCommentsSleepSeconds(30);

	try {
		const { child, done } = machine.startRealProcess();

		// Wait until the first comments read is sleeping under a written pid: the
		// stand-in's append creates the file before its printf lands, so the file
		// existing empty is not yet a read running.
		const commentsPids = (): Array<number> => fs.existsSync(machine.bdCommentsPidFile)
			? fs.readFileSync(machine.bdCommentsPidFile, "utf8").split("\n").filter(Boolean).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0)
			: [];

		const deadline = Date.now() + 15_000;

		while (commentsPids().length === 0 && Date.now() < deadline) {
			await new Promise((resolve) => { setTimeout(resolve, 20); });
		}

		child.kill("SIGTERM");
		const result = await done;

		assert.equal(result.status, 143, "the check ends with 128 plus SIGTERM's number");

		const pids = commentsPids();

		assert.ok(pids.length >= 1, "a comments read was running when the signal arrived");

		for (const pid of pids) {
			assert.ok(await waitForPidGone(pid, 2000), `the bd comments read ${pid} is gone within two seconds`);
		}
	} finally {
		machine.setBdCommentsSleepSeconds(0);
	}
});
