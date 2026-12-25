/**
 * The session activity store (fac-0r6.5). Two tables with their own columns: a Project
 * Manager's session appends a row for every turn, and a Run's AI node appends a row with
 * its Workflow, Bead, model, outcome and cost. `factory sessions` reads both in time order
 * and creates nothing.
 *
 * The seam is the two sessions themselves, driven the way the Factory drives them: pi in
 * RPC mode with project-manager/activity.ts, a test provider at the model edge, and the
 * real bin/activity on PATH. A Project Manager's session is told so with FACTORY_PM_AGENT;
 * a Run node with WORKFLOW_ID, ARCHON_NODE_EXECUTION and a stand-in archon that answers
 * `workflow get` with the Run's Workflow and message. The timeline is read through
 * `factory sessions`, so no test reads a row except to prove that reading changes no byte
 * of the store.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = path.resolve(import.meta.dirname, "..");
const extension = path.join(root, "project-manager", "activity.ts");
const outOfWorkExtension = path.join(root, "project-manager", "out-of-work.ts");
const testProvider = path.join(root, "tests", "fixtures", "reply-test-provider.ts");
const factory = path.join(root, "bin", "factory");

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
	const dir = fs.realpathSync(scratchDir("factory-activity-"));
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
		db: path.join(home, ".local", "share", "factory", "activity.db"),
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
 * repo's own bin first for the real activity command, then the stand-ins. */
function environment(machine: Machine, extra: Record<string, string>): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };

	// The check itself can run inside a Run or a Project Manager; the sessions it starts
	// are a plain Mac's, so the Factory variables the harness inherited are removed first.
	// No inherited HERDR_ variable reaches bin/factory either: a Run inherits its Project
	// Manager's pane id, and factory new calls herdr itself (fac-v8yg).
	for (const key of ["WORKFLOW_ID", "ARCHON_NODE_EXECUTION", "FACTORY_PM_AGENT", "ARTIFACTS_DIR"]) {delete env[key];}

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
 * provider. No skills, prompt templates, context files or MCP load. */
function startPi(machine: Machine, extra: Record<string, string>, extensionFlags: Array<string>): Session {
	const flags = ["--mode", "rpc", "-ns", "-np", "-nc", "--no-mcp", ...extensionFlags, "-e", testProvider, "--model", "reply-test/reply"];

	const child: ChildProcess = spawn(requirePiCommand(), flags, {
		cwd: machine.dir,
		stdio: ["pipe", "pipe", "pipe"],
		env: environment(machine, extra),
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
		ready: async () => {
			await request({ type: "get_state" });
		},
		prompt: async (message) => {
			await request({ type: "prompt", message });
		},
		abort: async () => {
			await request({ type: "abort" });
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

/** A Run node's session: install puts the recorder in the agent folder's extensions/ as a
 * real file, and pi loads it from there. */
function startRunNodeSession(machine: Machine, extra: Record<string, string>): Session {
	fs.mkdirSync(path.join(machine.agentDir, "extensions"), { recursive: true });
	fs.copyFileSync(extension, path.join(machine.agentDir, "extensions", "activity.ts"));

	return startPi(machine, extra, []);
}

/** `factory sessions` on the temporary Mac: the one read interface the timeline has. */
function sessions(machine: Machine, args: Array<string> = []): { status: number | null; stdout: string; stderr: string } {
	return spawnSync(factory, ["sessions", ...args], {
		encoding: "utf8",
		env: environment(machine, {}),
		timeout: 15_000,
	});
}

const readSessions = (machine: Machine, args: Array<string> = []): Array<JsonRecord> => {
	const result = sessions(machine, ["--json", ...args]);
	assert.equal(result.status, 0, result.stderr);

	const parsed: unknown = JSON.parse(result.stdout || "[]");

	if (!isRecordList(parsed)) {
		throw new Error("factory sessions did not print a row list");
	}

	return parsed;
};

/** Waits for the extension's script call to land: the write is a child process, so it can
 * finish a moment after the turn or the settle that asked for it. */
async function waitForRows(machine: Machine, count: number, args: Array<string> = []): Promise<Array<JsonRecord>> {
	const start = Date.now();

	for (;;) {
		const rows = readSessions(machine, args);

		if (rows.length >= count) {return rows;}

		if (Date.now() - start > 15_000) {throw new Error(`the store holds ${rows.length} rows, not ${count}`);}

		await new Promise((resolve) => {
			setTimeout(resolve, 50);
		});
	}
}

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

const digest = (file: string): string => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** Deletes one test's temporary Mac, so a run leaves no folder behind. */
const removeMachine = (machine: Machine): void => fs.rmSync(machine.dir, { recursive: true, force: true });

/** One temporary Mac holding one Manager turn and one Run node's session, the two sources a
 * timeline lists, each waited for so both rows have landed. The Manager's session runs
 * first, so its row is the older one. The test that seeded it deletes it. */
async function seedBothSources(): Promise<Machine> {
	const machine = makeMachine();
	answerArchon(machine, "factory-build", "pm-factory · fac-2");
	const manager = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory" });

	try {
		await manager.ready();
		await manager.prompt("one Manager turn");
		await manager.idle();
	} finally {
		await manager.stop();
	}

	const run = startRunNodeSession(machine, { WORKFLOW_ID: "run-456", ARCHON_NODE_EXECUTION: JSON.stringify({ path: "task" }) });

	try {
		await run.ready();
		await run.prompt("one Run node");
		await run.idle();
	} finally {
		await run.stop();
	}

	await waitForRows(machine, 2);

	return machine;
}

void test("a Manager session appends a row for every turn without asking the model for anything", async () => {
	const machine = makeMachine();
	const pi = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory", REPLY_TEST_COST: "0.25" });

	try {
		await pi.ready();
		await pi.prompt("first turn");
		await pi.idle();
		await pi.prompt("second turn");
		await pi.idle();

		const rows = await waitForRows(machine, 2, ["--source", "manager"]);

		assert.equal(rows.length, 2, "one row per turn");
		assert.equal(rows[0].pane, "pm-factory");
		assert.equal(rows[0].project, machine.dir);
		assert.equal(rows[0].model, "reply-test/reply");
		assert.equal(rows[0].tokens, 2);
		assert.equal(rows[0].cost_usd, 0.25);
		assert.equal(readRequests(machine).length, 2, "the store made no request of its own");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a Run node appends its Workflow, Bead, model, outcome and cost", async () => {
	const machine = makeMachine();
	answerArchon(machine, "factory-build", "pm-factory · fac-1");

	const pi = startRunNodeSession(machine, {
		WORKFLOW_ID: "run-123",
		ARCHON_NODE_EXECUTION: JSON.stringify({ path: "work" }),
		REPLY_TEST_COST: "0.5",
	});

	try {
		await pi.ready();
		await pi.prompt("build the Bead");
		await pi.idle();

		const [row] = await waitForRows(machine, 1, ["--source", "run"]);

		assert.equal(row.run, "run-123");
		assert.equal(row.node, "work");
		assert.equal(row.workflow, "factory-build");
		assert.equal(row.bead, "fac-1");
		assert.equal(row.model, "reply-test/reply");
		assert.equal(row.outcome, "completed");
		assert.equal(row.cost_usd, 0.5);
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a Run node whose provider refused its request appends outcome error and the cost it spent", async () => {
	const machine = makeMachine();
	const fail = path.join(machine.dir, "fail");
	fs.writeFileSync(fail, "");
	answerArchon(machine, "factory-build", "pm-factory · fac-1");

	const pi = startRunNodeSession(machine, {
		WORKFLOW_ID: "run-789",
		ARCHON_NODE_EXECUTION: JSON.stringify({ path: "work" }),
		REPLY_TEST_FAIL: fail,
		REPLY_TEST_COST: "0.25",
	});

	try {
		await pi.ready();
		await pi.prompt("build the Bead");
		await pi.idle();

		const [row] = await waitForRows(machine, 1, ["--source", "run"]);

		assert.equal(row.run, "run-789");
		assert.equal(row.outcome, "error", "a Run that ended in a provider's error is recorded as one");
		assert.equal(row.cost_usd, 0.25, "the spend of a failed node is still worth having");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("a Run node the Human ended is recorded as aborted rather than completed", async () => {
	const machine = makeMachine();
	answerArchon(machine, "factory-build", "pm-factory · fac-3");
	// The reply is held, so the node's turn is still running when the Human ends it.
	fs.writeFileSync(machine.hold, "");
	const pi = startRunNodeSession(machine, { WORKFLOW_ID: "run-abc", ARCHON_NODE_EXECUTION: JSON.stringify({ path: "work" }) });

	try {
		await pi.ready();
		await pi.prompt("build the Bead");
		await pi.abort();
		await pi.idle();

		const [row] = await waitForRows(machine, 1, ["--source", "run"]);

		assert.equal(row.run, "run-abc");
		assert.equal(row.outcome, "aborted", "a node the Human cut short is not recorded as one that finished");
	} finally {
		await pi.stop();
		removeMachine(machine);
	}
});

void test("the timeline lists a Manager turn and a Run node, the older row first", async () => {
	const machine = await seedBothSources();

	try {
		assert.deepEqual(readSessions(machine).map((row) => row.source), ["manager", "run"], "both sources are listed, in time order");
	} finally {
		removeMachine(machine);
	}
});

void test("the timeline leaves out the source --source does not name", async () => {
	const machine = await seedBothSources();

	try {
		assert.deepEqual(readSessions(machine, ["--source", "manager"]).map((row) => row.source), ["manager"]);
		assert.deepEqual(readSessions(machine, ["--source", "run"]).map((row) => row.source), ["run"]);
	} finally {
		removeMachine(machine);
	}
});

void test("the text timeline names each row's source", async () => {
	const machine = await seedBothSources();

	try {
		const text = sessions(machine);
		assert.equal(text.status, 0, text.stderr);

		const sources = text.stdout
			.trim()
			.split("\n")
			.map((line) => line.split("  ")[1]);

		assert.deepEqual(sources, ["manager", "run"], "each line names its source after the time");
	} finally {
		removeMachine(machine);
	}
});

void test("a Mac with no store reads an empty timeline and gains no store", () => {
	const machine = makeMachine();

	try {
		const fresh = sessions(machine, ["--json"]);
		assert.equal(fresh.status, 0, fresh.stderr);
		assert.deepEqual(JSON.parse(fresh.stdout || "[]"), []);
		assert.equal(fs.existsSync(machine.db), false, "the read created no store");
	} finally {
		removeMachine(machine);
	}
});

void test("reading the timeline changes no byte of the store", async () => {
	const machine = makeMachine();
	const manager = startManagerSession(machine, { FACTORY_PM_AGENT: "pm-factory" });

	try {
		await manager.ready();
		await manager.prompt("one turn");
		await manager.idle();
		await waitForRows(machine, 1);
	} finally {
		await manager.stop();
	}

	try {
		const bytesBefore = digest(machine.db);
		const mtimeBefore = fs.statSync(machine.db).mtimeMs;
		const filesBefore = fs.readdirSync(path.dirname(machine.db)).sort();

		const read = sessions(machine, ["--json"]);
		assert.equal(read.status, 0, read.stderr);
		assert.equal(digest(machine.db), bytesBefore, "the read changed no byte");
		assert.equal(fs.statSync(machine.db).mtimeMs, mtimeBefore, "the read did not rewrite the store");
		assert.deepEqual(fs.readdirSync(path.dirname(machine.db)).sort(), filesBefore, "the read left no journal beside it");
	} finally {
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
	// a project that ran out of work tells the GM then, not when the person next asks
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
