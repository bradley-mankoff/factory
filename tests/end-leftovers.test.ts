/**
 * end-leftovers (fac-as77.165.1): a Run's pi stops everything it started before it exits, because
 * Archon fails a finished step when it finds a process of pi's group still exiting.
 *
 * The seam is a real pi process, watched from outside: pi answers one prompt from the reply-test
 * provider, an extension of the test's own starts a child in pi's process group, and the test
 * reads the group with the real ps once pi is gone. The child ignores SIGTERM and outlives pi, so
 * the first test fails every time without the extension, and not only on a busy Mac.
 * What it cannot see: Archon's own clearing up, and the compiled pi that Archon bundles.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const endLeftovers = join(root, "project-manager", "end-leftovers.ts");
const testProvider = join(root, "tests", "fixtures", "reply-test-provider.ts");

/** A process that ignores SIGTERM and ends by itself after a minute, should a test leave it. */
const stubborn = "trap '' TERM; i=0; while [ $i -lt 60 ]; do sleep 1; i=$((i+1)); done";

/** What one pi left: its exit code, who still ran in its group, and the milliseconds it took to
 * go once its agent had settled. */
type Ending = { code: number | null; left: Array<string>; tookMs: number };

/** How one pi is started. `ps` is the shell script pi finds as ps, the real one unless said.
 * `command` is what leads the process group, pi itself unless said. `giveUpMs` replaces the
 * extension's 5 seconds. */
type Start = {
	extensions?: Array<string>;
	failingReply?: boolean;
	ps?: string;
	command?: (pi: Array<string>) => Array<string>;
	giveUpMs?: number;
};

/** The commands of the processes in a group that have not ended (Z has). */
function runningIn(group: number): Array<string> {
	return execFileSync("/bin/ps", ["-A", "-o", "pgid=,stat=,command="], { encoding: "utf8" })
		.split("\n")
		.map((line) => line.trim().split(/\s+/))
		.filter(([pgid, stat]) => Number(pgid) === group && !stat?.startsWith("Z"))
		.map((fields) => fields.slice(2).join(" "));
}

/** Runs pi for one prompt in a process group of its own, with a stubborn child beside it. */
async function runPi({
	extensions = [],
	failingReply = false,
	ps = 'exec /bin/ps "$@"',
	command = (pi) => pi,
	giveUpMs,
}: Start): Promise<Ending> {
	const dir = realpathSync(scratchDir("factory-end-leftovers-"));
	const settled = join(dir, "settled");
	const childStarted = join(dir, "child-started");
	const bin = join(dir, "bin");

	for (const folder of ["home", "repo", "pi-agent", "bin"]) {mkdirSync(join(dir, folder));}

	writeFileSync(join(bin, "ps"), `#!/bin/sh\n${ps}\n`);
	chmodSync(join(bin, "ps"), 0o755);

	// Stands in for Claude Code: a child pi starts in its own group and does not wait for.
	const starter = join(dir, "starter.ts");
	writeFileSync(starter, `
import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
export default function (pi) {
	pi.on("session_start", async () => {
		spawn("/bin/sh", ["-c", ${JSON.stringify(`trap '' TERM; : > '${childStarted}'; ${stubborn}`)}], { stdio: "ignore" }).unref();
		while (!existsSync(${JSON.stringify(childStarted)})) await new Promise((resolve) => setTimeout(resolve, 10));
	});
	pi.on("agent_settled", () => writeFileSync(${JSON.stringify(settled)}, ""));
}
`);

	const pi = ["pi", "-p", "-ne", "-ns", "-np", "-nc", "--no-mcp", "--no-session"];

	for (const extension of [starter, testProvider, ...extensions]) {pi.push("-e", extension);}

	pi.push("--model", "reply-test/reply", "hello");

	const [program = "", ...args] = command(pi);

	const leader = spawn(program, args, {
		cwd: join(dir, "repo"),
		detached: true,
		// A pi that never ends fails its test here, where it would otherwise hold up the whole file.
		timeout: 30_000,
		killSignal: "SIGKILL",
		stdio: ["ignore", "ignore", "pipe"],
		env: {
			...process.env,
			PATH: `${bin}:${process.env.PATH ?? ""}`,
			HOME: join(dir, "home"),
			PI_CODING_AGENT_DIR: join(dir, "pi-agent"),
			PI_SKIP_VERSION_CHECK: "1",
			PI_OFFLINE: "1",
			PI_TELEMETRY: "0",
			FACTORY_END_LEFTOVERS_GIVE_UP_MS: giveUpMs?.toString() ?? "",
			// The provider fails its reply when this names a file that exists.
			REPLY_TEST_FAIL: failingReply ? testProvider : "",
		},
	});

	const group = leader.pid;
	assert.ok(group, "pi starts");
	let stderr = "";
	leader.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });

	try {
		const ended = await new Promise<{ code: number | null; at: number; left: Array<string> }>((resolve) => {
			leader.once("exit", (code) => { resolve({ code, at: Date.now(), left: runningIn(group) }); });
		});

		assert.ok(existsSync(childStarted) && existsSync(settled), `pi ran its prompt with the child beside it: ${stderr}`);

		return { code: ended.code, left: ended.left, tookMs: ended.at - statSync(settled).mtimeMs };
	} finally {
		try {
			process.kill(-group, "SIGKILL");
		} catch {
			// Nobody is left in the group.
		}
	}
}

void test("a pi that leads its process group leaves nobody in it", async () => {
	// The extension would give up far later than runPi kills pi, so the 30-second limit on pi is the only time limit left.
	const ending = await runPi({ extensions: [endLeftovers], giveUpMs: 600_000 });

	assert.deepEqual(ending.left, []);
});

void test("a pi that does not lead its process group stops nobody", async () => {
	const ending = await runPi({
		extensions: [endLeftovers],
		// The shell leads the group, and stays to wait for pi.
		command: (pi) => ["/bin/sh", "-c", `(: bystander; ${stubborn}) & "$@"; exit $?`, "sh", ...pi],
	});

	assert.equal(ending.left.filter((command) => command.includes("bystander")).length, 1, ending.left.join("\n"));
});

void test("pi's exit code after an answer is the same with the extension as without", async () => {
	const without = await runPi({});
	const loaded = await runPi({ extensions: [endLeftovers] });

	assert.deepEqual([without.code, loaded.code], [0, 0]);
});

void test("pi's exit code after a failed answer is the same with the extension as without", async () => {
	const without = await runPi({ failingReply: true });
	const loaded = await runPi({ extensions: [endLeftovers], failingReply: true });

	assert.deepEqual([without.code, loaded.code], [1, 1]);
});

void describe("pi ends within 10 seconds with its own exit code", { concurrency: true }, () => {
	/** The first listing the real ps gave, over and over, so its leftover never goes. */
	const sameListing = 'saved="$(dirname "$0")/listing"\n[ -f "$saved" ] || /bin/ps "$@" > "$saved"\ncat "$saved"';

	void test("when the process listing fails", async () => {
		const ending = await runPi({ extensions: [endLeftovers], failingReply: true, ps: "exit 3" });

		assert.equal(ending.code, 1);
		assert.ok(ending.tookMs < 10_000, `${ending.tookMs} ms`);
	});

	void test("when the process listing never answers", async () => {
		const ending = await runPi({ extensions: [endLeftovers], failingReply: true, ps: "exec sleep 60" });

		assert.equal(ending.code, 1);
		assert.ok(ending.tookMs < 10_000, `${ending.tookMs} ms`);
	});

	void test("when the listing names a leftover every time", async () => {
		const ending = await runPi({ extensions: [endLeftovers], failingReply: true, ps: sameListing });

		assert.equal(ending.code, 1);
		assert.ok(ending.tookMs < 10_000, `${ending.tookMs} ms`);
	});

	// Two handlers would each wait their 5 seconds.
	void test("when pi loaded the extension twice and the listing names a leftover every time", async () => {
		const copy = join(scratchDir("factory-end-leftovers-copy-"), "end-leftovers.ts");
		copyFileSync(endLeftovers, copy);
		const ending = await runPi({ extensions: [endLeftovers, copy], failingReply: true, ps: sameListing });

		assert.equal(ending.code, 1);
		assert.ok(ending.tookMs < 10_000, `${ending.tookMs} ms`);
	});
});
