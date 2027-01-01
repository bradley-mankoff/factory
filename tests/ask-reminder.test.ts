/**
 * Ask reminder: a Manager that ends its turn with a question to the person in prose and no
 * Ask put in during that turn (fac-mre8.36).
 *
 * The seam is the pi extension in a Manager's session, driven the way a Manager drives it:
 * pi in RPC mode with the extension and the reply-test provider, which a test scripts to
 * answer with a question or run `factory ask` through the bash tool first (the stand-in
 * `factory` on PATH takes that call). The provider records the conversation each request
 * carried, so a test reads the reminder reaching the model. The module's pure
 * decisions (whether a final message's last paragraph carries a question mark, whether
 * a shell command runs `factory ask`, whether it closes a Bead, and which answered
 * Asks it names as whole words) are tested through its own interface with known-good
 * literals.
 *
 * The close notice is tested at the same seam (fac-as77.126.2): a test scripts a
 * `bd close` through the bash tool, with a stand-in `bd` answering it and a stand-in
 * `factory asks` listing the Asks the test names, and reads the line the extension
 * added to the tool result the model sees next.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { managerPiSpawn } from "./fixtures/manager-pi.ts";
import { scratchDir } from "./fixtures/scratch.ts";
import {
	answeredAsksNamed,
	closesBead,
	lastParagraphHasQuestionMark,
	runsFactoryAsk,
	showsOwnWaitingQuestion,
} from "../project-manager/ask-reminder.ts";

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

void test("a shell command that closes a Bead is recognised as closing one", () => {
	assert.equal(closesBead("bd close fac-1"), true);
	assert.equal(closesBead('bd close fac-1 fac-2 --reason "done"'), true);
	assert.equal(closesBead("cd repo && bd close fac-1"), true);
	assert.equal(closesBead("/home/me/.local/bin/bd close fac-1"), true);
	assert.equal(closesBead("bd -C repo close fac-1"), true);
	assert.equal(closesBead("bd --mem-profile profile.out close fac-1"), true);
	assert.equal(closesBead("bd update fac-1 --status closed"), true);
	assert.equal(closesBead("bd update fac-1 --status=closed"), true);
});

void test("a shell command that closes no Bead is not recognised as closing one", () => {
	assert.equal(closesBead("bd show fac-1"), false);
	assert.equal(closesBead("bd reopen fac-1"), false);
	assert.equal(closesBead("bd --mem-profile close fac-1"), false, "a global flag's value naming close closes nothing");
	assert.equal(closesBead("bd update fac-1 --status open"), false);
	assert.equal(closesBead("bd update fac-1 --title closed"), false, "the word closed as another field's value closes nothing");
	assert.equal(closesBead('echo "bd close fac-1"'), false, "naming bd close in prose closes nothing");
	assert.equal(closesBead("factory asks --json"), false);
});

void test("the answered Asks a closing command names as whole words are the ones it names", () => {
	const asks = [
		{ bead: "fac-1", kind: "decision", status: "answered" },
		{ bead: "fac-12", kind: "spec-review", status: "answered" },
		{ bead: "fac-1.2", kind: "decision", status: "answered" },
		{ bead: "fac-2", kind: "decision", status: "open" },
	];

	const named = (command: string): Array<string> => answeredAsksNamed(command, asks).map((ask) => ask.bead);

	assert.deepEqual(named("bd close fac-1"), ["fac-1"]);
	assert.deepEqual(named("bd close fac-12"), ["fac-12"], "fac-12 is not fac-1 named as a whole word");
	assert.deepEqual(named("bd close fac-1.2"), ["fac-1.2"], "a child Bead's id is not its parent's named as a whole word");
	assert.deepEqual(named("bd update fac-12 --status=closed"), ["fac-12"]);
	assert.deepEqual(named("bd close fac-1 fac-12"), ["fac-1", "fac-12"], "one close naming two answered Beads names both");
	assert.deepEqual(named('bd close "fac-1"'), ["fac-1"], "a quoted Bead id is still named as a whole word");
	assert.deepEqual(named("bd close fac-2"), [], "an open Ask is not an answered one");
	assert.deepEqual(named("bd close fac-9"), [], "a Bead the answered list does not name gets no notice");
	assert.deepEqual(named("bd show fac-1"), [], "other commands get no notice");
	assert.deepEqual(named('echo "bd close fac-1"'), [], "bd close mentioned in prose gets no notice");
});

/** A question already waiting in the Manager's own name, as a program put it. */
const WAITING_QUESTION = "Move develop onto main? Develop carries Build the Epic work that main does not.";

/** The open Asks a stand-in `factory asks` lists for the waiting-question tests. */
const ownWaitingAsk = (overrides: { question?: string; asking_pane?: string | null; status?: string } = {}) => ({
	bead: "fac-1",
	kind: "landing",
	status: "open",
	question: WAITING_QUESTION,
	asking_pane: "pm-calc",
	...overrides,
});

void test("a final message showing whole a question that waits in its own name is read as showing it", () => {
	const asks = [ownWaitingAsk()];

	assert.equal(showsOwnWaitingQuestion(WAITING_QUESTION, asks, "pm-calc"), true, "the question shown whole in its own words");
	assert.equal(showsOwnWaitingQuestion(`One question:\n\n${WAITING_QUESTION}`, asks, "pm-calc"), true, "a lead-in line before the question shown whole");
	assert.equal(
		showsOwnWaitingQuestion("> **Move develop onto main?**\n> Develop carries Build the Epic\n> work that main does not.", asks, "pm-calc"),
		true,
		"bold marks, a quote bar and different line breaks are ignored",
	);
	assert.equal(showsOwnWaitingQuestion("Move  develop\nonto main?   Develop carries Build the Epic work\nthat main does not.", asks, "pm-calc"), true, "spacing and line breaks are ignored");
	assert.equal(showsOwnWaitingQuestion("Should I delete the files on the T7?", asks, "pm-calc"), false, "a different question is not the waiting one shown");
	assert.equal(showsOwnWaitingQuestion(`${WAITING_QUESTION}\n\nShould I delete the files on the T7?`, asks, "pm-calc"), false, "the waiting question shown beside a different question still earns the reminder");
	assert.equal(showsOwnWaitingQuestion("Move develop onto main?", asks, "pm-calc"), false, "only part of the waiting question shown is not the whole of it");
	assert.equal(showsOwnWaitingQuestion(WAITING_QUESTION, [ownWaitingAsk({ asking_pane: "pm-other" })], "pm-calc"), false, "a question asked by another Manager is not in its own name");
	assert.equal(showsOwnWaitingQuestion(WAITING_QUESTION, [ownWaitingAsk({ asking_pane: null })], "pm-calc"), false, "a question naming no asking Manager is not in its own name");
	assert.equal(showsOwnWaitingQuestion(WAITING_QUESTION, [ownWaitingAsk({ status: "answered" })], "pm-calc"), false, "an answered question no longer waits");
	assert.equal(showsOwnWaitingQuestion(WAITING_QUESTION, [], "pm-calc"), false, "no waiting question means nothing is shown");
	assert.equal(
		showsOwnWaitingQuestion(`You asked: why is the hand raised? A program put this question.\n\n${WAITING_QUESTION}`, asks, "pm-calc"),
		true,
		"a question mark in an earlier paragraph does not hide the waiting question shown in the last",
	);
	const listed = [ownWaitingAsk({ question: "Which should win?\n1. The list.\n2. The table?" })];

	assert.equal(
		showsOwnWaitingQuestion("Which should win?\n**1.** The list.\n**2.** The table?", listed, "pm-calc"),
		true,
		"bold marks around list numbers are ignored",
	);
	assert.equal(
		showsOwnWaitingQuestion("Which should win? 1. The list. 2. The table?", listed, "pm-calc"),
		true,
		"a list written on one line is the list written line by line",
	);
	assert.equal(
		showsOwnWaitingQuestion("Move to version 4. Shall I?", [ownWaitingAsk({ question: "Move to version 3. Shall I?" })], "pm-calc"),
		false,
		"a different number ending a sentence is a different question",
	);
	assert.equal(
		showsOwnWaitingQuestion("Which wins?\n1. The list.\n2. The table?", [ownWaitingAsk({ question: "Which wins? 1. The list. 2. The table?" })], "pm-calc"),
		true,
		"a list recorded on one line is the list written line by line",
	);

	const dashed = [ownWaitingAsk({ question: "Keep the list - or the table? Choose one." })];

	assert.equal(
		showsOwnWaitingQuestion("Keep the list\n- or the table? Choose one.", dashed, "pm-calc"),
		true,
		"a line broken before a dash does not lose the dash from one text only",
	);
	assert.equal(
		showsOwnWaitingQuestion("Keep the list - or the table? Choose one.", [ownWaitingAsk({ question: "Keep the list\n- or the table? Choose one." })], "pm-calc"),
		true,
		"a dash recorded at a line break is the dash written in one line",
	);
});

void test("with PLAIN_WORDS on, the waiting-question check reads the original a Manager wrote, not the version he was shown", () => {
	// As `factory asks --json` lists the Ask on on: `question` is his reworded version, `original` what was written.
	const asks = [ownWaitingAsk({ question: "Plain words: Move develop onto main? Develop carries the work main does not have yet.", original: WAITING_QUESTION })];

	assert.equal(showsOwnWaitingQuestion(WAITING_QUESTION, asks, "pm-calc"), true, "the Manager's own words still count as its waiting question shown whole");
	assert.equal(
		showsOwnWaitingQuestion("Plain words: Move develop onto main? Develop carries the work main does not have yet.", asks, "pm-calc"),
		false,
		"his reworded version standing in a Manager's message is not the question that Manager wrote",
	);
	assert.deepEqual(answeredAsksNamed("bd close fac-1", [ownWaitingAsk({ status: "answered", question: "Plain words: anything", original: WAITING_QUESTION })]).map((ask) => ask.bead), ["fac-1"], "the close reminder still names the answered Ask from the same listing");
});

type Step = { text: string } | { bash: string } | { bashes: Array<string> };

type Machine = {
	dir: string;
	home: string;
	repo: string;
	agentDir: string;
	log: string;
	script: string;
	factoryLog: string;
	bdLog: string;
	asksFile: string;
	asksFails: boolean;
	/** Seconds the stand-in `factory asks` sleeps before it answers, or null for none. */
	asksSleepSeconds: number | null;
	/** The WORKFLOW_ID exported for a Run node session, or null for a session with none. */
	workflowId: string | null;
	/** The pane name exported as FACTORY_PM_AGENT, or null for a session with none. */
	agent: string | null;
};

/** What the stand-in `factory asks` answers, and whether it fails, for one test. */
type MachineOptions = {
	asks?: Array<{ bead: string; kind: string; status: string; question?: string; asking_pane?: string | null }>;
	asksFails?: boolean;
	asksSleepSeconds?: number;
	workflowId?: string;
};

/** One temporary Mac for one test: a repo pi runs in, the stand-in factory, and the replies
 * the test provider is scripted to make. The stand-in `bd` answers every command, and the
 * stand-in `factory asks` prints the Asks this test names, or fails when it says so. */
function makeMachine(steps: Array<Step>, agent: string | null = "pm-calc", options: MachineOptions = {}): Machine {
	const dir = scratchDir("factory-ask-reminder-");
	const home = path.join(dir, "home");
	const repo = path.join(dir, "repo");
	const bin = path.join(dir, "bin");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	fs.mkdirSync(path.join(dir, "pi-agent"), { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	const factoryLog = path.join(dir, "factory.log");
	const bdLog = path.join(dir, "bd.log");
	const asksFile = path.join(dir, "asks.json");
	fs.writeFileSync(asksFile, `${JSON.stringify(options.asks ?? [])}\n`);
	fs.writeFileSync(
		path.join(bin, "factory"),
		[
			"#!/bin/sh",
			`printf '%s\\n' "$*" >> "$FACTORY_STUB_LOG"`,
			`if [ "$1" = "asks" ]; then`,
			`  if [ -n "$FACTORY_STUB_ASKS_FAIL" ]; then`,
			`    printf '%s\\n' "factory asks cannot be read" >&2`,
			"    exit 1",
			"  fi",
			`  [ -n "$FACTORY_STUB_SLEEP" ] && sleep "$FACTORY_STUB_SLEEP"`,
			`  cat "$FACTORY_STUB_ASKS"`,
			"fi",
			"exit 0",
		].join("\n") + "\n",
	);
	fs.chmodSync(path.join(bin, "factory"), 0o755);
	fs.writeFileSync(
		path.join(bin, "bd"),
		[`#!/bin/sh`, `printf '%s\\n' "$*" >> "$BD_STUB_LOG"`, `printf 'bd %s done\\n' "$*"`, "exit 0"].join("\n") + "\n",
	);
	fs.chmodSync(path.join(bin, "bd"), 0o755);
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
		bdLog,
		asksFile,
		asksFails: options.asksFails ?? false,
		asksSleepSeconds: options.asksSleepSeconds ?? null,
		workflowId: options.workflowId ?? null,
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
		FACTORY_STUB_ASKS: machine.asksFile,
		FACTORY_STUB_ASKS_FAIL: machine.asksFails ? "1" : "",
		FACTORY_STUB_SLEEP: machine.asksSleepSeconds === null ? "" : String(machine.asksSleepSeconds),
		BD_STUB_LOG: machine.bdLog,
	};

	if (machine.agent !== null) {env.FACTORY_PM_AGENT = machine.agent;}
	else {delete env.FACTORY_PM_AGENT;}

	if (machine.workflowId !== null) {env.WORKFLOW_ID = machine.workflowId;}
	else {delete env.WORKFLOW_ID;}

	delete env.NODE_OPTIONS;
	// The runner's own Manager and Run numbers never reach the session: a Manager session here
	// names its number the way the launchers do (below), and a Run session marks itself.
	delete env.FACTORY_MANAGER_PID;
	delete env.FACTORY_RUN_PID;

	const piFlags = [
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
	];

	// A Manager session is started as a Manager's own pi; the person's session and a Run
	// step's start pi as they stand.
	const asManager = machine.agent !== null && machine.workflowId === null;
	const spawned = asManager ? managerPiSpawn(piOnPath(), piFlags) : { command: piOnPath(), argv: piFlags };

	const child: ChildProcess = spawn(
		spawned.command,
		spawned.argv,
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
		assert.ok(sent.includes("does not wait on the person, go on"), "the reminder says to go on when the question does not wait on the person");
		assert.ok(sent.includes("where it shows the question in full, do not print the question again"), "the reminder says not to print the question again where the last message shows it in full");
		assert.ok(sent.includes("end with one short line that says it waits for an answer"), "the reminder says to end with one short line that says the question waits");
		assert.ok(sent.includes("Only where it does not, show the question in full now"), "the reminder says to show the question in full only where the last message did not");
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
		assert.ok(!conversation(after).includes("do not print the question again"), "no reminder was sent");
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

/** The answered Ask the close-notice tests' stand-in `factory asks` lists. */
const ANSWERED_ASK = { bead: "fac-1", kind: "decision", status: "answered" };

void test("a Manager closing a Bead that still carries an answered Ask sees one line naming factory acted in the command's output", async () => {
	const machine = makeMachine(
		[{ bash: 'bd close fac-1 --reason "done"' }, { text: "closed" }],
		"pm-calc",
		{ asks: [ANSWERED_ASK] },
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Close fac-1 now that the work is done.");
		const [, afterClose] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterClose);

		assert.ok(seen.includes("bd close fac-1 --reason done done"), `the command's own output still reaches the model: ${seen}`);
		assert.ok(seen.includes("fac-1"), "the line names the Bead");
		assert.ok(seen.includes("decision"), "the line names the Ask's kind");
		assert.ok(seen.includes("factory acted fac-1"), "the line names the command that marks the answer acted on");
		assert.ok(seen.includes("factory asks keeps listing it"), "the line says factory asks keeps listing it until then");
		assert.ok(seen.includes("until you act and run that command"), "the line says it is listed until the Manager acts and runs that command");
		assert.equal(
			fs.readFileSync(machine.factoryLog, "utf8").trim(),
			`asks --project ${fs.realpathSync(machine.repo)} --json`,
			"the answered list is read once, for the Manager's folder, and nothing else is run through factory",
		);
		assert.equal(fs.readFileSync(machine.bdLog, "utf8"), "close fac-1 --reason done\n", "only the Manager's own close ran through bd");
	} finally {
		await pi.stop();
	}
});

void test("with PLAIN_WORDS on, a Manager closing a Bead that still carries an answered Ask sees the same line, from a listing whose question is his version and whose original is what was written", async () => {
	const machine = makeMachine(
		[{ bash: 'bd close fac-1 --reason "done"' }, { text: "closed" }],
		"pm-calc",
		{ asks: [{ ...ANSWERED_ASK, question: "Plain words: Ship it?", original: "Should the writeset land?" }] },
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Close fac-1 now that the work is done.");
		const [, afterClose] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterClose);

		assert.ok(seen.includes("factory acted fac-1"), `the line names the command that marks the answer acted on, from the on listing: ${seen}`);
	} finally {
		await pi.stop();
	}
});

void test("two Bead closes finishing together share one Asks lookup, and both get their notice line", async () => {
	const machine = makeMachine(
		[{ bashes: ["bd close fac-1", "bd close fac-2"] }, { text: "closed" }],
		"pm-calc",
		{
			asks: [ANSWERED_ASK, { bead: "fac-2", kind: "grilling", status: "answered" }],
			asksSleepSeconds: 1,
		},
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Close both Beads.");
		const [, afterClose] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterClose);

		assert.ok(seen.includes("factory acted fac-1"), `the first close got its line: ${seen}`);
		assert.ok(seen.includes("factory acted fac-2"), `the second close got its line: ${seen}`);
		assert.equal(
			fs.readFileSync(machine.factoryLog, "utf8").trim().split("\n").filter(Boolean).length,
			1,
			"the two closes finishing together started one factory asks lookup",
		);
	} finally {
		await pi.stop();
	}
});

void test("a Manager closing a Bead with a --status closed update sees the same line", async () => {
	const machine = makeMachine(
		[{ bash: "bd update fac-1 --status=closed" }, { text: "closed" }],
		"pm-calc",
		{ asks: [ANSWERED_ASK] },
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Close fac-1 with an update.");
		const [, afterClose] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterClose);

		assert.ok(seen.includes("factory acted fac-1"), `the line names factory acted for fac-1: ${seen}`);
		assert.ok(seen.includes("decision"), "the line names the Ask's kind");
	} finally {
		await pi.stop();
	}
});

void test("a Manager closing a Bead the answered list does not name as a whole word sees no added line", async () => {
	const machine = makeMachine(
		[{ bash: "bd close fac-12" }, { text: "closed" }],
		"pm-calc",
		{ asks: [ANSWERED_ASK] },
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Close fac-12.");
		const [, afterClose] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterClose);

		assert.ok(seen.includes("bd close fac-12 done"), `the command's own output still reaches the model: ${seen}`);
		assert.ok(!seen.includes("still carries an answered"), "no line is added for fac-12");
	} finally {
		await pi.stop();
	}
});

void test("a Manager running another command naming an answered Bead sees no added line", async () => {
	const machine = makeMachine(
		[{ bash: "bd show fac-1" }, { text: "shown" }],
		"pm-calc",
		{ asks: [ANSWERED_ASK] },
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Show fac-1.");
		const [, afterShow] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterShow);

		assert.ok(seen.includes("bd show fac-1 done"), `the command's own output still reaches the model: ${seen}`);
		assert.ok(!seen.includes("still carries an answered"), "no line is added for a command that closes nothing");
	} finally {
		await pi.stop();
	}
});

void test("a Manager whose command only mentions bd close in prose sees no added line", async () => {
	const machine = makeMachine(
		[{ bash: 'echo "bd close fac-1"' }, { text: "shown" }],
		"pm-calc",
		{ asks: [ANSWERED_ASK] },
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Print the words bd close fac-1.");
		const [, afterEcho] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterEcho);

		assert.ok(seen.includes("bd close fac-1"), `the command's own output still reaches the model: ${seen}`);
		assert.ok(!seen.includes("still carries an answered"), "no line is added for bd close in prose");
	} finally {
		await pi.stop();
	}
});

void test("a Manager closing a Bead with no answered Ask sees no added line", async () => {
	const machine = makeMachine([{ bash: "bd close fac-1" }, { text: "closed" }]);
	const pi = startPi(machine);

	try {
		pi.prompt("Close fac-1.");
		const [, afterClose] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterClose);

		assert.ok(seen.includes("bd close fac-1 done"), `the command's own output still reaches the model: ${seen}`);
		assert.ok(!seen.includes("still carries an answered"), "an ordinary close stays quiet");
	} finally {
		await pi.stop();
	}
});

void test("the GM closing a Bead that carries an answered Ask sees no added line", async () => {
	const machine = makeMachine(
		[{ bash: "bd close fac-1" }, { text: "closed" }],
		"gm",
		{ asks: [ANSWERED_ASK] },
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Close fac-1.");
		const [, afterClose] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterClose);

		assert.ok(!seen.includes("still carries an answered"), "no line is added in the GM's session");
	} finally {
		await pi.stop();
	}
});

void test("a Run node closing a Bead that carries an answered Ask sees no added line", async () => {
	const machine = makeMachine(
		[{ bash: "bd close fac-1" }, { text: "closed" }],
		"pm-calc",
		{ asks: [ANSWERED_ASK], workflowId: "factory-build" },
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Close fac-1.");
		const [, afterClose] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterClose);

		assert.ok(!seen.includes("still carries an answered"), "no line is added in a Run node");
	} finally {
		await pi.stop();
	}
});

void test("a Manager closing a Bead while factory asks fails sees the command's output unchanged", async () => {
	const machine = makeMachine(
		[{ bash: "bd close fac-1" }, { text: "closed" }],
		"pm-calc",
		{ asks: [ANSWERED_ASK], asksFails: true },
	);

	const pi = startPi(machine);

	try {
		pi.prompt("Close fac-1.");
		const [, afterClose] = await pi.waitForRequests(2);
		await pi.waitForSettled(1);
		const seen = conversation(afterClose);

		assert.ok(seen.includes("bd close fac-1 done"), `the command's own output still reaches the model: ${seen}`);
		assert.ok(!seen.includes("still carries an answered"), "no line is added when factory asks fails");
		assert.ok(!seen.includes("factory asks cannot be read"), "the failure of factory asks does not leak into the output");
	} finally {
		await pi.stop();
	}
});

void test("a Manager that ends its turn showing whole a question already waiting in its own name is sent no reminder", async () => {
	const machine = makeMachine([{ text: WAITING_QUESTION }], "pm-calc", { asks: [ownWaitingAsk()] });
	const pi = startPi(machine);

	try {
		pi.prompt("Show the morning question.");
		await pi.waitForRequests(1);
		await pi.waitForSettled(1);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "no reminder follow-up starts for a question already waiting in its own name and shown whole");
		assert.match(fs.readFileSync(machine.factoryLog, "utf8"), /asks --project .* --json/, "the open Asks were read to know the question waits");
	} finally {
		await pi.stop();
	}
});

void test("a Manager that ends its turn showing its own waiting question with bold marks, a quote bar and different line breaks is sent no reminder", async () => {
	const shown = "> **Move develop onto main?**\n> Develop carries Build the Epic\n> work that main does not.";
	const machine = makeMachine([{ text: shown }], "pm-calc", { asks: [ownWaitingAsk()] });
	const pi = startPi(machine);

	try {
		pi.prompt("Show the morning question.");
		await pi.waitForRequests(1);
		await pi.waitForSettled(1);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "no reminder follow-up starts where line breaks and Markdown marks differ");
	} finally {
		await pi.stop();
	}
});

void test("a Manager that ends its turn asking a different question while its own waiting question stands is sent the reminder", async () => {
	const machine = makeMachine([{ text: "Should I delete the files on the T7?" }, { text: "answered" }], "pm-calc", { asks: [ownWaitingAsk()] });
	const pi = startPi(machine);

	try {
		pi.prompt("What did you find on the T7?");
		const [, reminded] = await pi.waitForRequests(2);
		await pi.waitForSettled(2);
		assert.ok(conversation(reminded).includes("put it in with factory ask"), "the reminder is sent for the different question");
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 2, "exactly one reminder follow-up was sent");
	} finally {
		await pi.stop();
	}
});

void test("a Manager that ends its turn showing whole a waiting question asked by another Manager is sent the reminder", async () => {
	const machine = makeMachine([{ text: WAITING_QUESTION }, { text: "answered" }], "pm-calc", {
		asks: [ownWaitingAsk({ asking_pane: "pm-other" })],
	});

	const pi = startPi(machine);

	try {
		pi.prompt("Show the morning question.");
		const [, reminded] = await pi.waitForRequests(2);
		await pi.waitForSettled(2);
		assert.ok(conversation(reminded).includes("put it in with factory ask"), "the reminder is sent where the waiting question was asked by another Manager");
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 2, "exactly one reminder follow-up was sent");
	} finally {
		await pi.stop();
	}
});

void test("a Manager that ends its turn showing a waiting question is sent the reminder where the open questions cannot be read", async () => {
	const machine = makeMachine([{ text: WAITING_QUESTION }, { text: "answered" }], "pm-calc", {
		asks: [ownWaitingAsk()],
		asksFails: true,
	});

	const pi = startPi(machine);

	try {
		pi.prompt("Show the morning question.");
		const [, reminded] = await pi.waitForRequests(2);
		await pi.waitForSettled(2);
		assert.ok(conversation(reminded).includes("put it in with factory ask"), "the reminder is sent as today where factory asks cannot be read");
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 2, "exactly one reminder follow-up was sent");
	} finally {
		await pi.stop();
	}
});

void test("a Manager that ends its turn with a question mark in an earlier paragraph and its own waiting question shown whole in the last is sent no reminder", async () => {
	const shown = `You asked: why is the hand raised? A program put this question.\n\n${WAITING_QUESTION}`;
	const machine = makeMachine([{ text: shown }], "pm-calc", { asks: [ownWaitingAsk()] });
	const pi = startPi(machine);

	try {
		pi.prompt("Show the morning question.");
		await pi.waitForRequests(1);
		await pi.waitForSettled(1);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "no reminder follow-up starts where an earlier paragraph carries a question mark");
	} finally {
		await pi.stop();
	}
});

void test("a Manager that ends its turn showing its own waiting question with bold list numbers is sent no reminder", async () => {
	const question = "Which should win?\n1. The list.\n2. The table?";
	const shown = "Which should win?\n**1.** The list.\n**2.** The table?";
	const machine = makeMachine([{ text: shown }], "pm-calc", { asks: [ownWaitingAsk({ question })] });
	const pi = startPi(machine);

	try {
		pi.prompt("Show the clash question.");
		await pi.waitForRequests(1);
		await pi.waitForSettled(1);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "no reminder follow-up starts where bold list numbers differ");
	} finally {
		await pi.stop();
	}
});
