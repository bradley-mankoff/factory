/**
 * Scout lookups: the gate that keeps a Scout from finishing before it has used each
 * lookup its task named as required (fac-60v.20.6).
 *
 * The seam is the pi extension in a session, driven the way a Scout run drives it: pi
 * in RPC mode with the extension and the reply-test provider, the stand-in model that
 * only ever answers text and so never uses a lookup. A task that names a required
 * lookup must be sent back naming it, and must settle only once the send-backs are
 * spent; a task that names none, and a session that is not a Scout's, must settle at
 * once. The pure decision the gate is built on, which lookups a task requires, what one
 * tool call evidences and which required ones are still missing, is tested through the
 * module's own interface with known-good literals.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
	evidencedFromBash,
	evidencedLookups,
	hasCommand,
	missingLookups,
	normalizeLookup,
	requiredLookupsOf,
} from "../project-manager/scout-lookups.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const scoutLookups = path.join(repoRoot, "project-manager", "scout-lookups.ts");
const testProvider = path.join(repoRoot, "tests", "fixtures", "reply-test-provider.ts");

void test("the task names its required lookups in one line each", () => {
	assert.deepEqual(requiredLookupsOf("Lookups you must use: web_search, code-review-graph"), [
		"web_search",
		"code-review-graph",
	]);
});

void test("the required line tolerates case, spacing and repeats across lines", () => {
	assert.deepEqual(
		requiredLookupsOf(
			"  lookups YOU must USE:  web_search ,Web_Search\nLookups you must use: rg\nWhat calls foo?",
		),
		["web_search", "rg"],
	);
});

void test("a task with no required line requires nothing", () => {
	assert.deepEqual(requiredLookupsOf("What calls foo? Use the lookup that fits."), []);
	assert.deepEqual(requiredLookupsOf(""), []);
});

void test("a pi tool call evidences the tool by name", () => {
	assert.deepEqual(evidencedLookups("web_search", undefined), ["web_search"]);
	assert.deepEqual(evidencedLookups("get_search_content", undefined), ["get_search_content"]);
});

void test("a bash call evidences the program each of its parts runs", () => {
	assert.deepEqual(evidencedFromBash("code-review-graph query callers_of foo"), ["code-review-graph"]);
	assert.deepEqual(evidencedFromBash("cd ~/Developer/projects/factory && rg -l 'scout'"), ["cd", "rg"]);
	assert.deepEqual(evidencedLookups("bash", "bd memories 'scout gate'"), ["bd", "bd memories"]);
	assert.deepEqual(evidencedLookups("bash", "FOO=1 code-review-graph status"), ["code-review-graph"]);
});

void test("a bash input names its command", () => {
	assert.equal(hasCommand({ command: "rg foo" }), true);
	assert.equal(hasCommand({ command: 42 }), false);
	assert.equal(hasCommand({}), false);
	assert.equal(hasCommand(undefined), false);
	assert.equal(hasCommand("rg foo"), false);
});

void test("a bash call with no readable program evidences bash itself", () => {
	assert.deepEqual(evidencedLookups("bash", undefined), ["bash"]);
	assert.deepEqual(evidencedLookups("bash", ""), ["bash"]);
	assert.deepEqual(evidencedLookups("", undefined), []);
});

void test("missing names the required lookups no call evidenced, as written", () => {
	const used = new Set(["web_search", "rg"].map(normalizeLookup));

	assert.deepEqual(missingLookups(["web_search", "code-review-graph"], used), ["code-review-graph"]);
	assert.deepEqual(missingLookups(["Web_Search"], used), []);
	assert.deepEqual(missingLookups([], used), []);
});

type Machine = {
	root: string;
	repo: string;
	agentDir: string;
	providerLog: string;
	systemPrompt: string;
};

/** One temporary Mac for one test: a repo pi runs in, an agent folder and a system prompt. */
function makeMachine(systemPrompt: string): Machine {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "factory-scout-lookups-"));
	const repo = path.join(root, "repo");
	fs.mkdirSync(repo, { recursive: true });
	fs.mkdirSync(path.join(root, "pi-agent"), { recursive: true });
	const promptFile = path.join(root, "system-prompt.md");
	fs.writeFileSync(promptFile, systemPrompt);

	return {
		root,
		repo,
		agentDir: path.join(root, "pi-agent"),
		providerLog: path.join(root, "requests.jsonl"),
		systemPrompt: promptFile,
	};
}

/** pi itself, found on the test's own PATH. */
function piOnPath(): string {
	const found = (process.env.PATH ?? "")
		.split(":")
		.map((entry) => path.join(entry, "pi"))
		.find((file) => fs.existsSync(file));

	if (!found) {
		throw new Error("the tests need pi on PATH");
	}

	return found;
}

type Pi = {
	/** Sends one message and waits for the run to settle. */
	turn: (message: string) => Promise<void>;
	stop: () => Promise<void>;
};

/** The JSON values a parsed pi event can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed record, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a parsed line before the test reads it as an event. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** pi's event for a run that has settled. */
type AgentSettled = { type: "agent_settled" };

/** A guard that checks a parsed line before the test counts it as a settled run. */
function isSettled(value: unknown): value is AgentSettled {
	return isRecord(value) && value.type === "agent_settled";
}

/** A pi session in RPC mode with the gate and the reply-test provider, the stand-in model
 * that only ever answers text and so never uses a lookup. */
function startPi(machine: Machine): Pi {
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
			scoutLookups,
			"-e",
			testProvider,
			"--append-system-prompt",
			machine.systemPrompt,
			"--model",
			"reply-test/reply",
		],
		{
			cwd: machine.repo,
			stdio: ["pipe", "pipe", "pipe"],
			env: {
				...process.env,
				HOME: path.join(machine.root, "home"),
				PI_CODING_AGENT_DIR: machine.agentDir,
				PI_SKIP_VERSION_CHECK: "1",
				PI_OFFLINE: "1",
				PI_TELEMETRY: "0",
				REPLY_TEST_LOG: machine.providerLog,
			},
		},
	);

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

			if (!line) {
				continue;
			}

			if (isSettled(JSON.parse(line))) {
				settled += 1;
			}
		}
	});
	child.stderr!.setEncoding("utf8");
	child.stderr!.on("data", (chunk: string) => {
		stderr += chunk;
	});

	const turn = async (message: string): Promise<void> => {
		child.stdin!.write(`${JSON.stringify({ type: "prompt", message, id: `p${++sent}` })}\n`);
		const start = Date.now();

		while (settled < 1) {
			if (child.exitCode !== null) {
				throw new Error(`pi exited before the turn settled\n${stderr}`);
			}

			if (Date.now() - start > 60_000) {
				throw new Error(`pi's turn never settled\n${stderr}`);
			}

			await new Promise((resolve) => {
				setTimeout(resolve, 20);
			});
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

	return { turn, stop };
}

/** The requests the stand-in model was sent, one parsed line each. */
const requests = (machine: Machine): Array<unknown> => {
	if (!fs.existsSync(machine.providerLog)) {
		return [];
	}

	return fs
		.readFileSync(machine.providerLog, "utf8")
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => {
			const parsed: unknown = JSON.parse(line);

			return parsed;
		});
};

/** A Scout's system prompt: the activation line the gate reads. */
const scoutSystem = "You are a Scout. Answer the question in the task.";

void test("a Scout that skips a required lookup is sent back naming it, then settles", async () => {
	const machine = makeMachine(scoutSystem);
	const pi = startPi(machine);

	try {
		await pi.turn("What calls foo?\nLookups you must use: web_search");
		const sent = requests(machine);

		assert.equal(sent.length, 3, `the gate sends the Scout back twice, then lets it settle: ${JSON.stringify(sent)}`);
		assert.ok(
			JSON.stringify(sent).includes("Still missing: web_search"),
			"a send-back names the lookup still missing",
		);
	} finally {
		await pi.stop();
	}
});

void test("a Scout whose task names no required lookup settles at once", async () => {
	const machine = makeMachine(scoutSystem);
	const pi = startPi(machine);

	try {
		await pi.turn("What calls foo? Use the lookup that fits.");
		const sent = requests(machine);

		assert.equal(sent.length, 1, `no required lookup means no send-back: ${JSON.stringify(sent)}`);
	} finally {
		await pi.stop();
	}
});

void test("the gate leaves a session that is not a Scout's alone", async () => {
	const machine = makeMachine("You are a helpful assistant. Answer the question.");
	const pi = startPi(machine);

	try {
		await pi.turn("What calls foo?\nLookups you must use: web_search");
		const sent = requests(machine);

		assert.equal(sent.length, 1, `only a Scout is gated: ${JSON.stringify(sent)}`);
	} finally {
		await pi.stop();
	}
});
