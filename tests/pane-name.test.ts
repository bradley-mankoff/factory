/**
 * The pane name keeper: a running Project Manager keeps its herdr pane named pm-<folder>,
 * naming it back within a minute if anything renames it (fac-mfes.2, the Epic's Spec
 * fac-mfes).
 *
 * The seam is the pi extension in a Project Manager's session, driven through a stand-in
 * pi interface: the test loads project-manager/pane-name.ts with a fake pi that records
 * its session_start and session_shutdown handlers, and a stand-in for `herdr` first on
 * PATH that answers pane get from a fixture label file and logs every call. No test runs
 * the real herdr or a real pi.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const paneName = path.join(repoRoot, "project-manager", "pane-name.ts");

type Handler = (...args: Array<unknown>) => void;

type FakePi = {
	on: (event: string, handler: Handler) => void;
	handlers: Map<string, Array<Handler>>;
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

const fire = async (pi: FakePi, event: string): Promise<void> => {
	for (const handler of pi.handlers.get(event) ?? []) {
		await Promise.resolve(handler({}, {}));
	}
};

type Machine = {
	root: string;
	bin: string;
	/** The pane's current label, which the stand-in `herdr pane get` answers from. */
	labelFile: string;
	/** One line per `herdr` call the extension made, so a test reads what it did. */
	herdrLog: string;
};

function makeMachine(label: string): Machine {
	const root = scratchDir("factory-pane-name-");
	const bin = path.join(root, "bin");
	fs.mkdirSync(bin, { recursive: true });
	const labelFile = path.join(root, "label");
	const herdrLog = path.join(root, "herdr.log");
	fs.writeFileSync(labelFile, `${label}\n`);

	const herdr = path.join(bin, "herdr");
	// The stand-in answers `pane get` from the label file and records a rename by
	// rewriting that file, so a test reads the rename back through the next get.
	fs.writeFileSync(
		herdr,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
if [ "$1" = pane ] && [ "$2" = get ]; then
  label=$(cat "$HERDR_LABEL")
  printf '{"id":"cli:pane:get","result":{"pane":{"pane_id":"%s","label":"%s"},"type":"pane_info"}}' "$3" "$label"
  echo
  exit 0
fi
if [ "$1" = pane ] && [ "$2" = rename ]; then
  printf '%s\\n' "$4" > "$HERDR_LABEL"
  exit 0
fi
exit 0
`,
	);
	fs.chmodSync(herdr, 0o755);

	return { root, bin, labelFile, herdrLog };
}

/** The environment keys the extension reads, which each test owns while its timer runs. */
const managedKeys = [
	"FACTORY_PM_AGENT",
	"HERDR_PANE_ID",
	"WORKFLOW_ID",
	"HERDR_LOG",
	"HERDR_LABEL",
	"FACTORY_PANE_NAME_INTERVAL_MS",
] as const;

/** Loads the extension with the machine's environment, returning the fake pi it loaded. */
async function loadExtension(machine: Machine, env: NodeJS.ProcessEnv): Promise<FakePi> {
	const pi = makePi();
	const module: unknown = await import(paneName);

	if (!isExtensionModule(module)) {throw new Error("the extension does not export a default install function");}

	const install = module.default;

	// The timer the extension starts reads the process environment on every check, so the
	// machine's environment stays in place after this returns, until the test stops its pi.
	// Every managed key the test does not name is deleted: the test runner itself may run
	// with one (a Run's shell carries WORKFLOW_ID), and a leaked one would make the checks
	// read the wrong session.
	for (const key of managedKeys) {delete process.env[key];}

	// No test runs the real herdr, so the stub's bin plus only the system folders are on
	// PATH: a missing stub is found nowhere, and an earlier test's bin never leaks in.
	// The stub needs the system folders for cat; sh runs from its absolute path.
	process.env.PATH = `${machine.bin}:/usr/bin:/bin:/usr/sbin:/sbin`;

	for (const [key, value] of Object.entries(env)) {
		if (value === undefined) {delete process.env[key];}
		else {process.env[key] = String(value);}
	}

	process.env.HERDR_LOG = machine.herdrLog;
	process.env.HERDR_LABEL = machine.labelFile;
	process.env.FACTORY_PANE_NAME_INTERVAL_MS = "120";
	install(pi);
	await fire(pi, "session_start");

	return pi;
}

const stopPi = async (pi: FakePi): Promise<void> => {
	await fire(pi, "session_shutdown");
};

const lines = (file: string): Array<string> =>
	fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];

/** Waits until the log holds `count` lines, so a test reads a rename that is on its way. */
async function waitForCalls(machine: Machine, count: number, timeoutMs = 10_000): Promise<Array<string>> {
	const start = Date.now();

	for (;;) {
		const written = lines(machine.herdrLog);

		if (written.length >= count) {return written;}

		if (Date.now() - start > timeoutMs) {
			throw new Error(`herdr log holds ${written.length} lines, not ${count}: ${written.join(" | ")}`);
		}

		await new Promise((resolve) => {setTimeout(resolve, 20);});
	}
}

/**
 * Waits until the log has gained no line for 1,000ms and returns how many it holds. herdr
 * runs as a child process, so under load a call started before session shutdown can log
 * after stopPi returns; 1,000ms leaves room for that late line, though not for a later
 * one. A timer still running writes a line every 120ms, so the log never stands still and
 * this throws.
 */
async function waitForQuietLog(machine: Machine, timeoutMs = 10_000): Promise<number> {
	const start = Date.now();
	let count = lines(machine.herdrLog).length;
	let lastChange = start;

	while (Date.now() - lastChange < 1000) {
		if (Date.now() - start > timeoutMs) {
			throw new Error(`the herdr log kept growing, ${count} calls and still changing`);
		}

		await new Promise((resolve) => {setTimeout(resolve, 20);});
		const written = lines(machine.herdrLog).length;

		if (written !== count) {
			count = written;
			lastChange = Date.now();
		}
	}

	return count;
}

void test("a pane whose label differs is renamed to the Manager's name at session start", async () => {
	const machine = makeMachine("a-persons-title");
	const env = { FACTORY_PM_AGENT: "pm-calc", HERDR_PANE_ID: "w1:p1" };
	const pi = await loadExtension(machine, env);

	try {
		// The rename is logged before the label file is rewritten, so the test waits for
		// the rename's effect rather than reading the file the moment the log lands.
		const start = Date.now();

		for (;;) {
			if (fs.readFileSync(machine.labelFile, "utf8").trim() === "pm-calc") {break;}

			if (Date.now() - start > 10_000) {throw new Error("the pane was never renamed");}

			await new Promise((resolve) => {setTimeout(resolve, 20);});
		}

		const calls = lines(machine.herdrLog);
		assert.deepEqual(calls.slice(0, 2), ["pane get w1:p1", "pane rename w1:p1 pm-calc"]);
	} finally {
		await stopPi(pi);
	}
});

void test("a pane whose label already matches gets no rename call", async () => {
	const machine = makeMachine("pm-calc");
	const env = { FACTORY_PM_AGENT: "pm-calc", HERDR_PANE_ID: "w1:p1" };
	const pi = await loadExtension(machine, env);

	try {
		await waitForCalls(machine, 1);
		await new Promise((resolve) => {setTimeout(resolve, 400);});
		assert.deepEqual(lines(machine.herdrLog).filter((line) => line.startsWith("pane rename")), []);
	} finally {
		await stopPi(pi);
	}
});

void test("a session with no Manager name makes no herdr call at all", async () => {
	const machine = makeMachine("a-persons-title");
	const pi = await loadExtension(machine, { HERDR_PANE_ID: "w1:p1" });

	try {
		await new Promise((resolve) => {setTimeout(resolve, 400);});
		assert.deepEqual(lines(machine.herdrLog), []);
	} finally {
		await stopPi(pi);
	}
});

void test("a session with no herdr pane makes no herdr call at all", async () => {
	const machine = makeMachine("a-persons-title");
	const pi = await loadExtension(machine, { FACTORY_PM_AGENT: "pm-calc" });

	try {
		await new Promise((resolve) => {setTimeout(resolve, 400);});
		assert.deepEqual(lines(machine.herdrLog), []);
	} finally {
		await stopPi(pi);
	}
});

void test("a Run's agent, which inherits the Manager's name, makes no herdr call", async () => {
	const machine = makeMachine("a-persons-title");

	const pi = await loadExtension(machine, {
		FACTORY_PM_AGENT: "pm-calc",
		HERDR_PANE_ID: "w1:p1",
		WORKFLOW_ID: "run-1",
	});

	try {
		await new Promise((resolve) => {setTimeout(resolve, 400);});
		assert.deepEqual(lines(machine.herdrLog), []);
	} finally {
		await stopPi(pi);
	}
});

void test("a herdr that fails changes nothing and raises nothing", async () => {
	const machine = makeMachine("a-persons-title");
	fs.writeFileSync(
		path.join(machine.bin, "herdr"),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> "$HERDR_LOG"\nexit 1\n`,
	);
	const pi = await loadExtension(machine, { FACTORY_PM_AGENT: "pm-calc", HERDR_PANE_ID: "w1:p1" });

	try {
		// The get fails, so no rename follows it, and the failure never reaches the session.
		await waitForCalls(machine, 1);
		await new Promise((resolve) => {setTimeout(resolve, 400);});
		assert.deepEqual(lines(machine.herdrLog).filter((line) => line.startsWith("pane rename")), []);
	} finally {
		await stopPi(pi);
	}
});

void test("a missing herdr changes nothing and raises nothing", async () => {
	const machine = makeMachine("a-persons-title");
	fs.rmSync(path.join(machine.bin, "herdr"));
	// Earlier tests' bins stay on PATH, so strip them: no herdr at all must be found.
	const pi = await loadExtension(machine, { FACTORY_PM_AGENT: "pm-calc", HERDR_PANE_ID: "w1:p1" });

	try {
		await new Promise((resolve) => {setTimeout(resolve, 400);});
		assert.deepEqual(lines(machine.herdrLog), []);
	} finally {
		await stopPi(pi);
	}
});

void test("a second session start in the same process does not double the timer", async () => {
	const machine = makeMachine("pm-calc");
	const pi = await loadExtension(machine, { FACTORY_PM_AGENT: "pm-calc", HERDR_PANE_ID: "w1:p1" });

	try {
		await waitForCalls(machine, 1);
		// pi rebuilds its extensions on /new, /resume and /reload in the same process:
		// the rebuilt extension's session start must clear the earlier timer first.
		await fire(pi, "session_start");
		const count = lines(machine.herdrLog).length;
		await new Promise((resolve) => {setTimeout(resolve, 400);});
		const after = lines(machine.herdrLog).length - count;
		// One timer checks about three times in 400ms at a 120ms interval; two timers
		// would check about twice as often.
		assert.ok(after >= 1 && after <= 5, `one timer checked ${after} times in 400ms`);
	} finally {
		await stopPi(pi);
	}
});

void test("the timer stops at session shutdown", async () => {
	const machine = makeMachine("pm-calc");
	const pi = await loadExtension(machine, { FACTORY_PM_AGENT: "pm-calc", HERDR_PANE_ID: "w1:p1" });
	await waitForCalls(machine, 1);
	await stopPi(pi);
	const settledCount = await waitForQuietLog(machine);
	await new Promise((resolve) => {setTimeout(resolve, 400);});
	assert.equal(lines(machine.herdrLog).length, settledCount);
});

void test("a label changed later is renamed back within the minute", async () => {
	const machine = makeMachine("pm-calc");
	const env = { FACTORY_PM_AGENT: "pm-calc", HERDR_PANE_ID: "w1:p1" };
	const pi = await loadExtension(machine, env);

	try {
		await waitForCalls(machine, 1);
		// The Human renames the pane by hand; the keeper names it back on a later check.
		fs.writeFileSync(machine.labelFile, "a-persons-title\n");
		const start = Date.now();

		for (;;) {
			if (fs.readFileSync(machine.labelFile, "utf8").trim() === "pm-calc") {break;}

			if (Date.now() - start > 10_000) {throw new Error("the pane was never named back");}

			await new Promise((resolve) => {setTimeout(resolve, 20);});
		}

		const calls = lines(machine.herdrLog);
		assert.ok(calls.includes("pane rename w1:p1 pm-calc"), `a rename was made: ${calls.join(" | ")}`);
	} finally {
		await stopPi(pi);
	}
});
