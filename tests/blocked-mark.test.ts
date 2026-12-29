/**
 * The blocked mark: a Project Manager's herdr pane shows blocked while its project has an
 * open Ask, so herdr, Heeler and archon-bar tell the Human he owes an answer without
 * anyone sending a message (fac-3mz.5, fac-3mz.9, the Epic's Spec fac-3mz).
 *
 * The seam is the pi extension in a Project Manager's session, driven the way a Project
 * Manager drives it: pi in RPC mode with the extension and a stand-in for herdr's own pi
 * integration, the one thing that turns pi's `herdr:blocked` event into a pane report. The
 * stand-in writes down every event the extension emits, so a test reads what herdr would be
 * told without starting herdr. A stub `factory` first on PATH serves the project's Asks, and
 * a stub `herdr` first on PATH answers the tab reads and rename the extension makes while
 * an Ask is open (fac-as77.20.1), keeping the tab's label in a file the test reads. The
 * helper cases drive the same extension the way the subagent tool drives pi -- JSON
 * output, print mode, no session, the Manager's pane variables set -- and the session
 * cases end or replace the RPC session while a lookup is held, reading the mark and the
 * stand-in factory's process (fac-as77.141.5).
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { hangLimit, stopProgram } from "./fixtures/hang-limit.ts";
import { managerPiSpawn } from "./fixtures/manager-pi.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const blockedMark = path.join(repoRoot, "project-manager", "blocked-mark.ts");
const testProvider = path.join(repoRoot, "tests", "fixtures", "reply-test-provider.ts");
const herdrIntegration = path.join(repoRoot, "tests", "fixtures", "herdr-blocked-log.ts");

/** Holds each model turn open so a test reads the turn-level check before the run settles. */
const turnDelay = path.join(repoRoot, "tests", "fixtures", "turn-delay.ts");

/** Gives a session's lookups the limit its test has written, from one turn to the next. */
const blockedMarkTimeout = path.join(repoRoot, "tests", "fixtures", "blocked-mark-timeout.ts");
const pane = "w1:p1";

/** The JSON `factory asks --json` lists for the project, written by the test. */
const OPEN_ASK = [
	{
		project: "repo",
		kind: "decision",
		bead: "fac-1",
		status: "open",
		question: "Ship the smaller screen first?",
		how_to_answer: 'factory answer fac-1 "<your answer>"',
		asked: "2026-11-18 10:00",
	},
];

const ANSWERED_ASK = [{ ...OPEN_ASK[0], status: "answered" }];

type Fixtures = {
	/** The project's Asks, as `factory asks --json` lists them; `--open` leaves the answered ones out. */
	asks: Array<unknown>;
	/** What the stand-in for `factory` prints instead of the Asks, raw: a failed read. */
	prints?: string;
	/** What the stand-in for `factory` exits with, when a test wants it to fail. */
	factoryStatus?: number;
	/** Leave `factory` off PATH, the way a Mac without the command would have it. */
	withoutFactory?: boolean;
	/** Hold `factory` before it answers until the test removes its hold file: every call, or
	 * only the first, so a later check can overtake it. */
	factoryHolds?: "every" | "first";
	/** Start pi outside herdr, where the session has no HERDR_PANE_ID. */
	outsideHerdr?: boolean;
	/** The pane this session is, as FACTORY_PM_AGENT names it: the pane that asked an Ask is read against it. Unset, the session names no pane. */
	paneName?: string;
	/** The Epic this session leads, as FACTORY_EO_EPIC or FACTORY_EM_EPIC names it for its role, with its pane name. */
	epic?: string;
	/** The herdr tab this session is in, as HERDR_TAB_ID names it. Unset, the session names no tab to rename. */
	tabId?: string;
	/** The tab's own label, as the stand-in herdr holds it. Unset, the tab is named pm-calc. */
	tabLabel?: string;
	/** Make the stand-in herdr fail every call, the way a Manager that cannot reach herdr would meet it. */
	herdrFails?: boolean;
	/** Make the stand-in herdr never answer its first call (it sleeps until stopped), the way a hung herdr would meet the tab update. */
	herdrHangsFirst?: boolean;
	/** The milliseconds each short call may run before the extension stops it, as FACTORY_BLOCKED_MARK_SHORT_CALL_TIMEOUT_MS names it; unset, the production 5 seconds stand. */
	shortCallTimeoutMs?: string;
};

type Machine = {
	root: string;
	home: string;
	repo: string;
	agentDir: string;
	factoryLog: string;
	factoryCalls: string;
	herdrLog: string;
	blockedLog: string;
	providerLog: string;
	/** The Asks the stand-in for `factory` prints, which a test rewrites as the project moves. */
	asksFile: string;
	/** One marker per `factory` call that has taken the Asks, before a hold or an answer. */
	factoryRead: string;
	/** The pid the stand-in `factory` last ran as, so a test can tell a stopped lookup from one still running. */
	factoryPid: string;
	/** The file holding the status the stand-in for `factory` exits with after printing, when a test writes one. */
	factoryStatusFile: string;
	/** The file whose removal lets a held `factory` answer. */
	factoryHold: string;
	/** The file holding the milliseconds one `factory` lookup may run; without it the production limit stands. */
	factoryTimeoutFile: string;
	/** The file whose removal lets a held model reply. */
	replyHold: string;
	/** The file whose removal lets a held `herdr` call answer, when a test writes one. */
	herdrHold: string;
	/** The file holding the tab's label, as the stand-in herdr reads and renames it. */
	tabLabelFile: string;
	/** What this Mac was built with, so the pi session started on it holds the same case. */
	fixtures: Fixtures;
};

/** The JSON values a parsed Ask can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed Ask, whose status the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks an Ask parsed as JSON before the test reads its status. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed field before the reader reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** The Asks of the fixture that are still open, which is what `factory asks --open` lists. */
const openOf = (asks: Array<unknown>): Array<unknown> => asks.filter((ask) => isRecord(ask) && ask.status === "open");

/** Writes the open Asks where the stand-in for `factory` prints them from. */
function writeAsks(file: string, asks: Array<unknown>): void {
	fs.writeFileSync(file, `${JSON.stringify(openOf(asks))}\n`);
}

/** One temporary Mac for one test: a home, a pi folder, a project repo and the stand-ins on
 * PATH. */
function makeMachine(fixtures: Fixtures): Machine {
	const root = scratchDir("factory-blocked-mark-");
	const home = path.join(root, "home");
	// The project folder is named calc, for the pane names the fixtures carry (pm-calc and
	// its Epic pair), and is a git repo, so bin/pm-pane can name a Manager from its main
	// checkout as a launcher's session does.
	const repo = path.join(root, "calc");
	const bin = path.join(root, "bin");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	fs.mkdirSync(bin, { recursive: true });
	fs.mkdirSync(path.join(root, "pi-agent"), { recursive: true });
	const factoryLog = path.join(root, "factory.log");
	const factoryRead = path.join(root, "factory.read");
	const factoryPid = path.join(root, "factory.pid");
	const factoryCalls = path.join(root, "factory.calls");
	const factoryStatusFile = path.join(root, "factory.status");
	const herdrLog = path.join(root, "herdr.log");
	const blockedLog = path.join(root, "blocked.jsonl");
	const factoryHold = path.join(root, "factory.hold");
	const factoryTimeoutFile = path.join(root, "factory.timeout");
	const replyHold = path.join(root, "reply.hold");
	const herdrHold = path.join(root, "herdr.hold");
	const asksFile = path.join(root, "asks.json");

	if (fixtures.prints !== undefined) {fs.writeFileSync(asksFile, fixtures.prints);}
	else {writeAsks(asksFile, fixtures.asks);}

	if (fixtures.factoryStatus) {fs.writeFileSync(factoryStatusFile, `${fixtures.factoryStatus}\n`);}

	if (fixtures.factoryHolds) {fs.writeFileSync(factoryHold, fixtures.factoryHolds === "first" ? "1\n" : "every\n");}

	if (!fixtures.withoutFactory) {
		const factory = path.join(bin, "factory");
		// The stand-in takes the Asks file, writes down that it has them, and answers after a
		// hold the test may put in its way: every call, or only the first. After printing, it
		// exits with the status the test asked for, so a test reads every call it made and a
		// lookup that printed [] and then failed reads the way `factory asks` now answers.
		fs.writeFileSync(
			factory,
			`#!/bin/sh
printf '%s\\n' "$*" >> "$FACTORY_LOG"
n=$(( $(cat "$FACTORY_CALLS" 2>/dev/null || echo 0) + 1 ))
printf '%s\\n' "$n" > "$FACTORY_CALLS"
printf '%s\\n' "$$" > "$FACTORY_PID"
status=0
[ -s "$FACTORY_STATUS" ] && status=$(cat "$FACTORY_STATUS")
out=$(cat "$FACTORY_ASKS")
printf 'read\n' >> "$FACTORY_READ"
if [ -e "$FACTORY_HOLD" ]; then
  hold=$(cat "$FACTORY_HOLD")
  if [ "$hold" = every ] || [ "$hold" = "$n" ]; then
    while [ -e "$FACTORY_HOLD" ]; do sleep 0.1; done
  fi
fi
printf '%s\\n' "$out"
exit "$status"
`,
		);
		fs.chmodSync(factory, 0o755);
	}

	const tabLabelFile = path.join(root, "tab.label");
	fs.writeFileSync(tabLabelFile, fixtures.tabLabel ?? "pm-calc");

	const herdr = path.join(bin, "herdr");
	// The stand-in herdr holds the tab's label in a file: `tab get` prints it as herdr's JSON
	// does, `tab rename` writes the joined label back, and every call is logged. A failing
	// herdr exits before it touches the label, as an unreachable one would.
	fs.writeFileSync(
		herdr,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
[ -n "$HERDR_STUB_FAIL" ] && exit 1
if [ -n "$HERDR_STUB_HANG_FIRST" ]; then calls=$(wc -l < "$HERDR_LOG"); if [ "$((calls))" = 1 ]; then exec sleep 30; fi; fi
if [ -e "$HERDR_HOLD" ]; then while [ -e "$HERDR_HOLD" ]; do sleep 0.1; done; fi
if [ "$1" = tab ] && [ "$2" = get ]; then
  label=$(cat "$HERDR_TAB_LABEL")
  printf '{"result":{"tab":{"label":"%s","tab_id":"%s"}}}\n' "$label" "$3"
  exit 0
fi
if [ "$1" = tab ] && [ "$2" = rename ]; then
  shift 2
  shift
  printf '%s' "$*" > "$HERDR_TAB_LABEL"
  exit 0
fi
exit 0
`,
	);
	fs.chmodSync(herdr, 0o755);

	return {
		root,
		home,
		repo,
		agentDir: path.join(root, "pi-agent"),
		factoryLog,
		factoryRead,
		factoryPid,
		factoryStatusFile,
		factoryCalls,
		herdrLog,
		blockedLog,
		providerLog: path.join(root, "requests.jsonl"),
		asksFile,
		factoryHold,
		factoryTimeoutFile,
		replyHold,
		herdrHold,
		tabLabelFile,
		fixtures,
	};
}

/** Rewrites the project's Asks, as an answer or a new Ask would, for the stand-in to print. */
function setAsks(machine: Machine, asks: Array<unknown>): void {
	writeAsks(machine.asksFile, asks);
}

/** The call the check makes for the machine's project: `factory asks` for the folder pi runs
 * in, with open Asks only. */
const askCall = (machine: Machine): string =>
	`asks --project ${fs.realpathSync(machine.repo)} --open --json`;

/** Removes a file the test wrote: a held command replies once its hold file is gone, and the
 * production lookup limit is back at the next turn once the limit's file is. */
function release(file: string): void {
	fs.rmSync(file, { force: true });
}

/** pi itself, found on the test's own PATH: the child's PATH cannot name a folder with the
 * Mac's `factory` command. */
function piOnPath(): string {
	const found = (process.env.PATH ?? "")
		.split(":")
		.map((entry) => path.join(entry, "pi"))
		.find((file) => fs.existsSync(file));

	if (!found) {throw new Error("the tests need pi on PATH");}

	return found;
}

/** The environment pi runs in: the stand-ins first on PATH, so `herdr` and `factory` always
 * resolve to them, and no folder with a real `factory`, so the Mac's Asks are never read. */
function childEnv(machine: Machine): NodeJS.ProcessEnv {
	const bin = path.join(machine.root, "bin");

	const inherited = (process.env.PATH ?? "")
		.split(":")
		.filter((entry) => entry && !fs.existsSync(path.join(entry, "factory")));

	const env: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(env)) {if (key.startsWith("HERDR_")) {delete env[key];}}

	// The check can run inside a Run or a Manager; the sessions it starts are a plain Mac's, so
	// the runner's own Factory marks never reach them. FACTORY_MANAGER_PID is named by startPi
	// itself, the way a launcher names it (see there).
	for (const key of ["WORKFLOW_ID", "ARCHON_NODE_EXECUTION", "FACTORY_RUN_PID", "FACTORY_MANAGER_PID", "FACTORY_EO_EPIC", "FACTORY_EM_EPIC"]) {delete env[key];}

	const child: NodeJS.ProcessEnv = {
		...env,
		HOME: machine.home,
		PATH: [bin, ...inherited].join(":"),
		PI_CODING_AGENT_DIR: machine.agentDir,
		PI_SKIP_VERSION_CHECK: "1",
		PI_OFFLINE: "1",
		PI_TELEMETRY: "0",
		HERDR_PANE_ID: pane,
		FACTORY_LOG: machine.factoryLog,
		FACTORY_READ: machine.factoryRead,
		FACTORY_PID: machine.factoryPid,
		FACTORY_CALLS: machine.factoryCalls,
		FACTORY_ASKS: machine.asksFile,
		FACTORY_STATUS: machine.factoryStatusFile,
		FACTORY_HOLD: machine.factoryHold,
		BLOCKED_MARK_TIMEOUT_FILE: machine.factoryTimeoutFile,
		HERDR_HOLD: machine.herdrHold,
		HERDR_LOG: machine.herdrLog,
		HERDR_TAB_LABEL: machine.tabLabelFile,
		HERDR_BLOCKED_LOG: machine.blockedLog,
		REPLY_TEST_LOG: machine.providerLog,
		REPLY_TEST_HOLD: machine.replyHold,
	};

	// A session outside herdr has no pane id at all, so there is no pane to mark.
	if (machine.fixtures.outsideHerdr) {delete child.HERDR_PANE_ID;}

	// The pane the session is, when the fixture names one: no Ask is matched against a pane
	// the test did not choose, so the runner's own FACTORY_PM_AGENT never reaches the session.
	if (machine.fixtures.paneName) {child.FACTORY_PM_AGENT = machine.fixtures.paneName;}
	else {delete child.FACTORY_PM_AGENT;}

	// The Epic this session leads, when the fixture names one, under the variable its role carries.
	if (machine.fixtures.epic && machine.fixtures.paneName?.startsWith("eo-")) {child.FACTORY_EO_EPIC = machine.fixtures.epic;}
	else if (machine.fixtures.epic && machine.fixtures.paneName?.startsWith("em-")) {child.FACTORY_EM_EPIC = machine.fixtures.epic;}

	// The tab the session is in, when the fixture names one: the inherited HERDR_TAB_ID was
	// cleared above, so a session names no tab unless the test chose one.
	if (machine.fixtures.tabId) {child.HERDR_TAB_ID = machine.fixtures.tabId;}

	if (machine.fixtures.herdrFails) {child.HERDR_STUB_FAIL = "1";}

	if (machine.fixtures.herdrHangsFirst) {child.HERDR_STUB_HANG_FIRST = "1";}
	else {delete child.HERDR_STUB_HANG_FIRST;}

	// The short-call limit the test names, when it names one, so the inherited environment's never reaches the session.
	if (machine.fixtures.shortCallTimeoutMs) {child.FACTORY_BLOCKED_MARK_SHORT_CALL_TIMEOUT_MS = machine.fixtures.shortCallTimeoutMs;}
	else {delete child.FACTORY_BLOCKED_MARK_SHORT_CALL_TIMEOUT_MS;}

	// The inherited lookup limit never reaches the session: a test that needs a short one
	// writes it for the timeout fixture.
	delete child.FACTORY_BLOCKED_MARK_TIMEOUT_MS;

	return child;
}

type Pi = {
	/** Sends one message and returns at once, before its turn ends. */
	send: (message: string) => void;
	/** How many turns have settled so far. */
	settled: () => number;
	/** Waits until this many turns have settled, when every extension's turn-end handler
	 * has run. */
	waitForSettled: (count: number) => Promise<void>;
	/** Sends one message and waits for its turn to settle. */
	turn: (message: string) => Promise<void>;
	/** Sends one RPC command and waits for pi's response to it. */
	request: (command: { type: string }) => Promise<void>;
	/** Ends the session by closing pi's stdin, without releasing any hold, and reports
	 * how pi exited. */
	end: () => Promise<{ code: number | null; stderr: string }>;
	stop: () => Promise<void>;
};

/** pi's arguments for a test session: how it runs, then only the named extensions and the
 * test's own model, with nothing of this Mac's setup loaded. */
const piArgs = (run: Array<string>, extensions: Array<string>): Array<string> => [
	...run,
	"-ne",
	"-ns",
	"-np",
	"-nc",
	"--no-mcp",
	...extensions.flatMap((extension) => ["-e", extension]),
	"--model",
	"reply-test/reply",
];

/** A pi session in RPC mode with the extension under test, the reply provider, and the
 * stand-in for herdr's integration loaded last, as that integration loads after the
 * command line's extensions in a Project Manager's session. `continueSession` starts it on
 * the folder's most recent session, as `pi --continue` does for a resumed Project Manager.
 * `turnDelay` loads the turn-delay fixture last, so each model turn stays open long enough
 * for the turn-level check's answer to come back before the run settles. `lookupLimit` loads
 * the timeout fixture first, so the limit a test wrote stands before a turn's first check. */
function startPi(machine: Machine, options: { continueSession?: boolean; turnDelay?: boolean; lookupLimit?: boolean } = {}): Pi {
	const extensions = [
		...(options.lookupLimit ? [blockedMarkTimeout] : []),
		blockedMark,
		testProvider,
		herdrIntegration,
		...(options.turnDelay ? [turnDelay] : []),
	];

	const env = childEnv(machine);

	// The turn-delay fixture holds each turn open this long; a second covers the check's
	// answer with room for a loaded Mac.
	if (options.turnDelay) { env.TURN_DELAY_MS = "1000"; }

	// Started as a Manager's own pi, naming its process number as the launchers do.
	const spawned = managerPiSpawn(piOnPath(), piArgs(["--mode", "rpc", ...(options.continueSession ? ["--continue"] : [])], extensions));
	const child: ChildProcess = spawn(spawned.command, spawned.argv, { cwd: machine.repo, stdio: ["pipe", "pipe", "pipe"], env });

	let buffer = "";
	let stderr = "";
	let settled = 0;
	let sent = 0;
	let requested = 0;
	const responses = new Set<string>();
	child.stdout!.setEncoding("utf8");
	child.stdout!.on("data", (chunk: string) => {
		buffer += chunk;
		let newline = buffer.indexOf("\n");

		while (newline >= 0) {
			const line = buffer.slice(0, newline).replace(/\r$/, "");
			buffer = buffer.slice(newline + 1);
			newline = buffer.indexOf("\n");

			if (!line) {continue;}

			const parsed: unknown = JSON.parse(line);

			if (isRecord(parsed) && parsed.type === "agent_settled") {settled += 1;}

			if (isRecord(parsed) && parsed.type === "response") {
				const id: unknown = parsed.id;

				if (isString(id)) {responses.add(id);}
			}
		}
	});
	child.stderr!.setEncoding("utf8");
	child.stderr!.on("data", (chunk: string) => {
		stderr += chunk;
	});

	const send = (message: string): void => {
		child.stdin!.write(`${JSON.stringify({ type: "prompt", message, id: `p${++sent}` })}\n`);
	};

	const waitForSettled = async (count: number): Promise<void> => {
		const start = Date.now();

		while (settled < count) {
			if (child.exitCode !== null) {throw new Error(`pi exited before the turn ended\n${stderr}`);}

			if (Date.now() - start > 20_000) {throw new Error(`pi's turn never settled\n${stderr}`);}

			await new Promise((resolve) => {
				setTimeout(resolve, 20);
			});
		}
	};

	const turn = async (message: string): Promise<void> => {
		const wanted = settled + 1;
		send(message);
		await waitForSettled(wanted);
	};

	const request = async (command: { type: string }): Promise<void> => {
		const id = `r${++requested}`;
		child.stdin!.write(`${JSON.stringify({ ...command, id })}\n`);

		const start = Date.now();

		while (!responses.has(id)) {
			if (child.exitCode !== null) {throw new Error(`pi exited before ${command.type} was answered\n${stderr}`);}

			if (Date.now() - start > 20_000) {throw new Error(`pi never answered ${command.type}\n${stderr}`);}

			await new Promise((resolve) => {
				setTimeout(resolve, 20);
			});
		}
	};

	const end = async (): Promise<{ code: number | null; stderr: string }> => {
		// A child a signal killed has no exit code and will not report its exit again.
		if (child.exitCode !== null || child.signalCode !== null) {return { code: child.exitCode, stderr };}

		child.stdin!.end();

		const code = await new Promise<number | null>((resolve) => {
			const timer = setTimeout(() => {
				child.kill("SIGKILL");
			}, 5000);

			child.once("exit", (exitCode) => {
				clearTimeout(timer);
				resolve(exitCode);
			});
		});

		return { code, stderr };
	};

	const stop = async (): Promise<void> => {
		release(machine.factoryHold);
		release(machine.replyHold);
		release(machine.herdrHold);
		await end();
	};

	return { send, settled: () => settled, waitForSettled, turn, request, end, stop };
}

/** The lines a stand-in wrote, or none when it was never called. */
const lines = (file: string): Array<string> =>
	fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];

/** One event, as the stand-in integration wrote it down. */
type BlockedEvent = { active: boolean; label?: string };

/** A guard that checks a parsed line before the test reads it as an event. */
function isBlockedEvent(value: unknown): value is BlockedEvent {
	if (!isRecord(value)) {
		return false;
	}

	const active: unknown = value.active;
	const label: unknown = value.label;

	return typeof active === "boolean" && (label === undefined || typeof label === "string");
}

/** One event, as the stand-in integration wrote it down, failing on a line that is not one. */
const eventOf = (line: string): BlockedEvent => {
	const parsed: unknown = JSON.parse(line);

	if (!isBlockedEvent(parsed)) {
		throw new Error(`blocked log holds a line that is not an event: ${line}`);
	}

	return parsed;
};

/** The `herdr:blocked` events the stand-in integration wrote down, in the order they came. */
const events = (file: string): Array<BlockedEvent> => lines(file).map(eventOf);

/** Poll `read` until `isWanted` holds, so a test reads a write that is on its way, and
 * fail with `failure` when `timeoutMs` passes first. */
async function waitUntil<T>(
	read: () => T,
	isWanted: (value: T) => boolean,
	failure: () => string,
	timeoutMs = 15_000,
): Promise<T> {
	const start = Date.now();

	for (;;) {
		const value = read();

		if (isWanted(value)) {return value;}

		if (Date.now() - start > timeoutMs) {
			throw new Error(failure());
		}

		await new Promise((resolve) => {
			setTimeout(resolve, 20);
		});
	}
}

/** Wait until the file holds `count` lines, so a test reads a call that is on its way. */
async function waitForLines(file: string, count: number, timeoutMs = 15_000): Promise<Array<string>> {
	return waitUntil(
		() => lines(file),
		(written) => written.length >= count,
		() => {
			const written = lines(file);

			return `${path.basename(file)} holds ${written.length} lines, not ${count}: ${written.join(" | ")}`;
		},
		timeoutMs,
	);
}

/** Wait until the stand-in integration has written `count` events, so a test reads one that
 * is on its way. */
async function waitForEvents(file: string, count: number): Promise<Array<BlockedEvent>> {
	return (await waitForLines(file, count)).map(eventOf);
}

/** The pid the stand-in factory last ran as, as the number it wrote down. */
const factoryPidOf = (machine: Machine): number =>
	Number(fs.existsSync(machine.factoryPid) ? fs.readFileSync(machine.factoryPid, "utf8").trim() : "");

/** Whether process `pid` is still in the process table. */
const isRunning = (pid: number): boolean => {
	try {
		process.kill(pid, 0);

		return true;
	} catch {
		return false;
	}
};

/** Wait until process `pid` is gone, so a test reads a stopped lookup from the process
 * table rather than from a log the stopped process could no longer write. */
async function waitForPidGone(pid: number, timeoutMs = 5000): Promise<void> {
	await waitUntil(
		() => pid,
		() => !isRunning(pid),
		() => `the stand-in factory process ${pid} is still running`,
		timeoutMs,
	);
}

/** How long nothing may happen before a test reads what the extension did not do. It is counted from
 * the end of the last lookup, and all that is left then is for pi to read that lookup's answer, move
 * the mark and start a follow-up, so it need not cover the lookup's own time. */
const QUIET_MS = 300;

/** Whether a lookup the stand-in factory began is still running: it writes its log line first, its
 * pid next, and that it has read the Asks last. */
const lookupRuns = (machine: Machine): boolean => {
	if (lines(machine.factoryRead).length < lines(machine.factoryLog).length) {return true;}

	return lines(machine.factoryLog).length > 0 && isRunning(factoryPidOf(machine));
};

/** Waits until no `factory` lookup has run or started for QUIET_MS, so a test starts from a drained
 * check loop. Checks asked for while a lookup runs are answered by one follow-up lookup, so a turn's
 * start, turn-end and settle checks read two or three times between them, and no exact count is
 * promised. */
async function waitForChecksDrained(machine: Machine): Promise<void> {
	const deadline = Date.now() + 15_000;
	let lastCount = lines(machine.factoryLog).length;
	let quietSince = Date.now();

	while (Date.now() - quietSince < QUIET_MS) {
		await new Promise((resolve) => {
			setTimeout(resolve, 20);
		});

		const count = lines(machine.factoryLog).length;

		if (count !== lastCount || lookupRuns(machine)) {
			lastCount = count;
			quietSince = Date.now();
		}

		if (Date.now() > deadline) {throw new Error("factory lookups never went quiet");}
	}
}

/** Waits until the checks are drained, then returns the events herdr's integration would have been
 * told, for a test that expects none more. */
async function quietEvents(machine: Machine): Promise<Array<BlockedEvent>> {
	await waitForChecksDrained(machine);

	return events(machine.blockedLog);
}

/** The tab's label as the stand-in herdr holds it, or empty when it was never written. */
const tabLabelOf = (machine: Machine): string =>
	fs.existsSync(machine.tabLabelFile) ? fs.readFileSync(machine.tabLabelFile, "utf8") : "";

/** Wait until the tab's label is `label`, so a test reads a rename that is on its way. */
async function waitForTabLabel(machine: Machine, label: string, timeoutMs = 15_000): Promise<string> {
	return waitUntil(
		() => tabLabelOf(machine),
		(held) => held === label,
		() => `the tab label holds ${JSON.stringify(tabLabelOf(machine))}, not ${JSON.stringify(label)}`,
		timeoutMs,
	);
}

/** Runs the first turn to its end and waits until the open Ask's mark has been raised and
 * the run's checks, at its start, its turn's end and its end, have all been answered, so a
 * test starts from a standing mark. */
async function firstTurnMarked(machine: Machine, pi: Pi): Promise<void> {
	await pi.turn("plan the next Bead");
	await waitForEvents(machine.blockedLog, 1);
	await waitForChecksDrained(machine);
}

void test("an open Ask raises herdr:blocked with a label naming it", async () => {
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		const recorded = await waitForEvents(machine.blockedLog, 1);

		assert.deepEqual(recorded[0], {
			active: true,
			label: "fac-1 decision: Ship the smaller screen first?",
		});
	} finally {
		await pi.stop();
	}
});

void test("a session that starts with an open Ask shows it before any turn is taken", async () => {
	const machine = makeMachine({ asks: OPEN_ASK, tabId: "w1:t1", tabLabel: "PM" });
	const pi = startPi(machine);

	try {
		assert.deepEqual(await waitForEvents(machine.blockedLog, 1), [{ active: true, label: "fac-1 decision: Ship the smaller screen first?" }]);
		await waitForTabLabel(machine, "\u270b PM");
	} finally {
		await pi.stop();
	}
});

void test("no open Ask raises no event at all", async () => {
	const machine = makeMachine({ asks: [] });
	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		await waitForLines(machine.factoryRead, 2);

		assert.deepEqual(await quietEvents(machine), []);
	} finally {
		await pi.stop();
	}
});

void test("an open Ask another pane asked does not mark this pane", async () => {
	// An Epic Manager's Ask waits on the Human in its own pane, not the Project Manager's, so
	// the PM's pane stays unblocked and its view stays clean (fac-as77.1.1).
	const machine = makeMachine({
		paneName: "pm-calc",
		asks: [{ ...OPEN_ASK[0], asking_pane: "em-calc-fac-9" }],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		await waitForLines(machine.factoryRead, 2);

		assert.deepEqual(await quietEvents(machine), [], "another pane's Ask raises no mark here");
	} finally {
		await pi.stop();
	}
});

void test("with another pane's Ask open beside its own, the mark names this pane's Ask", async () => {
	const machine = makeMachine({
		paneName: "pm-calc",
		asks: [
			{ ...OPEN_ASK[0], bead: "fac-9", question: "Which feed_id wins?", asking_pane: "em-calc-fac-9" },
			{ ...OPEN_ASK[0], asking_pane: "pm-calc" },
		],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		const recorded = await waitForEvents(machine.blockedLog, 1);

		assert.deepEqual(recorded[0], {
			active: true,
			label: "fac-1 decision: Ship the smaller screen first?",
		});
	} finally {
		await pi.stop();
	}
});

void test("the check asks factory for this project's open Asks", async () => {
	// `--open` is what keeps an answered Ask from marking the pane, since the answer swaps
	// the waiting-on-human label for answered and blocked means the Human owes one; the
	// project is the session's folder.
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		const calls = await waitForLines(machine.factoryLog, 1);

		assert.equal(calls[0], askCall(machine));
	} finally {
		await pi.stop();
	}
});

void test("a resumed session with an open Ask raises the mark, asking factory about the project's folder", async () => {
	// fac-79v: a Project Manager resumed in the same folder has to keep marking its pane. The
	// resumed session must ask factory for the project's own folder, not for no folder at all,
	// and the open Ask it finds must raise the mark again in the new process.
	const machine = makeMachine({ asks: OPEN_ASK });
	const first = startPi(machine);

	try {
		await firstTurnMarked(machine, first);
	} finally {
		await first.stop();
	}

	const callsBeforeResume = lines(machine.factoryLog).length;
	const resumed = startPi(machine, { continueSession: true });

	try {
		await resumed.turn("read the Run's report");
		const recorded = await waitForEvents(machine.blockedLog, 2);
		await waitForChecksDrained(machine);
		const resumedCalls = lines(machine.factoryLog).slice(callsBeforeResume);

		assert.deepEqual(recorded[1], {
			active: true,
			label: "fac-1 decision: Ship the smaller screen first?",
		});
		assert.ok(resumedCalls.length >= 2, "the resumed session's checks asked factory");
		assert.ok(resumedCalls.every((call) => call === askCall(machine)), "every resumed check asked factory about the project's folder");
	} finally {
		await resumed.stop();
	}
});

void test("a later turn with the Ask still open raises no second event", async () => {
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);
		await pi.turn("read the Run's report");

		assert.deepEqual(await quietEvents(machine), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		]);
	} finally {
		await pi.stop();
	}
});

void test("an answered Ask clears the mark as soon as the next turn starts", async () => {
	// The Notice that carries the answer starts a turn, and the check at that turn's start
	// is what clears the mark. The model's reply is held here, so the turn is still running
	// when the clear arrives: a check that ran only at a turn's end could not have sent it.
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);

		setAsks(machine, ANSWERED_ASK);
		fs.writeFileSync(machine.replyHold, "");
		pi.send("the Human answered: yes, ship it");
		await waitForEvents(machine.blockedLog, 2);
		const turnsSettled = pi.settled();

		assert.deepEqual(events(machine.blockedLog)[1], { active: false });
		assert.equal(turnsSettled, 1, "the turn that carries the answer is still running");
	} finally {
		await pi.stop();
	}
});

void test("an Ask answered during a turn clears the mark when the turn ends", async () => {
	// The Human can answer from archon-bar, where no Notice starts a turn, so the check at a
	// turn's end has to clear the mark by itself. The reply is held, so the answer lands
	// while the turn runs, after the check at its start has already seen the open Ask.
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);

		const readsBefore = lines(machine.factoryRead).length;
		fs.writeFileSync(machine.replyHold, "");
		pi.send("check the board");
		await waitForLines(machine.factoryRead, readsBefore + 1);
		setAsks(machine, ANSWERED_ASK);
		release(machine.replyHold);
		await pi.waitForSettled(2);
		const recorded = await waitForEvents(machine.blockedLog, 2);

		assert.deepEqual(recorded[1], { active: false });
	} finally {
		await pi.stop();
	}
});

void test("an answer recorded mid-turn clears the mark before the run settles", async () => {
	// The Manager records the Human's answer with factory answer a few seconds into its
	// working turn, while the run that carries it is still open. The check at the turn's end
	// has to clear the mark there, not at the run's end. The turn-delay fixture holds each
	// turn open the way a working turn stays open, the reply is held so the answer lands
	// after the check at the run's start has seen the open Ask, and the clear arrives while
	// the settled count is unchanged.
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine, { turnDelay: true });

	try {
		await firstTurnMarked(machine, pi);
		await waitForLines(machine.factoryRead, 3);

		fs.writeFileSync(machine.replyHold, "");
		pi.send("the Human answered: yes, ship it");
		await waitForLines(machine.factoryRead, 4);
		setAsks(machine, ANSWERED_ASK);
		release(machine.replyHold);
		await waitForEvents(machine.blockedLog, 2);
		const turnsSettled = pi.settled();

		assert.deepEqual(events(machine.blockedLog)[1], { active: false });
		assert.equal(turnsSettled, 1, "the run is still open: the clear came from inside it, not its end");
		await pi.waitForSettled(2);
		await waitForLines(machine.factoryRead, 6);

		assert.deepEqual(events(machine.blockedLog), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
			{ active: false },
		]);
	} finally {
		await pi.stop();
	}
});

void test("an Ask put in mid-turn marks the pane before the run settles", async () => {
	// The Manager puts in a new Ask with factory ask in the middle of a working turn. The
	// check at the turn's end has to mark the pane there, while the run is still open, the
	// mirror of the mid-turn clear above.
	const machine = makeMachine({ asks: [] });
	const pi = startPi(machine, { turnDelay: true });

	try {
		await pi.turn("plan the next Bead");
		await waitForLines(machine.factoryRead, 3);

		assert.deepEqual(await quietEvents(machine), []);

		fs.writeFileSync(machine.replyHold, "");
		pi.send("check the board for new work");
		await waitForLines(machine.factoryRead, 4);
		setAsks(machine, OPEN_ASK);
		release(machine.replyHold);
		await waitForEvents(machine.blockedLog, 1);
		const turnsSettled = pi.settled();

		assert.deepEqual(events(machine.blockedLog)[0], {
			active: true,
			label: "fac-1 decision: Ship the smaller screen first?",
		});
		assert.equal(turnsSettled, 1, "the run is still open: the mark came from inside it, not its end");
		await pi.waitForSettled(2);
		await waitForLines(machine.factoryRead, 6);

		assert.deepEqual(events(machine.blockedLog), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		]);
	} finally {
		await pi.stop();
	}
});

void test("a slow factory does not hold up the turn", async () => {
	// `factory asks` can take a while, so the check must not keep pi's turn open for it. The
	// stand-in factory waits here, and the turn still ends; only then is the factory let go,
	// and the mark still arrives.
	const machine = makeMachine({ asks: OPEN_ASK, factoryHolds: "every" });
	const pi = startPi(machine);

	try {
		pi.send("plan the next Bead");
		await pi.waitForSettled(1);
		const recordedWhileHeld = events(machine.blockedLog);

		release(machine.factoryHold);
		const recorded = await waitForEvents(machine.blockedLog, 1);

		assert.deepEqual(recordedWhileHeld, [], "the check could not have answered while factory was held");
		assert.deepEqual(recorded[0], {
			active: true,
			label: "fac-1 decision: Ship the smaller screen first?",
		});
	} finally {
		await pi.stop();
	}
});

void test("a factory that cannot answer leaves a standing mark alone", async () => {
	// A failed read says nothing about whether the Human still owes an answer, so the mark
	// must stand: clearing it would tell Heeler and archon-bar the Human owes nothing.
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);

		fs.writeFileSync(machine.asksFile, "bd: could not read the Beads database\n");
		await pi.turn("read the Run's report");

		assert.deepEqual(await quietEvents(machine), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		]);
	} finally {
		await pi.stop();
	}
});

void test("a lookup that exits nonzero after printing an empty list leaves a standing mark up", async () => {
	// `factory asks --project` prints the Asks it did read and then exits nonzero when a
	// read an open question depends on failed, which can be an empty list: that empty list
	// is not nothing waiting, so the standing mark stays up.
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);

		setAsks(machine, []);
		fs.writeFileSync(machine.factoryStatusFile, "1\n");
		await pi.turn("read the Run's report");

		assert.deepEqual(await quietEvents(machine), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		]);
	} finally {
		await pi.stop();
	}
});

void test("a factory that answers with something other than the Asks raises no event", async () => {
	const machine = makeMachine({
		asks: OPEN_ASK,
		prints: "bd: could not read the Beads database\n",
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		await waitForLines(machine.factoryRead, 2);

		assert.deepEqual(await quietEvents(machine), []);
	} finally {
		await pi.stop();
	}
});

void test("a factory command that fails raises no event", async () => {
	const machine = makeMachine({ asks: OPEN_ASK, factoryStatus: 1 });
	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		await waitForLines(machine.factoryLog, 2);

		assert.deepEqual(await quietEvents(machine), []);
	} finally {
		await pi.stop();
	}
});

void test("without the factory command no event is raised", async () => {
	const machine = makeMachine({ asks: OPEN_ASK, withoutFactory: true });
	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");

		assert.deepEqual(await quietEvents(machine), [], "a Mac with no factory command still runs its Project Managers");
	} finally {
		await pi.stop();
	}
});

void test("with no herdr tab named, no herdr command is run and herdr's integration is told", async () => {
	// A session outside a tab names no tab to rename, so the pane mark is left to herdr's own
	// pi integration alone, as it was before the tab mark (fac-as77.20.1).
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);

		assert.deepEqual(lines(machine.herdrLog), [], "no tab is named, so herdr is not called");
		assert.deepEqual(events(machine.blockedLog), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		]);
	} finally {
		await pi.stop();
	}
});

void test("an open Ask puts the waiting mark at the start of the Manager's tab label, keeping its own name", async () => {
	// herdr 0.9.5 draws no state on tabs, so while this Manager's pane is blocked on its own
	// Ask its tab label starts with the waiting mark and reads beside it (fac-as77.20.1).
	const machine = makeMachine({ asks: OPEN_ASK, tabId: "w1:t1", tabLabel: "pm-calc" });
	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		await waitForEvents(machine.blockedLog, 1);
		await waitForTabLabel(machine, "✋ pm-calc");
	} finally {
		await pi.stop();
	}
});

void test("when the Ask is answered the waiting mark comes off the tab label, leaving its own name", async () => {
	const machine = makeMachine({ asks: OPEN_ASK, tabId: "w1:t1", tabLabel: "pm-calc" });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);
		await waitForTabLabel(machine, "✋ pm-calc");

		setAsks(machine, ANSWERED_ASK);
		await pi.turn("take up the answer");
		await waitForEvents(machine.blockedLog, 2);
		await waitForTabLabel(machine, "pm-calc");
	} finally {
		await pi.stop();
	}
});

void test("an Epic Manager's open Ask leaves the raised hand on the shared tab when the Epic Owner checks", async () => {
	// An Epic Owner and its Epic Manager share one tab (bin/pm-pane), and the Manager's check
	// raised the hand on it. The Owner has no Ask of its own, so its pane stays unmarked, but
	// its check must not take the hand off while the Manager in the same tab still waits
	// (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "eo-calc-fac-9",
		epic: "fac-9",
		tabId: "w1:t1",
		tabLabel: "\u270b fac-9",
		asks: [{ ...OPEN_ASK[0], bead: "fac-9.1", asking_pane: "em-calc-fac-9" }],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");

		assert.deepEqual(await quietEvents(machine), [], "the Owner's own pane is not marked for the Manager's Ask");
		assert.equal(tabLabelOf(machine), "\u270b fac-9", "the shared tab keeps its raised hand while the Epic Manager waits");
	} finally {
		await pi.stop();
	}
});

void test("an Epic Owner's open Ask leaves the raised hand on the shared tab when the Epic Manager checks", async () => {
	// The same shared tab with the roles exchanged: the Owner's Ask waits, the Manager has
	// none of its own, and the Manager's check leaves the hand standing (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "em-calc-fac-9",
		epic: "fac-9",
		tabId: "w1:t1",
		tabLabel: "\u270b fac-9",
		asks: [{ ...OPEN_ASK[0], bead: "fac-9", asking_pane: "eo-calc-fac-9" }],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("build the next Bead");

		assert.deepEqual(await quietEvents(machine), [], "the Manager's own pane is not marked for the Owner's Ask");
		assert.equal(tabLabelOf(machine), "\u270b fac-9", "the shared tab keeps its raised hand while the Epic Owner waits");
	} finally {
		await pi.stop();
	}
});

void test("when neither Manager of an Epic has an open Ask, a session restarted since the hand went up takes it off the shared tab", async () => {
	// The hand stands on the tab from before this session -- the Manager it belongs to ran
	// before a restart, and this fresh session never raised its own pane mark. With no open
	// Ask from either Manager sharing the tab, this session's first check takes the hand off
	// anyway, leaving the tab's own name (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "eo-calc-fac-9",
		epic: "fac-9",
		tabId: "w1:t1",
		tabLabel: "\u270b fac-9",
		asks: [],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		await waitForTabLabel(machine, "fac-9");

		assert.deepEqual(await quietEvents(machine), [], "no Ask of either Manager is open, so no pane is marked");
	} finally {
		await pi.stop();
	}
});

void test("an open Ask from another Epic's Manager does not keep the raised hand on this shared tab", async () => {
	// A different Epic has its own tab: its Manager's Ask leaves this tab's hand to be taken
	// off by a check here that finds neither of this Epic's Managers waiting (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "eo-calc-fac-9",
		epic: "fac-9",
		tabId: "w1:t1",
		tabLabel: "\u270b fac-9",
		asks: [{ ...OPEN_ASK[0], bead: "fac-10.1", asking_pane: "em-calc-fac-10" }],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		await waitForTabLabel(machine, "fac-9");

		assert.deepEqual(await quietEvents(machine), [], "another Epic's Ask marks no pane here");
	} finally {
		await pi.stop();
	}
});

void test("an open Ask from the Project Manager does not keep the raised hand on an Epic's shared tab", async () => {
	// The Project Manager sits in its own tab (its label reads PM): its Ask is not a question
	// from either Manager sharing this Epic's tab, so it does not hold this tab's hand up
	// (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "eo-calc-fac-9",
		epic: "fac-9",
		tabId: "w1:t1",
		tabLabel: "\u270b fac-9",
		asks: [{ ...OPEN_ASK[0], bead: "fac-9", asking_pane: "pm-calc" }],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		await waitForTabLabel(machine, "fac-9");

		assert.deepEqual(await quietEvents(machine), [], "the Project Manager's Ask marks no pane here");
	} finally {
		await pi.stop();
	}
});

void test("an Epic Manager's Ask leaves the hand on the shared tab when their pane names took pm-pane's hashed long form", async () => {
	// For a long Epic id bin/pm-pane names the pair in its hashed form, which shares no
	// suffix between eo- and em- (these are the names it prints for this Epic id and project):
	// the other Manager's Ask, on a Bead of this session's Epic, still holds this tab's hand
	// up (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "eo-calc-fac-as77-179-long-d16f36",
		epic: "fac-as77.179-long-epic-identifier-42",
		tabId: "w1:t1",
		tabLabel: "\u270b fac-42long",
		asks: [{ ...OPEN_ASK[0], bead: "fac-as77.179-long-epic-identifier-42.1", asking_pane: "em-calc-fac-as77-179-long-2d6bf5" }],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");

		assert.deepEqual(await quietEvents(machine), [], "the Owner's own pane is not marked for the Manager's Ask");
		assert.equal(tabLabelOf(machine), "\u270b fac-42long", "the shared tab keeps its raised hand while the Epic Manager waits");
	} finally {
		await pi.stop();
	}
});

void test("when neither Manager of an Epic has an open Ask, the Epic Manager's check takes the hand off their shared tab too", async () => {
	// Criterion 2 with the roles exchanged: a fresh Epic Manager session, a hand left on the
	// tab from before its restart and no open Ask from either Manager sharing it, takes the
	// hand off (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "em-calc-fac-9",
		epic: "fac-9",
		tabId: "w1:t1",
		tabLabel: "\u270b fac-9",
		asks: [],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("build the next Bead");
		await waitForTabLabel(machine, "fac-9");

		assert.deepEqual(await quietEvents(machine), [], "no Ask of either Manager is open, so no pane is marked");
	} finally {
		await pi.stop();
	}
});

void test("an open Ask from an Epic nested under this one does not keep the raised hand on this shared tab", async () => {
	// fac-9.51 is an Epic of its own, nested under fac-9: its Beads' ids start with fac-9.,
	// but its Manager is not the Manager sharing this tab. The hand already on this tab comes
	// off at this check, which finds neither of this Epic's Managers waiting (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "eo-calc-fac-9",
		epic: "fac-9",
		tabId: "w1:t1",
		tabLabel: "\u270b fac-9",
		asks: [{ ...OPEN_ASK[0], bead: "fac-9.51.2", asking_pane: "em-calc-fac-9-51" }],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		await waitForTabLabel(machine, "fac-9");

		assert.deepEqual(await quietEvents(machine), [], "the nested Epic's Ask marks no pane here");
	} finally {
		await pi.stop();
	}
});

void test("an open Ask from an Epic nested under this one puts no hand on this shared tab", async () => {
	// The same nested Epic's Ask, on the nested Epic itself, with this tab unmarked: this
	// check raises nothing here (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "eo-calc-fac-9",
		epic: "fac-9",
		tabId: "w1:t1",
		tabLabel: "fac-9",
		asks: [{ ...OPEN_ASK[0], bead: "fac-9.51", asking_pane: "em-calc-fac-9-51" }],
	});

	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");

		assert.deepEqual(await quietEvents(machine), [], "the nested Epic's Ask marks no pane here");
		assert.equal(tabLabelOf(machine), "fac-9", "no hand goes up on this tab for another Epic's question");
	} finally {
		await pi.stop();
	}
});

void test("when the other Manager's name cannot be read, a check with no Ask of its own leaves the shared tab as it stands", async () => {
	// Naming the counterpart reads the session's folder (its main checkout, then bin/pm-pane),
	// and that naming can fail or run past its limit, as on a Mac too busy to start the
	// programs in time. That is not word that nobody waits in this tab: with no Ask of this
	// pane's own, the check leaves the hand on it rather than clearing the mark on a guess.
	// The folder goes away while the first lookup is held, before any check has named the
	// counterpart, so naming fails while herdr still answers (fac-as77.179.7).
	const machine = makeMachine({
		paneName: "eo-calc-fac-9",
		epic: "fac-9",
		tabId: "w1:t1",
		tabLabel: "\u270b fac-9",
		asks: [{ ...OPEN_ASK[0], bead: "fac-9.1", asking_pane: "em-calc-fac-9" }],
		factoryHolds: "every",
	});

	const pi = startPi(machine);

	try {
		fs.writeFileSync(machine.replyHold, "");
		pi.send("plan the next Bead");
		await waitForLines(machine.factoryRead, 1);
		fs.rmSync(machine.repo, { recursive: true, force: true });
		release(machine.factoryHold);
		release(machine.replyHold);
		await pi.waitForSettled(1);

		assert.deepEqual(await quietEvents(machine), [], "the Owner's own pane is not marked for the Manager's Ask");
		assert.equal(tabLabelOf(machine), "\u270b fac-9", "an unread name never takes the hand off a tab whose other Manager may still wait");
	} finally {
		release(machine.replyHold);
		release(machine.factoryHold);
		await pi.stop();
	}
});

void test("a Manager that cannot reach herdr still runs and marks its pane blocked", async () => {
	// Every herdr call fails here, the way a Manager on a Mac herdr cannot be reached would
	// meet it: the turn still settles, the pane mark still rises, and the tab is left alone.
	const machine = makeMachine({ asks: OPEN_ASK, tabId: "w1:t1", tabLabel: "pm-calc", herdrFails: true });
	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		const recorded = await waitForEvents(machine.blockedLog, 1);

		assert.deepEqual(recorded[0], {
			active: true,
			label: "fac-1 decision: Ship the smaller screen first?",
		});
		assert.equal(tabLabelOf(machine), "pm-calc", "a herdr that cannot be reached renames nothing");
	} finally {
		await pi.stop();
	}
});

void test("outside herdr, where there is no pane to mark, the project's Asks are not read", async () => {
	const machine = makeMachine({ asks: OPEN_ASK, outsideHerdr: true });
	const pi = startPi(machine);

	try {
		await pi.turn("plan the next Bead");
		const told = await quietEvents(machine);

		assert.deepEqual(lines(machine.factoryLog), [], "nothing could be marked, so nothing is read");
		assert.deepEqual(told, []);
	} finally {
		await pi.stop();
	}
});

void test("an Ask that comes back after a clear raises the mark again", async () => {
	// herdr's integration counts blocks, so every mark is raised once and lowered once: a
	// second open Ask after an answer raises a new mark rather than staying silent.
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);

		setAsks(machine, ANSWERED_ASK);
		await pi.turn("take up the answer");
		await waitForEvents(machine.blockedLog, 2);
		await waitForChecksDrained(machine);

		setAsks(machine, OPEN_ASK);
		await pi.turn("ask the next question");

		assert.deepEqual(await quietEvents(machine), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
			{ active: false },
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		]);
	} finally {
		await pi.stop();
	}
});

void test("a check asked for while one runs is answered by the one follow-up lookup, and raises no stale mark", async () => {
	// A turn can end before the check at its start has answered. The checks its end
	// asks for start nothing while that lookup runs; exactly one follow-up lookup
	// runs when it ends, and the older read must not raise a mark the follow-up has
	// already decided against, or the pane would stay blocked on an answered Ask.
	const machine = makeMachine({ asks: OPEN_ASK, factoryHolds: "first" });
	const pi = startPi(machine);

	try {
		fs.writeFileSync(machine.replyHold, "");
		pi.send("plan the next Bead");
		await waitForLines(machine.factoryRead, 1);
		setAsks(machine, ANSWERED_ASK);
		release(machine.replyHold);
		await pi.waitForSettled(1);
		assert.equal(lines(machine.factoryLog).length, 1, "the turn's later checks start no lookup while the first is held");
		release(machine.factoryHold);
		await waitForLines(machine.factoryRead, 2);

		assert.deepEqual(await quietEvents(machine), []);
		assert.equal(lines(machine.factoryLog).length, 2, "exactly one follow-up lookup ran for the checks asked for meanwhile");
	} finally {
		await pi.stop();
	}
});

void test("an open Ask read by a lookup a follow-up overtook raises the mark when the follow-up lookup fails", async () => {
	// A check asked for while the first lookup runs overtakes its answer, so that
	// answer moves no mark while the follow-up still runs. When the follow-up then
	// fails and the chain ends, the newest good answer it overtook raises the mark:
	// without it the open Ask just read would show nothing until an idle Manager
	// happened to check again (fac-as77.141.8).
	const machine = makeMachine({ asks: OPEN_ASK, factoryHolds: "first" });
	const pi = startPi(machine);

	try {
		fs.writeFileSync(machine.replyHold, "");
		pi.send("plan the next Bead");
		await waitForLines(machine.factoryRead, 1);
		release(machine.replyHold);
		await pi.waitForSettled(1);
		assert.equal(lines(machine.factoryLog).length, 1, "the turn's later checks start no lookup while the first is held");
		// The held lookup already took its exit status (0) with the Asks it read; the
		// follow-up lookup takes this one and fails after printing the same Asks.
		fs.writeFileSync(machine.factoryStatusFile, "1\n");
		release(machine.factoryHold);

		assert.deepEqual(await waitForEvents(machine.blockedLog, 1), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		], "the failed follow-up raises the mark from the good answer it overtook");
		assert.deepEqual(await quietEvents(machine), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		], "the mark is raised once");
		assert.equal(lines(machine.factoryLog).length, 2, "exactly one follow-up lookup ran");
	} finally {
		await pi.stop();
	}
});

void test("a standing mark stays up when an overtaken empty answer's follow-up lookup fails", async () => {
	// The kept answer of a chain ending in failure may only raise the mark: it may be
	// older than a new question, so applying it whole would clear a standing mark on an
	// empty read taken before that question (fac-as77.141.8).
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);
		const callsBefore = lines(machine.factoryLog).length;
		const readsBefore = lines(machine.factoryRead).length;
		setAsks(machine, []);
		fs.writeFileSync(machine.factoryHold, "every\n");
		await pi.turn("work while factory sleeps");
		// Wait on the read, not the call log: the stand-in writes its log line before
		// taking the status it will exit with, so a status written on the log line
		// alone could be taken by this lookup too, and no empty answer overtaken.
		await waitForLines(machine.factoryRead, readsBefore + 1);
		// The held lookup already took the empty Asks and an exit status of 0; the
		// follow-up lookup takes this status and fails after printing the same Asks.
		fs.writeFileSync(machine.factoryStatusFile, "1\n");
		release(machine.factoryHold);
		await waitForLines(machine.factoryLog, callsBefore + 2);

		assert.deepEqual(await quietEvents(machine), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		], "the standing mark stays up: the kept empty answer never clears it");
	} finally {
		await pi.stop();
	}
});

void test("an overtaken open Ask does not raise a mark after a newer empty answer was applied and a check asked for during its tab update fails its follow-up", async () => {
	// The kept answer is replaced only by a later good answer that was itself
	// overtaken, so applying a newer answer must drop the kept one before the
	// apply's tab update is awaited: a check arriving in that wait starts a
	// follow-up, and if that follow-up fails, the older kept answer must not
	// raise a mark the newer answer already decided against (fac-as77.141.8).
	const machine = makeMachine({ asks: OPEN_ASK, factoryHolds: "first", tabId: "w1:t1", tabLabel: "pm-calc" });
	const pi = startPi(machine);

	try {
		fs.writeFileSync(machine.replyHold, "");
		pi.send("plan the next Bead");
		await waitForLines(machine.factoryRead, 1);
		setAsks(machine, ANSWERED_ASK);
		release(machine.replyHold);
		await pi.waitForSettled(1);
		assert.equal(lines(machine.factoryLog).length, 1, "the turn's later checks start no lookup while the first is held");
		// Hold herdr's tab call: it is the tab update inside applying the follow-up
		// lookup's empty answer, the first herdr call, because the overtaken open
		// Ask moved no mark and so called herdr not at all.
		fs.writeFileSync(machine.herdrHold, "");
		release(machine.factoryHold);
		await waitForLines(machine.herdrLog, 1);
		// This turn's checks arrive while that tab update is still awaited, so the
		// loop remembers exactly one follow-up lookup for when it ends.
		await pi.turn("work while the tab update waits");
		// The empty lookup already took its exit status of 0 before its tab update;
		// the follow-up lookup takes this one and fails after printing the same Asks.
		fs.writeFileSync(machine.factoryStatusFile, "1\n");
		release(machine.herdrHold);
		await waitForLines(machine.factoryRead, 3);

		assert.deepEqual(await quietEvents(machine), [], "no mark is raised from the overtaken answer a newer answer was applied over");
		assert.equal(lines(machine.factoryLog).length, 3, "exactly one follow-up lookup ran for the check asked for during the tab update");
	} finally {
		await pi.stop();
	}
});

void test("many checks fired while factory sleeps run one lookup at a time and two in all", async () => {
	// Four turns fire twelve checks (at each start, turn end and settle) while the
	// stand-in factory sleeps: never more than one lookup runs at a time, and the
	// checks asked for meanwhile are answered by exactly one follow-up lookup.
	const machine = makeMachine({ asks: OPEN_ASK, factoryHolds: "every" });
	const pi = startPi(machine);

	try {
		for (const message of ["one", "two", "three", "four"]) {
			await pi.turn(message);
		}

		await waitForLines(machine.factoryLog, 1);
		assert.equal(lines(machine.factoryLog).length, 1, "one lookup runs while factory sleeps, however many checks were fired");
		release(machine.factoryHold);
		await waitForLines(machine.factoryRead, 2);

		assert.deepEqual(await quietEvents(machine), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		], "the standing mark is raised by the lookup that finally answers");
		assert.equal(lines(machine.factoryLog).length, 2, "exactly one follow-up lookup ran for every check asked for meanwhile");
	} finally {
		await pi.stop();
	}
});

void test("an Ask put in while a lookup runs is shown by the one follow-up lookup", async () => {
	const machine = makeMachine({ asks: ANSWERED_ASK, factoryHolds: "first" });
	const pi = startPi(machine);

	try {
		fs.writeFileSync(machine.replyHold, "");
		pi.send("plan the next Bead");
		await waitForLines(machine.factoryRead, 1);
		setAsks(machine, OPEN_ASK);
		release(machine.replyHold);
		await pi.waitForSettled(1);
		release(machine.factoryHold);

		assert.deepEqual(await waitForEvents(machine.blockedLog, 1), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		], "the follow-up lookup reads the Ask put in meanwhile and raises the mark");
	} finally {
		await pi.stop();
	}
});

void test("a herdr call that hangs is stopped at its limit, and an Ask answered meanwhile still clears the mark", async () => {
	// The tab update runs inside the one-lookup loop, so a herdr call that never
	// answers must be stopped at its limit (here shortened to 300ms): the pane
	// mark still rises, the loop is freed, and the follow-up lookup for the Ask
	// answered meanwhile clears it in moments instead of never (fac-as77.141).
	const machine = makeMachine({ asks: OPEN_ASK, tabId: "w1:t1", tabLabel: "pm-calc", herdrHangsFirst: true, shortCallTimeoutMs: "300" });
	const pi = startPi(machine);

	try {
		await firstTurnMarked(machine, pi);

		setAsks(machine, ANSWERED_ASK);
		await pi.turn("take up the answer");

		assert.deepEqual(await waitForEvents(machine.blockedLog, 2), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
			{ active: false },
		], "the hung herdr call did not hold back the lookup that clears the mark");
		assert.equal(fs.readFileSync(machine.tabLabelFile, "utf8"), "pm-calc", "the tab keeps its own name: the hanging call renamed nothing, and the clearing read answers");
	} finally {
		await pi.stop();
	}
});

void test("a factory that never answers is stopped at the limit, a standing mark stays up, and the next check starts a new lookup", async () => {
	const machine = makeMachine({ asks: OPEN_ASK });
	const pi = startPi(machine, { lookupLimit: true });

	try {
		await firstTurnMarked(machine, pi);
		const callsBefore = lines(machine.factoryLog).length;
		// Only the sleeping lookups get this short limit, from the next turn's start.
		fs.writeFileSync(machine.factoryTimeoutFile, "1200\n");
		fs.writeFileSync(machine.factoryHold, "every\n");
		const heldAt = Date.now();
		await pi.turn("work while factory sleeps");
		// The follow-up lookup starts only when the first was stopped: the hold file
		// still stands, so nothing but the limit could have ended it.
		await waitForLines(machine.factoryLog, callsBefore + 2);
		await pi.turn("more work while it sleeps");
		// A third lookup starting under the same hold proves the follow-up was stopped
		// at the limit too, one after the other.
		await waitForLines(machine.factoryLog, callsBefore + 3);
		assert.ok(Date.now() - heldAt >= 2000, "each sleeping lookup was stopped at the limit, one after the other");
		assert.deepEqual(events(machine.blockedLog), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		], "the standing mark stays up through the stopped lookups");

		// The lookup that clears the mark is an ordinary one, which a busy Mac may not
		// finish in 1.2 seconds, so it gets the production limit back (fac-as77.180.4). The
		// hold stands until the turn has settled, so this turn's checks ask for a lookup
		// after the limit is back and the Ask is answered.
		release(machine.factoryTimeoutFile);
		setAsks(machine, ANSWERED_ASK);
		await pi.turn("take up the answer");
		release(machine.factoryHold);

		assert.deepEqual(await waitForEvents(machine.blockedLog, 2), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
			{ active: false },
		], "the next check starts a new lookup, which clears the mark");
	} finally {
		await pi.stop();
	}
});

void test("a helper agent in print mode hands back its answer and never looks up the Manager's Asks", async () => {
	// fac-as77.141.5: the subagent tool starts pi the way this test does -- JSON output,
	// print mode, no session -- with the Manager's pane variables inherited, so this
	// extension loads in the helper too. The helper does no lookup and touches no
	// mark or tab, and hands back its answer instead. Its reply is held while the test
	// watches the stand-in factory, so a lookup started here would write its log line
	// while the helper's turn is still open, instead of racing the session's end.
	const machine = makeMachine({ asks: OPEN_ASK, factoryHolds: "every", tabId: "w1:t1" });

	// The Manager's pane variables, as a helper sent by a Manager inherits them (who.ts):
	// FACTORY_PM_AGENT names the Manager's pane and FACTORY_MANAGER_PID is the Manager's own
	// number — this runner's number stands in here, never the helper's own. childEnv takes the
	// pane name away when a fixture names none and the harness strips the runner's marks, so
	// without these the session reads as the person's own and the extension races a lookup
	// against its shutdown instead of standing down as a helper. The Run marks go too, so the
	// Manager inheritance alone tells who this session is.
	const env = childEnv(machine);
	env.FACTORY_PM_AGENT = "pm-calc";
	env.FACTORY_MANAGER_PID = String(process.pid);
	delete env.WORKFLOW_ID;
	delete env.FACTORY_RUN_PID;

	// Detached, so the finally below can stop the helper whole — pi and anything it spawned, in its group.
	const child: ChildProcess = spawn(
		piOnPath(),
		[...piArgs(["--mode", "json", "-p", "--no-session"], [blockedMark, testProvider, herdrIntegration]), "say what you found"],
		{ cwd: machine.repo, detached: true, stdio: ["ignore", "pipe", "pipe"], env },
	);

	// Hold the model's reply, so the helper's turn stays open while the test watches for a
	// lookup below. The request reaching the provider comes after the session-start and
	// agent-start checks, which are the ones that would have spawned a lookup by then.
	fs.writeFileSync(machine.replyHold, "");

	let stdout = "";
	let stderr = "";
	child.stdout!.setEncoding("utf8");
	child.stdout!.on("data", (chunk: string) => {
		stdout += chunk;
	});
	child.stderr!.setEncoding("utf8");
	child.stderr!.on("data", (chunk: string) => {
		stderr += chunk;
	});

	try {
		const exited = (): boolean => child.exitCode !== null || child.signalCode !== null;

		// While the reply is held, watch the stand-in factory for QUIET_MS from the request
		// reaching the provider, breaking at once on a lookup's log line: a helper that looked
		// up its Manager's Asks has written that line by then, and one that did not has had
		// the same time to do it. Only then is the reply let go to end the turn. The request
		// itself, and the helper's exit after it, take the five-minute hang limit in
		// tests/fixtures/hang-limit.ts, so a helper hung for good fails this test naming the
		// wait instead of holding the check, and the finally below stops it whole.
		const hang = hangLimit();

		while (lines(machine.providerLog).length === 0 && !exited()) {
			hang.failIfHung(`the helper's request never reached the test provider\nstderr: ${stderr}`);

			await new Promise((resolve) => {
				setTimeout(resolve, 20);
			});
		}

		const requestedAt = Date.now();

		while (lines(machine.factoryLog).length === 0 && Date.now() - requestedAt < QUIET_MS) {
			await new Promise((resolve) => {
				setTimeout(resolve, 20);
			});
		}

		release(machine.replyHold);

		const exitedPromise = new Promise<number | null>((resolve) => {
			if (exited()) {resolve(child.exitCode);}
			else {child.once("exit", (exitCode) => {resolve(exitCode);});}
		});

		const code = await hang.untilEnded(exitedPromise, "the helper never exited after its reply was let go");

		assert.equal(code, 0, `the helper exits 0, not crashed on its Manager's waiting mark\nstderr: ${stderr}\nstdout: ${stdout}`);
		assert.ok(stdout.includes("answered"), `the helper's answer is printed\nstdout: ${stdout}`);
		assert.deepEqual(lines(machine.factoryLog), [], "the stand-in factory was never started for the helper");
		assert.deepEqual(lines(machine.herdrLog), [], "the stand-in herdr was never started for the helper");
		assert.deepEqual(events(machine.blockedLog), [], "no mark is raised in the helper");
	} finally {
		release(machine.replyHold);
		release(machine.factoryHold);
		stopProgram(child);
	}
});

void test("an agent carrying a Manager's name and no Manager process number touches neither mark nor tab", async () => {
	// An agent a Manager starts without FACTORY_MANAGER_PID -- the variable its launcher sets
	// to its own process number -- carries the Manager's pane name but is not the Manager:
	// who.ts counts it a helper, so this extension stands down here exactly as it does for a
	// helper sent with the number inherited (fac-as77.179.7). Driven the way the subagent tool
	// drives pi, with its reply held while the test watches, as in the helper test above.
	const machine = makeMachine({
		asks: [{ ...OPEN_ASK[0], asking_pane: "pm-calc" }],
		factoryHolds: "every",
		tabId: "w1:t1",
		tabLabel: "pm-calc",
	});

	const env = childEnv(machine);
	env.FACTORY_PM_AGENT = "pm-calc";
	delete env.FACTORY_MANAGER_PID;
	delete env.WORKFLOW_ID;
	delete env.FACTORY_RUN_PID;

	const child: ChildProcess = spawn(
		piOnPath(),
		[...piArgs(["--mode", "json", "-p", "--no-session"], [blockedMark, testProvider, herdrIntegration]), "say what you found"],
		{ cwd: machine.repo, detached: true, stdio: ["ignore", "pipe", "pipe"], env },
	);

	fs.writeFileSync(machine.replyHold, "");

	let stdout = "";
	let stderr = "";
	child.stdout!.setEncoding("utf8");
	child.stdout!.on("data", (chunk: string) => {
		stdout += chunk;
	});
	child.stderr!.setEncoding("utf8");
	child.stderr!.on("data", (chunk: string) => {
		stderr += chunk;
	});

	try {
		const exited = (): boolean => child.exitCode !== null || child.signalCode !== null;
		const hang = hangLimit();

		while (lines(machine.providerLog).length === 0 && !exited()) {
			hang.failIfHung(`the agent's request never reached the test provider\nstderr: ${stderr}`);

			await new Promise((resolve) => {
				setTimeout(resolve, 20);
			});
		}

		const requestedAt = Date.now();

		while (lines(machine.factoryLog).length === 0 && Date.now() - requestedAt < QUIET_MS) {
			await new Promise((resolve) => {
				setTimeout(resolve, 20);
			});
		}

		release(machine.replyHold);

		const exitedPromise = new Promise<number | null>((resolve) => {
			if (exited()) {resolve(child.exitCode);}
			else {child.once("exit", (exitCode) => {resolve(exitCode);});}
		});

		const code = await hang.untilEnded(exitedPromise, "the agent never exited after its reply was let go");

		assert.equal(code, 0, `the agent exits 0, not crashed on its Manager's waiting mark\nstderr: ${stderr}\nstdout: ${stdout}`);
		assert.ok(stdout.includes("answered"), `the agent's answer is printed\nstdout: ${stdout}`);
		assert.deepEqual(lines(machine.factoryLog), [], "the stand-in factory was never started for the agent");
		assert.deepEqual(lines(machine.herdrLog), [], "the stand-in herdr was never started for the agent");
		assert.deepEqual(events(machine.blockedLog), [], "no pane mark is raised for the agent");
		assert.equal(tabLabelOf(machine), "pm-calc", "the tab is left exactly as it stood");
	} finally {
		release(machine.replyHold);
		release(machine.factoryHold);
		stopProgram(child);
	}
});

void test("ending the Manager's session stops its held lookup, drops the follow-up, and emits no mark afterwards", async () => {
	// fac-as77.141.5: a lookup the Manager's session ends under must be stopped, not
	// left to answer on a session that is gone. The turn's later checks are remembered
	// as the one follow-up while the first lookup is held; ending the session drops
	// that follow-up, stops the held factory process, and emits nothing afterwards.
	const machine = makeMachine({ asks: OPEN_ASK, factoryHolds: "every" });
	const pi = startPi(machine);

	try {
		fs.writeFileSync(machine.replyHold, "");
		pi.send("plan the next Bead");
		await waitForLines(machine.factoryRead, 1);
		release(machine.replyHold);
		await pi.waitForSettled(1);
		assert.equal(lines(machine.factoryLog).length, 1, "the turn's later checks start no lookup beside the held one");

		const pid = factoryPidOf(machine);
		assert.ok(pid > 0, "the held lookup's factory process named its pid");

		const { code, stderr } = await pi.end();

		assert.equal(code, 0, `ending the session exits cleanly\n${stderr}`);
		assert.ok(!stderr.includes("stale after session replacement"), `no stale-context error is raised\n${stderr}`);
		await waitForPidGone(pid);

		release(machine.factoryHold);
		await new Promise((resolve) => {
			setTimeout(resolve, QUIET_MS);
		});
		assert.equal(lines(machine.factoryLog).length, 1, "no follow-up lookup starts after the session ends");
		assert.deepEqual(events(machine.blockedLog), [], "no mark is emitted after the session ends");
	} finally {
		await pi.stop();
	}
});

void test("replacing the Manager's session stops the old lookup and the new session still raises and clears the mark", async () => {
	// fac-as77.141.5: session replacement stops the old session's running lookup the
	// same way ending it does, and the new session starts clean: its own checks raise
	// the mark for the still-open Ask and clear it once the Ask is answered. Only the
	// first factory call is held, so the new session's lookups answer while the hold
	// file still stands.
	const machine = makeMachine({ asks: OPEN_ASK, factoryHolds: "first" });
	const pi = startPi(machine);

	try {
		fs.writeFileSync(machine.replyHold, "");
		pi.send("plan the next Bead");
		await waitForLines(machine.factoryRead, 1);
		release(machine.replyHold);
		await pi.waitForSettled(1);
		assert.equal(lines(machine.factoryLog).length, 1, "the turn's later checks start no lookup beside the held one");

		const oldPid = factoryPidOf(machine);
		assert.ok(oldPid > 0, "the held lookup's factory process named its pid");

		await pi.request({ type: "new_session" });
		await waitForPidGone(oldPid);

		await pi.turn("carry on in the new session");

		assert.deepEqual(await waitForEvents(machine.blockedLog, 1), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
		], "the new session's own check raises the mark");

		setAsks(machine, ANSWERED_ASK);
		await pi.turn("take up the answer");

		assert.deepEqual(await waitForEvents(machine.blockedLog, 2), [
			{ active: true, label: "fac-1 decision: Ship the smaller screen first?" },
			{ active: false },
		], "the new session's own check clears the mark");
	} finally {
		await pi.stop();
	}
});
