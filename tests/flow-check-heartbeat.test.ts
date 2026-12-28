/**
 * fac-as77.95: a checked node's Flow check runs after its agent's last message, outside any
 * tool call, so no pi event reaches Archon while it runs and a check longer than the node's
 * idle timeout killed a finished build (three attempts, 2026-12-19 Run 265d4dab). The fix is
 * a heartbeat: while a checked node's checks run, the Factory's extension reports the still
 * running check as activity, which Archon's pi provider turns into a watchdog reset only
 * where the node runs interactive -- so the checked nodes opt in per node, and the extension
 * does nothing where a node did not.
 *
 * The seam here is twofold. The heartbeat extension alone is tested against a stand-in for
 * pi-flows at the same boundary (a scratch package loaded from settings.json the way pi-flows
 * is, whose settle handler sleeps and sends the agent back once): the notify requests pi emits
 * are the read-back, and the test proves the interval spans the checks' time and no more --
 * ticks during both settles, none while the rework turn between them is held open, and none
 * after the node settles. A short interval is set through the variable the extension reads,
 * because production ticks once a minute, well inside the shortest idle timeout a checked
 * node sets; the default is checked against a mock clock in the same file, as is the
 * 90-minute default cap. A short cap is set the same way, and one test shows the ticks stop
 * once it is reached. Every tick asks pi for info level, though Archon's UI context still
 * shows it as a warning line: it maps every notify to a warning chunk, and that chunk is
 * what resets the watchdog.
 *
 * The end-to-end seam is a live fixture Run: a scratch Workflow shaped like a build's work node -- one
 * checked node whose check outlasts its idle timeout, then a node that must run --
 * driven through the real Archon and the real pi-flows package, with the reply-test provider
 * at the model edge (its fixture answers one line and calls no tools). The extension under
 * test is this repo's own, copied into the scratch pi folder the way install copies it, so
 * the Run reads back only what a caller sees: the node completed in one attempt, and the
 * next node ran. Two more Runs read back the other side, with a check that hangs: once the
 * heartbeat stops at a short cap, or never reaches Archon, the idle timeout ends the attempt, so
 * a hanging check cannot hold a node forever. Archon starts such a node again, and there the
 * check passes, so each of the two waits for one timeout and no more.
 *
 * The provider registration also needs the models.json entry the direct-pi tests never need,
 * because Archon's bundled pi reads the catalog first.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { mock, test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const macArchon = process.env.ARCHON_HOME ?? join(homedir(), ".local", "share", "factory", "archon");
const flowsPackage = join(homedir(), ".local", "share", "factory", "pi-agent", "git", "github.com", "bradley-mankoff", "pi-flows");

/** The interval a test sets through the variable the extension reads, short enough that a
 * settle of one second earns several ticks. No shipped config names the variable. */
const SHORT_HEARTBEAT_MS = "100";

/** The checked node's idle timeout. Archon counts it from the node's start as well, and the start
 * alone (0.3 seconds on a quiet Mac, over 2 on a busy one) passed the two seconds this used to be:
 * "timed out with no output ... No provider chunk reset the watchdog" (fac-as77.158.3). So it is
 * as long as a test may wait. */
const IDLE_TIMEOUT_MS = 4500;

/** A check that outlasts the idle timeout and then passes. */
const SLOW_CHECK = "sleep 5";

/** What one pi notify request carried: its message and the level asked for. */
type Notify = { message: string; level: string };

/** A Run's outcome as the CLI prints it, plus how many times its checked node started. */
type ProbeRun = { completed: boolean; starts: number; output: string };

/** What the scratch home carries: the Archon links, a pi folder, a Workflow library and a repo. */
type Machine = { home: string; archon: string; agentDir: string; repo: string; afterLog: string; checkLog: string; checkHold: string; artifacts: string };

/** One scratch Mac: links to this Mac's Archon, the installed pi-flows package, and a git repo holding one file. */
function makeMachine(): Machine {
	const dir = scratchDir("factory-flow-heartbeat-");
	const home = join(dir, "archon-home");
	const repo = join(dir, "repo");
	const agentDir = join(home, "pi-agent");
	mkdirSync(join(home, "bin"), { recursive: true });
	mkdirSync(join(home, "workflows"), { recursive: true });
	mkdirSync(join(agentDir, "extensions"), { recursive: true });
	mkdirSync(join(home, "home"), { recursive: true });
	symlinkSync(join(macArchon, "bin", "archon"), join(home, "bin", "archon"));
	symlinkSync(join(macArchon, "plugins"), join(home, "plugins"));

	// The reply-test provider at the model edge, as tests/activity.test.ts installs it into a
	// pi session; Archon's bundled pi additionally reads its models.json catalog, so the
	// provider is named there too, with the baseUrl pi requires of a custom provider.
	writeFileSync(join(agentDir, "extensions", "reply-test-provider.ts"), readFileSync(join(root, "tests", "fixtures", "reply-test-provider.ts")));
	writeFileSync(join(agentDir, "models.json"), `${JSON.stringify({ providers: { "reply-test": { api: "reply-test", apiKey: "test-key", baseUrl: "http://localhost:0", models: [{ id: "reply", name: "reply", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100_000, maxTokens: 4096 }] } } })}\n`);

	// This repo's heartbeat extension, copied the way install copies activity.ts, and the
	// installed pi-flows package copied beside it (a symlink is swept by pi's package
	// cleanup, so the scratch home holds a real copy, as install-workflows' core group does):
	// the two extensions a Run loads together.
	writeFileSync(join(agentDir, "extensions", "flow-check-heartbeat.ts"), readFileSync(join(root, "project-manager", "flow-check-heartbeat.ts")));
	const packagesDir = join(agentDir, "git", "github.com", "bradley-mankoff");
	mkdirSync(packagesDir, { recursive: true });
	cpSync(flowsPackage, join(packagesDir, "pi-flows"), { recursive: true });
	writeFileSync(join(agentDir, "settings.json"), `${JSON.stringify({ packages: ["git:github.com/bradley-mankoff/pi-flows"], defaultThinkingLevel: "low" })}\n`);
	writeFileSync(join(agentDir, "trust.json"), `${JSON.stringify({ [home]: true })}\n`);

	writeFileSync(join(home, "config.yaml"), "{botName: Archon Pi, defaultAssistant: pi, assistants: {pi: {model: reply-test/reply, enableExtensions: true, interactive: false}}, tiers: {medium: {provider: pi, model: reply-test/reply}}, aliases: {\"@work\": {provider: pi, model: reply-test/reply}}, retention: {days: false}}\n");

	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", ["-C", repo, "config", "user.email", "test@example.com"]);
	execFileSync("git", ["-C", repo, "config", "user.name", "Test"]);
	writeFileSync(join(repo, "file.txt"), "one\n");
	execFileSync("git", ["-C", repo, "add", "file.txt"]);
	execFileSync("git", ["-C", repo, "commit", "-qm", "first"]);

	return { home, archon: join(home, "bin", "archon"), agentDir, repo, afterLog: join(dir, "after.log"), checkLog: join(dir, "check.log"), checkHold: join(dir, "check.hold"), artifacts: join(home, "artifacts") };
}

/** A check that hangs in the node's first attempt, until the test lets go of it, and passes in the next. */
function hangsOnce(machine: Machine): string {
	writeFileSync(machine.checkHold, "");

	return `[ -s ${machine.checkLog} ] || { echo started >> ${machine.checkLog}; while [ -e ${machine.checkHold} ]; do sleep 0.1; done; }`;
}

/** The scratch Workflow: a checked node with this check, then a proof node. */
function writeWorkflow(machine: Machine, options: { interactive: boolean; check: string }): void {
	const folder = join(machine.home, "workflows", "probe");
	const flows = join(folder, "flows");
	mkdirSync(flows, { recursive: true });
	writeFileSync(join(flows, "work"), "check-passes\n");

	const marker = `FLOWS ${JSON.stringify({ node: "work", flows, artifacts: machine.artifacts, check: options.check })}`;
	const piBlock = options.interactive ? "    pi:\n      interactive: true\n" : "";

	writeFileSync(
		join(folder, "probe.yaml"),
		[
			"name: probe",
			"description: A checked node whose Flow check outlasts its idle timeout, so a live Run shows whether the heartbeat keeps it (fac-as77.95).",
			"provider: pi",
			"nodes:",
			"  - id: work",
			'    model: ["@work", medium]',
			piBlock.trimEnd(),
			`    idle_timeout: ${IDLE_TIMEOUT_MS}`,
			// The shortest wait before another attempt that Archon takes.
			"    retry: {max_attempts: 1, delay_ms: 1000}",
			"    prompt: |",
			`      ${marker}`,
			"      Reply with exactly: done",
			"  - id: after",
			"    depends_on: [work]",
			"    bash: |",
			`      printf 'after ran\\n' >> ${machine.afterLog}`,
			"      echo after-ok",
			"",
		].join("\n"),
	);
}

/** The JSON values a parsed record can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed record, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the test reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a string before the test reads its fields. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A stand-in for pi-flows at the settle boundary, at the package edge: a scratch package
 * loaded from settings.json whose handler sleeps, sends the agent back once with a failing
 * check, then passes, writing each phase to the log it is given so the test can order the
 * heartbeat's ticks against the checks themselves. At the rework turn's start it writes the
 * hold file the reply-test provider waits on (REPLY_TEST_HOLD), so that turn stays open
 * while the test watches it: a heartbeat interval the turn_start/agent_start handlers failed
 * to clear would tick all the while it is held, which the test reads back as notifies. */
function fakeFlowsSource(log: string, hold: string): string {
	return `
import { appendFileSync, writeFileSync } from "node:fs";
const LOG = ${JSON.stringify(log)};
const HOLD = ${JSON.stringify(hold)};
let settled = 0;
let turns = 0;
export default function fakeFlows(pi) {
\tpi.on("agent_before_settle", async () => {
\t\tsettled += 1;
\t\tappendFileSync(LOG, "checks-start-" + settled + "\\n");
\t\tawait new Promise((resolve) => setTimeout(resolve, 1000));
\t\tappendFileSync(LOG, "checks-end-" + settled + "\\n");
\t\tif (settled === 1) {return { continue: true, entries: [{ type: "custom_message", customType: "flows", content: "check failed, rework", display: true }] };}
\t\treturn undefined;
\t});
\tpi.on("turn_start", () => {turns += 1; appendFileSync(LOG, "turn-start-" + turns + "\\n"); if (turns === 2) {writeFileSync(HOLD, "held\\n");}});
\tpi.on("agent_settled", () => appendFileSync(LOG, "settled\\n"));
}
`;
}

/** One pi session in RPC mode over a scratch agent folder: the heartbeat extension copied
 * into extensions/ as install copies it, the fake-flows package in settings.json as pi-flows
 * loads, no skills, prompt templates, context files or MCP. The notify requests pi emits
 * are the read-back of what the heartbeat reported. */
function startSession(sessionFolder: { dir: string; agentDir: string; env: NodeJS.ProcessEnv }) {
	const child: ChildProcess = spawn("pi", ["--mode", "rpc", "-ns", "-np", "-nc", "--no-mcp", "--model", "reply-test/reply"], {
		cwd: sessionFolder.dir,
		stdio: ["pipe", "pipe", "pipe"],
		env: sessionFolder.env,
	});

	const pending = new Map<string, (response: JsonRecord) => void>();
	const notifies: Array<Notify> = [];
	let buffer = "";
	let stderr = "";
	let nextId = 0;
	child.stdout!.setEncoding("utf8");
	child.stdout!.on("data", (chunk: string) => {
		buffer += chunk;
		let newline = buffer.indexOf("\n");

		while (newline >= 0) {
			const line = buffer.slice(0, newline).replace(/\r$/, "");
			buffer = buffer.slice(newline + 1);
			newline = buffer.indexOf("\n");

			if (!line) {continue;}

			let parsed: unknown;

			try {
				parsed = JSON.parse(line);
			} catch {
				continue;
			}

			if (!isRecord(parsed)) {continue;}

			const record = parsed;
			const idValue: unknown = record.id;
			const id = isString(idValue) ? idValue : undefined;

			if (record.type === "extension_ui_request" && record.method === "notify") {
				notifies.push({
					message: isString(record.message) ? record.message : "",
					level: isString(record.notifyType) ? record.notifyType : "",
				});
			}

			if (record.type === "response" && id && pending.has(id)) {
				const resolve = pending.get(id)!;
				pending.delete(id);
				resolve(record);
			}
		}
	});
	child.stderr!.setEncoding("utf8");
	child.stderr!.on("data", (chunk: string) => {
		stderr += chunk;
	});

	const request = (command: JsonRecord): Promise<JsonRecord> => {
		const id = `req-${++nextId}`;

		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				pending.delete(id);
				reject(new Error(`pi did not answer ${String(command.type)}\n${stderr}`));
			}, 30_000);

			pending.set(id, (response) => {
				clearTimeout(timer);
				resolve(response);
			});
			child.stdin!.write(`${JSON.stringify({ ...command, id })}\n`);
		});
	};

	return {
		notifies: () => notifies,
		request,
		stop: async () => {
			child.stdin!.end();
			const killer = setTimeout(() => child.kill("SIGKILL"), 5000);
			await new Promise<void>((resolve) => {
				if (child.exitCode !== null) {
					resolve();
				} else {
					child.once("exit", () => resolve());
				}
			});
			clearTimeout(killer);
		},
	};
}

/** Awaits the sleep the test's own clock takes, so orderings against the child's reach the
 * same wall the notify timestamps were taken on. */
const sleep = (ms: number): Promise<void> => new Promise((resolve) => {
	setTimeout(resolve, ms);
});

type Handler = (...args: Array<unknown>) => void;

type FakePi = {
	on: (event: string, handler: Handler) => void;
	handlers: Map<string, Array<Handler>>;
};

/** A guard that checks the loaded extension module before the test installs it. */
function isHeartbeatModule(value: unknown): value is { default: (pi: FakePi) => void } {
	return typeof value === "object" && value !== null && "default" in value && typeof (value).default === "function";
}

/** A stand-in pi that records the handlers the heartbeat registers. */
function makePi(): FakePi {
	const handlers = new Map<string, Array<Handler>>();

	return {
		on: (event: string, handler: Handler): void => {
			const list = handlers.get(event) ?? [];

			list.push(handler);
			handlers.set(event, list);
		},
		handlers,
	};
}

/** The heartbeat loaded into a stand-in pi, with a fake context whose notify calls are read
 * back; the clock is the test's mock timer. */
async function heartbeatUnderTest() {
	const pi = makePi();
	const module: unknown = await import("../project-manager/flow-check-heartbeat.ts");

	if (!isHeartbeatModule(module)) {throw new Error("the heartbeat does not export a default install function");}

	module.default(pi);

	const notifies: Array<Notify> = [];

	const ctx = {
		sessionManager: { getSessionId: () => "test-session" },
		ui: {
			notify: (message: string, level: string): void => {
				notifies.push({ message, level });
			},
		},
	};

	const invoke = (name: string): void => {
		for (const handler of pi.handlers.get(name) ?? []) {handler({ outcome: "completed" }, ctx);}
	};

	return { notifies, settle: () => invoke("agent_before_settle"), settled: () => invoke("agent_settled") };
}

/** The test-only settings the heartbeat reads: how often it ticks and how long one check's
 * heartbeat may run. */
const HEARTBEAT_VARIABLES = ["FACTORY_FLOW_CHECK_HEARTBEAT_INTERVAL_MS", "FACTORY_FLOW_CHECK_HEARTBEAT_CAP_MS"] as const;

/** The two settings by the short names the tests use for them. */
type HeartbeatSettings = { interval?: string; cap?: string };

/** Runs one heartbeat test with these variables set (an absent entry removes it), then puts
 * back whatever the shell had, so neither test reads the other's setting or the shell's. */
async function withHeartbeatSettings(settings: HeartbeatSettings, run: () => Promise<void>): Promise<void> {
	const previous = new Map(HEARTBEAT_VARIABLES.map((name) => [name, process.env[name]]));

	const values: Record<typeof HEARTBEAT_VARIABLES[number], string | undefined> = {
		FACTORY_FLOW_CHECK_HEARTBEAT_INTERVAL_MS: settings.interval,
		FACTORY_FLOW_CHECK_HEARTBEAT_CAP_MS: settings.cap,
	};

	for (const name of HEARTBEAT_VARIABLES) {
		const value = values[name];

		if (value === undefined) {delete process.env[name];}
		else {process.env[name] = value;}
	}

	try {
		await run();
	} finally {
		for (const [name, value] of previous) {
			if (value === undefined) {delete process.env[name];}
			else {process.env[name] = value;}
		}
	}
}

void test("the heartbeat ticks once a minute by default, at info level", async () => {
	await withHeartbeatSettings({}, async () => {
		mock.timers.enable({ apis: ["setInterval"] });

		const heartbeat = await heartbeatUnderTest();

		try {
			heartbeat.settle();
			mock.timers.tick(60_000 - 1000);
			assert.deepEqual(heartbeat.notifies, [], "no tick before the minute is up");
			mock.timers.tick(1000);
			assert.deepEqual(
				heartbeat.notifies,
				[{ message: "flow-check-heartbeat: the node's Flow checks are still running", level: "info" }],
				"one info tick when the minute is up",
			);
		} finally {
			heartbeat.settled();
			mock.timers.reset();
		}
	});
});

void test("the heartbeat stops ticking at the cap, leaving a hanging check to the node's idle timeout", async () => {
	await withHeartbeatSettings({ interval: "1000", cap: "3000" }, async () => {
		mock.timers.enable({ apis: ["setInterval", "Date"] });

		const heartbeat = await heartbeatUnderTest();

		try {
			heartbeat.settle();
			mock.timers.tick(1000);
			mock.timers.tick(1000);
			assert.equal(heartbeat.notifies.length, 2, "one tick each interval before the cap");
			mock.timers.tick(1000);
			assert.equal(heartbeat.notifies.length, 2, "the tick at the cap stops the heartbeat instead of reporting");
			mock.timers.tick(10_000);
			assert.equal(heartbeat.notifies.length, 2, "no tick after the cap");
		} finally {
			heartbeat.settled();
			mock.timers.reset();
		}
	});
});

void test("the heartbeat stops at 90 minutes by default", async () => {
	await withHeartbeatSettings({}, async () => {
		mock.timers.enable({ apis: ["setInterval", "Date"] });

		const heartbeat = await heartbeatUnderTest();

		try {
			heartbeat.settle();
			mock.timers.tick(89 * 60_000);
			assert.equal(heartbeat.notifies.length, 89, "one tick a minute through the 89th minute");
			mock.timers.tick(60_000);
			assert.equal(heartbeat.notifies.length, 89, "the tick at the 90th minute stops the heartbeat instead of reporting");
			mock.timers.tick(10 * 60_000);
			assert.equal(heartbeat.notifies.length, 89, "no tick after the cap");
		} finally {
			heartbeat.settled();
			mock.timers.reset();
		}
	});
});

void test("the heartbeat takes its interval from the variable a test sets", async () => {
	await withHeartbeatSettings({ interval: SHORT_HEARTBEAT_MS }, async () => {
		mock.timers.enable({ apis: ["setInterval"] });

		const heartbeat = await heartbeatUnderTest();

		try {
			heartbeat.settle();
			mock.timers.tick(99);
			assert.equal(heartbeat.notifies.length, 0, "no tick before the short interval is up");
			mock.timers.tick(1);
			assert.equal(heartbeat.notifies.length, 1, "a tick at the short interval");
		} finally {
			heartbeat.settled();
			mock.timers.reset();
		}
	});
});

/** Waits until pi reports the session idle, polling get_state the way tests/activity.test.ts
 * does, and fails naming pi's stderr when the turn never ends. */
type Session = ReturnType<typeof startSession>;

async function waitIdle(session: Session): Promise<void> {
	const start = Date.now();

	for (;;) {
		const response = await session.request({ type: "get_state" });
		const data: unknown = response.data;

		if (!isRecord(data)) {throw new Error("pi did not report a session state");}

		if (data.isStreaming === false && data.pendingMessageCount === 0) {return;}

		if (Date.now() - start > 30_000) {throw new Error("the session never finished its turn");}

		await sleep(100);
	}
}

/** One live Run of the probe Workflow; the checked node's starts are counted from its transcript. */
function runProbe(machine: Machine, extraEnv: NodeJS.ProcessEnv = {}): ProbeRun {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: join(machine.home, "home"),
		ARCHON_HOME: machine.home,
		PI_CODING_AGENT_DIR: machine.agentDir,
		ARCHON_TELEMETRY_DISABLED: "1",
		DO_NOT_TRACK: "1",
		PI_SKIP_VERSION_CHECK: "1",
		FACTORY_FLOW_CHECK_HEARTBEAT_INTERVAL_MS: SHORT_HEARTBEAT_MS,
		...extraEnv,
	};

	delete env.LIBRARY;
	delete env.DEFAULT_AI_ASSISTANT;

	const result = spawnSync(machine.archon, ["workflow", "run", "probe", "pm-probe · fac-1"], {
		cwd: machine.repo,
		encoding: "utf8",
		timeout: 180_000,
		env,
	});

	const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
	const starts = output.split("[work] Started").length - 1;

	return { completed: /Completed/.test(output) && !/Failed \(/.test(output), starts, output };
}

void test("the heartbeat ticks during both settles, not while the rework turn is held open and not after the node settles", async () => {
	const dir = scratchDir("factory-heartbeat-rpc-");
	const agentDir = join(dir, "pi-agent");
	mkdirSync(join(agentDir, "extensions"), { recursive: true });
	writeFileSync(join(agentDir, "extensions", "flow-check-heartbeat.ts"), readFileSync(join(root, "project-manager", "flow-check-heartbeat.ts")));
	writeFileSync(join(agentDir, "extensions", "reply-test-provider.ts"), readFileSync(join(root, "tests", "fixtures", "reply-test-provider.ts")));
	const pkgDir = join(agentDir, "git", "github.com", "example", "fake-flows");
	mkdirSync(join(pkgDir, "extensions"), { recursive: true });
	writeFileSync(join(pkgDir, "package.json"), `${JSON.stringify({ name: "fake-flows", version: "0.0.1", pi: { extensions: ["./extensions/fake-flows.ts"] } })}\n`);
	const log = join(dir, "events.log");
	const hold = join(dir, "hold-replies");
	writeFileSync(join(pkgDir, "extensions", "fake-flows.ts"), fakeFlowsSource(log, hold));
	writeFileSync(join(agentDir, "settings.json"), `${JSON.stringify({ packages: ["git:github.com/example/fake-flows"], defaultThinkingLevel: "low" })}\n`);
	// REPLY_TEST_HOLD names the file the fake checks write at the rework turn's start; until
	// then it does not exist, so the first turn answers at once and only the rework turn waits.
	const env: NodeJS.ProcessEnv = {...process.env, PI_CODING_AGENT_DIR: agentDir, PI_SKIP_VERSION_CHECK: "1", PI_OFFLINE: "1", PI_TELEMETRY: "0", HOME: dir, REPLY_TEST_HOLD: hold, FACTORY_FLOW_CHECK_HEARTBEAT_INTERVAL_MS: SHORT_HEARTBEAT_MS};
	let session: ReturnType<typeof startSession> | undefined;

	try {
		session = startSession({ dir, agentDir, env });
		await session.request({ type: "get_state" });
		await session.request({ type: "prompt", message: "Reply with exactly: done" });

		// The fake checks write the hold file at the rework turn's start, holding that turn
		// open at the provider. Snapshot the ticks the first settle's checks earned, then
		// watch a held rework turn for ten heartbeat intervals -- an interval the
		// turn_start/agent_start handlers failed to clear would tick all the while. pi writes
		// its lines in order, so its answer here comes after the last tick of that settle.
		for (let waited = 0; waited < 15_000 && !existsSync(hold); waited += 100) {await sleep(100);}

		assert.equal(existsSync(hold), true, "the rework turn is held open");
		await session.request({ type: "get_state" });
		const ticksAtHold = session.notifies().length;
		await sleep(1000);

		assert.equal(session.notifies().length, ticksAtHold, "no heartbeat tick while the rework turn is held open");
		rmSync(hold, { force: true });
		await waitIdle(session);
		const lines = readFileSync(log, "utf8").split("\n").filter(Boolean);

		const at = (name: string): number => {
			const index = lines.indexOf(name);
			assert.notEqual(index, -1, `the fake checks logged ${name}:\n${lines.join("\n")}`);

			return index;
		};

		assert.ok(at("checks-end-1") < at("turn-start-2") && at("turn-start-2") < at("checks-start-2"), "the rework turn runs between the two settles");
		assert.ok(at("checks-start-2") < at("settled"), "the second settle runs before the agent settles");
		assert.ok(ticksAtHold >= 2, `the heartbeat ticks during the first settle's checks (${ticksAtHold} notifies)`);
		const tickCount = session.notifies().length;
		assert.ok(tickCount > ticksAtHold, "the heartbeat ticks during the second settle's checks");
		await sleep(1000);
		assert.equal(session.notifies().length, tickCount, "no heartbeat tick after the node settles");
		assert.ok(session.notifies().every((notify) => notify.level === "info"), "every tick asks pi for info level");
	} finally {
		await session?.stop();
		rmSync(dir, { recursive: true, force: true });
	}
});

void test("a Flow check longer than the node's idle timeout completes the node in one attempt", () => {
	const machine = makeMachine();

	try {
		writeWorkflow(machine, { interactive: true, check: SLOW_CHECK });
		const run = runProbe(machine);

		assert.equal(run.completed, true, `the Run completes instead of timing out:\n${run.output}`);
		assert.equal(run.starts, 1, "the checked node is not retried while its Flow check still runs");
		assert.equal(existsSync(machine.afterLog) && readFileSync(machine.afterLog, "utf8").includes("after ran"), true, "the node after the checked node runs");
	} finally {
		rmSync(join(machine.home, ".."), { recursive: true, force: true });
	}
});

/** The idle timeout ended the node's first attempt while its check ran: the check had started and
 * was still held, and Archon says the turn had begun and then gone quiet. A node whose start alone
 * passes the timeout reads "timed out with no output" instead, and proves nothing. */
function assertTimedOutInsideTheCheck(machine: Machine, run: ProbeRun): void {
	assert.equal(existsSync(machine.checkLog), true, `the check started:\n${run.output}`);
	assert.match(run.output, /\[work\] Failed[^\n]*timed out after [\d.]+ min without an event/, "the idle timeout ended the attempt");
	assert.doesNotMatch(run.output, /timed out with no output/, "the timeout came while the check was running, not while the node started");
	assert.equal(run.starts, 2, "Archon starts the node again");
	assert.equal(existsSync(machine.afterLog), true, `the check passes there, so the next node ran:\n${run.output}`);
}

/** Whether a process the probe Run started still names this machine's folder. The folder stands
 * in a process's command line under either of its two spellings, the scratch path the test made
 * and the real path a program that resolves it, /private first, carries, so both are asked. */
function checkStillRunning(machine: Machine): boolean {
	const folder = dirname(machine.home);
	const forms = [folder, realpathSync(folder)];

	return execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8" })
		.split("\n")
		.some((line) => forms.some((form) => line.includes(form)));
}

/** Lets the timed-out attempt's check go and waits for it to end itself. Archon ends the attempt
 * while its check is still running and leaves that check running against this machine's folder,
 * where it writes its output and its record when it ends, so the folder is taken away only once
 * no process the Run started still names it. */
async function untilCheckEnded(machine: Machine): Promise<void> {
	rmSync(machine.checkHold, { force: true });

	const deadline = Date.now() + 30_000;

	while (checkStillRunning(machine)) {
		assert.ok(Date.now() < deadline, "the timed-out check ended");
		await sleep(100);
	}
}

void test("a check that hangs past the cap is caught by the node's idle timeout", async () => {
	const machine = makeMachine();

	try {
		writeWorkflow(machine, { interactive: true, check: hangsOnce(machine) });
		const run = runProbe(machine, { FACTORY_FLOW_CHECK_HEARTBEAT_CAP_MS: "300" });

		assertTimedOutInsideTheCheck(machine, run);
	} finally {
		await untilCheckEnded(machine);
		rmSync(join(machine.home, ".."), { recursive: true, force: true });
	}
});

void test("without the node's interactive opt-in the same check still times out, so the heartbeat is what carries it", async () => {
	const machine = makeMachine();

	try {
		writeWorkflow(machine, { interactive: false, check: hangsOnce(machine) });
		const run = runProbe(machine);

		assertTimedOutInsideTheCheck(machine, run);
	} finally {
		await untilCheckEnded(machine);
		rmSync(join(machine.home, ".."), { recursive: true, force: true });
	}
});
