/**
 * The Factory's record of what each agent runs on and of every model call: project-manager/record.ts
 * writing through bin/record, read back as `factory sessions` and, for the calls, from the store.
 *
 * The seam is real pi sessions with a test provider at the model's edge, in RPC mode for a Manager
 * and a step of a Run, and in print mode for an agent a Manager sends. Three small test extensions
 * stand around it: one sends pi-chains' announcement of the login that serves, one appends a usage
 * entry as the prompt-cache warmer does, and one moves through the conversation's tree.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { factoryHome } from "./fixtures/factory-home.ts";
import { populateLauncherFactory } from "./fixtures/launcher-factory.ts";
import { managerPiSpawn } from "./fixtures/manager-pi.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = path.resolve(import.meta.dirname, "..");
const extension = path.join(root, "project-manager", "record.ts");
const outOfWorkExtension = path.join(root, "project-manager", "out-of-work.ts");
const testProvider = path.join(root, "tests", "fixtures", "reply-test-provider.ts");
const factory = path.join(root, "bin", "factory");
const recordBin = path.join(root, "bin", "record");
const servingAnnouncer = path.join(root, "tests", "fixtures", "serving-announcer.ts");
const appendUsageFixture = path.join(root, "tests", "fixtures", "append-usage.ts");
const navigateTreeFixture = path.join(root, "tests", "fixtures", "navigate-tree.ts");
const chainModelFixture = path.join(root, "tests", "fixtures", "chain-model.ts");
const reloadFixture = path.join(root, "tests", "fixtures", "reload-session.ts");

/** Every place a pi executable is looked for on this Mac, wherever the person's PATH, the Factory's own install or a package manager put it: a Run's check can run with a PATH holding none of them, and these tests start a real pi session either way. */
const piCommandCandidates = (): Array<string> => {
	const home = process.env.HOME ?? "";

	return [
		...(process.env.PATH ?? "").split(path.delimiter).filter((dir) => dir.length > 0).map((dir) => path.join(dir, "pi")),
		path.join(home, ".local", "share", "factory", "commands", "pi"),
		"/opt/homebrew/bin/pi",
		path.join(home, ".local", "bin", "pi"),
		"/usr/local/bin/pi",
	];
};

/** The pi executable a session here starts, failing the test naming every candidate while none is there, so a Mac with no pi at all does not pass with these sessions unrun. */
const requirePiCommand = (): string => {
	const candidates = piCommandCandidates();

	const file = candidates.find((candidate) => {
		try {
			fs.accessSync(candidate, fs.constants.X_OK);

			return true;
		} catch {
			return false;
		}
	});

	assert.ok(file, `no pi executable to start a session with; looked for pi at ${candidates.join(", ")}`);

	return file;
};

type Machine = {
	dir: string;
	home: string;
	agentDir: string;
	standin: string;
	providerLog: string;
	hold: string;
	db: string;
};

/** One temporary Mac: a home whose store is the only one a session here can reach, a pi
 * folder of its own, and a folder first on PATH for the stand-in commands. */
function makeMachine(): Machine {
	const dir = fs.realpathSync(scratchDir("factory-record-"));
	const home = path.join(dir, "home");
	fs.mkdirSync(home, { recursive: true });
	const standin = path.join(dir, "standin");
	fs.mkdirSync(standin);

	return {
		dir,
		home,
		agentDir: path.join(dir, "pi-agent"),
		standin,
		providerLog: path.join(dir, "requests.jsonl"),
		hold: path.join(dir, "hold-replies"),
		db: path.join(home, ".local", "share", "factory", "record.db"),
	};
}

/** A stand-in for Archon's `workflow get` answer: the Workflow and the user message whose
 * last " · " field is the Bead, as the real command answers them. */
function answerArchon(machine: Machine, workflow: string, message: string): void {
	const file = path.join(machine.standin, "archon");
	fs.writeFileSync(
		file,
		`#!/bin/sh\nprintf '%s\\n' '${JSON.stringify({ workflow_name: workflow, user_message: message })}'\n`,
		{ mode: 0o755 },
	);
}

/** The environment every pi session and every factory read gets: the temporary home, the
 * repo's own bin first for the real commands, then the stand-ins. */
function environment(machine: Machine, extra: Record<string, string>): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };

	// The check itself can run inside a Run or a Project Manager; the sessions it starts
	// are a plain Mac's, so the Factory variables the harness inherited are removed first.
	// No inherited HERDR_ variable reaches bin/factory either: a Run inherits its Project
	// Manager's pane id, and factory new calls herdr itself (fac-v8yg).
	for (const key of ["WORKFLOW_ID", "ARCHON_NODE_EXECUTION", "FACTORY_RUN_PID", "FACTORY_MANAGER_PID", "FACTORY_PM_AGENT", "FACTORY_EM_EPIC", "FACTORY_EO_EPIC", "FACTORY_PM_BRANCH", "ARTIFACTS_DIR"]) {delete env[key];}

	for (const key of Object.keys(env)) {
		if (key.startsWith("HERDR_")) {delete env[key];}
	}

	return {
		...env,
		HOME: machine.home,
		PI_CODING_AGENT_DIR: machine.agentDir,
		PI_SKIP_VERSION_CHECK: "1",
		PI_OFFLINE: "1",
		PI_TELEMETRY: "0",
		REPLY_TEST_LOG: machine.providerLog,
		REPLY_TEST_HOLD: machine.hold,
		PATH: [path.join(root, "bin"), machine.standin, process.env.PATH ?? ""].join(":"),
		...extra,
	};
}

type Session = {
	ready: () => Promise<void>;
	prompt: (message: string) => Promise<void>;
	abort: () => Promise<void>;
	idle: () => Promise<void>;
	stop: () => Promise<void>;
	kill: () => Promise<void>;
	setModel: (provider: string, modelId: string) => Promise<void>;
	setThinking: (level: string) => Promise<void>;
	compact: () => Promise<void>;
	pid: number;
};

/** The JSON values a parsed record can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed record, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the test reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks a session state before the test reads whether it settled. */
function isActivityState(value: unknown): value is { isStreaming: boolean; pendingMessageCount: number } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("isStreaming" in value) || !("pendingMessageCount" in value)) {
		return false;
	}

	return typeof value.isStreaming === "boolean" && typeof value.pendingMessageCount === "number";
}

/** A guard that checks a parsed row list before the test reads its rows. */
function isRecordList(value: unknown): value is Array<JsonRecord> {
	return Array.isArray(value) && value.every(isRecord);
}

/** One pi session in RPC mode, loading the extension files it is given and the test
 * provider. No skills, prompt templates, context files or MCP load. A start through a
 * launcher (`launch`, as in tests/model-roles.test.ts) is given the launcher's own file
 * and arguments instead of pi's: the launcher chooses the model, the Managers' folder
 * and the Manager's process number, and pi inherits the pipes this session drives. */
function startPi(machine: Machine, extra: Record<string, string>, extensionFlags: Array<string>, model: string = "reply-test/reply", sessionFlags: Array<string> = [], launch?: { file: string; args: Array<string>; cwd: string; env: Record<string, string> }): Session {
	const flags = ["--mode", "rpc", ...sessionFlags, "-ns", "-np", "-nc", "--no-mcp", ...extensionFlags, "-e", testProvider, "--model", model];

	// A session this test starts as a Manager is started as a Manager's own pi. A session the
	// test names a number for, and a Run step's session, start pi as they stand. Through a
	// launcher, the launcher names it instead.
	const asManager = launch === undefined && extra.FACTORY_MANAGER_PID === undefined && extra.WORKFLOW_ID === undefined;
	const spawned = asManager ? managerPiSpawn(requirePiCommand(), flags) : { command: requirePiCommand(), argv: flags };
	const command = launch ? launch.file : spawned.command;
	const argv = launch ? launch.args : spawned.argv;

	const child: ChildProcess = spawn(command, argv, {
		cwd: launch?.cwd ?? machine.dir,
		stdio: ["pipe", "pipe", "pipe"],
		env: launch ? { ...environment(machine, extra), ...launch.env } : environment(machine, extra),
	});

	const pending = new Map<string, (response: JsonRecord) => void>();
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

			const parsed: unknown = JSON.parse(line);

			if (!isRecord(parsed)) {
				continue;
			}

			const record = parsed;
			const idValue: unknown = record.id;
			const id = isString(idValue) ? idValue : undefined;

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
			}, 15_000);

			pending.set(id, (response) => {
				clearTimeout(timer);
				resolve(response);
			});
			child.stdin!.write(`${JSON.stringify({ ...command, id })}\n`);
		});
	};

	const idle = async (): Promise<void> => {
		const start = Date.now();

		for (;;) {
			const response = await request({ type: "get_state" });
			const data: unknown = response.data;

			if (!isActivityState(data)) {
				throw new Error("pi did not report a session state");
			}

			const state = data;

			if (!state.isStreaming && state.pendingMessageCount === 0) {return;}

			if (Date.now() - start > 15_000) {throw new Error(`the session never finished its turn\n${stderr}`);}

			await new Promise((resolve) => {
				setTimeout(resolve, 20);
			});
		}
	};

	return {
		pid: child.pid ?? -1,
		ready: async () => {
			await request({ type: "get_state" });
		},
		prompt: async (message) => {
			await request({ type: "prompt", message });
		},
		abort: async () => {
			await request({ type: "abort" });
		},
		setModel: async (provider, modelId) => {
			const response = await request({ type: "set_model", provider, modelId });
			assert.equal(response.success, true, `pi refused the model change: ${JSON.stringify(response)}`);
		},
		setThinking: async (level) => {
			const response = await request({ type: "set_thinking_level", level });
			assert.equal(response.success, true, `pi refused the thinking level change: ${JSON.stringify(response)}`);
		},
		compact: async () => {
			const response = await request({ type: "compact" });
			assert.equal(response.success, true, `pi refused the compaction: ${JSON.stringify(response)}`);
		},
		kill: async () => {
			child.kill("SIGKILL");
			await new Promise<void>((resolve) => {
				// A process killed by a signal has a signal code, not an exit code.
				if (child.exitCode !== null || child.signalCode !== null) {
					resolve();
				} else {
					child.once("exit", () => resolve());
				}
			});
		},
		idle,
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

/** A Project Manager's session: `project-manager/start` gives the recorder with `-e`, and
 * nothing from the agent folder's own extensions/ loads. `extensionFile` names the one
 * extension the session loads instead, for a session whose extension under test is not
 * the recorder. */
function startManagerSession(machine: Machine, extra: Record<string, string>, extensionFile: string = extension): Session {
	return startPi(machine, extra, ["-ne", "-e", extensionFile]);
}

/** A Run node's session: install links the recorder into the agent folder's extensions/. */
function startRunNodeSession(machine: Machine, extra: Record<string, string>): Session {
	fs.mkdirSync(path.join(machine.agentDir, "extensions"), { recursive: true });
	fs.symlinkSync(extension, path.join(machine.agentDir, "extensions", "record.ts"));

	return startPi(machine, extra, []);
}

/** `factory sessions --json` on the temporary Mac, as a screen reads it. */
const sessionRecords = (machine: Machine, args: Array<string> = [], extra: Record<string, string> = {}): Array<JsonRecord> => {
	const result = spawnSync(factory, ["sessions", "--json", ...args], { encoding: "utf8", env: environment(machine, extra), timeout: 15_000 });
	assert.equal(result.status, 0, result.stderr);
	const parsed: unknown = JSON.parse(result.stdout || "[]");

	if (!isRecordList(parsed)) {throw new Error("factory sessions did not print a list");}

	return parsed;
};

/** `factory costs --by <groupings> --json` on the temporary Mac, as a screen reads it. */
const costRows = (machine: Machine, by: Array<string>): Array<JsonRecord> => {
	const grouped = by.flatMap((part) => ["--by", part]);
	const result = spawnSync(factory, ["costs", ...grouped, "--json"], { encoding: "utf8", env: environment(machine, {}), timeout: 15_000 });
	assert.equal(result.status, 0, result.stderr);
	const parsed: unknown = JSON.parse(result.stdout || "{}");

	if (!isRecord(parsed) || !isRecordList(parsed.rows)) {throw new Error("factory costs did not print rows");}

	return parsed.rows;
};

/** The model calls recorded, oldest first, for every session or the one named. */
const callRecords = (machine: Machine, session?: string): Array<JsonRecord> => {
	if (!fs.existsSync(machine.db)) {return [];}

	const store = new DatabaseSync(machine.db, { readOnly: true });
	const rows: unknown = store.prepare("SELECT * FROM calls WHERE ? IN (session_id, '') ORDER BY at, rowid").all(session ?? "").map((row) => ({ ...row }));
	store.close();

	if (!isRecordList(rows)) {throw new Error("the calls are not a list");}

	return rows;
};

/** Writes one session row through the store command's own writer, the verb the
 * extension calls: a test that must hold a row for a dead session whose process
 * number a live process now holds cannot grow that row from a real session, because
 * forcing the operating system to reuse a number is not a thing a session can do. */
function writeSessionRow(machine: Machine, row: Record<string, string>): void {
	const order = [
		"session_id", "kind", "pane", "project", "role", "epic", "bead", "run", "workflow", "node",
		"login", "model", "thinking_level", "pid", "pid_started", "started_at", "changed_at", "last_answer_at", "ended_at",
	];

	const result = spawnSync(recordBin, ["session", ...order.map((key) => row[key] ?? "")], {
		encoding: "utf8",
		env: environment(machine, {}),
		timeout: 15_000,
	});

	assert.equal(result.status, 0, result.stderr);
}

/** Writes one call row through the store command's own writer, the verb the extension
 * calls for a call that carries no session row of its own. */
function writeCallRow(machine: Machine, row: Record<string, string>): void {
	const order = [
		"session_id", "kind", "at", "entry_id", "login", "model", "thinking_level", "input", "output",
		"cache_read", "cache_write", "cache_write_1h", "reasoning", "total", "cost_usd",
	];

	const result = spawnSync(recordBin, ["call", ...order.map((key) => row[key] ?? "")], {
		encoding: "utf8",
		env: environment(machine, {}),
		timeout: 15_000,
	});

	assert.equal(result.status, 0, result.stderr);
}

/** Polls until a look at the store finds what it wants: a write is a child process, so it
 * can land a moment after the event that asked for it. `missing` words the failure. */
async function waitFor<Found>(look: () => Found | undefined, missing: () => string): Promise<Found> {
	const start = Date.now();

	for (;;) {
		const found = look();

		if (found !== undefined) {return found;}

		if (Date.now() - start > 15_000) {throw new Error(missing());}

		await new Promise((resolve) => {
			setTimeout(resolve, 50);
		});
	}
}

/** Waits until a read the test makes shows the row it is looking for. */
const waitForRow = (read: () => Array<JsonRecord>, found: (row: JsonRecord) => boolean, what: string): Promise<JsonRecord> =>
	waitFor(() => read().find(found), () => `the store never showed ${what}`);

/** Waits until a read the test makes holds at least `count` rows. */
const waitForCount = (read: () => Array<JsonRecord>, count: number): Promise<Array<JsonRecord>> =>
	waitFor(() => {
		const rows = read();

		return rows.length >= count ? rows : undefined;
	}, () => `the read holds ${read().length} rows, not ${count}`);

/** Waits until the calls view holds at least `count` rows. */
const waitForCallRows = (machine: Machine, count: number, session?: string): Promise<Array<JsonRecord>> =>
	waitForCount(() => callRecords(machine, session), count);

const readRequests = (machine: Machine): Array<JsonRecord> => {
	if (!fs.existsSync(machine.providerLog)) {
		return [];
	}

	return fs.readFileSync(machine.providerLog, "utf8").split("\n").filter(Boolean).map((line): JsonRecord => {
		const parsed: unknown = JSON.parse(line);

		if (!isRecord(parsed)) {
			throw new Error(`the provider log holds a line that is not a record: ${line}`);
		}

		return parsed;
	});
};

/** Deletes one test's temporary Mac, so a run leaves no folder behind. */
const removeMachine = (machine: Machine): void => fs.rmSync(machine.dir, { recursive: true, force: true });

void test("a Manager session's model and thinking level changes reach the session record before any answer", async () => {
	const machine = makeMachine();
	const pi = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory" });

	try {
		await pi.ready();

		const started = await waitForRow(() => sessionRecords(machine), (row) => row.kind === "manager", "the Manager's session row at its start");
		assert.equal(started.pane, "pm-factory");
		assert.equal(started.project, machine.dir);
		assert.equal(started.login, "reply-test", "the login is the provider, as its own field");
		assert.equal(started.model, "reply", "the model carries no provider");
		assert.equal(started.thinking_level, "off");
		assert.equal(started.pid, pi.pid, "the row names the session's own process");
		assert.equal(started.running, true);
		assert.notEqual(started.started_at, "", "the row carries the session's start time");
		assert.notEqual(started.changed_at, "", "the row carries its last change time");

		await pi.setModel("reply-test", "reply-two");
		await pi.setThinking("high");

		// No prompt has been sent: the change is already in the record a screen reads.
		const changed = await waitForRow(() => sessionRecords(machine), (row) => row.model === "reply-two", "the changed model");
		assert.equal(changed.login, "reply-test");
		assert.equal(changed.model, "reply-two");
		assert.equal(changed.thinking_level, "high");
		assert.equal(changed.last_answer_at, "", "no answer has ended yet");
		assert.equal(readRequests(machine).length, 0, "the change reached the record with no model call");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a pi-chains serving announcement reaches the session record before the answer ends", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	// The session sits on the Chain role the announcement names, which is the only
	// session an announcement can set: a hand-picked session reads its own model.
	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
		RECORD_TEST_SERVING_LOGIN: "codex-a",
		RECORD_TEST_SERVING_MODEL: "gpt-served",
		RECORD_TEST_SERVING_THINKING: "xhigh",
		RECORD_TEST_SERVING_ROLE: "pm",
	}, ["-ne", "-e", chainModelFixture, "-e", extension, "-e", servingAnnouncer], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("a held turn");

		// The provider is still holding its reply, so no answer has ended: the announced
		// login, model, thinking level and role are already the record's.
		const announced = await waitForRow(() => sessionRecords(machine), (row) => row.login === "codex-a", "the announced login");
		assert.equal(announced.model, "gpt-served");
		assert.equal(announced.thinking_level, "xhigh");
		assert.equal(announced.role, "pm", "the role is the Chain role the session is on");
		assert.equal(announced.last_answer_at, "", "the held answer has not ended");

		fs.rmSync(machine.hold);
		await pi.idle();

		// The answer ends after the announcement, naming the seat that served it, so
		// that seat sets the remembered seat whole whether the announcement spoke.
		const [call] = await waitForCallRows(machine, 1);
		assert.equal(call.login, "claude-bridge", "the answer's own login stands over the announcement");
		assert.equal(call.model, "claude-opus-served");
		assert.equal(call.thinking_level, "high", "the level the answer ran at, not the announced xhigh");

		const [after] = sessionRecords(machine);
		assert.equal(after.login, "claude-bridge", "the last answer is the latest word for the session row too");
		assert.equal(after.model, "claude-opus-served");
		assert.equal(after.thinking_level, "high");
		assert.equal(after.role, "pm");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a serving announcement for another session changes nothing, and the answer's own provider and model stand", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	// On a Chain role, naming the right role but another session: the session id is
	// what turns it away, while this session's own seat stays empty.
	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
		RECORD_TEST_SERVING_SESSION_ID: "another-session-id",
		RECORD_TEST_SERVING_LOGIN: "codex-a",
		RECORD_TEST_SERVING_MODEL: "gpt-served",
		RECORD_TEST_SERVING_THINKING: "xhigh",
		RECORD_TEST_SERVING_ROLE: "pm",
	}, ["-ne", "-e", chainModelFixture, "-e", extension, "-e", servingAnnouncer], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("a held turn");
		await waitForRow(() => readRequests(machine), () => true, "the provider to receive the request");

		const [row] = sessionRecords(machine);
		assert.equal(row.login, "", "another session's announcement is not this session's");
		assert.equal(row.model, "");
		assert.equal(row.thinking_level, "", "no seat is known for this session yet");
		assert.equal(row.role, "pm");

		fs.rmSync(machine.hold);
		await pi.idle();

		const [after] = sessionRecords(machine);
		assert.equal(after.login, "claude-bridge", "with no announcement for it, the answer's own provider stands");
		assert.equal(after.model, "claude-opus-served", "with no announcement for it, the answer's own model stands");
		assert.equal(after.role, "pm");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

/** One pi session in print mode, as a Manager's sub-agent runs one: pi answers the
 * prompt, prints the answer and exits, loading the recorder and the model's provider
 * and keeping no session file. */
function runPrintSession(machine: Machine, extra: Record<string, string>, provider: string = testProvider, model: string = "reply-test/reply"): { status: number | null; stdout: string; stderr: string } {
	return spawnSync("pi", ["-p", "-ne", "-e", extension, "-e", provider, "--model", model, "--no-session", "answer for a Manager"], {
		cwd: machine.dir,
		encoding: "utf8",
		// Its Manager's launcher left its own number, which an agent it sends inherits.
		env: environment(machine, { FACTORY_MANAGER_PID: "1", ...extra }),
		timeout: 15_000,
	});
}

void test("a session a Manager sends in print mode gets its own row naming the Manager's pane, and the Manager's row is unchanged", async () => {
	const machine = makeMachine();
	const manager = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory" });

	try {
		await manager.ready();
		await manager.prompt("one Manager turn");
		await manager.idle();

		const before = await waitForRow(() => sessionRecords(machine), (row) => row.kind === "manager", "the Manager's session row");

		const print = runPrintSession(machine, { FACTORY_PM_AGENT: "pm-factory" });
		assert.equal(print.status, 0, print.stderr);
		assert.match(print.stdout, /answered/);

		const subAgent = await waitForRow(() => sessionRecords(machine, ["--all"]), (row) => row.kind === "helper", "the sub-agent's own row");
		assert.equal(subAgent.pane, "pm-factory", "the sub-agent's row names the pane that sent it");
		assert.notEqual(subAgent.session_id, before.session_id, "the sub-agent is not the Manager's session");
		assert.equal(subAgent.model, "reply");
		assert.equal(subAgent.role, "", "a hand-picked sub-agent's pane is its Manager's, so its role is empty");
		assert.equal(subAgent.running, false, "the print session has ended");
		assert.notEqual(subAgent.ended_at, "", "the ended session's row says when it ended");

		const after = sessionRecords(machine).find((row) => row.session_id === before.session_id);
		assert.ok(after, "the Manager is still listed running");
		assert.equal(after.model, before.model, "the sub-agent's model is not the Manager's");
		assert.equal(after.login, before.login);
		assert.equal(after.thinking_level, before.thinking_level);
		assert.equal(after.last_answer_at, before.last_answer_at, "the sub-agent's answer is not the Manager's last answer");

		const [call] = await waitForCallRows(machine, 1, String(subAgent.session_id));
		assert.equal(call.kind, "answer", "its call is its own");
	} finally {
		await manager.stop();
		removeMachine(machine);
	}
});

void test("a sub-agent on a Chain role takes the Chain's role, not its sending Manager pane's", async () => {
	const machine = makeMachine();

	try {
		// The sending pane is a Manager's, whose role is em; the sub-agent sits on
		// chain/pm, so its role is pm before its answer and after it.
		const print = runPrintSession(machine, { FACTORY_PM_AGENT: "em-factory-x" }, chainModelFixture, "chain/pm");
		assert.equal(print.status, 0, print.stderr);
		assert.match(print.stdout, /answered/);

		const subAgent = await waitForRow(() => sessionRecords(machine, ["--all"]), (row) => row.kind === "helper", "the Chain sub-agent's own row");
		assert.equal(subAgent.pane, "em-factory-x", "the row still names the pane that sent it");
		assert.equal(subAgent.role, "pm", "the Chain's role, not the pane's em");
		assert.equal(subAgent.login, "claude-bridge");
		assert.equal(subAgent.model, "claude-opus-served");
		assert.equal(subAgent.thinking_level, "high");
	} finally {
		removeMachine(machine);
	}
});

void test("a pi carrying a Manager's name and no Manager process number is recorded as a helper, not the Manager", async () => {
	// An agent a Manager starts without FACTORY_MANAGER_PID -- the variable its launcher sets
	// to its own process number -- still carries the Manager's pane name, but has no Manager
	// number: who.ts counts it a helper, so its row is kind helper under that pane and never
	// the Manager's own row (fac-as77.179.7). A print session, as a Manager's agent runs one;
	// environment() names no Manager number for it.
	const machine = makeMachine();

	try {
		const print = spawnSync(requirePiCommand(), ["-p", "-ne", "-e", extension, "-e", testProvider, "--model", "reply-test/reply", "--no-session", "answer for a Manager"], {
			cwd: machine.dir,
			encoding: "utf8",
			env: environment(machine, { FACTORY_PM_AGENT: "pm-factory" }),
			timeout: 15_000,
		});

		assert.equal(print.status, 0, print.stderr);
		assert.match(print.stdout, /answered/);

		const agent = await waitForRow(() => sessionRecords(machine, ["--all"]), (row) => row.pane === "pm-factory", "the agent's own row");
		assert.equal(agent.kind, "helper", "a name with no Manager number is an agent, not the Manager");
		assert.equal(agent.role, "", "a hand-picked agent's pane is its Manager's, so its role is empty");
	} finally {
		removeMachine(machine);
	}
});

void test("a Manager started by its launcher is still recorded as kind manager", async () => {
	// The launcher is the one start that names the Manager's process number for pi:
	// project-manager/start exports its own number as FACTORY_MANAGER_PID and execs pi in its
	// place, so the pi it becomes is a Manager by who.ts's rule and its recorder writes kind
	// manager. The pretend Mac is factoryHome's, with its stand-in herdr; the Factory folder
	// inside it holds copies of the files start reads, with the recorder and the test
	// provider linked into its Managers' folder as install links them, and a Profile naming
	// the test model directly (fac-as77.179.7).
	const machine = makeMachine();
	const mac = factoryHome();
	const folder = mac.project("launcher-repo");
	const factory = mac.factory;
	const pmAgent = path.join(factory, "pm-agent");

	populateLauncherFactory(root, factory, ["project-manager/record.ts"]);

	fs.mkdirSync(path.join(pmAgent, "extensions"), { recursive: true });
	fs.symlinkSync(path.join(factory, "project-manager", "record.ts"), path.join(pmAgent, "extensions", "record.ts"));
	fs.copyFileSync(testProvider, path.join(pmAgent, "extensions", "reply-test-provider.ts"));
	fs.writeFileSync(path.join(pmAgent, "settings.json"), "{}\n");
	mac.profile(["PM_MODEL=reply-test/reply", "LIBRARY=$HOME/.local/share/factory/archon/workflows", "ARCHON_HOME=$HOME/.local/share/factory/archon"].join("\n") + "\n");

	const pi = startPi(machine, {}, [], "reply-test/reply", [], {
		file: path.join(factory, "project-manager", "start"),
		args: ["--mode", "rpc"],
		cwd: folder,
		env: { ...mac.env, PATH: `${mac.env.PATH ?? ""}:${path.dirname(requirePiCommand())}` },
	});

	try {
		await pi.ready();
		await pi.prompt("plan the next Bead");
		await pi.idle();

		const started = await waitForRow(() => mac.record("SELECT kind, pane, pid FROM sessions").map((row) => ({ kind: String(row.kind ?? ""), pane: String(row.pane ?? ""), pid: String(row.pid ?? "") })), (row) => row.kind === "manager", "the launcher-started Manager's session row");
		assert.equal(started.pane, "pm-launcher-repo");
		assert.equal(String(started.pid), String(pi.pid), "the row names the launcher's own process, which pi kept through the exec");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a killed session stops counting as running, stays listed with ended sessions, and a reused process number is not counted as it", async () => {
	const machine = makeMachine();
	const pi = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory" });
	const sleeper = spawn("sleep", ["60"], { stdio: "ignore" });

	try {
		await pi.ready();
		await pi.prompt("one turn before the kill");
		await pi.idle();

		const before = await waitForRow(() => sessionRecords(machine), (row) => row.kind === "manager", "the Manager's running row");
		assert.equal(before.running, true);

		await pi.kill();

		assert.equal(sessionRecords(machine).some((row) => row.session_id === before.session_id), false, "the killed session is no longer listed running");
		const ended = sessionRecords(machine, ["--all"]).find((row) => row.session_id === before.session_id);
		assert.ok(ended, "the killed session is still listed with ended sessions");
		assert.equal(ended.running, false);

		assert.ok(sleeper.pid, "the stand-in live process has a number");
		writeSessionRow(machine, {
			session_id: "dead-session",
			kind: "manager",
			pane: "pm-ghost",
			project: machine.dir,
			role: "pm",
			login: "reply-test",
			model: "reply",
			thinking_level: "off",
			pid: String(sleeper.pid),
			pid_started: "Thu Jan  1 00:00:00 1970",
			started_at: "2026-01-01T00:00:00.000Z",
			changed_at: "2026-01-01T00:00:00.000Z",
		});

		assert.equal(sessionRecords(machine).some((row) => row.session_id === "dead-session"), false, "a live process with a reused number is not the dead session");
		const reused = sessionRecords(machine, ["--all"]).find((row) => row.session_id === "dead-session");
		assert.ok(reused, "the dead session is still listed with ended sessions");
		assert.equal(reused.running, false);
	} finally {
		sleeper.kill();
		await pi.kill().catch(() => {});
		removeMachine(machine);
	}
});

void test("a later write to a session's row leaves its start time and its time of last answer standing", () => {
	const machine = makeMachine();
	const row = { session_id: "resumed-session", kind: "manager", pid: "424242" };

	try {
		writeSessionRow(machine, { ...row, started_at: "2026-01-01T00:00:00.000Z", last_answer_at: "2026-01-01T01:00:00.000Z" });
		// A resumed session's first write carries a new start moment and no answer yet.
		writeSessionRow(machine, { ...row, started_at: "2026-01-02T00:00:00.000Z" });

		const [stored] = sessionRecords(machine, ["--all"]);
		assert.equal(stored.started_at, "2026-01-01T00:00:00.000Z");
		assert.equal(stored.last_answer_at, "2026-01-01T01:00:00.000Z");
	} finally {
		removeMachine(machine);
	}
});

void test("each answer gets one call row with its separate token counts, failed and stopped answers included, and an unreported count is empty", async () => {
	const machine = makeMachine();
	const fail = path.join(machine.dir, "fail");
	const pi = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory", REPLY_TEST_COST: "0.25", REPLY_TEST_FAIL: fail });

	try {
		await pi.ready();
		await pi.prompt("an answered turn");
		await pi.idle();
		fs.writeFileSync(fail, "");
		await pi.prompt("a failed turn");
		await pi.idle();
		fs.rmSync(fail);
		fs.writeFileSync(machine.hold, "");
		await pi.prompt("a stopped turn");
		await waitForCount(() => readRequests(machine), 3);
		await pi.abort();
		await pi.idle();
		fs.rmSync(machine.hold);

		const three = await waitForCallRows(machine, 3);
		assert.equal(three.filter((row) => row.kind === "answer").length, 3, "one call row per answer, the failed and stopped ones included");

		for (const row of three.slice(0, 3)) {
			assert.equal(row.login, "reply-test");
			assert.equal(row.model, "reply");
			assert.equal(row.thinking_level, "off");
			assert.equal(row.input, 1);
			assert.equal(row.output, 1);
			assert.equal(row.cache_read, 0);
			assert.equal(row.cache_write, 0);
			assert.equal(row.cache_write_1h, null, "a count the provider did not report is empty, not zero");
			assert.equal(row.reasoning, null, "a count the provider did not report is empty, not zero");
			assert.equal(row.total, 2);
			assert.equal(row.cost_usd, 0.25);
			assert.notEqual(row.at, "", "each call row carries its time");
		}

		await pi.setModel("reply-test", "reply-two");
		await pi.prompt("a turn on the second model");
		await pi.idle();

		const four = await waitForCallRows(machine, 4);
		const [second] = four.slice(3);
		assert.equal(second.login, "reply-test");
		assert.equal(second.model, "reply-two");
		assert.notEqual(second.thinking_level, "", "the call row carries the thinking level it ran on");
		assert.equal(second.input, 3);
		assert.equal(second.output, 14);
		assert.equal(second.cache_read, 5);
		assert.equal(second.cache_write, 16);
		assert.equal(second.cache_write_1h, 7);
		assert.equal(second.reasoning, 8);
		assert.equal(second.total, 38);
		assert.equal(second.cost_usd, 0.25);

		const [session] = sessionRecords(machine, ["--all"]).filter((row) => row.kind === "manager");
		assert.equal(session.last_answer_at, second.at, "the session's last answer is this call's time");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

/** Keeps pi's compaction within reach of two short turns: it keeps almost nothing
 * recent, so a manual compaction has older messages to summarise. */
function compactShortSessions(machine: Machine): void {
	fs.mkdirSync(machine.agentDir, { recursive: true });
	fs.writeFileSync(path.join(machine.agentDir, "settings.json"), JSON.stringify({ compaction: { enabled: true, reserveTokens: 100, keepRecentTokens: 1 } }));
}

void test("a compaction, a branch summary and a prompt-cache refresh each get their own call row once, and none moves the time of last answer", async () => {
	const machine = makeMachine();
	compactShortSessions(machine);

	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
		RECORD_TEST_USAGE_KIND: "cache_warm",
		RECORD_TEST_USAGE_PROVIDER: "reply-test",
		RECORD_TEST_USAGE_MODEL: "reply",
		RECORD_TEST_USAGE_JSON: JSON.stringify({ input: 11, output: 12, cacheRead: 13, cacheWrite: 24, cacheWrite1h: 15, reasoning: 9, totalTokens: 60, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 } }),
	}, ["-ne", "-e", extension, "-e", appendUsageFixture, "-e", navigateTreeFixture]);

	const managerRow = (): JsonRecord => sessionRecords(machine, ["--all"]).find((row) => row.kind === "manager") ?? {};

	try {
		await pi.ready();
		await pi.prompt("first turn");
		await pi.idle();

		const refresh = await waitForRow(() => callRecords(machine), (row) => row.kind === "cache-refresh", "the prompt-cache refresh call row");
		assert.equal(refresh.login, "reply-test");
		assert.equal(refresh.model, "reply");
		assert.equal(refresh.thinking_level, "off");
		assert.equal(refresh.input, 11);
		assert.equal(refresh.output, 12);
		assert.equal(refresh.cache_read, 13);
		assert.equal(refresh.cache_write, 24);
		assert.equal(refresh.cache_write_1h, 15);
		assert.equal(refresh.reasoning, 9);
		assert.equal(refresh.total, 60);
		assert.equal(refresh.cost_usd, 0.001);
		const [firstAnswer] = callRecords(machine).filter((row) => row.kind === "answer");
		assert.equal(managerRow().last_answer_at, firstAnswer.at, "the refresh did not move the time of last answer");

		await pi.prompt("second turn");
		await pi.idle();
		await waitForCallRows(machine, 3);
		const lastAnswerAfterTurns = managerRow().last_answer_at;
		assert.notEqual(lastAnswerAfterTurns, "");

		await pi.compact();
		const compaction = await waitForRow(() => callRecords(machine), (row) => row.kind === "compaction", "the compaction summary call row");
		assert.equal(compaction.login, "reply-test", "a call with no login of its own takes the session's");
		assert.equal(compaction.model, "reply");
		assert.equal(compaction.thinking_level, "off");
		// Pi summarises a split turn in two calls and reports their summed usage on the
		// compaction entry, so the row carries that sum: two of the provider's replies.
		assert.equal(compaction.input, 2);
		assert.equal(compaction.output, 2);
		assert.equal(compaction.total, 4);

		await pi.prompt("/record-test-navigate");
		const branch = await waitForRow(() => callRecords(machine), (row) => row.kind === "branch-summary", "the branch summary call row");
		assert.equal(branch.login, "reply-test");
		assert.equal(branch.model, "reply");
		assert.equal(branch.thinking_level, "off");
		assert.equal(branch.input, 1);
		assert.equal(branch.output, 1);
		assert.equal(branch.total, 2);

		const rows = callRecords(machine);

		for (const kind of ["compaction", "branch-summary", "cache-refresh"]) {
			assert.equal(rows.filter((row) => row.kind === kind).length, 1, `exactly one ${kind} call row`);
		}

		assert.equal(rows.filter((row) => row.kind === "answer").length, 2, "neither summary nor refresh is an answer");
		assert.equal(managerRow().last_answer_at, lastAnswerAfterTurns, "none of them moved the time of last answer");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("usage a session passes on from a sub-agent gets no call row under the sending session", async () => {
	const machine = makeMachine();

	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
		RECORD_TEST_USAGE_KIND: "subagent",
		RECORD_TEST_USAGE_PROVIDER: "reply-test",
		RECORD_TEST_USAGE_MODEL: "reply-two",
		RECORD_TEST_USAGE_JSON: JSON.stringify({ input: 91, output: 92, cacheRead: 93, cacheWrite: 94, totalTokens: 370, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.009 } }),
	}, ["-ne", "-e", extension, "-e", appendUsageFixture]);

	try {
		await pi.ready();
		await pi.prompt("first turn");
		await pi.idle();
		await pi.prompt("second turn");
		await pi.idle();

		const rows = await waitForCallRows(machine, 2);
		assert.equal(rows.length, 2, "only the session's own answers are call rows");
		assert.equal(rows.some((row) => row.input === 91), false, "the passed-on sub-agent usage is counted nowhere here");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a store that cannot be written fails no turn", async () => {
	const machine = makeMachine();
	// The store's folder cannot be made: a plain file stands where its directory goes,
	// as a full disk or a read-only home would leave a writer.
	fs.writeFileSync(path.join(machine.home, ".local"), "");
	const pi = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory" });

	try {
		await pi.ready();
		await pi.prompt("a turn with nowhere to write");
		await pi.idle();
		assert.equal(readRequests(machine).length, 1, "the turn ran to its end");
		assert.deepEqual(sessionRecords(machine), [], "the reading command answers an empty list");
		assert.equal(fs.existsSync(machine.db), false, "no store appeared");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("an Epic Manager's session row carries its Epic and its role", async () => {
	const machine = makeMachine();
	const pi = startManagerSession(machine, { FACTORY_PM_AGENT: "em-calc-fac-9", FACTORY_EM_EPIC: "fac-9" });

	try {
		await pi.ready();
		const row = await waitForRow(() => sessionRecords(machine), (candidate) => candidate.kind === "manager", "the Epic Manager's session row");
		assert.equal(row.pane, "em-calc-fac-9");
		assert.equal(row.epic, "fac-9");
		assert.equal(row.role, "em");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("the person's own pi gets no row", async () => {
	const machine = makeMachine();
	const pi = startPi(machine, {}, ["-ne", "-e", extension]);

	try {
		await pi.ready();
		await pi.prompt("something of his own");
		await pi.idle();
	} finally {
		await pi.stop();
	}

	assert.deepEqual(sessionRecords(machine, ["--all"]), []);
	assert.equal(fs.existsSync(machine.db), false, "reading makes no store either");
	removeMachine(machine);
});

void test("a step of a Run has its row, with its Workflow, step and Bead", async () => {
	const machine = makeMachine();
	answerArchon(machine, "factory-build", "em-app-fac-1 · fac-1.2");
	const pi = startRunNodeSession(machine, { WORKFLOW_ID: "run-123", ARCHON_NODE_EXECUTION: JSON.stringify({ path: "work" }) });

	try {
		await pi.ready();
		await pi.prompt("build the Bead");
		await pi.idle();
		const row = await waitForRow(() => sessionRecords(machine), (each) => each.bead !== "", "the Bead of the Run's step");
		assert.deepEqual([row.kind, row.run, row.workflow, row.node, row.bead, row.login, row.model], ["run-step", "run-123", "factory-build", "work", "fac-1.2", "reply-test", "reply"]);
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a Chain session records its role with login and model empty until its answer names the serving seat, and that seat stands over an announcement", async () => {
	const machine = makeMachine();

	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
		RECORD_TEST_SERVING_LOGIN: "codex-a",
		RECORD_TEST_SERVING_MODEL: "gpt-served",
		RECORD_TEST_SERVING_THINKING: "xhigh",
		RECORD_TEST_SERVING_ROLE: "pm",
	}, ["-ne", "-e", chainModelFixture, "-e", extension, "-e", servingAnnouncer], "chain/pm");

	try {
		await pi.ready();
		const before = await waitForRow(() => sessionRecords(machine), () => true, "the Chain session's row");
		assert.equal(before.role, "pm", "the Chain's role is recorded");
		assert.equal(before.login, "", "no seat is guessed before an announcement or an answer");
		assert.equal(before.model, "", "no seat is guessed before an announcement or an answer");
		assert.equal(before.thinking_level, "", "the level the Chain offers the session (off) is never recorded for it");

		// The chained answer names the seat that served it, a real login, so that seat
		// stands for both rows even though the announcement named another one. The seat
		// ran at high — the level the Chain routed the request at, on the answer — not
		// at the off the Chain offered the session, and not at the announced xhigh.
		await pi.prompt("a turn on the Chain");
		await pi.idle();
		const [call] = await waitForCallRows(machine, 1);
		assert.equal(call.login, "claude-bridge", "the answer's own login stands over the announcement");
		assert.equal(call.model, "claude-opus-served");
		assert.equal(call.thinking_level, "high", "the level the answer ran at, not the session's off");

		const [after] = sessionRecords(machine);
		assert.equal(after.login, "claude-bridge", "the session row takes the last answer's seat too");
		assert.equal(after.model, "claude-opus-served");
		assert.equal(after.thinking_level, "high", "the session row keeps the answer's level, not the session's off");
		assert.equal(after.role, "pm", "the Chain's role is recorded");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a Chain session with no announcement takes its login, model and thinking level from its answer, and a thinking-level change on the Chain changes nothing", async () => {
	const machine = makeMachine();

	// The pane is a Manager's (em), so the Chain's pm is the only place role pm can
	// come from before the answer and after it.
	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "em-factory-x",
	}, ["-ne", "-e", chainModelFixture, "-e", extension], "chain/pm");

	try {
		await pi.ready();
		const before = await waitForRow(() => sessionRecords(machine), () => true, "the Chain session's row");
		assert.equal(before.role, "pm", "the Chain's role is recorded");
		assert.equal(before.login, "", "no seat is guessed before an announcement or an answer");
		assert.equal(before.model, "", "no seat is guessed before an announcement or an answer");
		assert.equal(before.thinking_level, "", "the level the Chain offers the session (off) is never recorded for it");

		// No announcement ever comes (pi-chains does not send one yet on this Mac), but
		// the chained answer names the seat that served it and the level it ran at, so
		// the session row takes its login, model and thinking level from that answer
		// instead of staying empty — high, the routed level, never the session's off.
		await pi.prompt("a turn on the Chain");
		await pi.idle();
		const answered = await waitForRow(() => sessionRecords(machine), (row) => row.last_answer_at !== "", "the Chain session row after its answer");
		assert.equal(answered.login, "claude-bridge", "the last answer's login is the session's login");
		assert.equal(answered.model, "claude-opus-served", "the last answer's model is the session's model");
		assert.equal(answered.thinking_level, "high", "the last answer's thinking level is the session's, not the Chain's off");

		const [call] = await waitForCallRows(machine, 1);
		assert.equal(call.login, "claude-bridge");
		assert.equal(call.model, "claude-opus-served");
		assert.equal(call.thinking_level, "high", "the call row carries the level the answer ran at");

		// A thinking-level change on a Chain changes nothing: the Chain sets the level
		// per request — the session's own level is always the off it was offered, and
		// pi clamps a change back to that off — so the seat the last answer named
		// stands whole, login, model and level, with no further answer in between.
		await pi.setThinking("low");
		const changed = await waitForRow(() => sessionRecords(machine), (row) => row.login === "claude-bridge", "the seat after the thinking-level change");
		assert.equal(changed.model, "claude-opus-served", "the thinking-level change keeps the last answer's model");
		assert.equal(changed.thinking_level, "high", "the thinking-level change does not replace the answer's level with the session's");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a Chain answer at the announced seat keeps that seat's thinking level when it lands", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	// The announcement names the very seat the Chain routes to, at the very level it
	// routes at, and the routed request is held, so the announced seat stands in the
	// record while the answer is still in flight.
	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
		RECORD_TEST_SERVING_LOGIN: "claude-bridge",
		RECORD_TEST_SERVING_MODEL: "claude-opus-served",
		RECORD_TEST_SERVING_THINKING: "high",
		RECORD_TEST_SERVING_ROLE: "pm",
	}, ["-ne", "-e", chainModelFixture, "-e", extension, "-e", servingAnnouncer], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("a turn on the Chain");

		const announced = await waitForRow(() => sessionRecords(machine), (row) => row.login === "claude-bridge", "the announced session row");
		assert.equal(announced.model, "claude-opus-served");
		assert.equal(announced.thinking_level, "high", "the announced level stands while the answer is held");
		assert.equal(announced.last_answer_at, "", "the held answer has not ended");

		assert.equal(announced.role, "pm", "the announced role stands while the answer is held");

		// The answer ends at the same seat and level the announcement named: neither
		// row may fall back to the session's off when it lands.
		fs.rmSync(machine.hold);
		await pi.idle();

		const [call] = await waitForCallRows(machine, 1);
		assert.equal(call.login, "claude-bridge");
		assert.equal(call.model, "claude-opus-served");
		assert.equal(call.thinking_level, "high", "the answer ran at high, not at the session's off");

		const [after] = sessionRecords(machine);
		assert.equal(after.login, "claude-bridge", "the session row keeps the seat when the answer lands");
		assert.equal(after.model, "claude-opus-served");
		assert.equal(after.thinking_level, "high", "the session row does not fall to off when the answer lands");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("reloading a Chain session keeps the login, model and thinking level its last answer named, without a new call row", async () => {
	const machine = makeMachine();

	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
	}, ["-ne", "-e", chainModelFixture, "-e", extension, "-e", reloadFixture], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("a turn on the Chain");
		await pi.idle();

		const answered = await waitForRow(() => sessionRecords(machine), (row) => row.login === "claude-bridge", "the seat the last answer named");
		assert.equal(answered.model, "claude-opus-served");
		assert.equal(answered.thinking_level, "high");
		assert.equal(callRecords(machine).length, 1, "the one answer is the one call row before the reload");

		// Reloading tears the extensions down and loads them again in the same
		// session, so the recorder starts with no seat in memory: the row it writes
		// at the new start must still name the seat its last answer ran on, seeded
		// from the branch, at that answer's level. The reload's own write (its
		// changed_at moving) proves the new start landed before the row is read.
		await pi.prompt("/record-test-reload");
		await pi.idle();
		const reloaded = await waitForRow(() => sessionRecords(machine), (row) => row.changed_at !== answered.changed_at, "the reloaded session row");
		assert.equal(reloaded.login, "claude-bridge", "the reload keeps the last answer's login");
		assert.equal(reloaded.model, "claude-opus-served", "the reload keeps the last answer's model");
		assert.equal(reloaded.thinking_level, "high", "the reload keeps the last answer's thinking level");
		assert.equal(reloaded.started_at, answered.started_at, "seeding leaves the start time as it was");
		assert.equal(reloaded.last_answer_at, answered.last_answer_at, "seeding leaves the time of last answer as it was");
		assert.equal(callRecords(machine).length, 1, "seeding writes no call row");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a compaction and a branch summary on a Chain take the seat and thinking level the last answer named", async () => {
	const machine = makeMachine();
	compactShortSessions(machine);

	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
	}, ["-ne", "-e", chainModelFixture, "-e", extension, "-e", navigateTreeFixture], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("first turn on the Chain");
		await pi.idle();
		await pi.prompt("second turn on the Chain");
		await pi.idle();
		await waitForCallRows(machine, 2);
		const lastAnswerAt = sessionRecords(machine)[0]?.last_answer_at;
		assert.notEqual(lastAnswerAt, "");

		// Neither summary entry names a provider or model of its own, so each takes
		// the session's seat: the one the last answer named, at the level that answer
		// ran at — never the off the Chain offered the session.
		await pi.compact();
		const compaction = await waitForRow(() => callRecords(machine), (row) => row.kind === "compaction", "the compaction summary call row");
		assert.equal(compaction.login, "claude-bridge", "the compaction takes the last answer's login");
		assert.equal(compaction.model, "claude-opus-served");
		assert.equal(compaction.thinking_level, "high", "the compaction takes the level its seat ran at, not the session's off");

		await pi.prompt("/record-test-navigate");
		const branch = await waitForRow(() => callRecords(machine), (row) => row.kind === "branch-summary", "the branch summary call row");
		assert.equal(branch.login, "claude-bridge", "the branch summary takes the last answer's login");
		assert.equal(branch.model, "claude-opus-served");
		assert.equal(branch.thinking_level, "high", "the branch summary takes the level its seat ran at, not the session's off");

		assert.equal(sessionRecords(machine)[0]?.last_answer_at, lastAnswerAt, "neither summary moved the time of last answer");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("changing the model on a Chain clears the seat its last answer named", async () => {
	const machine = makeMachine();

	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
	}, ["-ne", "-e", chainModelFixture, "-e", extension], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("a turn on the Chain");
		await pi.idle();
		const answered = await waitForRow(() => sessionRecords(machine), (row) => row.login === "claude-bridge", "the seat the last answer named");
		assert.equal(answered.model, "claude-opus-served");

		// The session leaves the Chain for a hand-picked model: the old seat is no
		// longer this session's, so the new model's own login and model stand at once.
		await pi.setModel("reply-test", "reply");
		const changed = await waitForRow(() => sessionRecords(machine), (row) => row.model === "reply", "the changed model");
		assert.equal(changed.login, "reply-test", "the model change clears the last answer's seat");
		assert.equal(changed.model, "reply");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("an answer ending after a model change does not put the old model back in a hand-picked session row", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	const pi = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, ["-ne", "-e", extension], "reply-test/reply-two");

	try {
		await pi.ready();
		await pi.setThinking("high");
		await pi.prompt("a held turn");
		await waitForRow(() => readRequests(machine), () => true, "the provider to receive the request");

		// The session moves to another hand-picked model while the answer is held:
		// its own current model is the record's at once.
		await pi.setModel("reply-test", "reply");
		const changed = await waitForRow(() => sessionRecords(machine), (row) => row.model === "reply", "the changed model");
		assert.equal(changed.login, "reply-test");

		fs.rmSync(machine.hold);
		await pi.idle();

		// The held answer ends on reply-two, but the session is on reply now, so the
		// answer does not restore reply-two in the session row. Its own call row keeps
		// the model and level it ran on, and its began role.
		const [after] = sessionRecords(machine);
		assert.equal(after.login, "reply-test");
		assert.equal(after.model, "reply", "the held answer does not put the old model back");
		const [call] = await waitForCallRows(machine, 1);
		assert.equal(call.login, "reply-test");
		assert.equal(call.model, "reply-two", "the answer's own call row keeps the model it ran on");
		assert.equal(call.thinking_level, "high", "the answer's own call row keeps the level it began at");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("an answer ending after a thinking-level change does not put the old level back in a hand-picked session row", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	const pi = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, ["-ne", "-e", extension], "reply-test/reply-two");

	try {
		await pi.ready();
		await pi.setThinking("high");
		await pi.prompt("a held turn");
		await waitForRow(() => readRequests(machine), () => true, "the provider to receive the request");

		await pi.setThinking("low");
		const changed = await waitForRow(() => sessionRecords(machine), (row) => row.thinking_level === "low", "the changed thinking level");
		assert.equal(changed.model, "reply-two");

		fs.rmSync(machine.hold);
		await pi.idle();

		const [after] = sessionRecords(machine);
		assert.equal(after.thinking_level, "low", "the held answer does not put the old level back");
		assert.equal(after.model, "reply-two");
		const [call] = await waitForCallRows(machine, 1);
		assert.equal(call.thinking_level, "high", "the answer's own call row keeps the level it began at");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("leaving a Chain mid-answer keeps the new model in the session row and the serving seat on the call row", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	const pi = startPi(machine, { FACTORY_PM_AGENT: "em-factory-x" }, ["-ne", "-e", chainModelFixture, "-e", extension], "chain/pm");

	try {
		await pi.ready();
		const before = await waitForRow(() => sessionRecords(machine), () => true, "the Chain session row");
		assert.equal(before.role, "pm", "the Chain's role before the answer, not the pane's em");
		assert.equal(before.login, "");

		await pi.prompt("a held turn");
		await waitForRow(() => readRequests(machine), () => true, "the routed request");
		await pi.setModel("reply-test", "reply");
		const changed = await waitForRow(() => sessionRecords(machine), (row) => row.model === "reply", "the hand-picked model");
		assert.equal(changed.login, "reply-test");
		assert.equal(changed.role, "em", "a hand-picked Manager takes its pane's role");

		fs.rmSync(machine.hold);
		await pi.idle();

		const [after] = sessionRecords(machine);
		assert.equal(after.login, "reply-test", "the held answer does not put the Chain seat back");
		assert.equal(after.model, "reply");
		assert.equal(after.role, "em");
		const [call] = await waitForCallRows(machine, 1);
		assert.equal(call.login, "claude-bridge", "the answer's own call row keeps the seat it ran on");
		assert.equal(call.model, "claude-opus-served");
		assert.equal(call.thinking_level, "high");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("moving to another Chain role mid-answer leaves the new role's seat empty when the held answer ends", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	const pi = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, ["-ne", "-e", chainModelFixture, "-e", extension], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("a held turn");
		await waitForRow(() => readRequests(machine), () => true, "the routed request");
		await pi.setModel("chain", "work");
		const changed = await waitForRow(() => sessionRecords(machine), (row) => row.role === "work", "the new Chain role");
		assert.equal(changed.login, "", "the model change clears the remembered seat");
		assert.equal(changed.model, "");

		fs.rmSync(machine.hold);
		await pi.idle();

		// The held answer began on pm, before the change to work, so it does not set
		// work's seat. Its own call row still names the seat and role it ran on.
		const [after] = sessionRecords(machine);
		assert.equal(after.role, "work");
		assert.equal(after.login, "", "an answer that began before the model change sets no seat");
		assert.equal(after.model, "");
		assert.equal(after.thinking_level, "");
		const [call] = await waitForCallRows(machine, 1);
		assert.equal(call.login, "claude-bridge");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("reloading after a late Chain answer does not seed the seat the answer began before the model change", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	const pi = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, ["-ne", "-e", chainModelFixture, "-e", extension, "-e", reloadFixture], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("a held turn");
		await waitForRow(() => readRequests(machine), () => true, "the routed request");
		await pi.setModel("chain", "work");
		await waitForRow(() => sessionRecords(machine), (row) => row.role === "work", "the new Chain role");

		fs.rmSync(machine.hold);
		await pi.idle();
		const before = await waitForRow(() => sessionRecords(machine), (row) => row.last_answer_at !== "", "the session row after the held answer");
		assert.equal(before.login, "", "the held answer set no seat for work");
		assert.equal(callRecords(machine).length, 1);

		// The late answer's entry stands after the model change on the branch, but it
		// began before it, so a reload seeds nothing from it.
		await pi.prompt("/record-test-reload");
		await pi.idle();
		const reloaded = await waitForRow(() => sessionRecords(machine), (row) => row.changed_at !== before.changed_at, "the reloaded session row");
		assert.equal(reloaded.role, "work");
		assert.equal(reloaded.login, "", "the reload seeds no seat from an answer that began before the change");
		assert.equal(reloaded.model, "");
		assert.equal(reloaded.thinking_level, "");
		assert.equal(callRecords(machine).length, 1, "seeding writes no call row");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("resuming a hand-picked session onto a Chain seeds no seat from its last answer", async () => {
	const machine = makeMachine();
	const extensions = ["-ne", "-e", chainModelFixture, "-e", extension];

	const first = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, extensions, "reply-test/reply-two");
	let resumed: Session | undefined;

	try {
		await first.ready();
		await first.setThinking("high");
		await first.prompt("a turn on the hand-picked model");
		await first.idle();
		const answered = await waitForRow(() => sessionRecords(machine), (row) => row.pid === first.pid, "the hand-picked session row");
		assert.equal(answered.login, "reply-test");
		assert.equal(answered.model, "reply-two");
		assert.equal(answered.thinking_level, "high");
		await first.stop();

		// Resuming with another model fires no model change at the start, so the
		// branch's last model change still names reply-two: the resumed Chain
		// session knows no seat until an announcement or an answer on it names one.
		resumed = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, extensions, "chain/pm", ["--continue"]);
		await resumed.ready();
		const row = await waitForRow(() => sessionRecords(machine), (candidate) => candidate.pid === resumed!.pid, "the resumed session row");
		assert.equal(row.session_id, answered.session_id, "the resumed process is the same session");
		assert.equal(row.role, "pm");
		assert.equal(row.login, "", "the previous model's login is not seeded onto the Chain");
		assert.equal(row.model, "");
		assert.equal(row.thinking_level, "");
		assert.equal(callRecords(machine).length, 1, "seeding writes no call row");
	} finally {
		if (resumed) {await resumed.stop();}

		await first.stop();
		removeMachine(machine);
	}
});

void test("resuming a session from one Chain role onto another seeds no seat from its last answer", async () => {
	const machine = makeMachine();
	const extensions = ["-ne", "-e", chainModelFixture, "-e", extension];

	const first = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, extensions, "chain/work");
	let resumed: Session | undefined;

	try {
		await first.ready();
		await first.prompt("a turn on the work Chain");
		await first.idle();
		const answered = await waitForRow(() => sessionRecords(machine), (row) => row.pid === first.pid, "the work session row");
		assert.equal(answered.role, "work");
		assert.equal(answered.login, "claude-bridge");
		assert.equal(answered.model, "claude-opus-served");
		assert.equal(answered.thinking_level, "high");
		await first.stop();

		// The branch's last model change names chain/work, not the pm role this
		// process resumed on, so no seat is seeded for pm.
		resumed = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, extensions, "chain/pm", ["--continue"]);
		await resumed.ready();
		const row = await waitForRow(() => sessionRecords(machine), (candidate) => candidate.pid === resumed!.pid, "the resumed session row");
		assert.equal(row.session_id, answered.session_id, "the resumed process is the same session");
		assert.equal(row.role, "pm");
		assert.equal(row.login, "", "the work seat is not seeded onto pm");
		assert.equal(row.model, "");
		assert.equal(row.thinking_level, "");
		assert.equal(callRecords(machine).length, 1, "seeding writes no call row");
	} finally {
		if (resumed) {await resumed.stop();}

		await first.stop();
		removeMachine(machine);
	}
});

void test("resuming a session onto the same Chain role keeps the seat its last answer named", async () => {
	const machine = makeMachine();
	const extensions = ["-ne", "-e", chainModelFixture, "-e", extension];

	const first = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, extensions, "chain/pm");
	let resumed: Session | undefined;

	try {
		await first.ready();
		await first.prompt("a turn on the pm Chain");
		await first.idle();
		const answered = await waitForRow(() => sessionRecords(machine), (row) => row.pid === first.pid, "the pm session row");
		assert.equal(answered.role, "pm");
		assert.equal(answered.login, "claude-bridge");
		assert.equal(answered.model, "claude-opus-served");
		assert.equal(answered.thinking_level, "high");
		await first.stop();

		// The branch's last model change names chain/pm, the role resumed on, so
		// the seat the last answer named is seeded again before any new answer.
		resumed = startPi(machine, { FACTORY_PM_AGENT: "pm-factory" }, extensions, "chain/pm", ["--continue"]);
		await resumed.ready();
		const row = await waitForRow(() => sessionRecords(machine), (candidate) => candidate.pid === resumed!.pid, "the resumed session row");
		assert.equal(row.session_id, answered.session_id, "the resumed process is the same session");
		assert.equal(row.role, "pm");
		assert.equal(row.login, "claude-bridge", "the same-Chain resume keeps the last answer's login");
		assert.equal(row.model, "claude-opus-served");
		assert.equal(row.thinking_level, "high");
		assert.equal(callRecords(machine).length, 1, "seeding writes no call row");
	} finally {
		if (resumed) {await resumed.stop();}

		await first.stop();
		removeMachine(machine);
	}
});

void test("a serving announcement to a hand-picked session is ignored", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
		RECORD_TEST_SERVING_LOGIN: "codex-a",
		RECORD_TEST_SERVING_MODEL: "gpt-served",
		RECORD_TEST_SERVING_THINKING: "xhigh",
		RECORD_TEST_SERVING_ROLE: "work",
	}, ["-ne", "-e", extension, "-e", servingAnnouncer]);

	try {
		await pi.ready();
		await pi.prompt("a held turn");
		await waitForRow(() => readRequests(machine), () => true, "the provider to receive the request");

		const [row] = sessionRecords(machine);
		assert.equal(row.login, "reply-test", "a hand-picked session reads its own model, never an announcement");
		assert.equal(row.model, "reply");
		assert.equal(row.thinking_level, "off");
		assert.equal(row.role, "pm");

		fs.rmSync(machine.hold);
		await pi.idle();
		const [after] = sessionRecords(machine);
		assert.equal(after.login, "reply-test");
		assert.equal(after.model, "reply");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a serving announcement naming another Chain role is ignored", async () => {
	const machine = makeMachine();
	fs.writeFileSync(machine.hold, "");

	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
		RECORD_TEST_SERVING_LOGIN: "codex-a",
		RECORD_TEST_SERVING_MODEL: "gpt-served",
		RECORD_TEST_SERVING_THINKING: "xhigh",
		RECORD_TEST_SERVING_ROLE: "work",
	}, ["-ne", "-e", chainModelFixture, "-e", extension, "-e", servingAnnouncer], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("a held turn");
		await waitForRow(() => readRequests(machine), () => true, "the routed request");

		const [row] = sessionRecords(machine);
		assert.equal(row.role, "pm", "the session is on pm, so a work announcement is not its seat");
		assert.equal(row.login, "");
		assert.equal(row.model, "");
		assert.equal(row.thinking_level, "");

		fs.rmSync(machine.hold);
		await pi.idle();
		const [after] = sessionRecords(machine);
		assert.equal(after.login, "claude-bridge", "the answer sets the seat the ignored announcement could not");
		assert.equal(after.role, "pm");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a running session stays listed when the reader's time zone differs from the writer's", async () => {
	const machine = makeMachine();
	// The writer runs in Tokyo time; the reader below runs in UTC. The moment a
	// process started is compared as `ps` words it, so both sides must word it the
	// same way whatever time zone or locale each of them inherited, or a live
	// session vanishes from the list the moment a Mac changes time zone.
	const pi = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory", TZ: "Asia/Tokyo" });

	try {
		await pi.ready();
		const before = await waitForRow(() => sessionRecords(machine), (row) => row.kind === "manager", "the Manager's running row");
		assert.equal(before.running, true);

		const utc = sessionRecords(machine, [], { TZ: "UTC", LC_ALL: "C" }).find((row) => row.session_id === before.session_id);
		assert.ok(utc, "the live session is still listed for a UTC reader");
		assert.equal(utc.running, true);

		const newYork = sessionRecords(machine, [], { TZ: "America/New_York" }).find((row) => row.session_id === before.session_id);
		assert.ok(newYork, "the live session is still listed for a New York reader");
		assert.equal(newYork.running, true);
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a prompt-cache refresh that names its own login and model keeps them over the announced seat", async () => {
	const machine = makeMachine();

	const pi = startPi(machine, {
		FACTORY_PM_AGENT: "pm-factory",
		RECORD_TEST_SERVING_LOGIN: "codex-a",
		RECORD_TEST_SERVING_MODEL: "gpt-served",
		RECORD_TEST_SERVING_THINKING: "xhigh",
		RECORD_TEST_SERVING_ROLE: "pm",
		RECORD_TEST_USAGE_KIND: "cache_warm",
		RECORD_TEST_USAGE_PROVIDER: "warm-login",
		RECORD_TEST_USAGE_MODEL: "warm-model",
		RECORD_TEST_USAGE_JSON: JSON.stringify({ input: 21, output: 22, cacheRead: 23, cacheWrite: 24, totalTokens: 90, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.002 } }),
	}, ["-ne", "-e", chainModelFixture, "-e", extension, "-e", servingAnnouncer, "-e", appendUsageFixture], "chain/pm");

	try {
		await pi.ready();
		await pi.prompt("first turn");
		await pi.idle();

		// The refresh entry names its own login and model, so those stand: only a call
		// that names none of its own takes the session's (here, the announced) seat.
		// Its level is the announced seat's xhigh only for that seat: the refresh ran
		// on a login and model of its own, whose level nothing reports, so its level
		// stays empty rather than borrowing a level that belongs to another seat.
		const refresh = await waitForRow(() => callRecords(machine), (row) => row.kind === "cache-refresh", "the prompt-cache refresh call row");
		assert.equal(refresh.login, "warm-login", "the refresh keeps the login its entry named");
		assert.equal(refresh.model, "warm-model", "the refresh keeps the model its entry named");
		assert.equal(refresh.thinking_level, "", "no level is known for the refresh's own seat, so none is recorded");
		assert.equal(refresh.input, 21);
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("sessions narrowed to Run ids returns every step of those Runs and nothing else", () => {
	const machine = makeMachine();
	const base = { kind: "run-step", project: machine.dir, login: "codex-a", model: "gpt-test", thinking_level: "high", pid: "424242", pid_started: "Thu Jan  1 00:00:00 1970", started_at: "2026-01-01T00:00:00.000Z", changed_at: "2026-01-01T00:00:00.000Z" };

	try {
		writeSessionRow(machine, { ...base, session_id: "step-1", run: "run-1", node: "work", ended_at: "2026-01-01T01:00:00.000Z" });
		writeSessionRow(machine, { ...base, session_id: "step-2", run: "run-1", node: "work" });
		writeSessionRow(machine, { ...base, session_id: "step-3", run: "run-2", node: "checks" });
		writeSessionRow(machine, { ...base, session_id: "manager-1", kind: "manager", pane: "pm-factory", role: "pm" });

		const asked = sessionRecords(machine, ["--run", "run-1", "--run", "run-3"]).map((row) => row.session_id);
		assert.deepEqual(asked.sort((a, b) => String(a).localeCompare(String(b))), ["step-1", "step-2"], "every step of the named Run, running and ended, and nothing else");
		assert.deepEqual(sessionRecords(machine, ["--run", "run-unknown"]), [], "a Run the store does not hold answers an empty list");
	} finally {
		removeMachine(machine);
	}
});

void test("costs by project counts a main checkout, an Epic worktree and a Run worktree under one project, also when the folders are gone, and sums as by model", () => {
	// The rows are planted exactly as the recorder writes them today: a session row
	// whose project field is the folder the session ran in, and one call row for it.
	// The Epic and Run folders that stand are linked worktrees of the project, as
	// em and Archon make them; the gone ones never stand at all. Archon names a Run's
	// workspace after the GitHub repo, which need not be the project's checkout name
	// (here `skills` under `agent-skills`, as on this Mac), and keeps a `source` link
	// in that workspace to the main checkout.
	const machine = makeMachine();
	const skills = path.join(machine.dir, "skills");
	fs.mkdirSync(skills, { recursive: true });

	const git = (...args: Array<string>): void => {
		const done = spawnSync("git", args, { encoding: "utf8", env: environment(machine, { GIT_CONFIG_GLOBAL: "/dev/null" }) });
		assert.equal(done.status, 0, done.stderr);
	};

	git("-C", skills, "init", "-q", "-b", "main");
	git("-C", skills, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first");

	const factoryFolder = path.join(machine.home, ".local", "share", "factory");
	const workspace = path.join(factoryFolder, "archon", "workspaces", "someowner", "agent-skills");
	const epicStanding = path.join(factoryFolder, "epics", "skills", "skills-1");
	const runStanding = path.join(workspace, "worktrees", "archon", "task-run-1");

	for (const folder of [epicStanding, runStanding]) {fs.mkdirSync(path.dirname(folder), { recursive: true });}

	git("-C", skills, "worktree", "add", "-q", "--detach", epicStanding);
	git("-C", skills, "worktree", "add", "-q", "--detach", runStanding);
	fs.symlinkSync(skills, path.join(workspace, "source"));

	const planted = [
		{ session_id: "in-main", folder: skills, kind: "manager", pane: "pm-skills", role: "pm", cost: "0.5", model: "model-a" },
		{ session_id: "in-epic", folder: epicStanding, kind: "manager", pane: "em-skills-skills-1", role: "em", cost: "1", model: "model-a" },
		{ session_id: "in-gone-epic", folder: path.join(factoryFolder, "epics", "skills", "skills-9"), kind: "manager", pane: "em-skills-skills-9", role: "em", cost: "1.5", model: "model-a" },
		{ session_id: "in-run", folder: runStanding, kind: "run-step", pane: "", role: "work", cost: "2", model: "model-b" },
		{ session_id: "in-gone-run", folder: path.join(workspace, "worktrees", "archon", "task-run-2"), kind: "run-step", pane: "", role: "work", cost: "2.5", model: "model-b" },
		{ session_id: "in-other", folder: path.join(factoryFolder, "archon", "workspaces", "someowner", "otherrepo", "worktrees", "archon", "task-other"), kind: "run-step", pane: "", role: "work", cost: "0.5", model: "model-b" },
	];

	const at = new Date().toISOString();
	const base = { login: "codex-a", thinking_level: "high", pid: "424242", pid_started: "Thu Jan  1 00:00:00 1970", started_at: at, changed_at: at, last_answer_at: at };

	try {
		for (const row of planted) {
			writeSessionRow(machine, { ...base, session_id: row.session_id, kind: row.kind, pane: row.pane, project: row.folder, role: row.role, model: row.model });
			writeCallRow(machine, { session_id: row.session_id, kind: "answer", at, entry_id: `entry-${row.session_id}`, login: "codex-a", model: row.model, thinking_level: "high", input: "10", output: "2", total: "12", cost_usd: row.cost });
		}

		const byProject = costRows(machine, ["project"]);
		assert.deepEqual(byProject.map(({ project, calls, dollars, input }) => ({ project, calls, dollars, input })), [
			{ project: "skills", calls: 5, dollars: 7.5, input: 50 },
			{ project: "otherrepo", calls: 1, dollars: 0.5, input: 10 },
		], "one row for the project, however many folders its sessions ran in, and the workspace name where no source link stands");

		const byModel = costRows(machine, ["model"]);
		const sum = (rows: Array<JsonRecord>, field: string): number => rows.reduce((total, row) => total + Number(row[field] ?? 0), 0);

		assert.equal(sum(byProject, "calls"), sum(byModel, "calls"), "by project counts every call by model counts");
		assert.equal(sum(byProject, "dollars"), sum(byModel, "dollars"), "by project sums to the same dollars as by model");
		assert.equal(sum(byModel, "calls"), 6);
		assert.equal(sum(byModel, "dollars"), 8);
	} finally {
		removeMachine(machine);
	}
});

void test("one model answer starts bin/record once and leaves its call row and its session row", async () => {
	// Every Python program a session starts imports sitecustomize from PYTHONPATH
	// first, so that module noting each import counts the starts this answer makes
	// of bin/record, while the agent waits. The count is read before any other
	// Python program is started to look at the rows it left.
	const machine = makeMachine();
	const counted = path.join(machine.dir, "python-starts");
	fs.mkdirSync(counted, { recursive: true });
	const starts = path.join(counted, "starts.log");
	fs.writeFileSync(path.join(counted, "sitecustomize.py"), `with open(${JSON.stringify(starts)}, 'a') as handle:\n    handle.write('python\\n')\n`);
	fs.writeFileSync(starts, "");

	const pi = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory", PYTHONPATH: counted });

	try {
		await pi.ready();
		const before = await waitForRow(() => sessionRecords(machine), (row) => row.kind === "manager", "the Manager's session row at its start");
		assert.equal(before.last_answer_at, "", "no answer has ended yet");

		fs.writeFileSync(starts, "");
		await pi.prompt("one turn");
		await pi.idle();

		const started = fs.readFileSync(starts, "utf8").split("\n").filter(Boolean);
		assert.deepEqual(started, ["python"], "one Python start for the answer's call row and its session row together");

		const [call] = await waitForCallRows(machine, 1);
		assert.equal(call.kind, "answer");
		assert.equal(call.login, "reply-test");
		assert.equal(call.model, "reply");
		assert.equal(call.input, 1);

		const [session] = sessionRecords(machine, ["--all"]).filter((row) => row.session_id === before.session_id);
		assert.equal(session.last_answer_at, call.at, "the session row the same start left names this answer as its last");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("when an answer's session row cannot be written, its call row is not there either", async () => {
	// A trigger that refuses every session row is the store saying the session row
	// cannot be written: the answer still ends (a failed record write breaks no
	// turn), but its call row must not stand without the session row beside it.
	const machine = makeMachine();
	const pi = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory" });

	try {
		await pi.ready();
		const before = await waitForRow(() => sessionRecords(machine, ["--all"]), (row) => row.kind === "manager", "the Manager's session row at its start");
		assert.equal(before.last_answer_at, "");

		const store = new DatabaseSync(machine.db);
		store.exec("CREATE TRIGGER \"no-session-row\" BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'no session row'); END");
		store.close();

		await pi.prompt("one turn");
		await pi.idle();

		assert.deepEqual(callRecords(machine), [], "no call row without its session row");

		const [session] = sessionRecords(machine, ["--all"]).filter((row) => row.session_id === before.session_id);
		assert.equal(session.last_answer_at, "", "the session row indeed could not be written");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

/** A stand-in `factory` first on PATH, so a session's end-of-turn check is read from the
 * calls it makes and never reaches the real command: the folder holding it also keeps
 * every folder holding a real `factory` off the child's PATH except the stand-in, pi
 * itself still found on what is left. Returns the child's PATH and log file. */
function stubFactory(machine: Machine) {
	const dir = path.join(machine.dir, "factory-path");
	fs.mkdirSync(dir, { recursive: true });
	const log = path.join(machine.dir, "factory-stub.log");
	fs.writeFileSync(path.join(dir, "factory"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$FACTORY_STUB_LOG"\n`, { mode: 0o755 });
	const inherited = (process.env.PATH ?? "").split(":").filter((entry) => !fs.existsSync(path.join(entry, "factory")));

	return { childPath: [dir, machine.standin, ...inherited].join(":"), log };
}

/** The calls the stand-in `factory` recorded, waiting until `count` stand there: the
 * check runs as the turn settles, so its call can land a moment after the turn ends. */
async function waitForFactoryCalls(log: string, count: number): Promise<Array<string>> {
	const start = Date.now();

	for (;;) {
		const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : [];

		if (calls.length >= count) {return calls;}

		if (Date.now() - start > 15_000) {throw new Error(`the stand-in factory holds ${calls.length} calls, not ${count}`);}

		await new Promise((resolve) => {setTimeout(resolve, 50);});
	}
}

void test("a Project Manager session ends its turn with the out-of-work check for its project", async () => {
	// The check at the end of each Project Manager turn: when the session settles, the
	// out-of-work extension runs `factory out-of-work --project <its folder>` once, so
	// a project that ran out of work says so then, and its place goes to the next one
	// (fac-as77.31.6).
	const machine = makeMachine();
	const stub = stubFactory(machine);

	const pi = startManagerSession(
		machine,
		{ FACTORY_PM_AGENT: "pm-calc", FACTORY_STUB_LOG: stub.log, PATH: stub.childPath },
		outOfWorkExtension,
	);

	try {
		await pi.ready();
		await pi.prompt("plan the next Bead");
		await pi.idle();

		const calls = await waitForFactoryCalls(stub.log, 1);
		assert.deepEqual(calls, [`out-of-work --project ${machine.dir}`], "one check, for the folder the session runs in, at the turn's end");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("an Epic Manager session ends its turn with no out-of-work check", async () => {
	// The event is the Project Manager's: an Epic Manager sees only its own Epic, so
	// its turns never run the project's check (fac-as77.31.6).
	const machine = makeMachine();
	const stub = stubFactory(machine);

	const pi = startManagerSession(
		machine,
		{ FACTORY_PM_AGENT: "em-calc-fac-9", FACTORY_STUB_LOG: stub.log, PATH: stub.childPath },
		outOfWorkExtension,
	);

	try {
		await pi.ready();
		await pi.prompt("build the next Bead");
		await pi.idle();
		// The check, were it sent, would land as the turn settles; give it its moment.
		await new Promise((resolve) => {setTimeout(resolve, 500);});

		assert.equal(fs.existsSync(stub.log), false, "no factory call was made");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});
