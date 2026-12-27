/**
 * A pi session for the Notices tests, stopped when its test ends pass or fail (fac-hotw).
 *
 * This module used to live inside tests/notices.test.ts, where several two-session tests
 * stopped their first session bare, outside any finally. A failure or timeout before that
 * line leaked the session, and its open stdio pipes kept the test file process alive after
 * every test had reported, so scripts/check hung instead of reporting the failure. Taking
 * the test context here puts the stop where the leak was: startPi registers it with
 * `t.after`, so the session ends when the test ends however the test ended, and no call
 * site has to remember. The explicit stops tests already write stay, because sequencing
 * needs some of them (a second session waits for the first to release the pane); stopping
 * is idempotent, so the registered stop after them is a no-op. A crashed session is left
 * dead as before: crash() kills it, and stopping it afterwards does nothing.
 *
 * A file-end backstop stops any session still live when the test file ends, and this
 * module registers it before tests/fixtures/scratch.ts when a test file imports this one
 * first, so sessions stop before their scratch folders are removed.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { after } from "node:test";
import type { TestContext } from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const noticesExtension = path.join(repoRoot, "project-manager", "notices.ts");
const testProvider = path.join(repoRoot, "tests", "fixtures", "reply-test-provider.ts");
const prepareFailure = path.join(repoRoot, "tests", "fixtures", "prepare-failure.ts");
const deadChangeNotification = path.join(repoRoot, "tests", "fixtures", "dead-change-notification.mjs");

/** The JSON values a parsed record can hold. */
export type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed record, whose fields the test reads. */
export type JsonRecord = Record<string, JsonValue>;

/** The folders one temporary machine holds: its home, its pi agent folder and the files the
 * Notices extension and the test provider read and write. */
export type PiMachine = {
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

/** A guard that checks a value parsed as JSON before the test reads its fields. */
export function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed id before the test reads which response it answers. */
export function isString(value: unknown): value is string {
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

/** Wait the given number of milliseconds, for polling a session or a file. */
export const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, ms);
	});

/** The sessions started here and not yet gone, so the file-end stop can end each of them. */
const live = new Set<{ stop: () => Promise<void> }>();

after(async () => {
	await Promise.allSettled([...live].map(async (session) => {
		await session.stop();
	}));
});

/** A pi session in RPC mode with the Notices extension and the test provider, and nothing
 * else loaded: no skills, prompt templates, context files or MCP. `log` defaults to the
 * machine's, and a test that runs two sessions gives each its own. Two fac-1qi tests also
 * read the status file the extension keeps beside the Notice file: one checks that only the
 * first batch is recorded delivered while its run is still open, and the other that a Notice
 * reaped past its retry window is written back as acted on.
 *
 * A start through a Manager launcher (`gmFactory`, a scratch Factory folder) starts the
 * session with that folder's `project-manager/gm`, so the launcher names pi's folder and
 * the Notice file itself and the Notices extension arrives by discovery from that
 * folder's `pm-agent/extensions/`, the link install makes, never by an explicit `-e`: a
 * broken link between the GM's start and its reader fails such a test, which a direct pi
 * start cannot see. The caller writes the scratch Factory's Profile (the reply-test model
 * named directly, its projects folder) and puts a stand-in herdr first on PATH
 * (`pathPrefix`, honoured in either kind of start), so the launcher finds no running
 * GM; no inherited herdr state reaches it either. `machine.agentDir` and
 * `machine.noticeFile` then name nothing the session reads: the launcher's own
 * Notice file under `machine.home` is the one to write. */
export function startPi(
	machine: PiMachine,
	options: {
		deadChangeNotification?: boolean;
		log?: string;
		replyFail?: string;
		/** The replies the model gives, as tests/fixtures/reply-test-provider.ts reads them. */
		replyScript?: string;
		noticesMax?: number;
		noticesTtlMs?: number;
		noticesRetryCapMs?: number;
		/** Read the Notice file as often as a Manager's session does, instead of ten times as often. */
		shippedPace?: boolean;
		prepareFailure?: string;
		prepareFailureLog?: string;
		sessionPath?: string;
		gmFactory?: string;
		pathPrefix?: string;
	} = {},
	t: TestContext,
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
		REPLY_TEST_SCRIPT: options.replyScript ?? "",
		PREPARE_FAILURE_FILE: options.prepareFailure ?? "",
		PREPARE_FAILURE_LOG: options.prepareFailureLog ?? "",
		FACTORY_NOTICES_MAX_PER_READ: options.noticesMax === undefined ? "" : String(options.noticesMax),
		FACTORY_NOTICES_DELIVERED_TTL_MS: options.noticesTtlMs === undefined ? "" : String(options.noticesTtlMs),
		FACTORY_NOTICES_SEND_RETRY_CAP_MS: options.noticesRetryCapMs === undefined ? "" : String(options.noticesRetryCapMs),
	};

	// The waits between tries of a send are counted in reads, so they shrink with it.
	if (options.shippedPace) {delete env.FACTORY_NOTICES_READ_EVERY_MS;}
	else {env.FACTORY_NOTICES_READ_EVERY_MS = "100";}

	// The broken change notification loads only in the session a test asks for it in.
	delete env.NODE_OPTIONS;

	if (options.deadChangeNotification) {env.NODE_OPTIONS = `--import ${deadChangeNotification}`;}

	// `pathPrefix` puts its folder first on PATH in either kind of start, so a caller
	// naming a stand-in folder is never silently ignored.
	if (options.pathPrefix) {env.PATH = `${options.pathPrefix}:${process.env.PATH ?? ""}`;}

	let command = "pi";

	let args: Array<string> = [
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
		"-e",
		prepareFailure,
		"--model",
		"reply-test/reply",
	];

	// A resumed start names the earlier session's own file, so pi opens that conversation
	// again instead of a fresh one.
	if (options.sessionPath) {args.push("--session", options.sessionPath);}

	const gmFactory = options.gmFactory;

	if (gmFactory !== undefined) {
		// The launcher names pi's folder and the Notice file itself, after clearing any
		// inherited values, so neither reaches the session from here: what the session
		// reads is what project-manager/gm exports. Its own herdr state is cleared too,
		// so the start is no pane's own start against the real herdr.
		delete env.PI_CODING_AGENT_DIR;
		delete env.FACTORY_NOTICES_FILE;

		for (const key of Object.keys(env)) {
			if (key.startsWith("HERDR_")) {delete env[key];}
		}

		// Through the launcher: discovery stays on, so the Notices extension arrives
		// from the Managers' folder the launcher exports, and the launcher names the
		// model from the Profile. Only the test provider is named explicitly.
		command = path.join(gmFactory, "project-manager", "gm");
		args = ["--mode", "rpc", "-ns", "-np", "-nc", "--no-mcp", "-e", testProvider];
	}

	const child: ChildProcess = spawn(command, args, { cwd: machine.dir, stdio: ["pipe", "pipe", "pipe"], env });

	// A write to a session that has already died reports EPIPE on stdin; nobody is listening
	// for that answer, so it must not take the test process down with it.
	child.stdin?.on("error", () => {});

	const stdoutStream = child.stdout;
	const stderrStream = child.stderr;
	const stdinStream = child.stdin;

	if (stdoutStream === null || stderrStream === null || stdinStream === null) {
		throw new Error("pi's streams are not piped");
	}

	const pending = new Map<string, (response: JsonRecord) => void>();
	let buffer = "";
	let stderr = "";
	let nextId = 0;

	stdoutStream.setEncoding("utf8");
	stdoutStream.on("data", (chunk: string) => {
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

			if (record.type === "response" && id !== undefined) {
				const resolve = pending.get(id);

				if (resolve !== undefined) {
					pending.delete(id);
					resolve(record);
					continue;
				}
			}
		}
	});
	stderrStream.setEncoding("utf8");
	stderrStream.on("data", (chunk: string) => {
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
			stdinStream.write(`${JSON.stringify({ ...command, id })}\n`);
		});
	};

	/** The session is up, so the extension has started on the file it reads. */
	const ready = (): Promise<JsonRecord> => request({ type: "get_state" });

	// Stopping is idempotent, and a crashed session is already gone: the test's own stop,
	// its `t.after` stop and the file-end stop below all call this, and only the first acts.
	let stopPromise: Promise<void> | undefined;

	const stop = (): Promise<void> => {
		stopPromise ??= (async (): Promise<void> => {
			if (child.exitCode !== null || child.signalCode !== null) {return;}

			try {
				stdinStream.end();
			} catch {
				// The pipe is already gone with the process; the kill below ends the session.
			}

			const killer = setTimeout(() => child.kill("SIGKILL"), 5000);
			await exited();
			clearTimeout(killer);
		})();

		return stopPromise;
	};

	const session = { stop };

	live.add(session);

	/** Waits for the session to exit, the way a pane closing ends it. The promise is settled
	 * by either event, attached at spawn: a session that fails to spawn reports `close`
	 * without `exit`, and one that ended before anyone waited has already settled it. */
	const gone = new Promise<void>((resolve) => {
		let settled = false;

		const settle = (): void => {
			if (settled) {return;}

			settled = true;

			live.delete(session);

			resolve();
		};

		child.once("exit", settle);
		child.once("close", settle);
	});

	const exited = async (): Promise<void> => {
		if (child.exitCode !== null || child.signalCode !== null) {return;}

		await gone;
	};

	// A session is stopped when its test ends, pass or fail (fac-hotw): a test that fails or
	// times out before its own stop used to leave pi alive, and its open stdio pipes kept the
	// test file process alive after every test had reported, hanging scripts/check. Registering
	// here means no call site can forget; an explicit stop in the test still runs first when
	// sequencing needs it, and the cached promise makes this later call a no-op.
	t.after(async () => {
		await stop();
	});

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
