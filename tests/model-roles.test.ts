/**
 * Model roles: no Manager works until every Factory role has at least one model in the
 * Chains file (fac-as77.29.3, the Epic's Spec, "The block").
 *
 * The seam is a real pi session in a scratch agent folder, as the Notices tests start pi:
 * pi in RPC mode with `project-manager/model-roles.ts` and the reply test provider at the
 * edge, which records every request it answers. The Chains file is the scratch folder's own
 * `chains.json`, the file pi-chains reads from an agent folder, so a test writes the missing
 * roles into it between prompts and reads what the session does: the warning it shows at
 * start, the prompt it refuses (and the provider log staying empty, so no model was
 * reached), and the next prompt going through once the roles are set. The roles checked are
 * the Spec's list, written out here as a literal, so the test does not agree with the code
 * by construction.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { MANAGER_LAUNCH_ENV } from "./fixtures/manager-launch-env.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const extension = path.join(repoRoot, "project-manager", "model-roles.ts");
const noticesExtension = path.join(repoRoot, "project-manager", "notices.ts");
const triggerTurnExtension = path.join(repoRoot, "tests", "fixtures", "trigger-turn.ts");
const testProvider = path.join(repoRoot, "tests", "fixtures", "reply-test-provider.ts");
const chainsTemplate = path.join(repoRoot, "project-manager", "chains.md");

/** Every role the Factory uses, from the Epic fac-as77.29's Spec in its order, with eo third (fac-as77.133.2) and watchdog tenth (fac-as77.131.2). */
const allRoles = ["pm", "em", "eo", "gm", "work", "spec-review", "standards-review", "demo", "scout", "watchdog"];

/** The warning's own naming of every role, as one text a blank Chains file earns. */
const missingEveryRole = "Missing: pm, em, eo, gm, work, spec-review, standards-review, demo, scout, watchdog";

/** The command the warning tells the person to run in a terminal to set every role's models. */
const setupModelsCommand = "~/.local/share/factory/release/scripts/setup models --yes";

/** Every place an installed pi-chains extension file is looked for on this Mac, wherever
 * install or the person's own pi put the package: the tests that start a Manager on its
 * own Chain need the real Chains routing at pi's edge. */
const chainsExtensionCandidates = (): Array<string> => {
	const home = process.env.HOME ?? "";

	return [
		path.join(home, ".local", "share", "factory", "pm-agent", "git", "github.com", "bradley-mankoff", "pi-chains", "extensions", "chains.ts"),
		path.join(home, ".pi", "agent", "git", "github.com", "bradley-mankoff", "pi-chains", "extensions", "chains.ts"),
		path.join(repoRoot, "pm-agent", "git", "github.com", "bradley-mankoff", "pi-chains", "extensions", "chains.ts"),
	];
};

/** The installed pi-chains extension file a test starts pi with, failing the test naming
 * every place it was looked for while none is there: these tests are the seam for a
 * Manager on its own Chain, so a Mac with no pi-chains must not pass with them unrun
 * (fac-as77.29.7). */
const requireChainsExtensionFile = (): string => {
	const candidates = chainsExtensionCandidates();
	const file = candidates.find((candidate) => fs.existsSync(candidate));
	assert.ok(file, `no installed pi-chains package to start pi with; looked for extensions/chains.ts at ${candidates.join(", ")}`);

	return file;
};

/** The pi-chains package folder holding the extension file given, its `lib/` beside `extensions/`. */
const chainsPackageOf = (extensionFile: string): string => path.dirname(path.dirname(extensionFile));

/** The JSON values a parsed RPC record can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed RPC record, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the test reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed value before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** Wait the given number of milliseconds, for polling a session or a file. */
const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, ms);
	});

/** One model request the test provider answered: the text of each message it was sent. */
type Request = { messages: Array<string> };

/** A guard that checks a line the test provider recorded before the test reads its messages. */
function isRequest(value: unknown): value is Request {
	if (!isRecord(value) || !Array.isArray(value.messages)) {
		return false;
	}

	return value.messages.every(isString);
}

/** A guard that checks a session state before the test reads whether it settled. */
function isActivityState(value: unknown): value is { isStreaming: boolean; pendingMessageCount: number } {
	if (!isRecord(value)) {
		return false;
	}

	return typeof value.isStreaming === "boolean" && typeof value.pendingMessageCount === "number";
}

/** One scratch agent folder: a home, the agent folder holding the Chains file, and the
 * test provider's log of every request it answered. */
type Machine = {
	dir: string;
	home: string;
	agentDir: string;
	chainsFile: string;
	log: string;
	/** The Notice file `bin/tell-pm` writes and `project-manager/notices.ts` reads, for a
	 * session that loads the Notices extension (fac-as77.29.4). */
	noticeFile: string;
};

/** A fresh scratch folder with an agent folder whose Chains file names every role except
 * the ones given: one entry each, as a Mac's Chains file holds them. */
function makeMachine(missing: Array<string>): Machine {
	const dir = scratchDir("factory-model-roles-");
	const home = path.join(dir, "home");
	const agentDir = path.join(dir, "pi-agent");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(agentDir, { recursive: true });

	const machine: Machine = {
		dir,
		home,
		agentDir,
		chainsFile: path.join(agentDir, "chains.json"),
		log: path.join(dir, "requests.jsonl"),
		noticeFile: path.join(dir, "notices", "pm-calc.md"),
	};

	writeChains(machine, missing);

	return machine;
}

/** Writes a Chains file naming every role except the ones given, each with one model:
 * the agent folder's by default, or the file given (a pane's own copy). */
function writeChains(machine: Machine, missing: Array<string>, file: string = machine.chainsFile): void {
	const chains: Record<string, Array<{ model: string; thinking: string }>> = {};

	for (const role of allRoles) {
		if (!missing.includes(role)) {
			chains[role] = [{ model: "reply-test/reply", thinking: "medium" }];
		}
	}

	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify(chains, null, 2)}\n`);
}

/** Appends one line to the machine's Notice file, the line `bin/tell-pm` writes for a
 * Run's ending. */
const writeNotice = (machine: Machine, line: string): void => {
	fs.mkdirSync(path.dirname(machine.noticeFile), { recursive: true });
	fs.appendFileSync(machine.noticeFile, `${line}\n`);
};

/** The last status the Notices extension recorded beside the Notice file for one line, or
 * undefined while it has no record: its id is the hash of the line, as the extension names
 * it, and a Notice with no record is pending. */
const noticeStatus = (machine: Machine, line: string): string | undefined => {
	const { dir, name } = path.parse(machine.noticeFile);
	const statusFile = path.join(dir, `${name}.status`);

	if (!fs.existsSync(statusFile)) {return undefined;}

	const id = createHash("sha256").update(line).digest("hex").slice(0, 16);
	let status: string | undefined;

	for (const record of fs.readFileSync(statusFile, "utf8").split("\n")) {
		if (!record.trim()) {continue;}

		const parsed: unknown = JSON.parse(record);

		if (isRecord(parsed) && parsed.id === id && isString(parsed.status)) {status = parsed.status;}
	}

	return status;
};

/** The requests the test provider has answered so far, oldest first. */
const readRequests = (log: string): Array<Request> => {
	if (!fs.existsSync(log)) {return [];}

	return fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
		const parsed: unknown = JSON.parse(line);

		if (!isRequest(parsed)) {
			throw new Error("the provider did not record a request");
		}

		return parsed;
	});
};

/** A pi session in RPC mode with the model-roles extension and the test provider, and
 * nothing else loaded: a Manager's session as `project-manager/start` and
 * `project-manager/gm` start it, in a scratch agent folder, naming its pane through
 * `FACTORY_PM_AGENT` as both launchers do. */
function startSession(machine: Machine, pane: string, t: TestContext, extraEnv: Record<string, string> = {}, options: { withChainsTemplate?: boolean; withNotices?: boolean; withTriggerTurn?: boolean; chainsExtension?: string; model?: string; launch?: { file: string; args: Array<string>; cwd: string; env: Record<string, string> } } = {}) {
	const { withChainsTemplate = false, withNotices = false, withTriggerTurn = false, chainsExtension, model, launch } = options;

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: machine.home,
		PI_CODING_AGENT_DIR: machine.agentDir,
		PI_SKIP_VERSION_CHECK: "1",
		PI_OFFLINE: "1",
		PI_TELEMETRY: "0",
		FACTORY_PM_AGENT: pane,
		REPLY_TEST_LOG: machine.log,
	};

	// The session is a Manager's, never a Run node inheriting a Run's folder, and its
	// Chains file is the scratch folder's: whatever this test process inherited goes.
	delete env.WORKFLOW_ID;
	delete env.ARTIFACTS_DIR;
	delete env.PI_CHAINS_FILE;
	delete env.NODE_OPTIONS;
	delete env.FACTORY_NOTICES_FILE;
	Object.assign(env, extraEnv);

	// A session with the Notices extension reads the machine's Notice file, as a Manager's
	// session reads its pane's (fac-as77.29.4): the Notice then arrives the way notices.ts
	// sends it, with `triggerTurn`, which never fires the input event the block listens to.
	if (withNotices) {env.FACTORY_NOTICES_FILE = machine.noticeFile;}

	// A start through a launcher (`project-manager/start` or `project-manager/gm`) is given
	// the launcher's own file and arguments instead of pi's: the launcher chooses the model
	// and the Managers' folder, and pi inherits the pipes this session drives over RPC. The
	// Run and pane settings this test process inherited never reach the launcher, whose own
	// files (the scratch Profile) choose instead.
	if (launch) {
		for (const key of ["HERDR_ENV", "HERDR_PANE_ID", "HERDR_WORKSPACE_ID", ...MANAGER_LAUNCH_ENV, "PM_MODEL", "EM_MODEL", "GM_MODEL"]) {delete env[key];}

		// The calling shell's live Archon home never reaches the launcher either:
		// it carries the scratch home inside the machine's temporary HOME, the one
		// its Profile names, so a start through it registers with no live Archon
		// (fac-as77.41.1). FACTORY_NOTICES_FILE was deleted above and start names
		// the scratch pane's own.
		env.ARCHON_HOME = path.join(machine.home, ".local", "share", "factory", "archon");

		Object.assign(env, launch.env);
	}

	// The real Chains extension loads before the block, the order in which a placeholder the
	// block registers for a missing role must not overwrite a real Chain model (fac-as77.29.5).
	const args = launch ? launch.args : ["--mode", "rpc", ...(chainsExtension ? ["-e", chainsExtension] : []), "-e", extension, ...(withNotices ? ["-e", noticesExtension] : []), ...(withTriggerTurn ? ["-e", triggerTurnExtension] : []), "-e", testProvider, "--model", model ?? "reply-test/reply"];

	if (withChainsTemplate && !launch) {
		args.push("--prompt-template", chainsTemplate);
	}

	const child: ChildProcess = launch
		? spawn(launch.file, args, { cwd: launch.cwd, stdio: ["pipe", "pipe", "pipe"], env })
		: spawn(
			"pi",
			args,
			{ cwd: machine.dir, stdio: ["pipe", "pipe", "pipe"], env },
		);

	child.stdin?.on("error", () => {});

	const pending = new Map<string, (response: JsonRecord) => void>();
	const records: Array<JsonRecord> = [];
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

			if (!isRecord(parsed)) {continue;}

			records.push(parsed);
			const idValue: unknown = parsed.id;
			const id = isString(idValue) ? idValue : undefined;

			if (parsed.type === "response" && id && pending.has(id)) {
				const resolve = pending.get(id)!;
				pending.delete(id);
				resolve(parsed);
			}
		}
	});
	child.stderr!.setEncoding("utf8");
	child.stderr!.on("data", (chunk: string) => {
		stderr += chunk;
	});

	const request = (command: JsonRecord): Promise<JsonRecord> =>
		new Promise((resolve, reject) => {
			const id = `req-${++nextId}`;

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

	let stopPromise: Promise<void> | undefined;

	const stop = (): Promise<void> => {
		stopPromise ??= (async (): Promise<void> => {
			if (child.exitCode !== null || child.signalCode !== null) {return;}

			try {
				child.stdin!.end();
			} catch {
				// The pipe is already gone with the process; the kill below ends the session.
			}

			const killer = setTimeout(() => child.kill("SIGKILL"), 5000);
			await new Promise<void>((resolve) => {
				child.once("exit", () => resolve());
				child.once("close", () => resolve());
			});
			clearTimeout(killer);
		})();

		return stopPromise;
	};

	t.after(async () => {
		await stop();
	});

	/** The warning texts the session has shown so far, in the order it showed them. */
	const warnings = (): Array<string> =>
		records.flatMap((record) => {
			const message: unknown = record.message;

			return record.type === "extension_ui_request" && record.method === "notify" && isString(message) ? [message] : [];
		});

	/** The model-roles warning messages the session has recorded so far: custom
	 * messages in the transcript. The start warning must never be one of these, or
	 * it would stay in the model's context after the roles are set (fac-as77.29.3). */
	const recordedWarnings = (): Array<string> =>
		records.flatMap((record) => {
			const message: unknown = record.message;

			return record.type === "message_start" && isRecord(message) && message.role === "custom" && message.customType === "model-roles-blocked" && isString(message.content) ? [message.content] : [];
		});

	/** Waits until the session starts: the extension has loaded at its start. */
	const ready = async (): Promise<void> => {
		await request({ type: "get_state" });
	};

	/** Waits until the session has shown a warning naming every text given, then returns them. */
	const waitForWarning = async (...texts: Array<string>): Promise<Array<string>> => {
		const start = Date.now();

		for (;;) {
			const shown = warnings();

			if (shown.some((text) => texts.every((part) => text.includes(part)))) {return shown;}

			if (Date.now() - start > 15_000) {throw new Error(`the session showed no warning naming ${texts.join(", ")}; it showed ${JSON.stringify(shown)}\n${stderr}`);}

			await sleep(20);
		}
	};

	/** Waits until the test provider has answered `count` requests, then returns them all. */
	const waitForRequests = async (count: number): Promise<Array<Request>> => {
		const start = Date.now();

		for (;;) {
			const requests = readRequests(machine.log);

			if (requests.length >= count) {return requests;}

			if (Date.now() - start > 15_000) {throw new Error(`the provider saw ${requests.length} requests, not ${count}\n${stderr}`);}

			await sleep(20);
		}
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

			if (!data.isStreaming && data.pendingMessageCount === 0) {return;}

			if (Date.now() - start > 15_000) {throw new Error(`the session never finished its turns\n${stderr}`);}

			await sleep(20);
		}
	};

	/** Whether pi has exited: a start that leaves pi closed earns no answer to get_state. */
	const exited = (): boolean => child.exitCode !== null || child.signalCode !== null;

	/** The session's selected model as `provider/id`, the model pi opened on. */
	const selectedModel = async (): Promise<string> => {
		const response = await request({ type: "get_state" });
		const data: unknown = response.data;

		if (!isRecord(data) || !isRecord(data.model) || !isString(data.model.provider) || !isString(data.model.id)) {
			throw new Error("pi did not report a selected model");
		}

		return `${data.model.provider}/${data.model.id}`;
	};

	return { ready, request, stop, warnings, recordedWarnings, waitForWarning, waitForRequests, idle, exited, selectedModel };
}

/** The session's messages, as one text, once they hold the error chain/pm's placeholder
 * model throws — or as they stand after about fifteen seconds, for the test to fail on. */
const messagesOncePlaceholderThrew = async (pi: ReturnType<typeof startSession>): Promise<string> => {
	let shown = "";

	for (let attempt = 0; attempt < 150; attempt++) {
		shown = JSON.stringify(await pi.request({ type: "get_messages" }));

		if (shown.includes("chain/pm has no model in the Chains file")) {break;}

		await sleep(100);
	}

	return shown;
};

void test("a Manager whose Chains file lacks roles shows a warning at start naming each missing role and the command that sets them", async (t) => {
	const machine = makeMachine(["demo", "scout"]);
	const pi = startSession(machine, "pm-calc", t);

	try {
		await pi.ready();
		const shown = await pi.waitForWarning("demo", "scout");
		const warning = shown.find((text) => text.includes("demo") && text.includes("scout"));
		assert.ok(warning, "one warning names the missing roles at start");
		assert.match(warning, /Missing: demo, scout/, "the warning names each missing role and no role that has a model");
		assert.ok(warning.includes(setupModelsCommand), "the warning gives the exact command that sets the missing roles");
		assert.ok(warning.includes("press Enter at a role to keep the models it already has"), "the warning says pressing Enter at a role keeps the models it already has");
		assert.ok(warning.includes("send the prompt again"), "the warning says to send the prompt again once the roles are set");
		assert.ok(!warning.includes("instructions.md"), "the warning never sends the person to the Managers' instructions file");
		assert.equal(shown.length, 1, "the warning is shown once at start");
		assert.deepEqual(pi.recordedWarnings(), [], "the warning is not recorded as a session message, so it cannot reach the model after the roles are set");
	} finally {
		await pi.stop();
	}
});

void test("a submitted prompt is refused with the warning while a role has no model, and reaches no model", async (t) => {
	const machine = makeMachine(["demo", "scout"]);
	const pi = startSession(machine, "pm-calc", t);

	try {
		await pi.ready();
		await pi.waitForWarning("demo", "scout");
		await pi.request({ type: "prompt", message: "what is next?" });
		await pi.idle();
		assert.deepEqual(readRequests(machine.log), [], "the refused prompt reached no model");
		const shown = pi.warnings();
		assert.equal(shown.length, 2, "the prompt is refused with the same warning shown at start");
		assert.equal(shown[1], shown[0], "the refusal is the start warning's own text");
		assert.ok(shown[1].includes(setupModelsCommand), "the refused-prompt warning gives the exact command that sets the missing roles");
		assert.ok(shown[1].includes("press Enter at a role to keep the models it already has"), "the refused-prompt warning says pressing Enter at a role keeps the models it already has");
		assert.ok(shown[1].includes("send the prompt again"), "the refused-prompt warning says to send the prompt again once the roles are set");
		assert.ok(!shown[1].includes("instructions.md"), "the refused-prompt warning never sends the person to the Managers' instructions file");
	} finally {
		await pi.stop();
	}
});

void test("a turn that reaches the placeholder model is shown its error naming the command that sets the roles", async (t) => {
	// The fixture extension starts its turn with `triggerTurn`, the way a delivered
	// Notice does, so no input event fires for the block to refuse: the run routes
	// on the placeholder Chain model itself, whose error is the last thing standing
	// between the person and the work.
	const machine = makeMachine(["pm"]);
	const pi = startSession(machine, "pm-calc", t, {}, { model: "chain/pm", withTriggerTurn: true });

	try {
		await pi.ready();
		assert.equal(await pi.selectedModel(), "chain/pm", "the Manager opens on the placeholder for its missing role");

		const shown = await messagesOncePlaceholderThrew(pi);

		assert.ok(shown.includes("chain/pm has no model in the Chains file"), "the placeholder's error reaches the session when a turn routes on it");
		assert.ok(shown.includes(setupModelsCommand), "the placeholder's error gives the exact command that sets the missing roles");
		assert.ok(shown.includes("press Enter at a role to keep the models it already has"), "the placeholder's error says pressing Enter at a role keeps the models it already has");
		assert.ok(shown.includes("send the prompt again"), "the placeholder's error says to send the prompt again once the roles are set");
		assert.ok(!shown.includes("instructions.md"), "the placeholder's error never sends the person to the Managers' instructions file");
	} finally {
		await pi.stop();
	}
});

void test("/chains is refused while a role has no model, because it is a prompt template the Manager's model follows", async (t) => {
	// /chains is a prompt template (project-manager/chains.md, linked into the
	// Managers' folder's prompts/), not an extension command: pi expands a
	// template into a prompt for the model only after the input event, so the
	// block refuses it like any other prompt and no model runs its instructions
	// (or the chains-gate step in them) while a role is missing. Once every role
	// has a model the same submission expands and reaches the model.
	const machine = makeMachine(["demo"]);
	const pi = startSession(machine, "pm-calc", t, {}, { withChainsTemplate: true });

	try {
		await pi.ready();
		await pi.waitForWarning("Missing: demo");
		await pi.request({ type: "prompt", message: "/chains" });
		await pi.idle();
		assert.deepEqual(readRequests(machine.log), [], "while a role has no model /chains reaches no model, so its template instructions never run");
		assert.equal(pi.warnings().length, 2, "/chains is refused with the warning, like any submitted prompt");
		writeChains(machine, []);
		await pi.request({ type: "prompt", message: "/chains" });
		const [request] = await pi.waitForRequests(1);
		assert.ok(request.messages.join("\n").includes("Edit the chains file with the Human"), "once every role has a model /chains expands to its template prompt for the model");
		await pi.idle();
	} finally {
		await pi.stop();
	}
});

void test("a Notice that arrives while a role has no model reaches no model, stays pending with no status recorded, and is delivered once the roles are set", async (t) => {
	// A Notice is delivered with pi.sendMessage(..., {triggerTurn: true}), which starts a
	// run without firing the input event, so the prompt refusal alone let it through while
	// blocked (fac-as77.29.4). This session loads the real Notices extension beside the
	// block, as a Manager's session loads both, and the Notice arrives through its file.
	const machine = makeMachine(["demo"]);
	const pi = startSession(machine, "pm-calc", t, {}, { withNotices: true });

	try {
		await pi.ready();
		await pi.waitForWarning("Missing: demo");
		const line = "2026-12-14 10:00 Run 50ae54e5 (factory-build) for Bead fac-1 ended merged.";
		writeNotice(machine, line);
		// Several of the Notices reader's one-second reads pass while the role is missing.
		await sleep(2500);
		assert.deepEqual(readRequests(machine.log), [], "the Notice reached no model while a role has no model");
		assert.equal(noticeStatus(machine, line), undefined, "the Notice held while blocked is still pending: no status is recorded for it, neither delivered nor acted on");
		writeChains(machine, []);
		const [request] = await pi.waitForRequests(1);
		assert.ok(request.messages.join("\n").includes(line), "once every role has a model the held Notice is delivered to the model, so it is not lost");
		await pi.idle();
	} finally {
		await pi.stop();
	}
});

void test("a Notice held while a Manager's own role is missing reaches a provider on the real Chain once the roles are set, and is recorded acted on only then", async (t) => {
	// The Manager opens on chain/pm while every role is missing, so pi-chains has registered no
	// Chain model for pm and model-roles' placeholder stands in its place (fac-as77.29.5). A Notice
	// held then is released with a triggerTurn custom message, which fires no input event, so
	// pi-chains never re-reads the Chains file and the turn would run on the placeholder, whose
	// route throws: the person sees a false error and no model takes the Notice (fac-as77.29.6).
	// This session loads the real pi-chains and the real Notices reader beside the block, as a
	// Manager's session loads all three, and the Notice arrives through its file.
	const chainsExtensionFile = requireChainsExtensionFile();

	const machine = makeMachine(allRoles);
	const pi = startSession(machine, "pm-calc", t, {}, { chainsExtension: chainsExtensionFile, model: "chain/pm", withNotices: true });

	try {
		await pi.ready();
		assert.equal(await pi.selectedModel(), "chain/pm", "the Manager opens on its own Chain model, held by the placeholder while every role is missing");
		await pi.waitForWarning(missingEveryRole);
		const line = "2026-12-14 10:00 Run 50ae54e5 (factory-build) for Bead fac-1 ended merged.";
		writeNotice(machine, line);
		// Several of the Notices reader's one-second reads pass while every role is missing.
		await sleep(2500);
		assert.deepEqual(readRequests(machine.log), [], "the Notice reached no provider while a role has no model");
		assert.equal(noticeStatus(machine, line), undefined, "the Notice held while blocked is still pending: no status is recorded for it, neither delivered nor acted on");
		writeChains(machine, []);
		const [request] = await pi.waitForRequests(1);
		assert.ok(request.messages.join("\n").includes(line), "once every role has a model the held Notice reaches a provider through the real Chain, so it is not lost");
		await pi.idle();

		// The Notices reader records acted on once the settled run has taken the Notice,
		// after this session goes idle, so read its status until it lands: fifty reads a
		// hundred milliseconds apart, five seconds at most, and then the assertion below
		// names the failure if it never landed.
		let recordedStatus = noticeStatus(machine, line);

		for (let attempt = 0; recordedStatus !== "acted on" && attempt < 50; attempt++) {
			await sleep(100);
			recordedStatus = noticeStatus(machine, line);
		}

		assert.equal(recordedStatus, "acted on", "the held Notice is recorded acted on only after a model has taken it in a settled run");
		assert.equal(readRequests(machine.log).length, 1, "the held Notice reaches a provider once");
		const messages = await pi.request({ type: "get_messages" });
		assert.ok(!JSON.stringify(messages).includes("chain/pm has no model in the Chains file"), "no false placeholder error is shown for the held Notice once the roles are set");
		assert.equal(pi.warnings().length, 1, "only the start warning is shown; delivering the held Notice earns no error");
	} finally {
		await pi.stop();
	}
});

void test("writing the missing roles into the Chains file lets the next prompt through with no restart", async (t) => {
	const machine = makeMachine(["demo", "scout"]);
	const pi = startSession(machine, "pm-calc", t);

	try {
		await pi.ready();
		await pi.waitForWarning("demo", "scout");
		writeChains(machine, []);
		await pi.request({ type: "prompt", message: "what is next?" });
		const [request] = await pi.waitForRequests(1);
		assert.ok(request.messages.join("\n").includes("what is next?"), "the prompt after the roles are set reaches the model");
		assert.ok(!request.messages.join("\n").includes("Every Factory role needs"), "the start warning is not in the model's context once the roles are set, so no stale claim says roles are missing");
		assert.ok(!request.messages.join("\n").includes("Missing: demo, scout"), "the missing roles are not named to the model once they are set");
		await pi.idle();
	} finally {
		await pi.stop();
	}
});

void test("a Manager whose Chains file names every role shows no warning and takes its prompt", async (t) => {
	const machine = makeMachine([]);
	const pi = startSession(machine, "pm-calc", t);

	try {
		await pi.ready();
		await pi.request({ type: "prompt", message: "what is next?" });
		const [request] = await pi.waitForRequests(1);
		assert.ok(request.messages.join("\n").includes("what is next?"), "the prompt reaches the model");
		await pi.idle();
		assert.deepEqual(pi.warnings(), [], "no warning is shown when every role has a model");
	} finally {
		await pi.stop();
	}
});

/** Starts the Manager named in the pane given on a Chains file missing the work role and
 * checks its submitted prompt is refused with the warning and reaches no model, as a
 * Project Manager's is. */
async function assertRefusedWhileRoleMissing(t: TestContext, pane: string, manager: string): Promise<void> {
	const machine = makeMachine(["work"]);
	const pi = startSession(machine, pane, t);

	try {
		await pi.ready();
		await pi.waitForWarning("work");
		await pi.request({ type: "prompt", message: "what is next?" });
		await pi.idle();
		assert.deepEqual(readRequests(machine.log), [], `${manager}'s refused prompt reached no model`);
		assert.equal(pi.warnings().length, 2, `${manager}'s prompt is refused with the warning`);
	} finally {
		await pi.stop();
	}
}

void test("the GM is refused the same way while a role has no model", async (t) => {
	await assertRefusedWhileRoleMissing(t, "gm", "the GM");
});

void test("an Epic Manager is refused the same way while a role has no model", async (t) => {
	await assertRefusedWhileRoleMissing(t, "em-calc-fac-1", "the Epic Manager");
});

void test("a Manager whose pane Chains file does not exist yet is checked against the agent folder's Chains file", async (t) => {
	const machine = makeMachine(["demo"]);
	const paneFile = path.join(machine.agentDir, "chains", "pm-calc.json");
	const pi = startSession(machine, "pm-calc", t, { PI_CHAINS_FILE: paneFile });

	try {
		await pi.ready();
		await pi.waitForWarning("Missing: demo");
		writeChains(machine, []);
		await pi.request({ type: "prompt", message: "what is next?" });
		const [request] = await pi.waitForRequests(1);
		assert.ok(request.messages.join("\n").includes("what is next?"), "setting the role in the agent folder's file lets the prompt through, as pi-chains falls through to it");
		await pi.idle();
	} finally {
		await pi.stop();
	}
});

void test("a Manager with a pane Chains file of its own is checked against that file, and following the warning there clears the block", async (t) => {
	const machine = makeMachine([]);
	const paneFile = path.join(machine.agentDir, "chains", "pm-calc.json");
	writeChains(machine, ["scout"], paneFile);
	const pi = startSession(machine, "pm-calc", t, { PI_CHAINS_FILE: paneFile });

	try {
		await pi.ready();
		const shown = await pi.waitForWarning("Missing: scout");
		const warning = shown.find((text) => text.includes("Missing: scout"));
		assert.ok(warning, "one warning names the role the pane file lacks");
		assert.ok(warning.includes(paneFile), "the warning names the pane's own Chains file as the one lacking the role");
		assert.ok(warning.includes(`Add each missing role to ${paneFile}`), "the warning says how that file gains the missing roles: add each missing role to it");
		assert.ok(warning.includes("Copy another role's entry in that file and change its key to the missing role's name"), "the warning gives a step a person can follow in an editor to add a role to that file");
		assert.ok(warning.includes("send the prompt again"), "the warning says to send the prompt again once the roles are added to that file");
		assert.ok(!warning.includes(setupModelsCommand), "the warning leaves out the Mac-wide setup command, which sets a different file and so cannot clear this pane's block");
		assert.ok(!warning.includes("press Enter at a role"), "the warning leaves out the setup command's Enter step, which belongs to that other file");
		assert.ok(!warning.includes("instructions.md"), "the warning never sends the person to the Managers' instructions file");
		await pi.request({ type: "prompt", message: "what is next?" });
		await pi.idle();
		assert.deepEqual(readRequests(machine.log), [], "the pane file's missing role refuses the prompt even though the agent folder's file is complete");
		const refused = pi.warnings();
		assert.equal(refused.length, 2, "the prompt is refused with the same warning shown at start");
		assert.equal(refused[1], refused[0], "the refusal is the start warning's own text");
		assert.ok(!refused[1].includes(setupModelsCommand), "the refused-prompt warning also leaves out the Mac-wide setup command");
		// Follow the warning's step as a person in an editor would: copy another
		// role's entry in the pane file and change its key to the missing role.
		const parsed: unknown = JSON.parse(fs.readFileSync(paneFile, "utf8"));
		assert.ok(isRecord(parsed), "the pane file is the JSON object the person edits");
		parsed.scout = parsed.pm;
		fs.writeFileSync(paneFile, `${JSON.stringify(parsed, null, 2)}\n`);
		await pi.request({ type: "prompt", message: "what is next?" });
		const [request] = await pi.waitForRequests(1);
		assert.ok(request.messages.join("\n").includes("what is next?"), "adding the role to the pane file as the warning says lets the next prompt through");
		await pi.idle();
	} finally {
		await pi.stop();
	}
});

void test("a placeholder on a pane Chains file names that file and how to add its role there, and leaves out the Mac-wide setup command", async (t) => {
	const machine = makeMachine([]);
	const paneFile = path.join(machine.agentDir, "chains", "pm-calc.json");
	writeChains(machine, ["pm"], paneFile);
	const pi = startSession(machine, "pm-calc", t, { PI_CHAINS_FILE: paneFile }, { model: "chain/pm", withTriggerTurn: true });

	try {
		await pi.ready();
		assert.equal(await pi.selectedModel(), "chain/pm", "the Manager opens on the placeholder for the role its pane file lacks");

		const shown = await messagesOncePlaceholderThrew(pi);

		assert.ok(shown.includes("chain/pm has no model in the Chains file"), "the placeholder's error reaches the session when a turn routes on it");
		assert.ok(shown.includes(paneFile), "the placeholder's error names the pane's own Chains file");
		assert.ok(shown.includes(`Add each missing role to ${paneFile}`), "the placeholder's error says how that file gains the missing role");
		assert.ok(shown.includes("Copy another role's entry in that file and change its key to the missing role's name"), "the placeholder's error gives the same editor step as the warning");
		assert.ok(shown.includes("send the prompt again"), "the placeholder's error says to send the prompt again once the role is added to that file");
		assert.ok(!shown.includes(setupModelsCommand), "the placeholder's error leaves out the Mac-wide setup command, which sets a different file");
		assert.ok(!shown.includes("press Enter at a role"), "the placeholder's error leaves out the setup command's Enter step");
		assert.ok(!shown.includes("instructions.md"), "the placeholder's error never sends the person to the Managers' instructions file");
	} finally {
		await pi.stop();
	}
});

void test("the Managers' instructions say how to set each model role", () => {
	const instructions = fs.readFileSync(path.join(repoRoot, "project-manager", "shared.md"), "utf8");
	const heading = instructions.indexOf("## Setting the model roles");
	assert.ok(heading >= 0, "the shared Managers' instructions have a section on setting the model roles");
	const after = instructions.slice(heading + 1);
	const nextHeading = after.indexOf("\n## ");
	const section = nextHeading >= 0 ? after.slice(0, nextHeading) : after;

	for (const role of allRoles) {
		assert.ok(section.includes(`\`${role}\``), `the section names the ${role} role`);
	}

	const installedSetupFile = "scripts/setup";
	const installedSetup = `~/.local/share/factory/release/${installedSetupFile} models --yes`;

	for (const way of [installedSetup, "pi-chains-config", "/chains"]) {
		assert.ok(section.includes(way), `the section names setting the roles with ${way}`);
	}

	assert.ok(section.includes("`/chains` does not work while the block stands"), "the section says /chains does not work while the block stands, because it is a prompt the Manager's model follows and the block refuses it");
	const gm = fs.readFileSync(path.join(repoRoot, "project-manager", "shared.md"), "utf8");
	const gmHeading = gm.indexOf("## Setting the model roles");
	assert.ok(gmHeading >= 0, "the GM's shared instructions have a section on setting the model roles");
	const gmSection = gm.slice(gmHeading);
	assert.ok(gmSection.includes("`/chains` does not work while the block stands"), "the GM's section says the same of /chains while the block stands");

	// The commands the warning points to must run from a terminal as written (fac-as77.29.4):
	// the guided setup by its installed path, as skills/setup/SKILL.md names it, never a bare
	// `scripts/setup` from whatever folder the person stands in, and pi-chains-config stated
	// plainly as for scripts, since it is not on PATH and reads a document on stdin. Each named
	// installed path is checked against the repo file install syncs into the release tree.
	for (const [name, named] of [["the Managers' instructions", section], ["the GM's instructions", gmSection]] as const) {
		assert.ok(named.includes(`\`${installedSetup}\``), `${name} give scripts/setup by its installed path`);
		assert.ok(!named.includes("`scripts/setup"), `${name} never give a bare scripts/setup a person cannot run as written`);
		assert.ok(named.includes("pi-chains-config` is for scripts"), `${name} say plainly that pi-chains-config is for scripts`);
		assert.ok(fs.existsSync(path.join(repoRoot, installedSetupFile)), `${name}: the installed ${installedSetupFile} the section names is this repo's file, which install syncs into the release tree`);
	}
});

/** Copies one Factory file into the scratch Factory folder, keeping the mode the
 * source file carries, so a copied executable stays executable. */
function copyInto(source: string, target: string): void {
	fs.mkdirSync(path.dirname(target), { recursive: true });
	fs.copyFileSync(source, target);
	fs.chmodSync(target, fs.statSync(source).mode);
}

/** A scratch Factory folder and Mac for starting a Manager through `project-manager/start`
 * with the real pi (fac-as77.29.5): copies of the files start and the Manager extensions read,
 * a stand-in herdr that finds no running Manager, and the real pi-chains extension beside the
 * block and the reply test provider in the Managers' folder, as install puts them there. The
 * Chains file is the scratch Mac's own, linked into the Managers' folder as install links it. */
function makeLauncherMachine(chainsText: string, chainsExtensionFile: string) {
	const dir = scratchDir("factory-model-roles-launcher-");
	const home = path.join(dir, "home");
	const factory = path.join(dir, "factory");
	const repo = path.join(dir, "repo");
	const stubBin = path.join(dir, "bin");
	const pmAgent = path.join(factory, "pm-agent");
	const homeChains = path.join(home, ".config", "factory", "chains.json");

	for (const file of ["GLOSSARY.md", "bin/archon-roles", "bin/merge-json", "bin/missing-model-roles", "bin/herdr-default-guard", "bin/pm-find-manager", "bin/pm-pane", "project-manager/instructions.md", "project-manager/not-a-project.md", "project-manager/missing-roles-query.ts", "project-manager/model-roles.ts", "project-manager/skill-args.sh", "project-manager/start", "project-manager/status-check.md"]) {
		copyInto(path.join(repoRoot, file), path.join(factory, file));
	}

	// Install links the block into the Managers' folder from `project-manager/`, and the
	// extension finds the Factory root (and bin/missing-model-roles beside it) through that
	// link's real path: mirror the link, never a copy, or it looks beside the wrong folder.
	fs.mkdirSync(path.join(pmAgent, "extensions"), { recursive: true });
	fs.symlinkSync(path.join(factory, "project-manager", "model-roles.ts"), path.join(pmAgent, "extensions", "model-roles.ts"));
	copyInto(testProvider, path.join(pmAgent, "extensions", "reply-test-provider.ts"));
	copyInto(chainsExtensionFile, path.join(pmAgent, "extensions", "chains.ts"));
	copyInto(path.join(chainsPackageOf(chainsExtensionFile), "lib", "chains-rules.mjs"), path.join(pmAgent, "lib", "chains-rules.mjs"));
	fs.mkdirSync(pmAgent, { recursive: true });
	fs.writeFileSync(path.join(pmAgent, "settings.json"), "{}\n");
	fs.mkdirSync(path.dirname(homeChains), { recursive: true });
	fs.writeFileSync(homeChains, chainsText);
	fs.symlinkSync(homeChains, path.join(pmAgent, "chains.json"));
	fs.writeFileSync(
		path.join(home, ".config", "factory", "profile"),
		["PM_MODEL=chain/pm", "LIBRARY=$HOME/.local/share/factory/archon/workflows", "ARCHON_HOME=$HOME/.local/share/factory/archon", "CHAINS=$HOME/.config/factory/chains.json"].join("\n") + "\n",
	);
	const herdr = path.join(stubBin, "herdr");
	fs.mkdirSync(stubBin, { recursive: true });
	fs.writeFileSync(herdr, "#!/bin/sh\ncase \"$1 $2\" in\n\t\"pane list\") printf '{\"result\":{\"panes\":[]}}\\n' ;;\nesac\nexit 0\n");
	fs.chmodSync(herdr, 0o755);
	fs.mkdirSync(repo, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", repo]);

	const machine: Machine = {
		dir,
		home,
		agentDir: pmAgent,
		chainsFile: homeChains,
		log: path.join(dir, "requests.jsonl"),
		noticeFile: path.join(dir, "notices", "pm-repo.md"),
	};

	return { machine, factory, repo, stubBin };
}

void test("a Project Manager started through project-manager/start on chain/pm opens blocked on a blank Chains file and runs on its Chain once the roles are set", async (t) => {
	const chainsExtensionFile = requireChainsExtensionFile();

	const { machine, factory, repo, stubBin } = makeLauncherMachine("{}\n", chainsExtensionFile);
	const pi = startSession(machine, "pm-repo", t, {}, { launch: { file: path.join(factory, "project-manager", "start"), args: ["--mode", "rpc"], cwd: repo, env: { PATH: `${stubBin}:${process.env.PATH ?? ""}` } } });

	try {
		await pi.ready();
		assert.equal(pi.exited(), false, "pi stays open on a blank Chains file instead of exiting on the missing chain/pm model");
		assert.equal(await pi.selectedModel(), "chain/pm", "the Manager opens on its own Chain model, not on pi's default model");
		const shown = await pi.waitForWarning(missingEveryRole);
		assert.equal(shown.length, 1, "the warning naming every role is shown once at start");
		await pi.request({ type: "prompt", message: "what is next?" });
		await pi.idle();
		assert.deepEqual(readRequests(machine.log), [], "the refused prompt reached no provider");
		assert.equal(pi.warnings().length, 2, "the prompt is refused with the same warning");
		assert.equal(pi.exited(), false, "pi stays open after the refused prompt");
		writeChains(machine, []);
		await pi.request({ type: "prompt", message: "what is next?" });
		const [answered] = await pi.waitForRequests(1);
		assert.ok(answered.messages.join("\n").includes("what is next?"), "once the roles are set the next prompt reaches a provider through the Chain");
		await pi.idle();
		assert.equal(await pi.selectedModel(), "chain/pm", "the prompt after the roles are set runs on the Manager's own Chain, with no restart");
	} finally {
		await pi.stop();
	}
});

void test("a Project Manager on chain/pm opens blocked when every role's list in the Chains file is empty", async (t) => {
	const chainsExtensionFile = requireChainsExtensionFile();

	const machine = makeMachine([]);
	const empty: Record<string, Array<never>> = {};

	for (const role of allRoles) {empty[role] = [];}

	fs.writeFileSync(machine.chainsFile, `${JSON.stringify(empty, null, 2)}\n`);
	const pi = startSession(machine, "pm-calc", t, {}, { chainsExtension: chainsExtensionFile, model: "chain/pm" });

	try {
		await pi.ready();
		assert.equal(pi.exited(), false, "pi stays open when every role's list is empty instead of exiting on the missing chain/pm model");
		assert.equal(await pi.selectedModel(), "chain/pm", "the Manager opens on its own Chain model");
		await pi.waitForWarning(missingEveryRole);
		await pi.request({ type: "prompt", message: "what is next?" });
		await pi.idle();
		assert.deepEqual(readRequests(machine.log), [], "the refused prompt reached no provider");
		assert.equal(pi.warnings().length, 2, "the prompt is refused with the warning naming every role");
	} finally {
		await pi.stop();
	}
});

/** Starts the Manager named on its own Chain given, on a blank Chains file, and checks it
 * opens blocked on that Chain model instead of exiting and refuses its prompt. */
async function assertOpensBlockedOnBlankChainsFile(t: TestContext, pane: string, model: string, manager: string): Promise<void> {
	const chainsExtensionFile = requireChainsExtensionFile();
	const machine = makeMachine(allRoles);
	const pi = startSession(machine, pane, t, {}, { chainsExtension: chainsExtensionFile, model });

	try {
		await pi.ready();
		assert.equal(pi.exited(), false, `${manager} stays open on a blank Chains file instead of exiting on the missing ${model} model`);
		assert.equal(await pi.selectedModel(), model, `${manager} opens on its own Chain model`);
		await pi.waitForWarning(missingEveryRole);
		await pi.request({ type: "prompt", message: "what is next?" });
		await pi.idle();
		assert.deepEqual(readRequests(machine.log), [], `${manager}'s refused prompt reached no provider`);
		assert.equal(pi.warnings().length, 2, `${manager}'s prompt is refused with the warning naming every role`);
	} finally {
		await pi.stop();
	}
}

void test("the GM on chain/gm opens blocked on a blank Chains file", async (t) => {
	await assertOpensBlockedOnBlankChainsFile(t, "gm", "chain/gm", "the GM");
});

void test("an Epic Manager on chain/em opens blocked on a blank Chains file", async (t) => {
	await assertOpensBlockedOnBlankChainsFile(t, "em-calc-fac-1", "chain/em", "the Epic Manager");
});

void test("an Epic Owner on chain/eo opens blocked on a blank Chains file", async (t) => {
	await assertOpensBlockedOnBlankChainsFile(t, "eo-calc-fac-1", "chain/eo", "the Epic Owner");
});

void test("a Project Manager on chain/pm with every role set takes its prompt through its Chain and shows no warning", async (t) => {
	const chainsExtensionFile = requireChainsExtensionFile();

	const machine = makeMachine([]);
	const pi = startSession(machine, "pm-calc", t, {}, { chainsExtension: chainsExtensionFile, model: "chain/pm" });

	try {
		await pi.ready();
		assert.equal(await pi.selectedModel(), "chain/pm", "the Manager opens on its own Chain model");
		await pi.request({ type: "prompt", message: "what is next?" });
		const [answered] = await pi.waitForRequests(1);
		assert.ok(answered.messages.join("\n").includes("what is next?"), "the prompt reaches a provider through the Chain");
		await pi.idle();
		assert.deepEqual(pi.warnings(), [], "no warning is shown when every role has a model");
	} finally {
		await pi.stop();
	}
});
