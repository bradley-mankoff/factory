/**
 * Ask reminder: a Manager that ends its turn with a question to the person in prose and no
 * Ask put in during that turn (fac-mre8.36).
 *
 * The seam is the pi extension in a Manager's session, driven the way a Manager drives it:
 * pi in RPC mode with the extension and the reply-test provider, which a test scripts to
 * answer with a question or run `factory ask` through the bash tool first (the stand-in
 * `factory` on PATH takes that call). The provider records the conversation each request
 * carried, so a test reads the reminder reaching the model. The module's two pure
 * decisions (whether a final message's last paragraph carries a question mark, and
 * whether a shell command runs `factory ask`) are tested through its own interface with
 * known-good literals.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";
import { lastParagraphHasQuestionMark, runsFactoryAsk } from "../project-manager/ask-reminder.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const askReminder = path.join(repoRoot, "project-manager", "ask-reminder.ts");
const testProvider = path.join(repoRoot, "tests", "fixtures", "reply-test-provider.ts");

/** How long a test waits before saying no reminder arrived. */
const QUIET_MS = 1500;

/** The final message from the pm-alexandria session of 2026-12-11 that motivated fac-mre8.36. */
const INCIDENT_TEXT =
	"One question: **Should I delete the 351 GB of official files already on the T7?** {{The half-finished set is useless without the rest.|The half-finished set is in `models/llm/amazon-ergo`. Nothing can run it without the remaining 275 GB, so deleting it only frees space.}} Suggested: yes.";

/** One model request the test provider answered: the text of each message it was sent. */
type Request = { messages: Array<string> };

const conversation = (request: Request): string => request.messages.join("\n");

void test("a final message whose last paragraph contains a question mark is read as asking a question", () => {
	assert.equal(lastParagraphHasQuestionMark("Should I delete the files?"), true);
	assert.equal(lastParagraphHasQuestionMark("I found the files.\n\nShould I delete them?"), true);
	assert.equal(lastParagraphHasQuestionMark("**Should I delete them?**"), true, "a question bolded whole still carries a question mark");
	assert.equal(lastParagraphHasQuestionMark("Should I go ahead? (Suggested: yes)"), true, "a suggested answer after the question mark is still part of the question");
	assert.equal(
		lastParagraphHasQuestionMark(INCIDENT_TEXT),
		true,
		"the pm-alexandria incident that motivated the reminder is still caught",
	);
});

void test("a final message whose last paragraph has no question mark is read as asking no question", () => {
	assert.equal(lastParagraphHasQuestionMark("Done. The files are listed."), false);
	assert.equal(lastParagraphHasQuestionMark("Should I delete them?\n\nI will go on either way."), false, "a question before the last paragraph is not the ending");
	assert.equal(lastParagraphHasQuestionMark(""), false);
});

void test("a shell command that runs factory ask is recognised as putting an Ask in", () => {
	assert.equal(runsFactoryAsk('factory ask fac-1 decision "Ship it?"'), true);
	assert.equal(runsFactoryAsk('cd repo && factory ask fac-1 gate "Ship it?"'), true);
	assert.equal(runsFactoryAsk('/home/me/.local/share/factory/bin/factory ask fac-1 decision "Ship it?"'), true);
});

void test("a shell command that only names factory ask is not recognised as putting an Ask in", () => {
	assert.equal(runsFactoryAsk("factory asks --json"), false, "listing the Asks puts none in");
	assert.equal(runsFactoryAsk('echo "factory ask fac-1"'), false, "naming the command in a sentence runs nothing");
	assert.equal(runsFactoryAsk("bd show fac-1"), false);
});

type Step = { text: string } | { bash: string };

type Machine = {
	dir: string;
	home: string;
	repo: string;
	agentDir: string;
	log: string;
	script: string;
	factoryLog: string;
	/** The pane name exported as FACTORY_PM_AGENT, or null for a session with none. */
	agent: string | null;
};

/** One temporary Mac for one test: a repo pi runs in, the stand-in factory, and the replies
 * the test provider is scripted to make. */
function makeMachine(steps: Array<Step>, agent: string | null = "pm-calc"): Machine {
	const dir = scratchDir("factory-ask-reminder-");
	const home = path.join(dir, "home");
	const repo = path.join(dir, "repo");
	const bin = path.join(dir, "bin");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	fs.mkdirSync(path.join(dir, "pi-agent"), { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	const factoryLog = path.join(dir, "factory.log");
	fs.writeFileSync(
		path.join(bin, "factory"),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> "$FACTORY_STUB_LOG"\nexit 0\n`,
	);
	fs.chmodSync(path.join(bin, "factory"), 0o755);
	const script = path.join(dir, "script.json");
	fs.writeFileSync(script, `${JSON.stringify(steps)}\n`);

	return {
		dir,
		home,
		repo,
		agentDir: path.join(dir, "pi-agent"),
		log: path.join(dir, "requests.jsonl"),
		script,
		factoryLog,
		agent,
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

/** pi itself, found on the test's own PATH: the child's PATH names the stand-ins first. */
function piOnPath(): string {
	const found = (process.env.PATH ?? "")
		.split(":")
		.map((entry) => path.join(entry, "pi"))
		.find((file) => fs.existsSync(file));

	if (!found) {throw new Error("the tests need pi on PATH");}

	return found;
}

/** Wait the given number of milliseconds, for polling a session or a file. */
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

/** A pi session in RPC mode with the extension under test and the scripted provider. */
function startPi(machine: Machine) {
	const inherited = (process.env.PATH ?? "")
		.split(":")
		.filter((entry) => entry && !fs.existsSync(path.join(entry, "factory")));

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: machine.home,
		PATH: `${path.join(machine.dir, "bin")}:${inherited.join(":")}`,
		PI_CODING_AGENT_DIR: machine.agentDir,
		PI_SKIP_VERSION_CHECK: "1",
		PI_OFFLINE: "1",
		PI_TELEMETRY: "0",
		REPLY_TEST_LOG: machine.log,
		REPLY_TEST_SCRIPT: machine.script,
		FACTORY_STUB_LOG: machine.factoryLog,
	};

	if (machine.agent !== null) {env.FACTORY_PM_AGENT = machine.agent;}
	else {delete env.FACTORY_PM_AGENT;}

	delete env.WORKFLOW_ID;
	delete env.NODE_OPTIONS;

	const child: ChildProcess = spawn(
		piOnPath(),
		[
			"--mode",
			"rpc",
			"-ne",
			"-ns",
			"-np",
			"-nc",
			"--no-mcp",
			"-e",
			askReminder,
			"-e",
			testProvider,
			"--model",
			"reply-test/reply",
		],
		{ cwd: machine.repo, stdio: ["pipe", "pipe", "pipe"], env },
	);

	child.stdin?.on("error", () => {});

	let buffer = "";
	let settled = 0;
	let sent = 0;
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

	/** Sends one prompt; the turn it starts is read back through the provider log. */
	const prompt = (message: string): void => {
		child.stdin!.write(`${JSON.stringify({ type: "prompt", message, id: `p${++sent}` })}\n`);
	};

	/** Waits until the test provider has answered `count` requests, then returns them all. */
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

	/** Waits until `count` runs have settled. */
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

void test("a Manager that ends its turn with a question and no Ask is sent one reminder follow-up", async () => {
	const machine = makeMachine([{ text: INCIDENT_TEXT }, { text: "answered" }]);
	const pi = startPi(machine);

	try {
		pi.prompt("What did you find on the T7?");
		const [, reminded] = await pi.waitForRequests(2);
		await pi.waitForSettled(2);
		const sent = conversation(reminded);

		assert.ok(sent.includes("put it in with factory ask"), `the reminder says to put the question in with factory ask: ${sent}`);
		assert.ok(sent.includes("show it in full"), "the reminder says to show the question in full");
		assert.ok(sent.includes("otherwise go on"), "the reminder says to go on when the question does not wait on the person");
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 2, "exactly one reminder follow-up was sent");
	} finally {
		await pi.stop();
	}
});

void test("a Manager that ends its turn without a question is sent no reminder", async () => {
	const machine = makeMachine([{ text: "Done. The files are listed above." }]);
	const pi = startPi(machine);

	try {
		pi.prompt("List the files on the T7.");
		await pi.waitForRequests(1);
		await pi.waitForSettled(1);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "no follow-up starts");
	} finally {
		await pi.stop();
	}
});

void test("a Manager whose question is not in its last paragraph is sent no reminder", async () => {
	const machine = makeMachine([{ text: "Should I delete them?\n\nI will go on either way." }]);
	const pi = startPi(machine);

	try {
		pi.prompt("What about the files on the T7?");
		await pi.waitForRequests(1);
		await pi.waitForSettled(1);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "no follow-up starts");
	} finally {
		await pi.stop();
	}
});

void test("a Manager that put an Ask in during its turn is sent no reminder", async () => {
	const machine = makeMachine([
		{ bash: 'factory ask fac-1 decision "Should I delete the 351 GB on the T7?"' },
		{ text: "Should I delete the 351 GB on the T7?" },
	]);

	const pi = startPi(machine);

	try {
		pi.prompt("What did you find on the T7?");
		const [, after] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		assert.ok(
			fs.readFileSync(machine.factoryLog, "utf8").includes("ask fac-1 decision Should I delete the 351 GB on the T7?"),
			"the turn ran factory ask",
		);
		assert.ok(!conversation(after).includes("show it in full"), "no reminder was sent");
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 2, "no follow-up starts after the Ask turn");
	} finally {
		await pi.stop();
	}
});

void test("the reminder turn itself is not reminded again when it also ends in a question", async () => {
	const machine = makeMachine([
		{ text: "Should I delete them?" },
		{ text: "Should I delete them?" },
	]);

	const pi = startPi(machine);

	try {
		pi.prompt("What about the files?");
		await pi.waitForRequests(2);
		await pi.waitForSettled(2);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 2, "one reminder per question-ending turn, not a loop");
	} finally {
		await pi.stop();
	}
});

void test("a session that is not a Manager's is sent no reminder", async () => {
	const machine = makeMachine([{ text: "Should I delete them?" }], null);
	const pi = startPi(machine);

	try {
		pi.prompt("What about the files?");
		await pi.waitForRequests(1);
		await pi.waitForSettled(1);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "no follow-up starts");
	} finally {
		await pi.stop();
	}
});

void test("the GM's session is sent no reminder, since the GM sits over the Managers", async () => {
	const machine = makeMachine([{ text: "Should I dispatch the Managers?" }], "gm");
	const pi = startPi(machine);

	try {
		pi.prompt("Which Managers should we set going?");
		await pi.waitForRequests(1);
		await pi.waitForSettled(1);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "no follow-up starts for the GM");
	} finally {
		await pi.stop();
	}
});
