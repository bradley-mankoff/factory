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
 * is the subcommand, run against a temporary project with stand-ins for `bd`,
 * `archon` and the presence read `ioreg` first on PATH, a temporary HOME holding a
 * fixture Heeler notify.json when a test writes one, and a scratch state folder:
 * each stand-in answers its reads from a fixture a test can rewrite between runs,
 * and the bd and archon stand-ins write down every call, so a test puts and answers
 * Asks and gates, names the pane quiet asks for, locks the console, ages the last
 * input, names the quiet window, and makes a read fail, without a real Beads
 * database, Archon, presence read or the Mac's own sounded-Asks record. The
 * stand-ins are the only `bd`,
 * `archon` and `ioreg` on the child's PATH, so the Mac's own state is never read.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const factoryCommand = path.join(repoRoot, "bin", "factory");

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
	/** Runs `factory quiet --project <folder>`, as pi-herdr-ding does at a turn's end. */
	run: (folder?: string) => { status: number | null; stdout: string; stderr: string };
	/** Puts an open Ask on a Bead: the label read lists it and its comments hold the Ask. */
	ask: (bead: string, spec?: AskSpec) => void;
	/** Answers an Ask the way `factory answer` leaves it: its label is gone. */
	answer: (bead: string) => void;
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
	/** Stops naming the scratch state folder, so the record lives under the scratch HOME. */
	useHomeState: () => void;
	/** Every `bd` call, in the words the stand-in was given. */
	bdCalls: () => Array<string>;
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
	let gates: Array<{ run: { id: string; workflow?: string }; kind: string; form: string; message: string; pausedAt: string }> = [];
	const writeAsks = () => fs.writeFileSync(asksFile, `${JSON.stringify(openAsks)}\n`);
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
	/** Writes a stand-in's failure status file, or removes it so the stand-in answers again. */
	const setStatus = (file: string, fail: boolean) => {
		if (fail) {fs.writeFileSync(file, "1\n");} else {fs.rmSync(file, { force: true });}
	};
	writeAsks();
	writeAttention();
	fs.writeFileSync(runningFile, `${JSON.stringify({ runs: [] })}\n`);

	// The stand-in answers the waiting-on-human label read from its fixture, the comments
	// read from one file per Bead, and every other bd verb with an empty list; a test can
	// make it fail instead, the way a Beads database bd cannot read does.
	fs.writeFileSync(
		path.join(bin, "bd"),
		`#!/bin/sh
printf '%s\\n' "$*" >> "$QUIET_BD_LOG"
[ -s "$QUIET_BD_STATUS" ] && exit "$(cat "$QUIET_BD_STATUS")"
case "$*" in
	*"--label waiting-on-human"*) cat "$QUIET_ASKS" ;;
	*comments*)
		for a in "$@"; do
			if [ -f "$QUIET_COMMENTS/$a.json" ]; then cat "$QUIET_COMMENTS/$a.json"; exit 0; fi
		done
		printf '[]\\n' ;;
	*) printf '[]\\n' ;;
esac
`,
		{ mode: 0o755 },
	);

	// The stand-in answers Archon's reads by subcommand, in the folder it ran in: the
	// attention queue and the running Runs from their fixtures, and one Run by its id
	// from its own file, the way `workflow get` answers the message naming its pane.
	fs.writeFileSync(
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
		{ mode: 0o755 },
	);

	// The stand-in answers the presence reads from their fixtures: the idle time from
	// one file and the console lock from another, the way ioreg answers its two reads;
	// a test can rewrite either file between runs or make the read fail instead.
	fs.writeFileSync(
		path.join(bin, "ioreg"),
		`#!/bin/sh
[ -s "$QUIET_IOREG_STATUS" ] && exit "$(cat "$QUIET_IOREG_STATUS")"
case "$*" in
	*IOHIDSystem*) cat "$QUIET_HID" ;;
	*Root*) cat "$QUIET_ROOT" ;;
esac
`,
		{ mode: 0o755 },
	);

	// Only the stand-ins, the system's own python3 for bin/factory, and nothing else: no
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
		QUIET_BD_LOG: bdLog,
		QUIET_BD_STATUS: bdStatus,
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

	const run = (folder: string = repo) =>
		spawnSync(factoryCommand, ["quiet", "--project", folder], { encoding: "utf8", env });

	return {
		repo,
		run,
		ask: (bead, spec = {}) => {
			if (!openAsks.some((ask) => ask.id === bead)) {openAsks.push({ id: bead });}

			writeAsks();
			appendComment(bead, askComment(bead, spec));
		},
		answer: (bead) => {
			openAsks = openAsks.filter((ask) => ask.id !== bead);
			writeAsks();
			appendComment(bead, "The Human's answer, 2026-12-15 09:00: the second one");
		},
		gate: (runId, startedBy, bead = "fac-9", spec = {}) => {
			gates = gates.filter((gate) => gate.run.id !== runId);
			gates.push({
				run: { id: runId, workflow: "factory-build-gated" },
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
		failBd: (fail) => setStatus(bdStatus, fail),
		failRunGet: (fail) => setStatus(runGetStatus, fail),
		setConsoleLocked: (locked) =>
			fs.writeFileSync(rootFile, `"IOConsoleLocked" = ${locked ? "Yes" : "No"}\n`),
		setIdleSeconds: (seconds) =>
			fs.writeFileSync(hidFile, `"HIDIdleTime" = ${seconds * 1_000_000_000}\n`),
		failPresenceRead: (fail) => setStatus(ioregStatus, fail),
		setQuietWindow: (seconds) => {
			const dir = path.join(home, ".config", "herdr", "plugins", "config", "heeler");
			fs.mkdirSync(dir, { recursive: true });
			const config = seconds === null ? {} : { quiet_while_active_seconds: seconds };
			fs.writeFileSync(path.join(dir, "notify.json"), `${JSON.stringify(config)}\n`);
		},
		useHomeState: () => delete env.FACTORY_QUIET_STATE_DIR,
		bdCalls: () => logLines(bdLog),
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

void test("when notify.json names no window, input within 300 seconds is not quiet", () => {
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.setQuietWindow(null);
	machine.setIdleSeconds(299);

	assert.notEqual(machine.run().status, 0, "a notify.json naming no window keeps the 300 second default");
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
