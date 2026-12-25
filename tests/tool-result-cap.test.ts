/**
 * The tool-result cap (fac-as77.130.1, fac-as77.154.1). A file or a diff an agent opens
 * reaches the model whole, up to pi's own 50KB limit: opened with pi's read tool, printed
 * by a shell command that only prints a file or a part of one or a diff, after a change
 * of folder, between printed labels, or piped into a line picker. Any other text tool
 * result over 16KB is stored in full in scratch space outside the working tree, and the
 * agent receives a preview of at most 16KB holding its first lines, its last lines, its
 * total byte size, its line count, the stored file's path and teaching text for
 * retrieving the rest; a result of 16KB or less reaches the agent unchanged, and a failed
 * result keeps its ending in the preview. A command that opens a file and also runs
 * something else counts as other output.
 *
 * The seam is the extension boundary pi already provides, driven the way the activity
 * recorder test drives it: pi in RPC mode with the extension loaded by path and the
 * reply-test provider at the model edge, scripted to make one tool call whose result is a
 * synthetic tool result the test wrote. Synthetic other output is printed by a python3
 * one-liner, never by cat: cat opens a file, so its output now passes whole by design.
 * What the model receives is read from the requests the provider recorded, and the stored
 * file is read at the path the preview names, so no test reaches inside the extension.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = path.resolve(import.meta.dirname, "..");
const extension = path.join(root, "project-manager", "tool-result-cap.ts");
const testProvider = path.join(root, "tests", "fixtures", "reply-test-provider.ts");

/** The cap in bytes for other output: a result of this size or less passes unchanged;
 * a file or a diff an agent opens passes whole to pi's own 50KB limit instead
 * (fac-as77.154.1). */
const CAP = 16_384;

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

/** One temporary Mac for one test: a repo pi runs in, a home pi runs with, and the paths
 * the provider's log and script live at. Nothing is scripted yet: the caller writes the
 * files its call needs and the replies the provider is to make. */
function bareMachine(): Machine {
	const dir = fs.realpathSync(scratchDir("factory-tool-result-cap-"));
	const home = path.join(dir, "home");
	const repo = path.join(dir, "repo");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	fs.mkdirSync(path.join(dir, "pi-agent"), { recursive: true });

	return {
		dir,
		home,
		repo,
		agentDir: path.join(dir, "pi-agent"),
		log: path.join(dir, "requests.jsonl"),
		script: path.join(dir, "script.json"),
	};
}

/** One temporary Mac for one test whose scripted call is other output: a payload file a
 * python3 one-liner prints (to its error output, failing, when `failed`), so the synthetic
 * result is never a file an agent opened and always counts against the 16KB cap. */
function makeMachine(payload: string, failed: boolean): Machine {
	const machine = bareMachine();
	const payloadFile = path.join(machine.dir, "payload.txt");
	fs.writeFileSync(payloadFile, payload);

	const printer = failed
		? `import sys; sys.stderr.write(open(sys.argv[1], encoding="utf-8").read()); sys.exit(1)`
		: `import sys; sys.stdout.write(open(sys.argv[1], encoding="utf-8").read())`;

	const command = `python3 -c '${printer}' '${payloadFile}'`;
	fs.writeFileSync(machine.script, `${JSON.stringify([{ bash: command }, { text: "answered" }])}\n`);

	return machine;
}

/** Runs git in the test's own scratch repo with a fixed identity passed on the command
 * line, so no test writes a git config anywhere. */
function gitIn(repo: string, args: Array<string>): string {
	return execFileSync("git", ["-C", repo, "-c", "user.name=Cap Test", "-c", "user.email=cap-test@example.invalid", ...args], { encoding: "utf8" });
}

/** Makes the test's scratch repo a git repo whose one commit adds notes.txt. */
function commitNotes(repo: string, content: string): void {
	gitIn(repo, ["init", "--quiet"]);
	fs.writeFileSync(path.join(repo, "notes.txt"), content);
	gitIn(repo, ["add", "notes.txt"]);
	gitIn(repo, ["commit", "--quiet", "-m", "add notes"]);
}

/** Gives the test's scratch repo an `npm test` that prints only the name notes.txt. */
function addNpmTest(repo: string): void {
	fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ scripts: { test: "printf notes.txt" } }));
	fs.writeFileSync(path.join(repo, ".npmrc"), "loglevel=silent\n");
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

/** Runs one scripted tool call through one real pi session and returns the tool-result
 * text the model received in reply and the test's temporary Mac, with the session stopped.
 * `build` writes the files the call needs into the temporary Mac and returns the provider's
 * scripted replies for the call, so a test scripts the exact call an agent would make: a
 * read of a file, a cat of a file, a git diff, a mixed command. */
async function runScripted(marker: string, build: (machine: Machine) => Array<unknown>): Promise<{ received: string; machine: Machine }> {
	const machine = bareMachine();
	const steps = build(machine);
	fs.writeFileSync(machine.script, `${JSON.stringify(steps)}\n`);
	const pi = startPi(machine);

	try {
		pi.prompt("Make the call and report what it printed.");
		const requests = await pi.waitForRequests(2);
		await pi.waitForSettled(1);

		return { received: receivedResult(requests, marker), machine };
	} finally {
		await pi.stop();
	}
}

/** A file payload over the 16KB cap and under pi's 50KB limit: a marked first line, filler
 * lines, a marked middle line no preview inside the cap may carry whole, and a marked last
 * line, every marker carrying the caller's prefix so one session's markers differ. */
function wholeFilePayload(prefix: string): string {
	const lines = [
		`${prefix}-FIRST-LINE file beginning`,
		...fillerLines(1, 300, "a"),
		`${prefix}-MIDDLE-LINE file middle`,
		...fillerLines(301, 600, "a"),
		`${prefix}-LAST-LINE file ending`,
	];

	const payload = lines.join("\n");
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic file is over the other-output cap");
	assert.ok(Buffer.byteLength(payload, "utf8") < 50_000, "the synthetic file is under pi's own 50KB limit");

	return payload;
}

/** Asserts a received result is a whole file or diff over the cap, never a preview: it
 * carries the payload's first, middle and last lines whole, is over the cap in bytes, and
 * names no stored file. */
function assertWhole(received: string, prefix: string): void {
	assert.ok(Buffer.byteLength(received, "utf8") > CAP, "the whole result is over the other-output cap, so only the file-or-diff rule passes it unchanged");
	assert.ok(received.includes(`${prefix}-FIRST-LINE`), "the result holds the first line whole");
	assert.ok(received.includes(`${prefix}-MIDDLE-LINE`), "the result holds the middle line whole, which no preview inside the cap carries");
	assert.ok(received.includes(`${prefix}-LAST-LINE`), "the result holds the last line whole");
	assert.ok(!received.includes("stored in full"), "no stored file is named for a file or diff opened whole");
}

/** Asserts a received result is a preview of an over-cap result that counts as other
 * output: inside the cap, holding the first line but not the middle line, and naming a
 * stored file that holds the whole result over the cap, middle line included. */
function assertPreviewed(received: string, prefix: string): void {
	assert.ok(Buffer.byteLength(received, "utf8") <= CAP, "the preview fits inside the cap");
	assert.ok(received.includes(`${prefix}-FIRST-LINE`), "the preview holds the first line");
	assert.ok(!received.includes(`${prefix}-MIDDLE-LINE`), "the middle line stays out of the preview, which no preview inside the cap carries");
	const stored = fs.readFileSync(storedPathOf(received), "utf8");
	assert.ok(Buffer.byteLength(stored, "utf8") > CAP, "the stored file holds the whole result over the cap");
	assert.ok(stored.includes(`${prefix}-MIDDLE-LINE`), "the stored file holds the middle line the preview omitted");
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

/** One version of a diffed file: a marked first line, filler lines in `fill`, a marked
 * middle line, more filler, and a marked last line, every marker carrying the version's
 * tag, so two versions differ on every line and their diff carries every line twice. */
function diffVersion(tag: string, fill: string): string {
	const lines = [
		`${tag}-FIRST-LINE diff beginning`,
		...fillerLines(1, 250, fill),
		`${tag}-MIDDLE-LINE diff middle`,
		...fillerLines(251, 500, fill),
		`${tag}-LAST-LINE diff ending`,
	];

	return lines.join("\n");
}

/** A multi-line payload over the cap: a marked first line, filler lines, a marked
 * middle line no preview inside the cap may carry whole, and a marked last line. */
function multiLinePayload(): string {
	const lines = [
		"FIRST-LINE tool result beginning",
		...fillerLines(1, 300, "a"),
		"MIDDLE-SENTINEL only the stored file holds this line",
		...fillerLines(301, 600, "a"),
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
	assert.ok(preview.includes("603 lines"), "the preview names the line count");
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
	const lines = ["FAILED-FIRST-LINE tool result beginning", ...fillerLines(1, 600, "b")];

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
	const lines = ["FIRST-LINE tool result beginning", ...fillerLines(1, 600, "a")];

	lines.push(`${"x".repeat(3000)} LAST-LINE-END tool result ending`);
	const payload = `${lines.join("\n")}\n`;
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic result ending in a newline is over the cap");

	const { received: preview } = await runPayload(payload, "FIRST-LINE");

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview fits inside the cap");
	assert.ok(preview.includes("FIRST-LINE tool result beginning"), "the preview holds the first line");
	assert.ok(preview.includes("LAST-LINE-END tool result ending"), "the preview holds the ending of the very long last line, past the trailing empty line");
});

void test("a failed result whose error line is very long keeps the error ending in the preview", async () => {
	const lines = ["FAILED-FIRST-LINE tool result beginning", ...fillerLines(1, 600, "b")];

	lines.push(`${"y".repeat(3000)} ERROR-END synthetic failure at the end of the result`);
	const payload = lines.join("\n");
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic failed result is over the cap");

	const { received: preview } = await runPayload(payload, "FAILED-FIRST-LINE", true);

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview of a failed result fits inside the cap");
	assert.ok(preview.includes("FAILED-FIRST-LINE tool result beginning"), "the preview still holds the first line");
	assert.ok(preview.includes("ERROR-END synthetic failure at the end of the result"), "the error ending stays visible past pi's exit-status line and the very long error line");
});

void test("a tool result whose very long line follows a short first line keeps the long line's beginning in the preview", async () => {
	const lines = ["HEAD-SHORT-LINE tool result beginning", `LONG-SECOND-BEGIN ${"z".repeat(3000)}`, ...fillerLines(1, 600, "a")];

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
	const lines = [`LONG-FIRST-BEGIN ${"z".repeat(3000)}`, ...fillerLines(1, 600, "a")];

	lines.push("LAST-LINE tool result ending");
	const payload = lines.join("\n");
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic result is over the cap");

	const { received: preview } = await runPayload(payload, "LONG-FIRST-BEGIN");

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview fits inside the cap");
	assert.ok(preview.includes("LONG-FIRST-BEGIN"), "the preview holds the beginning of the very long first line");
	assert.ok(preview.includes("LAST-LINE tool result ending"), "the preview holds the last line");
});

void test("a tool result that is one very long line reaches the model as a preview holding its beginning and its ending", async () => {
	const payload = `LONG-LINE-BEGIN ${"é".repeat(10_000)} LONG-LINE-END`;
	assert.ok(Buffer.byteLength(payload, "utf8") > CAP, "the synthetic long line is over the cap");

	const { received: preview } = await runPayload(payload, "LONG-LINE-BEGIN");

	assert.ok(Buffer.byteLength(preview, "utf8") <= CAP, "the preview of a long line fits inside the cap in bytes");
	assert.ok(preview.includes("LONG-LINE-BEGIN"), "the preview holds the beginning of the long line");
	assert.ok(preview.includes("LONG-LINE-END"), "the preview holds the ending of the long line");
	assert.ok(preview.includes(String(Buffer.byteLength(payload, "utf8"))), "the preview names the total byte size");
	assert.ok(preview.includes("1 line"), "the preview names the line count of one");
});

void test("a file over the cap opened with the read tool reaches the model unchanged", async () => {
	const payload = wholeFilePayload("READ-FILE");

	const { received } = await runScripted("READ-FILE-FIRST-LINE", (machine) => {
		const file = path.join(machine.repo, "notes.txt");
		fs.writeFileSync(file, payload);

		return [{ read: file }, { text: "answered" }];
	});

	assert.equal(received, payload, "the file opened with the read tool reaches the model unchanged, byte for byte");
});

void test("a file over the cap printed by cat reaches the model unchanged", async () => {
	const payload = wholeFilePayload("CAT-FILE");

	const { received } = await runScripted("CAT-FILE-FIRST-LINE", (machine) => {
		const file = path.join(machine.repo, "notes.txt");
		fs.writeFileSync(file, payload);

		return [{ bash: `cat '${file}'` }, { text: "answered" }];
	});

	assert.equal(received, payload, "the file printed by cat reaches the model unchanged, byte for byte");
});

void test("a file over the cap printed by sed -n reaches the model unchanged", async () => {
	const payload = wholeFilePayload("SED-FILE");

	const { received } = await runScripted("SED-FILE-FIRST-LINE", (machine) => {
		const file = path.join(machine.repo, "notes.txt");
		fs.writeFileSync(file, payload);

		return [{ bash: `sed -n '1,1000p' '${file}'` }, { text: "answered" }];
	});

	assert.equal(received, payload, "the file printed by sed -n reaches the model unchanged, byte for byte");
});

void test("a file over the cap printed by cat after a change of folder reaches the model unchanged", async () => {
	const payload = wholeFilePayload("CD-FILE");

	const { received } = await runScripted("CD-FILE-FIRST-LINE", (machine) => {
		const folder = path.join(machine.repo, "sub");
		fs.mkdirSync(folder, { recursive: true });
		fs.writeFileSync(path.join(folder, "notes.txt"), payload);

		return [{ bash: `cd '${folder}' && cat notes.txt` }, { text: "answered" }];
	});

	assertWhole(received, "CD-FILE");
});

void test("a file over the cap printed by cat between labels reaches the model unchanged", async () => {
	const payload = wholeFilePayload("LABEL-FILE");

	const { received } = await runScripted("LABEL-FILE-FIRST-LINE", (machine) => {
		const file = path.join(machine.repo, "notes.txt");
		fs.writeFileSync(file, payload);

		return [{ bash: `echo LABEL-BEFORE; cat '${file}'; echo LABEL-AFTER` }, { text: "answered" }];
	});

	assertWhole(received, "LABEL-FILE");
	assert.ok(received.includes("LABEL-BEFORE"), "the label before the file reaches the model");
	assert.ok(received.includes("LABEL-AFTER"), "the label after the file reaches the model");
});

void test("a file over the cap printed by cat piped into head reaches the model unchanged", async () => {
	const payload = wholeFilePayload("PIPE-FILE");

	const { received } = await runScripted("PIPE-FILE-FIRST-LINE", (machine) => {
		const file = path.join(machine.repo, "notes.txt");
		fs.writeFileSync(file, payload);

		return [{ bash: `cat '${file}' | head -n 1000` }, { text: "answered" }];
	});

	assertWhole(received, "PIPE-FILE");
});

void test("a diff over the cap printed by git show reaches the model unchanged", async () => {
	const payload = wholeFilePayload("SHOW-FILE");

	const { received } = await runScripted("SHOW-FILE-FIRST-LINE", (machine) => {
		commitNotes(machine.repo, `${payload}\n`);

		return [{ bash: "git show HEAD" }, { text: "answered" }];
	});

	assertWhole(received, "SHOW-FILE");
});

void test("a diff over the cap printed by git diff reaches the model unchanged", async () => {
	const before = `${diffVersion("DIFF-OLD", "a")}\n`;
	const after = `${diffVersion("DIFF-NEW", "b")}\n`;

	const { received } = await runScripted("DIFF-NEW-FIRST-LINE", (machine) => {
		commitNotes(machine.repo, before);
		fs.writeFileSync(path.join(machine.repo, "notes.txt"), after);

		return [{ bash: "git diff" }, { text: "answered" }];
	});

	assert.ok(Buffer.byteLength(received, "utf8") > CAP, "the diff reaching the model is over the other-output cap, so only the file-or-diff rule passes it unchanged");
	assert.ok(received.includes("DIFF-NEW-FIRST-LINE"), "the diff holds the new first line whole");
	assert.ok(received.includes("DIFF-NEW-MIDDLE-LINE"), "the diff holds the new middle line whole, which no preview inside the cap carries");
	assert.ok(received.includes("DIFF-NEW-LAST-LINE"), "the diff holds the new last line whole");
	assert.ok(!received.includes("stored in full"), "no stored file is named for a diff printed whole");
});

void test("a command that opens a file and also runs something else counts as other output over the cap", async () => {
	const payload = wholeFilePayload("MIXED-FILE");

	const { received: preview } = await runScripted("MIXED-FILE-FIRST-LINE", (machine) => {
		const file = path.join(machine.repo, "notes.txt");
		fs.writeFileSync(file, `${payload}\n`);

		return [{ bash: `cat '${file}'; wc -l '${file}'` }, { text: "answered" }];
	});

	assertPreviewed(preview, "MIXED-FILE");
	const stored = fs.readFileSync(storedPathOf(preview), "utf8");
	assert.ok(stored.includes("603"), "the stored file holds the wc line count the command also ran");
});

void test("a command after a comment ending in an apostrophe counts as other output over the cap", async () => {
	const payload = wholeFilePayload("COMMENT-FILE");

	const { received: preview } = await runScripted("COMMENT-FILE-FIRST-LINE", (machine) => {
		const file = path.join(machine.repo, "notes.txt");
		fs.writeFileSync(file, payload);
		addNpmTest(machine.repo);

		return [{ bash: `cat '${file}' # don't\nnpm test` }, { text: "answered" }];
	});

	assertPreviewed(preview, "COMMENT-FILE");
	const stored = fs.readFileSync(storedPathOf(preview), "utf8");
	assert.ok(stored.includes("notes.txt"), "the stored file holds what the command after the comment also ran");
});

void test("env before a file counts as other output over the cap", async () => {
	const payload = wholeFilePayload("ENV-FILE");

	const { received: preview } = await runScripted("ENV-FILE-FIRST-LINE", (machine) => {
		const file = path.join(machine.repo, "notes.txt");
		fs.writeFileSync(file, payload);

		return [{ bash: `env; cat '${file}'` }, { text: "answered" }];
	});

	assertPreviewed(preview, "ENV-FILE");
	const stored = fs.readFileSync(storedPathOf(preview), "utf8");
	assert.ok(stored.includes("PATH="), "the stored file holds the environment env also printed");
});

void test("a file reached through a command substitution in a redirect counts as other output over the cap", async () => {
	const payload = wholeFilePayload("SUBST-FILE");

	const { received: preview } = await runScripted("SUBST-FILE-FIRST-LINE", (machine) => {
		fs.writeFileSync(path.join(machine.repo, "notes.txt"), payload);
		addNpmTest(machine.repo);

		return [{ bash: "cat < $(npm test)" }, { text: "answered" }];
	});

	assertPreviewed(preview, "SUBST-FILE");
});

void test("a diff piped into head with stderr dropped reaches the model unchanged", async () => {
	const payload = `${diffVersion("HEAD-PIPE", "aa")}\n`;

	const { received } = await runScripted("HEAD-PIPE-FIRST-LINE", (machine) => {
		commitNotes(machine.repo, payload);

		return [{ bash: "git show HEAD | head -400 2>/dev/null" }, { text: "answered" }];
	});

	assert.ok(Buffer.byteLength(received, "utf8") > CAP, "the diff piped into head reaching the model is over the other-output cap, so only the file-or-diff rule passes it unchanged");
	assert.ok(received.includes("HEAD-PIPE-FIRST-LINE"), "the diff holds the first line whole");
	assert.ok(received.includes("HEAD-PIPE-MIDDLE-LINE"), "the diff holds the middle line within the head count whole, which no preview inside the cap carries");
	assert.ok(!received.includes("HEAD-PIPE-LAST-LINE"), "head cut the diff at 400 lines, so the last line is not there");
	assert.ok(!received.includes("stored in full"), "no stored file is named for a diff piped into a line picker");
});

void test("a file piped into sed -n with two scripts reaches the model unchanged", async () => {
	const payload = wholeFilePayload("SED-PIPE-FILE");

	const { received } = await runScripted("SED-PIPE-FILE-FIRST-LINE", (machine) => {
		const file = path.join(machine.repo, "notes.txt");
		fs.writeFileSync(file, payload);

		return [{ bash: `cat '${file}' | sed -n -e '1,300p' -e '301,603p'` }, { text: "answered" }];
	});

	assertWhole(received, "SED-PIPE-FILE");
});

void test("the preview names the 16KB cap and says the stored file comes whole up to 50KB when opened", async () => {
	const { received: preview } = await runPayload(multiLinePayload(), "FIRST-LINE");

	assert.ok(preview.includes("16KB"), "the preview names the 16KB cap");
	assert.ok(preview.includes("Opening the stored file brings it whole, up to 50KB"), "the preview says the stored file comes whole up to 50KB when opened");
});
