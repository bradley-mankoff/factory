/**
 * agent-resume (fac-as77.143.1): a Manager tells herdr which command brings it back after
 * the herdr server restarts. The seam is the pi extension in a Manager's session, driven
 * through a stand-in pi interface as tests/pane-name.test.ts drives pane-name.ts: the
 * test loads project-manager/agent-resume.ts with a fake pi that records its
 * session_start handler, and a stand-in for `herdr` first on PATH that logs every call.
 * One test loads the extension beside a stand-in herdr integration in a scratch installed
 * Managers' folder, in the folder's own listing order, as pi loads them. No test runs the
 * real herdr or a real pi.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const extension = path.join(repoRoot, "project-manager", "agent-resume.ts");

type Handler = (...args: Array<unknown>) => Promise<void> | void;

type FakePi = {
	on: (event: string, handler: Handler) => void;
	handlers: Map<string, Array<Handler>>
};

/** A guard that checks the loaded extension module before the test installs it. */
function isExtensionModule(value: unknown): value is { default: (pi: FakePi) => void } {
	return (
		typeof value === "object" &&
		value !== null &&
		"default" in value &&
		typeof (value).default === "function"
	);
}

const makePi = (): FakePi => {
	const handlers = new Map<string, Array<Handler>>();

	return {
		on: (event: string, handler: Handler): void => {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
		handlers,
	};
};

/** Fires one event through every handler in registration order, awaiting each, as pi's runner does. */
const fire = async (pi: FakePi, event: string, ctx: { mode: string }): Promise<void> => {
	for (const handler of pi.handlers.get(event) ?? []) {
		await handler({}, ctx);
	}
};

type Machine = {
	root: string;
	bin: string;
	/** One line per `herdr` call the extension made, so a test reads what it did. */
	herdrLog: string
};

function makeMachine(): Machine {
	const root = scratchDir("factory-agent-resume-");
	const bin = path.join(root, "bin");
	fs.mkdirSync(bin, { recursive: true });
	const herdrLog = path.join(root, "herdr.log");
	fs.writeFileSync(
		path.join(bin, "herdr"),
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
exit 0
`,
	);
	fs.chmodSync(path.join(bin, "herdr"), 0o755);

	return { root, bin, herdrLog };
}

/** The environment keys the extension reads, which each test owns while it runs. */
const managedKeys = [
	"FACTORY_PM_AGENT",
	"HERDR_PANE_ID",
	"HERDR_ENV",
	"WORKFLOW_ID",
	"HERDR_LOG",
	"FACTORY_AGENT_RESUME_TIMEOUT_MS",
] as const;

/** Loads the extension under the machine's environment and fires its session start in a terminal mode. */
async function loadAndStart(machine: Machine, env: NodeJS.ProcessEnv, mode = "tui"): Promise<FakePi> {
	const pi = makePi();
	const module: unknown = await import(extension);

	if (!isExtensionModule(module)) {throw new Error("the extension does not export a default install function");}

	for (const key of managedKeys) {delete process.env[key];}

	// No test runs the real herdr, so the stub's bin plus only the system folders are on
	// PATH: a missing stub is found nowhere, and an earlier test's bin never leaks in.
	process.env.PATH = `${machine.bin}:/usr/bin:/bin:/usr/sbin:/sbin`;

	for (const [key, value] of Object.entries(env)) {
		if (value === undefined) {delete process.env[key];}
		else {process.env[key] = String(value);}
	}

	process.env.HERDR_LOG = machine.herdrLog;
	(module.default)(pi);
	await fire(pi, "session_start", { mode });

	return pi;
}

const lines = (file: string): Array<string> =>
	fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];

/** The environment a Manager's session in herdr starts with. */
const managerEnv = { FACTORY_PM_AGENT: "pm-calc", HERDR_PANE_ID: "w1:p1", HERDR_ENV: "1" };

/** Parses the sequence number out of the one report-agent call in a herdr log. */
const reportedSeq = (log: Array<string>): number => {
	assert.equal(log.length, 1, `one report was made: ${log.join(" | ")}`);
	const words = log[0].split(" ");
	const at = words.indexOf("--seq");
	assert.notEqual(at, -1, `the report carries a sequence number: ${log[0]}`);

	return Number(words[at + 1]);
};

void test("a Manager's session start reports the resume command to herdr once, numbered from the pi process's start", async () => {
	const machine = makeMachine();
	const beforeMs = Date.now();
	await loadAndStart(machine, managerEnv);
	await new Promise((resolve) => {setTimeout(resolve, 300);});
	const calls = lines(machine.herdrLog);
	assert.equal(calls.length, 1);

	const seq = reportedSeq(calls);
	// The number is the pi process's start in microseconds: no later than this test's own
	// file began loading the extension, and within the last five minutes of it.
	assert.ok(Number.isInteger(seq) && seq <= beforeMs * 1000 && seq >= (beforeMs - 300_000) * 1000, `seq ${seq} is the process start near ${beforeMs * 1000}`);

	const words = calls[0].split(" ");
	assert.deepEqual(words.slice(0, 8), ["pane", "report-agent", "w1:p1", "--source", "herdr:pi", "--agent", "pi", "--state"]);
	assert.equal(words[8], "idle");
	assert.deepEqual(words.slice(11), ["--", "env", path.join(repoRoot, "bin", "manager-resume")]);
});

void test("a second session start in the same pi process reports the same number even when the wall clock moves forward", async () => {
	const machine = makeMachine();
	const pi = await loadAndStart(machine, managerEnv);
	const firstCalls = lines(machine.herdrLog);
	assert.equal(firstCalls.length, 1, `one report was made: ${firstCalls.join(" | ")}`);
	const firstSeq = reportedSeq(firstCalls);

	const realNow = Date.now;

	Date.now = () => realNow() + 5000;

	try {
		await fire(pi, "session_start", { mode: "tui" });
	} finally {
		Date.now = realNow;
	}

	const calls = lines(machine.herdrLog);
	assert.equal(calls.length, 2, calls.join(" | "));
	const secondSeq = reportedSeq([calls[1]]);
	// A repeated number is correct: herdr drops the second report and keeps the stored
	// resume command. A higher second number would make herdr ignore the integration's
	// later reports and freeze the pane's status.
	assert.equal(secondSeq, firstSeq, `the second report is numbered ${secondSeq}, not higher than the first ${firstSeq}`);
});

void test("in an installed Managers' folder the report finishes before herdr's own integration handles the same event", async () => {
	const machine = makeMachine();
	// The installed layout: the extension linked into pm-agent/extensions from
	// project-manager/, beside herdr's own integration file, which numbers its reports
	// from the moment it loads (millisecond epoch, then increasing) and records in the
	// shared log whether the Factory report had already landed when its handler ran.
	const installedFactory = path.join(machine.root, "factory");
	const extensionsDir = path.join(installedFactory, "pm-agent", "extensions");
	const projectManagerDir = path.join(installedFactory, "project-manager");
	fs.mkdirSync(extensionsDir, { recursive: true });
	fs.mkdirSync(projectManagerDir, { recursive: true });
	fs.copyFileSync(extension, path.join(projectManagerDir, "agent-resume.ts"));
	fs.symlinkSync(path.join(projectManagerDir, "agent-resume.ts"), path.join(extensionsDir, "agent-resume.ts"));
	fs.writeFileSync(
		path.join(extensionsDir, "herdr-agent-state.ts"),
		`import fs from "node:fs";
const seqBase = Date.now() * 1000;
export default function (pi) {
	pi.on("session_start", async () => {
		const seen = fs.existsSync(process.env.HERDR_LOG) && fs.readFileSync(process.env.HERDR_LOG, "utf8").includes("report-agent");
		fs.appendFileSync(process.env.HERDR_LOG, "integration handled session_start seq-base=" + seqBase + " saw-report=" + seen + "\\n");
	});
}
`,
	);

	// pi loads a folder's extensions in the order its directory listing names them.
	const loaded = fs.readdirSync(extensionsDir).filter((name) => name.endsWith(".ts"));
	assert.ok(loaded.indexOf("agent-resume.ts") < loaded.indexOf("herdr-agent-state.ts"), `agent-resume.ts loads before herdr-agent-state.ts: ${loaded.join(", ")}`);

	for (const key of managedKeys) {delete process.env[key];}

	process.env.PATH = `${machine.bin}:/usr/bin:/bin:/usr/sbin:/sbin`;

	for (const [key, value] of Object.entries(managerEnv)) {process.env[key] = value;}

	process.env.HERDR_LOG = machine.herdrLog;

	const pi = makePi();

	for (const name of loaded) {
		const module: unknown = await import(pathToFileURL(path.join(extensionsDir, name)).href);

		if (!isExtensionModule(module)) {throw new Error(`${name} does not export a default install function`);}

		(module.default)(pi);
	}

	await fire(pi, "session_start", { mode: "tui" });
	const calls = lines(machine.herdrLog);
	assert.equal(calls.length, 2, calls.join(" | "));
	assert.match(calls[0], /^pane report-agent w1:p1 /);
	assert.match(calls[1], /^integration handled session_start /);
	assert.match(calls[1], /saw-report=true$/);
	const factorySeq = reportedSeq([calls[0]]);
	const integrationBase = Number(calls[1].split("seq-base=")[1].split(" ")[0]);
	// herdr's first report from its integration is numbered one past its load-time base,
	// so the Factory's process-start number under it leaves every later report acceptable.
	assert.ok(factorySeq < integrationBase + 1, `factory seq ${factorySeq} under herdr's first ${integrationBase + 1}`);
	assert.ok(calls[0].endsWith(path.join(installedFactory, "bin", "manager-resume")), `the installed resume command was reported: ${calls[0]}`);
});

void test("a session outside herdr reports nothing", async () => {
	const machine = makeMachine();
	await loadAndStart(machine, { FACTORY_PM_AGENT: "pm-calc", HERDR_PANE_ID: "w1:p1" });
	await new Promise((resolve) => {setTimeout(resolve, 300);});
	assert.deepEqual(lines(machine.herdrLog), []);
});

void test("a Run's agent reports nothing", async () => {
	const machine = makeMachine();
	await loadAndStart(machine, { ...managerEnv, WORKFLOW_ID: "run-1" });
	await new Promise((resolve) => {setTimeout(resolve, 300);});
	assert.deepEqual(lines(machine.herdrLog), []);
});

void test("a session that is not a Manager's reports nothing", async () => {
	const machine = makeMachine();
	await loadAndStart(machine, { HERDR_PANE_ID: "w1:p1", HERDR_ENV: "1" });
	await new Promise((resolve) => {setTimeout(resolve, 300);});
	assert.deepEqual(lines(machine.herdrLog), []);
});

void test("a mode without a terminal reports nothing", async () => {
	const machine = makeMachine();
	await loadAndStart(machine, managerEnv, "print");
	await new Promise((resolve) => {setTimeout(resolve, 300);});
	assert.deepEqual(lines(machine.herdrLog), []);
});

void test("a herdr that fails never stops the session start", async () => {
	const machine = makeMachine();
	fs.writeFileSync(
		path.join(machine.bin, "herdr"),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> "$HERDR_LOG"\nexit 1\n`,
	);
	fs.chmodSync(path.join(machine.bin, "herdr"), 0o755);
	await loadAndStart(machine, managerEnv);
	assert.equal(lines(machine.herdrLog).length, 1);
});

void test("a herdr that hangs never long delays the session start", async () => {
	const machine = makeMachine();
	fs.writeFileSync(
		path.join(machine.bin, "herdr"),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> "$HERDR_LOG"\nsleep 10\n`,
	);
	fs.chmodSync(path.join(machine.bin, "herdr"), 0o755);
	const started = Date.now();
	await loadAndStart(machine, { ...managerEnv, FACTORY_AGENT_RESUME_TIMEOUT_MS: "300" });
	assert.ok(Date.now() - started < 5000, `the start was not long delayed: ${Date.now() - started}ms`);
});
