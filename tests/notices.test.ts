/**
 * Notices: each line of a Project Manager's Notice file arrives in its conversation as a
 * message of its own, never through the text box, and the file outlives the session, so a
 * Notice written before it started or one it was killed inside arrives too (GLOSSARY.md,
 * `Notice`; fac-qpv.2.1, fac-618).
 *
 * The seam is the extension in a Project Manager's session: pi in RPC mode with
 * `project-manager/notices.ts`, a Notice file in a temporary folder and the reply test
 * provider at the edge, which records the conversation each request carried. A test writes
 * the line `bin/tell-pm` writes and reads what reached the conversation: what the extension
 * keeps beside the file is its own to shape, so no test reads it except the fac-1qi tests,
 * which read the status file to check the batch bound and the reap are written back. The platform's change
 * notification is the edge that failed in fac-8xl, so one test breaks it on purpose, and the
 * process is the pane's session, so a test can kill it and start the next one.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "..");
const noticesExtension = path.join(repoRoot, "project-manager", "notices.ts");
const testProvider = path.join(repoRoot, "tests", "fixtures", "reply-test-provider.ts");
const deadChangeNotification = path.join(repoRoot, "tests", "fixtures", "dead-change-notification.mjs");

/** One model request the test provider answered: the text of each message it was sent. */
type Request = { messages: Array<string> };

/** The JSON values a parsed record can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed record, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

type Machine = {
	dir: string;
	home: string;
	agentDir: string;
	noticeFile: string;
	/** The test provider's record of every request: one JSON object a line. */
	log: string;
	/** Each watch the broken change notification broke, so a test proves the edge was in place. */
	deadWatchLog: string;
	/** The file whose removal lets a held model reply, so a turn stays open while a test reads. */
	replyHold: string;
};

/** One temporary machine whose Notice file lives in the folder `bin/tell-pm` writes to. */
function makeMachine(): Machine {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-notices-"));
	const home = path.join(dir, "home");
	fs.mkdirSync(home, { recursive: true });

	return {
		dir,
		home,
		agentDir: path.join(dir, "pi-agent"),
		noticeFile: path.join(home, ".local", "share", "factory", "notices", "pm-calc.md"),
		log: path.join(dir, "requests.jsonl"),
		deadWatchLog: path.join(dir, "dead-watches.txt"),
		replyHold: path.join(dir, "reply-hold"),
	};
}

/** The line a Run's last node leaves: one dated line, as bin/tell-pm writes it. */
const writeNotice = (machine: Machine, line: string): void => {
	fs.mkdirSync(path.dirname(machine.noticeFile), { recursive: true });
	fs.appendFileSync(machine.noticeFile, `${line}\n`);
};

/** A guard that checks a value parsed as JSON before the test reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed id before the test reads which response it answers. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks a parsed request before the test reads its messages. */
function isRequest(value: unknown): value is Request {
	return typeof value === "object" && value !== null && !Array.isArray(value);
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

/** The requests the test provider has answered so far, oldest first. */
const readRequests = (log: string): Array<Request> => {
	if (!fs.existsSync(log)) {
		return [];
	}

	return fs
		.readFileSync(log, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const parsed: unknown = JSON.parse(line);

			if (!isRequest(parsed)) {
				throw new Error("the provider did not record a request");
			}

			return parsed;
		});
};

/** A pi session in RPC mode with the Notices extension and the test provider, and nothing
 * else loaded: no skills, prompt templates, context files or MCP. `log` defaults to the
 * machine's, and a test that runs two sessions gives each its own. Two fac-1qi tests also
 * read the status file the extension keeps beside the Notice file: one checks that only the
 * first batch is recorded delivered while its run is still open, and the other that a Notice
 * reaped past its retry window is written back as acted on. */
function startPi(
	machine: Machine,
	options: {
		deadChangeNotification?: boolean;
		log?: string;
		replyFail?: string;
		noticesMax?: number;
		noticesTtlMs?: number;
	} = {},
) {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: machine.home,
		PI_CODING_AGENT_DIR: machine.agentDir,
		PI_SKIP_VERSION_CHECK: "1",
		PI_OFFLINE: "1",
		PI_TELEMETRY: "0",
		FACTORY_NOTICES_FILE: machine.noticeFile,
		REPLY_TEST_LOG: options.log ?? machine.log,
		DEAD_CHANGE_LOG: machine.deadWatchLog,
		REPLY_TEST_HOLD: machine.replyHold,
		REPLY_TEST_FAIL: options.replyFail ?? "",
		FACTORY_NOTICES_MAX_PER_READ: options.noticesMax === undefined ? "" : String(options.noticesMax),
		FACTORY_NOTICES_DELIVERED_TTL_MS: options.noticesTtlMs === undefined ? "" : String(options.noticesTtlMs),
	};

	// The broken change notification loads only in the session a test asks for it in.
	delete env.NODE_OPTIONS;

	if (options.deadChangeNotification) {env.NODE_OPTIONS = `--import ${deadChangeNotification}`;}

	const child: ChildProcess = spawn(
		"pi",
		[
			"--mode",
			"rpc",
			"-ne",
			"-ns",
			"-np",
			"-nc",
			"--no-mcp",
			"-e",
			noticesExtension,
			"-e",
			testProvider,
			"--model",
			"reply-test/reply",
		],
		{ cwd: machine.dir, stdio: ["pipe", "pipe", "pipe"], env },
	);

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
				continue;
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

	/** The session is up, so the extension has started on the file it reads. */
	const ready = (): Promise<JsonRecord> => request({ type: "get_state" });

	/** Waits for the session to exit, the way a pane closing ends it. */
	const exited = async (): Promise<void> => {
		if (child.exitCode !== null || child.signalCode !== null) {return;}
		await new Promise<void>((resolve) => {
			child.once("exit", () => resolve());
		});
	};

	const stop = async (): Promise<void> => {
		child.stdin!.end();
		const killer = setTimeout(() => child.kill("SIGKILL"), 5000);
		await exited();
		clearTimeout(killer);
	};

	/** Ends the session without letting it tidy up, as a crashed pi does. */
	const crash = async (): Promise<void> => {
		child.kill("SIGKILL");
		await exited();
	};

	/** Waits until the session has run its turns: nothing streaming and nothing queued. */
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

			if (Date.now() - start > 15_000) {throw new Error(`the session never finished its turns\n${stderr}`);}
			await sleep(20);
		}
	};

	return { ready, request, idle, stop, crash };
}

/** Wait until the test provider has answered `count` requests across `logs`, each log's own
 * in the order it arrived, then return them all. */
async function waitForRequestsIn(logs: Array<string>, count: number): Promise<Array<Request>> {
	const start = Date.now();

	for (;;) {
		const requests = logs.flatMap(readRequests);

		if (requests.length >= count) {return requests;}

		if (Date.now() - start > 15_000) {
			throw new Error(`the test provider saw ${requests.length} requests in ${logs.join(", ")}, not ${count}`);
		}

		await sleep(20);
	}
}

/** Wait until the test provider has answered `count` requests, then return them all. */
async function waitForRequests(log: string, count: number): Promise<Array<Request>> {
	return waitForRequestsIn([log], count);
}

/** How long a test waits before saying a Notice did not arrive: the file is read once a
 * second, so two reads pass in this window. */
const QUIET_MS = 1500;

const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, ms);
	});

const conversation = (request: Request): string => request.messages.join("\n");

/** A Notice's id, the way the extension names it: the hash of its line. */
const idOf = (line: string): string =>
	createHash("sha256").update(line).digest("hex").slice(0, 16);

/** The status file the extension keeps beside the Notice file, the way the extension names it:
 * `pm-calc.md` has `pm-calc.status`. */
const statusFileOf = (machine: Machine): string => {
	const { dir, name } = path.parse(machine.noticeFile);

	return path.join(dir, `${name}.status`);
};

/** The last status the status file records for each id: the last record for an id wins. */
const readStatuses = (statusFile: string): Map<string, string> => {
	const statuses = new Map<string, string>();

	if (!fs.existsSync(statusFile)) {return statuses;}

	for (const line of fs.readFileSync(statusFile, "utf8").split("\n")) {
		if (!line.trim()) {continue;}
		const parsed: unknown = JSON.parse(line);

		if (!isRecord(parsed)) {continue;}

		const { id, status } = parsed;

		if (isString(id) && isString(status)) {statuses.set(id, status);}
	}

	return statuses;
};

/** The test provider's record of one session's requests, in a folder of its own so a test
 * that runs two sessions can tell them apart. */
const logFile = (machine: Machine, name: string): string => path.join(machine.dir, `${name}.jsonl`);

void test("a Notice arrives even when the platform tells the session nothing changed", async () => {
	// The watcher pi-notices used went silent in one pane with nothing to show it, and three
	// Notices never arrived (fac-8xl). The line below is written while the platform's change
	// notification is broken, so only a reader that looks at the file itself can find it.
	const machine = makeMachine();
	const pi = startPi(machine, { deadChangeNotification: true });

	try {
		await pi.ready();
		const line = "2026-11-19 10:00 Run 50ae54e5 (factory-build-gated) for Bead fac-1 waits for the Human's taste-and-fit check.";
		writeNotice(machine, line);

		const [request] = await waitForRequests(machine.log, 1);

		assert.ok(conversation(request).includes(line), `the turn was sent the Notice: ${conversation(request)}`);
		assert.equal(
			fs.readFileSync(machine.deadWatchLog, "utf8").split("\n")[0],
			"loaded",
			"the platform's change notification was broken for this session, so nothing announced the line",
		);
	} finally {
		await pi.stop();
	}
});

void test("a Notice that arrives while a turn is running waits for that turn to end", async () => {
	const machine = makeMachine();
	// The reply waits for this file to go, the way a model that takes time holds its turn open.
	fs.writeFileSync(machine.replyHold, "");
	const pi = startPi(machine);

	try {
		await pi.ready();
		await pi.request({ type: "prompt", message: "what is running?" });
		const [running] = await waitForRequests(machine.log, 1);

		const line = "2026-11-19 10:05 Run 61bf65f6 (factory-build) for Bead fac-2 ended merged.";
		writeNotice(machine, line);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "the running turn never saw the Notice");

		fs.rmSync(machine.replyHold);
		const [, after] = await waitForRequests(machine.log, 2);

		assert.ok(!conversation(running).includes(line), "the turn already running was not sent the Notice");
		assert.ok(conversation(after).includes(line), `the turn after it was sent the Notice: ${conversation(after)}`);
	} finally {
		await pi.stop();
	}
});

void test("Notices already in the file when the Factory first takes a pane are not delivered", async () => {
	// An install finds a pane's file holding Notices from Runs handled long ago. The status
	// file has just been made, so its absence is no sign that those are pending: the first
	// session records them as acted on rather than working through them again (fac-618).
	const machine = makeMachine();
	const old = "2026-11-18 09:00 Run 50ae54e5 (factory-build) for Bead fac-12 ended merged.";
	const alsoOld = "2026-11-18 10:00 Run 61bf65f6 (factory-build) for Bead fac-13 ended failed.";
	writeNotice(machine, old);
	writeNotice(machine, alsoOld);
	const pi = startPi(machine);

	try {
		await pi.ready();
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 0, "no Notice already in the file was delivered");

		// A Notice written once the pane is taken arrives, so the session is reading the file
		// and the quiet above is the recording rather than a reader that never ran.
		const fresh = "2026-11-19 10:00 Run 72c07607 (factory-build) for Bead fac-14 ended merged.";
		writeNotice(machine, fresh);
		const [request] = await waitForRequests(machine.log, 1);
		assert.ok(conversation(request).includes(fresh), `the Notice written after the start arrives: ${conversation(request)}`);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, `only the new Notice was delivered: ${JSON.stringify(readRequests(machine.log))}`);
	} finally {
		await pi.stop();
	}
});

void test("a Notice written while no session was open is delivered when the session starts", async () => {
	// The Project Manager's pane can be closed when a Run ends, and the Notice is the Run's
	// ending: the session pulls what is still pending on its way up rather than leaving the
	// Run to the status check.
	const machine = makeMachine();
	// The pane's status file is made by the session that takes the pane; the Notice below
	// belongs to the pane after that, so it is pending rather than one of the file's old ones.
	const first = startPi(machine, { log: logFile(machine, "first") });
	await first.ready();
	await first.stop();

	const line = "2026-11-19 09:00 Run 72c07607 (factory-build) for Bead fac-3 ended merged.";
	writeNotice(machine, line);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog });

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);

		assert.ok(conversation(request).includes(line), `the session was sent the pending Notice: ${conversation(request)}`);
	} finally {
		await next.stop();
	}
});

void test("a session that starts when the status file already exists refreshes it, so a report can wait for the new session", async () => {
	// bin/report-pm waits for a status file written after it opened the Project Manager.
	// An earlier session's file with no pending Notices would otherwise leave nothing for
	// the new session to record, so the wait would never end: every start refreshes the
	// file's write time, even with nothing to deliver.
	const machine = makeMachine();
	const first = startPi(machine, { log: logFile(machine, "first") });
	await first.ready();
	await first.stop();
	const statusFile = statusFileOf(machine);
	assert.ok(fs.existsSync(statusFile), "the first session takes the pane, so the status file exists");
	const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
	fs.utimesSync(statusFile, old, old);
	const stale = fs.statSync(statusFile).mtimeMs;
	const next = startPi(machine, { log: logFile(machine, "next") });
	try {
		await next.ready();
		const start = Date.now();
		let fresh = fs.statSync(statusFile).mtimeMs;
		while (fresh <= stale) {
			if (Date.now() - start > 5000) {break;}
			await sleep(50);
			fresh = fs.statSync(statusFile).mtimeMs;
		}
		assert.ok(fresh > stale, "the new session refreshed the status file left by the earlier session");
		assert.ok(Date.now() - fresh < 60_000, "the refresh is the new session's start, not the old file");
	} finally {
		await next.stop();
	}
});

void test("a Notice a session acted on is not delivered again to the next session", async () => {
	// A Notice that reached a turn is in the conversation, and the session after it resuming the
	// pane must not record the same Run twice (fac-618, fac-c94).
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const acted = "2026-11-19 10:00 Run 50ae54e5 (factory-build) for Bead fac-5 ended merged.";
	const first = startPi(machine, { log: firstLog });

	try {
		await first.ready();
		writeNotice(machine, acted);
		await waitForRequests(firstLog, 1);
		await first.idle();
	} finally {
		await first.stop();
	}

	const pending = "2026-11-19 10:20 Run 61bf65f6 (factory-build) for Bead fac-6 ended failed.";
	writeNotice(machine, pending);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog });

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);
		assert.ok(conversation(request).includes(pending), "the next session delivers the pending Notice, so it is reading the file");
		await sleep(QUIET_MS);
		assert.equal(readRequests(nextLog).length, 1, `the Notice already acted on was not sent again: ${JSON.stringify(readRequests(nextLog))}`);
	} finally {
		await next.stop();
	}
});

void test("a Notice a session was killed before acting on is delivered again to the next session", async () => {
	// The turn that carried a Notice never settled, so nothing says the Project Manager did
	// what a Notice asks: the Notice is pulled again rather than lost with the process.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:05 Run 61bf65f6 (factory-build) for Bead fac-7 ended merged.";
	// The reply waits for this file to go, so the Notice's turn is still running when it dies.
	fs.writeFileSync(machine.replyHold, "");
	const first = startPi(machine, { log: firstLog });
	await first.ready();
	writeNotice(machine, line);
	await waitForRequests(firstLog, 1);
	await first.crash();
	fs.rmSync(machine.replyHold);

	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog });

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);

		assert.ok(conversation(request).includes(line), `the Notice the killed session never acted on arrives again: ${conversation(request)}`);
	} finally {
		await next.stop();
	}
});

void test("two sessions under one pane name deliver each Notice once", async () => {
	// Two Project Manager sessions have run under one pane name and both acted on every Notice
	// (2026-11-11). Only the session that holds the pane's lock takes them.
	const machine = makeMachine();
	const logs = [logFile(machine, "one"), logFile(machine, "two")];
	// The reply is held, so the Notice's turn is still running in whichever session took it
	// when the other session looks: a second session that read the file too would send it again.
	fs.writeFileSync(machine.replyHold, "");
	const one = startPi(machine, { log: logs[0] });
	const two = startPi(machine, { log: logs[1] });

	try {
		await one.ready();
		await two.ready();
		const line = "2026-11-19 10:15 Run 50ae54e5 (factory-build) for Bead fac-8 ended merged.";
		writeNotice(machine, line);

		const delivered = await waitForRequestsIn(logs, 1);
		assert.ok(conversation(delivered[0]).includes(line), `the Notice reached one of the sessions: ${conversation(delivered[0])}`);
		await sleep(QUIET_MS);
		assert.equal(
			readRequests(logs[0]).length + readRequests(logs[1]).length,
			1,
			`the whole pane was sent the Notice once: ${JSON.stringify(logs.map(readRequests))}`,
		);
	} finally {
		fs.rmSync(machine.replyHold);
		await one.stop();
		await two.stop();
	}
});

void test("the same Notice line written twice reaches the Project Manager once", async () => {
	// Two identical lines are one event, named by the hash of the text. A retry that lands in a
	// later minute writes a new date into the line and so a second event; its Bead's record is
	// what keeps the Project Manager from acting on one ending twice (fac-c94).
	const machine = makeMachine();
	const line = "2026-11-19 10:20 Run 83d18718 (factory-build) for Bead fac-9 ended merged.";
	const pi = startPi(machine);

	try {
		await pi.ready();
		writeNotice(machine, line);
		writeNotice(machine, line);

		const [request] = await waitForRequests(machine.log, 1);
		assert.ok(conversation(request).includes(line), `the Notice arrives: ${conversation(request)}`);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, `the second copy of the Notice was not sent: ${JSON.stringify(readRequests(machine.log))}`);
	} finally {
		await pi.stop();
	}
});

void test("a Notice whose turn the Human ended early is delivered again to the next session", async () => {
	// Esc ends the turn the Notice started, so nothing says the Project Manager did what the
	// Notice asks; the next session pulls it rather than leaving the Run unrecorded.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:25 Run 72c07607 (factory-build) for Bead fac-10 ended failed.";
	// The reply is held, so the Notice's turn is still running when the Human ends it.
	fs.writeFileSync(machine.replyHold, "");
	const first = startPi(machine, { log: firstLog });
	await first.ready();
	writeNotice(machine, line);
	await waitForRequests(firstLog, 1);
	await first.request({ type: "abort" });
	await first.idle();
	fs.rmSync(machine.replyHold);
	await first.stop();

	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog });

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);

		assert.ok(conversation(request).includes(line), `the Notice whose turn was cut short arrives again: ${conversation(request)}`);
	} finally {
		await next.stop();
	}
});

void test("a Notice whose turn ends in a provider error is delivered again to the next session", async () => {
	// The provider refuses the request the Notice started, so the Project Manager did nothing
	// with the Notice: the next session pulls it rather than leaving the Run unrecorded.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:28 Run 50ae54e5 (factory-build) for Bead fac-15 ended merged.";
	const replyFail = path.join(machine.dir, "fail-replies");
	fs.writeFileSync(replyFail, "");
	const first = startPi(machine, { log: firstLog, replyFail });
	await first.ready();
	writeNotice(machine, line);
	await waitForRequests(firstLog, 1);
	await first.idle();
	await first.stop();
	fs.rmSync(replyFail);

	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog });

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);

		assert.ok(conversation(request).includes(line), `the Notice the failed turn never acted on arrives again: ${conversation(request)}`);
	} finally {
		await next.stop();
	}
});

void test("a session restart delivers only a small bounded batch, oldest first", async () => {
	// A pane closed with five Notices pending must not wake to five turns at once: the session
	// restarting into a backlog delivers a small batch, oldest first, and delivers nothing
	// more until that batch's run settles, so the backlog paces itself one batch per turn
	// instead of filling the queue in the first seconds (fac-1qi).
	const machine = makeMachine();
	const first = startPi(machine, { log: logFile(machine, "first") });
	await first.ready();
	await first.stop();

	const lines = [
		"2026-11-19 10:00 Run 11111111 (factory-build) for Bead fac-20 ended merged.",
		"2026-11-19 10:01 Run 22222222 (factory-build) for Bead fac-21 ended merged.",
		"2026-11-19 10:02 Run 33333333 (factory-build) for Bead fac-22 ended merged.",
		"2026-11-19 10:03 Run 44444444 (factory-build) for Bead fac-23 ended merged.",
		"2026-11-19 10:04 Run 55555555 (factory-build) for Bead fac-24 ended merged.",
	];

	for (const line of lines) {writeNotice(machine, line);}
	// The reply is held, so the first batch's run never settles while later reads happen.
	fs.writeFileSync(machine.replyHold, "");
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog });

	try {
		await next.ready();
		await waitForRequests(nextLog, 1);
		// Several reads pass while the first batch's run is still open.
		await sleep(2600);
		assert.equal(readRequests(nextLog).length, 1, "no new turn starts while the first batch's run is still open");
		const delivered = readRequests(nextLog).map(conversation).join("\n");
		assert.ok(delivered.includes(lines[0]), "the oldest pending Notice is in the first batch");
		const statuses = readStatuses(statusFileOf(machine));

		for (const line of lines.slice(0, 3))
			{assert.equal(statuses.get(idOf(line)), "delivered", `the first batch is recorded delivered: ${line}`);}

		for (const line of lines.slice(3))
			{assert.equal(statuses.has(idOf(line)), false, `the rest waits undelivered until the run settles: ${line}`);}

		// Once the run settles the rest arrives in a later batch: paced, not dropped.
		fs.rmSync(machine.replyHold);
		await waitForRequests(nextLog, 5);
		const all = readRequests(nextLog).map(conversation).join("\n");

		for (const line of lines) {assert.ok(all.includes(line), `the paced Notice still arrives: ${line}`);}
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await next.stop();
	}
});

void test("a delivered Notice stranded past its retry window is not delivered again", async () => {
	// A Notice whose turn never settled stays at delivered so the next session retries it, but
	// a delivered record days old is a handled Notice the retry already covered: once past its
	// retry window it reads as acted on rather than starting another turn on it, and the
	// reaping is written back so a session with a longer window never replays it (fac-1qi).
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const stranded = "2026-11-19 10:05 Run 61bf65f6 (factory-build) for Bead fac-25 ended merged.";
	fs.writeFileSync(machine.replyHold, "");
	const first = startPi(machine, { log: firstLog });
	await first.ready();
	writeNotice(machine, stranded);
	await waitForRequests(firstLog, 1);
	await first.crash();
	fs.rmSync(machine.replyHold);
	// The stranded delivery ages past the retry window the next session allows.
	await sleep(1500);

	const fresh = "2026-11-19 10:20 Run 61bf65f6 (factory-build) for Bead fac-26 ended failed.";
	writeNotice(machine, fresh);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog, noticesTtlMs: 1000 });

	try {
		await next.ready();

		await waitForRequests(nextLog, 1);
		await sleep(QUIET_MS);
		const delivered = readRequests(nextLog).map(conversation).join("\n");
		assert.ok(delivered.includes(fresh), "the next session delivers the pending Notice, so it is reading the file");
		assert.ok(!delivered.includes(stranded), "the Notice stranded past its retry window was not sent again");
		assert.equal(
			readStatuses(statusFileOf(machine)).get(idOf(stranded)),
			"acted on",
			"the reap is written back, so the stranded Notice stays reaped",
		);
	} finally {
		await next.stop();
	}

	// A session with a longer window still never replays it: the reap held in the file.
	const later = "2026-11-19 10:30 Run 61bf65f6 (factory-build) for Bead fac-27 ended merged.";
	writeNotice(machine, later);
	const thirdLog = logFile(machine, "third");
	const third = startPi(machine, { log: thirdLog });

	try {
		await third.ready();
		await waitForRequests(thirdLog, 1);
		await sleep(QUIET_MS);
		const delivered = readRequests(thirdLog).map(conversation).join("\n");
		assert.ok(delivered.includes(later), "the third session delivers its pending Notice, so it is reading the file");
		assert.ok(!delivered.includes(stranded), "the reaped Notice stays reaped under a longer window");
	} finally {
		await third.stop();
	}
});

void test("the session that was holding back takes the pane when the session holding it goes", async () => {
	// A second session leaves the Notices to the one holding the pane's lock, and it must not
	// stay deaf for good: when the holder stops, the waiting session takes the pane over.
	const machine = makeMachine();
	const holderLog = logFile(machine, "holder");
	const waitingLog = logFile(machine, "waiting");
	// The reply is held, so the Notice stays delivered and unacted on while the holder stops.
	fs.writeFileSync(machine.replyHold, "");
	const holder = startPi(machine, { log: holderLog });

	try {
		await holder.ready();
		// The pane is taken by the holder's first read, a second after it starts.
		await sleep(QUIET_MS);
		const line = "2026-11-19 10:30 Run 83d18718 (factory-build) for Bead fac-11 ended merged.";
		writeNotice(machine, line);
		await waitForRequests(holderLog, 1);

		// Started after the pane is taken, so it finds a live holder and has to wait.
		const waiting = startPi(machine, { log: waitingLog });

		try {
			await waiting.ready();
			await sleep(QUIET_MS);
			assert.equal(
				readRequests(waitingLog).length,
				0,
				`the session that found a live holder left the Notice to it: ${JSON.stringify(readRequests(waitingLog))}`,
			);

			await holder.stop();
			fs.rmSync(machine.replyHold, { force: true });

			const [taken] = await waitForRequests(waitingLog, 1);
			assert.ok(conversation(taken).includes(line), `the waiting session took the Notice over: ${conversation(taken)}`);
		} finally {
			await waiting.stop();
		}
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await holder.stop();
	}
});

void test("a Notice delivered in an aborted run is acted on when a later run of the same session settles cleanly", async () => {
	// The Human ends the Notice's turn, but the session goes on: the Notice stays in the
	// conversation, so the next clean run has held it. That run settles it, and the next
	// session does not pull it again.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:25 Run 72c07607 (factory-build) for Bead fac-10 ended failed.";
	fs.writeFileSync(machine.replyHold, "");
	const first = startPi(machine, { log: firstLog });
	try {
		await first.ready();
		writeNotice(machine, line);
		await waitForRequests(firstLog, 1);
		await first.request({ type: "abort" });
		await first.idle();
		fs.rmSync(machine.replyHold);
		await first.request({ type: "prompt", message: "what is next?" });
		await waitForRequests(firstLog, 2);
		await first.idle();
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await first.stop();
	}

	const pending = "2026-11-19 10:26 Run 83d18718 (factory-build) for Bead fac-16 ended merged.";
	writeNotice(machine, pending);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog });

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);
		assert.ok(conversation(request).includes(pending), "the next session delivers the pending Notice, so it is reading the file");
		assert.ok(!conversation(request).includes(line), "the Notice the earlier session held through a clean run is not sent again");
		await sleep(QUIET_MS);
		assert.equal(readRequests(nextLog).length, 1, `no later read replays the settled Notice: ${JSON.stringify(readRequests(nextLog))}`);
	} finally {
		await next.stop();
	}
});

void test("a Notice delivered in a provider-error run is acted on when a later run of the same session settles cleanly", async () => {
	// The provider refuses the Notice's turn, but the session goes on: the Notice stays in the
	// conversation, so the next clean run has held it. That run settles it, and the next
	// session does not pull it again.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:28 Run 50ae54e5 (factory-build) for Bead fac-15 ended merged.";
	const replyFail = path.join(machine.dir, "fail-replies");
	fs.writeFileSync(replyFail, "");
	const first = startPi(machine, { log: firstLog, replyFail });
	try {
		await first.ready();
		writeNotice(machine, line);
		await waitForRequests(firstLog, 1);
		await first.idle();
		fs.rmSync(replyFail);
		await first.request({ type: "prompt", message: "what is next?" });
		await waitForRequests(firstLog, 2);
		await first.idle();
	} finally {
		fs.rmSync(replyFail, { force: true });
		await first.stop();
	}

	const pending = "2026-11-19 10:29 Run 61bf65f6 (factory-build) for Bead fac-17 ended failed.";
	writeNotice(machine, pending);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog });

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);
		assert.ok(conversation(request).includes(pending), "the next session delivers the pending Notice, so it is reading the file");
		assert.ok(!conversation(request).includes(line), "the Notice the earlier session held through a clean run is not sent again");
		await sleep(QUIET_MS);
		assert.equal(readRequests(nextLog).length, 1, `no later read replays the settled Notice: ${JSON.stringify(readRequests(nextLog))}`);
	} finally {
		await next.stop();
	}
});

void test("a new session in the same process does not settle the earlier session's unsettled Notices", async () => {
	// /new starts a fresh conversation in the same process: a clean run there holds only what
	// this session delivered, so the earlier session's aborted Notice stays pending until this
	// session itself holds it.
	const machine = makeMachine();
	const line = "2026-11-19 10:25 Run 72c07607 (factory-build) for Bead fac-10 ended failed.";
	fs.writeFileSync(machine.replyHold, "");
	const pi = startPi(machine);
	try {
		await pi.ready();
		writeNotice(machine, line);
		await waitForRequests(machine.log, 1);
		await pi.request({ type: "abort" });
		await pi.idle();
		fs.rmSync(machine.replyHold);
		// The new session starts with an empty file, so its first clean run holds no Notice.
		fs.writeFileSync(machine.noticeFile, "");
		await pi.request({ type: "new_session" });
		await pi.request({ type: "prompt", message: "what is next?" });
		await waitForRequests(machine.log, 2);
		await pi.idle();
		// The earlier Notice returns to the file: it is still pending, because the new
		// session's clean run never held it.
		writeNotice(machine, line);
		const [, , delivered] = await waitForRequests(machine.log, 3);
		assert.ok(conversation(delivered).includes(line), `the unsettled Notice still arrives in the new session: ${conversation(delivered)}`);
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await pi.stop();
	}
});
