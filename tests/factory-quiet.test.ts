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
 * input, names the quiet window, makes a read fail, and counts the reads a turn
 * makes, without a real Beads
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
	/** Runs `factory quiet` and reports how long it took, as pi-herdr-ding's 2-second kill would see it. */
	runTimed: () => { status: number | null; stderr: string; elapsedMs: number };
	/** Makes the bd stand-in hang on one Bead's comments while set, or answer again when null. */
	hangCommentsOn: (bead: string | null) => void;
	/** Makes every `bd comments` read take the given seconds, or answer at once when null. */
	slowComments: (seconds: number | null) => void;
	/** Makes the waiting-on-human label read take the given seconds, or answer at once when null. */
	slowLabel: (seconds: number | null) => void;
	/** Makes every Archon `workflow get` read take the given seconds, or answer at once when null. */
	slowRunGet: (seconds: number | null) => void;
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
	/** Rewrites the pane's record as a plain list of Ask keys, the form records had before entries carried counts and panes. */
	rewriteRecordAsKeys: () => void;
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
	const hangFile = path.join(root, "bd-hang.status");
	const slowCommentsFile = path.join(root, "bd-slow-comments.status");
	const slowLabelFile = path.join(root, "bd-slow-label.status");
	const slowRunGetFile = path.join(root, "archon-slow-get.status");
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
		// SAFETY: appendComment below only ever writes a JSON array of comments to
		// this file, so its parsed form holds one entry per comment.
		return (JSON.parse(fs.readFileSync(file, "utf8")) as Array<unknown>).length;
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
	/** Writes a stand-in's failure status file, or removes it so the stand-in answers again. */
	const setStatus = (file: string, fail: boolean) => {
		if (fail) {fs.writeFileSync(file, "1\n");} else {fs.rmSync(file, { force: true });}
	};
	/** Writes how long a stand-in read sleeps, or removes the file so it answers at once. */
	const setSlowSeconds = (file: string, seconds: number | null) => {
		if (seconds === null) {fs.rmSync(file, { force: true });} else {fs.writeFileSync(file, `${seconds}\n`);}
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
if [ -s "$QUIET_HANG_FILE" ]; then
	for a in "$@"; do
		if [ "$a" = "$QUIET_HANG_BEAD" ]; then sleep 10; fi
	done
fi
if [ -s "$QUIET_SLOW_COMMENTS_FILE" ]; then
	case "$*" in *comments*) sleep "$(cat "$QUIET_SLOW_COMMENTS_FILE")" ;; esac
fi
if [ -s "$QUIET_SLOW_LABEL_FILE" ]; then
	case "$*" in *"--label waiting-on-human"*) sleep "$(cat "$QUIET_SLOW_LABEL_FILE")" ;; esac
fi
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
		[ -s "$QUIET_SLOW_GET_FILE" ] && sleep "$(cat "$QUIET_SLOW_GET_FILE")"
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
		QUIET_HANG_FILE: hangFile,
		QUIET_HANG_BEAD: "fac-hang",
		QUIET_SLOW_COMMENTS_FILE: slowCommentsFile,
		QUIET_SLOW_LABEL_FILE: slowLabelFile,
		QUIET_SLOW_GET_FILE: slowRunGetFile,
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

	const runTimed = () => {
		const startedAt = Date.now();
		const result = spawnSync(factoryCommand, ["quiet", "--project", repo], { encoding: "utf8", env });
		return { status: result.status, stderr: result.stderr ?? "", elapsedMs: Date.now() - startedAt };
	};

	return {
		repo,
		run,
		runTimed,
		slowComments: (seconds) => setSlowSeconds(slowCommentsFile, seconds),
		slowLabel: (seconds) => setSlowSeconds(slowLabelFile, seconds),
		slowRunGet: (seconds) => setSlowSeconds(slowRunGetFile, seconds),
		hangCommentsOn: (bead) => {
			if (bead !== null) {env.QUIET_HANG_BEAD = bead;}
			setStatus(hangFile, bead !== null);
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
		rewriteRecordAsKeys: () => {
			const file = path.join(stateDir, "pm-test.json");
			// SAFETY: quiet writes the pane's record as a JSON array of entries
			// holding a key, so the parsed form holds an entry per remembered Ask.
			const entries = JSON.parse(fs.readFileSync(file, "utf8")) as Array<{ key: string }>;
			fs.writeFileSync(file, `${JSON.stringify(entries.map((entry) => entry.key))}\n`);
		},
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

/** Puts an open Ask asked by pm-test on each Bead named, ready for the next turn. */
const askPmTestOnEach = (machine: Machine, beads: Array<string>) => {
	for (const bead of beads) {machine.ask(bead, { askedBy: "pm-test" });}
};

/** The bd and archon calls one more run of `factory quiet` makes, counted from the stand-ins' logs. */
const readsOfNextTurn = (machine: Machine) => {
	const bdBefore = machine.bdCalls().length;
	const archonBefore = machine.archonCalls().length;
	const result = machine.run();
	return {
		result,
		bd: machine.bdCalls().slice(bdBefore),
		archon: machine.archonCalls().slice(archonBefore),
	};
};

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

void test("a record written as bare Ask keys does not sound again", () => {
	// Records on a Mac in use hold bare keys from before entries carried a comment
	// count and a pane. The first turn on such a record reads the Ask once more and
	// rewrites its entry in full, without sounding for it again.
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	assert.notEqual(machine.run().status, 0, "the Ask sounds");
	machine.rewriteRecordAsKeys();

	const migrated = readsOfNextTurn(machine);

	assert.equal(migrated.result.status, 0, migrated.result.stderr);
	const settled = readsOfNextTurn(machine);
	assert.equal(settled.result.status, 0, settled.result.stderr);
	assert.equal(settled.bd.length, 1, "once rewritten in full, the next turn reads only the label list");
	assert.equal(settled.archon.length, 1, "and only the attention queue");
});

void test("several new Asks on one turn sound once, reading each new Ask once, and the next turn reads only the label list and the attention queue", () => {
	// pi-herdr-ding allows the hold check 2 seconds (fac-as77.37.4), so the turn several
	// Asks arrive together must finish its reads and remember them all: reading each new
	// Ask once, never twice, and leaving the next turn with nothing but the two lists.
	const machine = makeMachine();
	askPmTestOnEach(machine, ["fac-1", "fac-2", "fac-3", "fac-4", "fac-5"]);
	machine.gate("run-a", "pm-test");
	machine.gate("run-b", "pm-test");

	const first = readsOfNextTurn(machine);

	assert.notEqual(first.result.status, 0, "the several new Asks sound");
	const commentReads = first.bd
		.filter((call) => call.includes("comments"))
		.map((call) => call.trim().split(/\s+/).find((word) => word.startsWith("fac-")));
	assert.deepEqual(
		[...commentReads].sort(),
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
	const second = readsOfNextTurn(machine);
	assert.equal(second.result.status, 0, second.result.stderr);
	assert.equal(second.bd.length, 1, `the next turn reads only the label list: ${second.bd.join("; ")}`);
	assert.equal(second.archon.length, 1, "and only the attention queue");
});

void test("a turn whose comments read hangs finishes inside its budget partway through several new Asks, keeping the Asks it already read, so the next turn reads only the ones it never reached", () => {
	// pi-herdr-ding kills the hold check at 2 seconds and plays the sound, writing no
	// record (fac-as77.37.4): a turn that starts a read for every new Ask in turn and
	// waits for a hung one gives pi-herdr-ding the kill, and the next turn starts the
	// batch again from the beginning, sounding on every turn for good. The check must
	// instead cut the hung read off at its hard deadline, answer on what it read, and
	// keep the Asks it already read remembered; only the ones it never reached are
	// read again, so those reads converge instead of restarting.
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.ask("fac-2", { askedBy: "pm-test" });
	machine.ask("fac-3", { askedBy: "pm-test" });
	machine.hangCommentsOn("fac-2");

	const hung = machine.runTimed();

	assert.ok(hung.elapsedMs < 2000, `the hung turn answers itself before the kill: ${hung.elapsedMs}ms`);
	assert.notEqual(hung.status, 0, "the Ask read before the hang sounds");
	machine.hangCommentsOn(null);
	const recovery = readsOfNextTurn(machine);

	assert.notEqual(recovery.result.status, 0, "the Asks never reached still sound");
	assert.equal(recovery.bd.length, 3, `the label list and the two unread Asks: ${recovery.bd.join("; ")}`);
	assert.ok(
		recovery.bd.some((call) => call.includes("comments") && call.includes("fac-2")),
		"the Ask the hung turn was cut off on is read",
	);
	assert.ok(
		recovery.bd.some((call) => call.includes("comments") && call.includes("fac-3")),
		"the Ask behind it is read",
	);
	assert.ok(
		!recovery.bd.some((call) => call.includes("comments") && call.includes("fac-1")),
		"the Ask the hung turn already read is not read again",
	);
	assert.equal(recovery.archon.length, 1, "only the attention queue is read");
	const settled = readsOfNextTurn(machine);
	assert.equal(settled.result.status, 0, settled.result.stderr);
	assert.equal(settled.bd.length, 1, "once the rest are read, the next turn reads only the label list");
});

void test("several new Asks arriving together with slow comments reads finishes before the 2-second kill and sounds for this pane's Asks it read", () => {
	// pi-herdr-ding kills the hold check at 2 seconds and plays the sound whatever the
	// answers were (fac-as77.37.4): a turn that starts a comments read for every new Ask
	// in turn runs past the kill when several arrive together, so it sounds without ever
	// reading presence or writing the record, and sounds again next turn. The check must
	// instead stop starting new reads inside its own budget, answer on what it read, and
	// leave the unread Asks for the next turn.
	const machine = makeMachine();
	askPmTestOnEach(machine, ["fac-1", "fac-2", "fac-3", "fac-4", "fac-5", "fac-6", "fac-7", "fac-8"]);
	machine.slowComments(0.3);

	const first = machine.runTimed();

	assert.ok(first.elapsedMs < 2000, `the turn finishes before the kill: ${first.elapsedMs}ms`);
	assert.notEqual(first.status, 0, "this pane's Asks read this turn sound");
	machine.slowComments(null);
	const recovery = readsOfNextTurn(machine);

	assert.notEqual(recovery.result.status, 0, "the Asks the bounded turn never reached sound on the next turn");
	assert.ok(
		!recovery.bd.some((call) => call.includes("comments") && call.includes("fac-1")),
		`the Ask the bounded turn read first is not read again: ${recovery.bd.join("; ")}`,
	);
	assert.equal(machine.run().status, 0, "once every Ask is read, the next turn is quiet");
});

void test("several new Asks arriving together with slow comments reads finishes before the 2-second kill and stays quiet while the person is away", () => {
	// The away half of the same kill (fac-as77.37.4): a turn killed before it reads
	// presence sounds while the person is away. Reading presence first and exiting on
	// what was read inside the budget keeps an away batch-arrival turn quiet and quick,
	// even though the unread Asks are left for a later turn.
	const machine = makeMachine();
	askPmTestOnEach(machine, ["fac-1", "fac-2", "fac-3", "fac-4", "fac-5", "fac-6", "fac-7", "fac-8"]);
	machine.setConsoleLocked(true);
	machine.slowComments(0.3);

	const first = machine.runTimed();

	assert.ok(first.elapsedMs < 2000, `the turn finishes before the kill: ${first.elapsedMs}ms`);
	assert.equal(first.status, 0, "away holds the sound for the Asks read this turn");
	assert.equal(first.stderr, "", "quiet stays silent");
});

void test("a new Ask behind a slow label read still sounds and is remembered on the first turn, when one comments read no longer fits before the hard deadline", () => {
	// Under load the label read alone can take over a second (fac-as77.37.4): cutting
	// the turn's first new comments read off at the hard deadline then throws that
	// read away on every turn, so the Ask is never remembered and never sounds. The
	// first new read of a turn must be allowed to finish: here the label read takes
	// 0.6 seconds and the comments read 0.95, so together they pass the deadline the
	// later reads are cut off at. No elapsed time is asserted here: the gap between
	// that deadline and pi-herdr-ding's kill is narrower than this Mac's startup
	// jitter under load, and the batch tests above already assert the turn finishes
	// before the kill; this test asserts the Ask is remembered and sounds.
	const machine = makeMachine();
	machine.ask("fac-1", { askedBy: "pm-test" });
	machine.slowLabel(0.6);
	machine.slowComments(0.95);

	const first = machine.run();

	assert.notEqual(first.status, 0, "the new Ask behind the slow label read sounds on the first turn");
	machine.slowLabel(null);
	machine.slowComments(null);
	const settled = readsOfNextTurn(machine);

	assert.equal(settled.result.status, 0, settled.result.stderr);
	assert.equal(settled.bd.length, 1, `the sounded Ask is remembered, so only the label list is read: ${settled.bd.join("; ")}`);
});

void test("a new Human gate behind a slow Run read still sounds and is remembered on the first turn, when its Run read no longer fits before the hard deadline", () => {
	// The gate half of the same slow opening reads (fac-as77.37.4): the attention
	// queue is quick but the new gate's Run read is slow, so cutting that first Run
	// read off at the hard deadline would throw the gate away on every turn and it
	// would never sound. The first wave of new gate reads must be allowed to finish.
	const machine = makeMachine();
	machine.gate("run-a", "pm-test");
	machine.slowRunGet(1.55);

	const first = machine.run();

	assert.notEqual(first.status, 0, "the new gate behind the slow Run read sounds on the first turn");
	machine.slowRunGet(null);
	const settled = readsOfNextTurn(machine);

	assert.equal(settled.result.status, 0, settled.result.stderr);
	assert.equal(settled.archon.length, 1, `the sounded gate is remembered, so only the attention queue is read: ${settled.archon.join("; ")}`);
	assert.match(settled.archon[0] ?? "", /workflow attention/, "the one Archon read is the attention queue");
});
