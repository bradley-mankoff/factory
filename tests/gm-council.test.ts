/**
 * The gm-council pane watcher's behaviour (fac-as77.25.2): it runs against a
 * stand-in herdr Unix socket reached through HERDR_SOCKET_PATH, never the real
 * herdr. The seam is the helper's own public interface: its command-line
 * arguments, the socket path it reads from the environment, the lines it
 * prints, and the exit code it returns.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { repoRoot } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const helper = join(repoRoot, "skills", "gm-council", "scripts", "watch-panes.py");

type RunResult = { status: number | null; stdout: string; stderr: string };

const cleanups: Array<() => void> = [];

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) {cleanup();}
});

/** Run the helper with no stand-in herdr: for the errors decided before connecting, and for a herdr that is not reachable. The socket path names nothing, so connecting would fail. */
const runWithoutHerdr = (args: Array<string>): RunResult => {
	const result = spawnSync("python3", ["-I", helper, ...args], {
		encoding: "utf8",
		timeout: 10_000,
		// A short name, as the stand-in's socket below: a socket path past macOS's limit
		// cannot be bound, and the check parent already prefixes every path here.
		env: { ...process.env, HERDR_SOCKET_PATH: join(tmpdir(), "gm-no-herdr.sock") },
	});

	return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

/**
 * Run the helper against a stand-in herdr that reads the subscribe request,
 * answers it in the given way, and then (unless it keeps the connection open)
 * closes, which ends the helper's wait at once.
 */
const runAgainstStandIn = async (
	reply: () => string,
	args: Array<string>,
	{ closeAfterReply = true }: { closeAfterReply?: boolean } = {},
): Promise<RunResult> => {
	// Through the scratch helper, so the folder is removed at file end and, under a check
	// parent, swept with it when a check is killed (fac-as77.53) — the afterEach removal
	// below stays for the stand-in server's own lifetime. The short prefix keeps the
	// socket path inside the folder under macOS's socket-path limit.
	const dir = scratchDir("gm-");
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	const socketPath = join(dir, "herdr.sock");

	const server = createServer((connection) => {
		let buffer = "";
		connection.on("data", (chunk) => {
			buffer += chunk.toString();
			const newline = buffer.indexOf("\n");

			if (newline === -1) {return;}

			connection.write(reply());

			if (closeAfterReply) {connection.end();}
		});
	});

	await new Promise<void>((resolve) => { server.listen(socketPath, resolve); });
	cleanups.push(() => server.close());

	// Spawned, not spawnSync: this process holds the stand-in server, so its
	// event loop must stay free to answer while the helper runs.
	return await new Promise<RunResult>((resolve) => {
		const child = spawn("python3", ["-I", helper, ...args], {
			env: { ...process.env, HERDR_SOCKET_PATH: socketPath },
		});

		let stdout = "";
		let stderr = "";
		const timer = setTimeout(() => child.kill(), 10_000);
		child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
		child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
		child.on("error", (error) => { clearTimeout(timer); resolve({ status: null, stdout, stderr: stderr + String(error) }); });
		child.on("close", (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
	});
};

const ackReply = (): string => `${JSON.stringify({ id: "gm_watch", result: {} })}\n`;

const notJsonReply = (): string => "this is not json\n";

const arrayReply = (): string => "[1]\n";

/** The one documented line and exit for a herdr line that is not a JSON object, with no traceback. */
const assertInvalidJsonFromHerdr = (result: RunResult): void => {
	assert.equal(result.status, 1, result.stderr || result.stdout);
	assert.equal(result.stdout.split("\n")[0], "error invalid JSON from herdr");
	assert.doesNotMatch(result.stderr, /Traceback/, result.stderr);
};

void test("the watcher prints ack for an accepted subscription", async () => {
	const result = await runAgainstStandIn(ackReply, ["5", "w1"]);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout.split("\n")[0], "ack");
});

void test("the watcher prints the time and the shortened event data for a status event", async () => {
	const event = { data: { pane_id: "w1", agent_status: "idle", note: "x".repeat(400) } };

	const reply = (): string =>
		ackReply() + `${JSON.stringify(event)}\n`;

	const result = await runAgainstStandIn(reply, ["5", "w1"]);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	const line = result.stdout.split("\n")[1];
	assert.ok(line, "an event line follows the ack line");
	assert.match(line, /^\d{2}:\d{2}:\d{2} \{/, "the event line starts with the time of day");
	assert.ok(line.includes('"agent_status": "idle"'), "the event line carries the status event's data");
	// The timestamp is 9 characters ("HH:MM:SS "), then the data cut to 300 characters.
	assert.equal(line.length, "HH:MM:SS ".length + 300, "the event data is cut at 300 characters");
});

void test("the watcher exits 2 on a usage error, before connecting", () => {
	const result = runWithoutHerdr(["5"]);
	assert.equal(result.status, 2, result.stderr || result.stdout);
});

void test("the watcher exits 2 on non-finite seconds, before connecting", () => {
	const result = runWithoutHerdr(["nan", "w1"]);
	assert.equal(result.status, 2, result.stderr || result.stdout);
});

void test("the watcher exits 2 on negative seconds, before connecting", () => {
	const result = runWithoutHerdr(["-1", "w1"]);
	assert.equal(result.status, 2, result.stderr || result.stdout);
});

void test("the watcher exits 1 with an error line when herdr is not reachable", () => {
	const result = runWithoutHerdr(["5", "w1"]);
	assert.equal(result.status, 1, result.stderr || result.stdout);
	assert.match(result.stdout.split("\n")[0], /^error cannot connect to herdr /, result.stdout);
	assert.doesNotMatch(result.stderr, /Traceback/, result.stderr);
});

void test("the watcher exits 1 with an error line when herdr sends a line that is not JSON", async () => {
	assertInvalidJsonFromHerdr(await runAgainstStandIn(notJsonReply, ["5", "w1"]));
});

void test("the watcher exits 1 with an error line when herdr sends JSON that is not an object", async () => {
	assertInvalidJsonFromHerdr(await runAgainstStandIn(arrayReply, ["5", "w1"]));
});

void test("the watcher exits 1 at once on a refused subscription, printing the error line", async () => {
	const error = { code: -32_602, message: "unknown pane" };
	const reply = (): string => `${JSON.stringify({ id: "gm_watch", error })}\n`;
	// 30 seconds of waiting, but the run must come back at once: the spawn
	// timeout kills a watcher that waits the timeout out, leaving no status.
	const result = await runAgainstStandIn(reply, ["30", "w1"], { closeAfterReply: false });
	assert.equal(result.status, 1, result.stderr || result.stdout);
	assert.equal(result.stdout.split("\n")[0], 'error {"code": -32602, "message": "unknown pane"}');
});
