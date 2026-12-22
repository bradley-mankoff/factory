/**
 * The tool-result cap (fac-as77.130.1). A text tool result over 4KB is stored in full in
 * scratch space outside the working tree, and the agent receives a preview of at most
 * 4KB holding its first lines, its last lines, its total byte size, its line count, the
 * stored file's path and teaching text for retrieving the rest; a result of 4KB or less
 * reaches the agent unchanged, and a failed result keeps its ending in the preview.
 *
 * The seam is the extension boundary pi already provides, driven the way the activity
 * recorder test drives it: pi in RPC mode with the extension loaded by path and the
 * reply-test provider at the model edge, scripted to run one bash command whose output
 * is a synthetic tool result the test wrote. What the model receives is read from the
 * requests the provider recorded, and the stored file is read at the path the preview
 * names, so no test reaches inside the extension.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = path.resolve(import.meta.dirname, "..");
const extension = path.join(root, "project-manager", "tool-result-cap.ts");
const testProvider = path.join(root, "tests", "fixtures", "reply-test-provider.ts");

/** The cap in bytes: a result of this size or less passes unchanged (fac-as77.130.1). */
const CAP = 4096;

/** One model request the test provider answered: the text of each message it was sent. */
type Request = { messages: Array<string> };

type Machine = {
	dir: string;
	home: string;
	repo: string;
	agentDir: string;
	log: string;
	script: string;
};

/** One temporary Mac for one test: a repo pi runs in, a payload file the scripted bash
 * call prints, and the replies the test provider is scripted to make. */
function makeMachine(payload: string, failed: boolean): Machine {
	const dir = fs.realpathSync(scratchDir("factory-tool-result-cap-"));
	const home = path.join(dir, "home");
	const repo = path.join(dir, "repo");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	fs.mkdirSync(path.join(dir, "pi-agent"), { recursive: true });
	const payloadFile = path.join(dir, "payload.txt");
	fs.writeFileSync(payloadFile, payload);
	const command = failed ? `cat '${payloadFile}' >&2; exit 1` : `cat '${payloadFile}'`;
	const script = path.join(dir, "script.json");
	fs.writeFileSync(script, `${JSON.stringify([{ bash: command }, { text: "answered" }])}\n`);

	return {
		dir,
		home,
		repo,
		agentDir: path.join(dir, "pi-agent"),
		log: path.join(dir, "requests.jsonl"),
		script,
	};
}

/** The JSON values a parsed protocol record can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed protocol record, whose type the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a parsed protocol record before the test reads its type. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed request before the test reads its messages. */
function isRequest(value: unknown): value is Request {
	return isRecord(value) && Array.isArray(value.messages);
}

/** pi itself, found on the test's own PATH: the child's PATH stays the inherited one. */
function piOnPath(): string {
	const found = (process.env.PATH ?? "")
		.split(":")
		.map((entry) => path.join(entry, "pi"))
		.find((file) => fs.existsSync(file));

	if (!found) {throw new Error("the tests need pi on PATH");}

	return found;
}

/** Wait the given number of milliseconds, for polling a session. */
const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, ms);
	});

/** The requests the test provider has answered so far, oldest first. */
const readRequests = (log: string): Array<Request> => {
	if (!fs.existsSync(log)) {return [];}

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

type Session = {
	prompt: (message: string) => void;
	waitForRequests: (count: number) => Promise<Array<Request>>;
	waitForSettled: (count: number) => Promise<void>;
	stop: () => Promise<void>;
};

/** A pi session in RPC mode with the extension under test and the scripted provider.
 * No Factory variables are set: the cap is generic and applies to any session. */
function startPi(machine: Machine): Session {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: machine.home,
		PI_CODING_AGENT_DIR: machine.agentDir,
		PI_SKIP_VERSION_CHECK: "1",
		PI_OFFLINE: "1",
		PI_TELEMETRY: "0",
		REPLY_TEST_LOG: machine.log,
		REPLY_TEST_SCRIPT: machine.script,
	};

	for (const key of ["WORKFLOW_ID", "ARCHON_NODE_EXECUTION", "FACTORY_PM_AGENT", "ARTIFACTS_DIR"]) {delete env[key];}

	for (const key of Object.keys(env)) {
		if (key.startsWith("HERDR_")) {delete env[key];}
	}

	const child: ChildProcess = spawn(
		piOnPath(),
		["--mode", "rpc", "-ne", "-ns", "-np", "-nc", "--no-mcp", "-e", extension, "-e", testProvider, "--model", "reply-test/reply"],
		{ cwd: machine.repo, stdio: ["pipe", "pipe", "pipe"], env },
	);

	child.stdin?.on("error", () => {});

	let buffer = "";
	let settled = 0;
	let stderr = "";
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
		}
	});
	child.stderr!.setEncoding("utf8");
	child.stderr!.on("data", (chunk: string) => {
		stderr += chunk;
	});

	const prompt = (message: string): void => {
		child.stdin!.write(`${JSON.stringify({ type: "prompt", message })}\n`);
	};

	const waitForRequests = async (count: number): Promise<Array<Request>> => {
		const start = Date.now();

		for (;;) {
			const requests = readRequests(machine.log);

			if (requests.length >= count) {return requests;}

			if (Date.now() - start > 15_000) {
				throw new Error(`the provider saw ${requests.length} requests, not ${count}\n${stderr}`);
			}

			await sleep(20);
		}
	};

	const waitForSettled = async (count: number): Promise<void> => {
		const start = Date.now();

		for (;;) {
			if (settled >= count) {return;}

			if (Date.now() - start > 15_000) {
				throw new Error(`pi settled ${settled} runs, not ${count}\n${stderr}`);
			}

			await sleep(20);
		}
	};

	const stop = async (): Promise<void> => {
		child.stdin!.end();
		await new Promise<void>((resolve) => {
			const timer = setTimeout(() => {
				child.kill("SIGKILL");
				resolve();
			}, 5000);

			child.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
		});
	};

	return { prompt, waitForRequests, waitForSettled, stop };
}

/** The tool-result text the model received for one payload: the message in the second
 * request that carries the payload's first marker (or its preview), never the prompt. */
function receivedResult(requests: Array<Request>, marker: string): string {
	const second = requests[1];

	if (!second) {throw new Error("the provider saw no second request");}

	const found = second.messages.find((message) => message.includes(marker));

	if (found === undefined) {
		throw new Error(`no message in the second request carries ${marker}; messages were ${JSON.stringify(second.messages)}`);
	}

	return found;
}

/** The stored file's path as the preview names it: the first absolute `.txt` path token. */
function storedPathOf(preview: string): string {
	const match = /\/[^\s'"]+\.txt/.exec(preview);

	if (!match) {throw new Error(`the preview names no stored file path: ${preview}`);}

	return match[0];
}

/** Runs one synthetic payload through one real pi session and returns the tool-result
 * text the model received in reply and the test's temporary Mac, with the session
 * stopped: the preview names a stored file the caller reads next. */
async function runPayload(payload: string, marker: string, failed = false): Promise<{ received: string; machine: Machine }> {
	const machine = makeMachine(payload, failed);
	const pi = startPi(machine);

	try {
		pi.prompt("Run the command and report what it printed.");
		const requests = await pi.waitForRequests(2);
		await pi.waitForSettled(1);

		return { received: receivedResult(requests, marker), machine };
	} finally {
		await pi.stop();
	}
}

/** Numbered filler lines for a payload: `filler-line-0001` followed by twenty copies
 * of `fill`, for each number from `first` to `last` inclusive. */
function fillerLines(first: number, last: number, fill: string): Array<string> {
	const lines: Array<string> = [];

	for (let number = first; number <= last; number++) {
		lines.push(`filler-line-${String(number).padStart(4, "0")} ${fill.repeat(20)}`);
	}

	return lines;
}

/** A multi-line payload over the cap: a marked first line, filler lines, a marked
 * middle line no preview inside the cap may carry whole, and a marked last line. */
function multiLinePayload(): string {
	const lines = [
		"FIRST-LINE tool result beginning",
		...fillerLines(1, 200, "a"),
		"MIDDLE-SENTINEL only the stored file holds this line",
		...fillerLines(201, 400, "a"),
		"LAST-LINE tool result ending",
	];

	return lines.join("\n");
}

void test("a tool result over the cap reaches the model as a preview holding its first lines, last lines, byte size, line count and stored path", async () => {
	const payload = multiLinePayload();
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic result is over the cap");

	const { received: preview } = await runPayload(payload, "FIRST-LINE");

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, `the preview fits inside the cap: ${Buffer.byteLength(preview, "utf8")} bytes in ${JSON.stringify(preview.slice(0, 200))}`);
	assert.ok(preview.includes("FIRST-LINE tool result beginning"), "the preview holds the first line");
	assert.ok(preview.includes("LAST-LINE tool result ending"), "the preview holds the last line");
	assert.ok(preview.includes(String(Buffer.byteLength(payload, "utf8"))), "the preview names the total byte size");
	assert.ok(preview.includes("403 lines"), "the preview names the line count");
	assert.ok(storedPathOf(preview).endsWith(".txt"), "the preview names the stored file's path");
	assert.ok(!preview.includes("MIDDLE-SENTINEL"), "the middle of the result stays out of the preview");
});

void test("the stored file for an over-cap result holds the full original text byte for byte outside the working tree", async () => {
	const payload = multiLinePayload();

	const { received: preview, machine } = await runPayload(payload, "FIRST-LINE");
	const storedPath = storedPathOf(preview);

	assert.equal(fs.readFileSync(storedPath, "utf8"), payload, "the stored file holds the full original text");
	// Compare real paths: on this Mac the system scratch area is spelled /var/... by one
	// process and /private/var/... by another (the /var symlink), and under scripts/check
	// the stored path and this test's tmpdir() can carry different spellings of the same
	// folder, so a raw prefix compare fails on a path that is in fact under tmpdir().
	const realStoredPath = fs.realpathSync(storedPath);

	assert.ok(realStoredPath.startsWith(fs.realpathSync(tmpdir())), `the stored file sits under the system scratch area: ${storedPath}`);
	assert.ok(!realStoredPath.startsWith(machine.repo), "the stored file sits outside the working tree");
	assert.ok(!realStoredPath.startsWith(machine.dir), "the stored file sits outside the test's project folder");
});

void test("a tool result of exactly the cap reaches the model unchanged", async () => {
	const payload = `AT-CAP-${"a".repeat(CAP - "AT-CAP-".length)}`;
	assert.equal(Buffer.byteLength(payload, "utf8"), CAP, "the synthetic result is exactly at the cap");

	const { received } = await runPayload(payload, "AT-CAP-");

	assert.equal(received, payload, "a result at the cap passes unchanged");
	assert.ok(!received.includes("stored in full"), "no stored file is named for a result at the cap");
});

void test("a tool result under the cap reaches the model unchanged", async () => {
	const payload = "UNDER-CAP small result\nwith two lines";

	const { received } = await runPayload(payload, "UNDER-CAP");

	assert.equal(received, payload, "a result under the cap passes unchanged");
});

void test("a failed tool result over the cap keeps its ending in the preview", async () => {
	const lines = ["FAILED-FIRST-LINE tool result beginning", ...fillerLines(1, 400, "b")];

	lines.push("ERROR synthetic failure at the end of the result");
	const payload = lines.join("\n");
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic failed result is over the cap");

	const { received: preview } = await runPayload(payload, "FAILED-FIRST-LINE", true);

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview of a failed result fits inside the cap");
	assert.ok(preview.includes("ERROR synthetic failure at the end of the result"), "the error text at the ending stays visible in the preview");
	assert.ok(preview.includes("FAILED-FIRST-LINE tool result beginning"), "the preview still holds the first line");
});

void test("the preview names how to retrieve matched lines, counts and first or last lines and that a synthesis belongs to a Scout", async () => {
	const { received: preview } = await runPayload(multiLinePayload(), "FIRST-LINE");

	assert.ok(preview.includes("matched lines"), "the preview names retrieving matched lines");
	assert.ok(preview.includes("grep -n"), "the preview names the command that retrieves matched lines");
	assert.ok(preview.includes("counts"), "the preview names retrieving counts");
	assert.ok(preview.includes("wc -l"), "the preview names the command that retrieves counts");
	assert.ok(preview.includes("head -n"), "the preview names the command that retrieves first lines");
	assert.ok(preview.includes("tail -n"), "the preview names the command that retrieves last lines");
	assert.ok(preview.includes("synthesis over the whole result"), "the preview names a synthesis over the whole result");
	assert.ok(preview.includes("Scout"), "the preview names the Scout for that synthesis");
	assert.ok(preview.includes("stated question"), "the preview names the stated question a Scout is given");
	assert.ok(preview.includes("report shape"), "the preview names the report shape a Scout is given");
});

void test("a multi-line result ending in a newline whose last line is very long keeps its ending in the preview", async () => {
	const lines = ["FIRST-LINE tool result beginning", ...fillerLines(1, 200, "a")];

	lines.push(`${"x".repeat(3000)} LAST-LINE-END tool result ending`);
	const payload = `${lines.join("\n")}\n`;
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic result ending in a newline is over the cap");

	const { received: preview } = await runPayload(payload, "FIRST-LINE");

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview fits inside the cap");
	assert.ok(preview.includes("FIRST-LINE tool result beginning"), "the preview holds the first line");
	assert.ok(preview.includes("LAST-LINE-END tool result ending"), "the preview holds the ending of the very long last line, past the trailing empty line");
});

void test("a failed result whose error line is very long keeps the error ending in the preview", async () => {
	const lines = ["FAILED-FIRST-LINE tool result beginning", ...fillerLines(1, 200, "b")];

	lines.push(`${"y".repeat(3000)} ERROR-END synthetic failure at the end of the result`);
	const payload = lines.join("\n");
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic failed result is over the cap");

	const { received: preview } = await runPayload(payload, "FAILED-FIRST-LINE", true);

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview of a failed result fits inside the cap");
	assert.ok(preview.includes("FAILED-FIRST-LINE tool result beginning"), "the preview still holds the first line");
	assert.ok(preview.includes("ERROR-END synthetic failure at the end of the result"), "the error ending stays visible past pi's exit-status line and the very long error line");
});

void test("a tool result whose very long line follows a short first line keeps the long line's beginning in the preview", async () => {
	const lines = ["HEAD-SHORT-LINE tool result beginning", `LONG-SECOND-BEGIN ${"z".repeat(3000)}`, ...fillerLines(1, 200, "a")];

	lines.push("LAST-LINE tool result ending");
	const payload = lines.join("\n");
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic result is over the cap");

	const { received: preview } = await runPayload(payload, "HEAD-SHORT-LINE");

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview fits inside the cap");
	assert.ok(preview.includes("HEAD-SHORT-LINE tool result beginning"), "the preview holds the short first line");
	assert.ok(preview.includes("LONG-SECOND-BEGIN"), "the preview holds the beginning of the very long line at its head, past the short first line");
	assert.ok(preview.includes("LAST-LINE tool result ending"), "the preview holds the last line");
});

void test("a multi-line result whose first line is very long keeps the first line's beginning in the preview", async () => {
	const lines = [`LONG-FIRST-BEGIN ${"z".repeat(3000)}`, ...fillerLines(1, 200, "a")];

	lines.push("LAST-LINE tool result ending");
	const payload = lines.join("\n");
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic result is over the cap");

	const { received: preview } = await runPayload(payload, "LONG-FIRST-BEGIN");

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview fits inside the cap");
	assert.ok(preview.includes("LONG-FIRST-BEGIN"), "the preview holds the beginning of the very long first line");
	assert.ok(preview.includes("LAST-LINE tool result ending"), "the preview holds the last line");
});

void test("a tool result that is one very long line reaches the model as a preview holding its beginning and its ending", async () => {
	const payload = `LONG-LINE-BEGIN ${"é".repeat(5000)} LONG-LINE-END`;
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic long line is over the cap");

	const { received: preview } = await runPayload(payload, "LONG-LINE-BEGIN");

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview of a long line fits inside the cap in bytes");
	assert.ok(preview.includes("LONG-LINE-BEGIN"), "the preview holds the beginning of the long line");
	assert.ok(preview.includes("LONG-LINE-END"), "the preview holds the ending of the long line");
	assert.ok(preview.includes(String(Buffer.byteLength(payload, "utf8"))), "the preview names the total byte size");
	assert.ok(preview.includes("1 line"), "the preview names the line count of one");
});
