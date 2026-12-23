/**
 * The suite's scratch folders, removed when a test file ends, pass or fail (fac-hotw), and
 * everything a killed check leaves behind (fac-as77.53): a day of Runs left over a hundred
 * thousand factory-* folders in $TMPDIR because tests made folders and removed them only on
 * the happy path, or not at all, and a check killed mid-run skipped even that. Every folder
 * now sits under one parent per check, `factory-check-<pid>-<rand>` in $TMPDIR, which the
 * check removes when it ends and the next check sweeps when it starts once the owning
 * process is gone. The seams are the shared scratch helper in tests/fixtures/scratch.ts and
 * scripts/check, each run here in a child process against its own $TMPDIR, so this test
 * reads back what the child's cleanup, killing and next start left.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess, SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

/** What a child test file reported: its exit, the scratch folders it recorded making,
 * and any factory-* entry its tmpdir() still holds. */
type ChildRun = {
	result: SpawnSyncReturns<string>;
	made: Array<string>;
	left: Array<string>;
};

/** Run one child test file against its own $TMPDIR and read back what it left. The child
 * must not inherit this file's NODE_TEST_CONTEXT: with it, the child reports to a harness
 * that is not there and exits 0 having run nothing. A timeout only bounds a regression:
 * a leaked session holds the child's stdio open, so the child never exits and this spawn
 * reports the timeout instead of an exit status. */
/** The options one child test run takes, its timeout present only where a caller names one. */
type ChildRunOptions = { encoding: "utf8"; env: NodeJS.ProcessEnv; timeout?: number };

function runChild(source: string, timeout?: number): ChildRun {
	const holder = scratchDir("factory-scratch-test-");
	const childTmp = join(holder, "tmp");
	const marker = join(holder, "made.txt");
	mkdirSync(childTmp, { recursive: true });

	const childFile = join(holder, "child.test.ts");
	writeFileSync(childFile, source);

	const env = { ...process.env, TMPDIR: childTmp, SCRATCH_MARKER: marker };
	delete env.NODE_TEST_CONTEXT;

	const runOptions: ChildRunOptions = { encoding: "utf8", env };

	if (timeout !== undefined) {
		runOptions.timeout = timeout;
	}

	const result = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", childFile], runOptions);

	// Reaching this line with the marker missing would mean the child never ran, not that
	// the helper cleaned up.
	assert.ok(existsSync(marker), "the child recorded the folders it made");
	const made = readFileSync(marker, "utf8").split("\n").filter(Boolean);
	const left = readdirSync(childTmp).filter((name) => name.startsWith("factory-"));

	return { result, made, left };
}

void test("the scratch helper removes its folders when a test file ends, pass or fail", () => {
	const helper = join(root, "tests", "fixtures", "scratch.ts");

	const child = [
		'import assert from "node:assert/strict";',
		'import { appendFileSync, existsSync, writeFileSync } from "node:fs";',
		'import { test } from "node:test";',
		`import { scratchDir } from ${JSON.stringify(helper)};`,
		"void test(\"a passing test makes a scratch folder\", () => {",
		"\tconst dir = scratchDir(\"factory-scratch-child-\");",
		"\twriteFileSync(process.env.SCRATCH_MARKER, dir + \"\\n\");",
		"\tassert.ok(existsSync(dir));",
		"});",
		"void test(\"a failing test makes a scratch folder\", () => {",
		"\tconst dir = scratchDir(\"factory-scratch-child-\");",
		"\tappendFileSync(process.env.SCRATCH_MARKER, dir + \"\\n\");",
		"\tassert.ok(existsSync(dir));",
		"\tassert.equal(1, 2, \"deliberate failure: the folder must still be removed\");",
		"});",
		"",
	].join("\n");

	const { result, made, left } = runChild(child);

	// The child file failed, on purpose, in its second test.
	assert.notEqual(result.status, 0, `the child test file fails on purpose, got: ${result.stdout}${result.stderr}`);
	assert.equal(made.length, 2, "one folder from the passing test, one from the failing test");

	for (const dir of made) {
		assert.equal(existsSync(dir), false, `the scratch folder is removed: ${dir}`);
	}

	assert.deepEqual(left, [], "nothing factory-* is left under the child's tmpdir()");
});

void test("a pi session a notices test fails inside is stopped, so the test file exits and leaves no scratch folder", () => {
	// The failure that hung a Run for 11 hours (fac-hotw second pass): a pi session whose test
	// fails or times out before its bare stop leaked, and its open stdio pipes kept the test
	// file process alive after every test had reported, so scripts/check hung instead of
	// failing. This child starts a real session through the same fixture notices.test.ts
	// uses, fails before stopping it, and must still exit promptly with its folder gone.
	const fixture = join(root, "tests", "fixtures", "notices-pi.ts");
	const helper = join(root, "tests", "fixtures", "scratch.ts");

	const child = [
		// The pi fixture is imported first, so its file-end stop is registered before the
		// scratch helper's removal: sessions stop before their folders go.
		`import { startPi } from ${JSON.stringify(fixture)};`,
		`import { scratchDir } from ${JSON.stringify(helper)};`,
		'import assert from "node:assert/strict";',
		'import { appendFileSync, mkdirSync } from "node:fs";',
		'import { join } from "node:path";',
		'import { test } from "node:test";',
		"const dir = scratchDir(\"factory-notices-child-\");",
		String.raw`appendFileSync(process.env.SCRATCH_MARKER, dir + "\n");`,
		"const home = join(dir, \"home\");",
		"mkdirSync(home, { recursive: true });",
		"const machine = {",
		"	dir,",
		"	home,",
		"	agentDir: join(dir, \"pi-agent\"),",
		"	noticeFile: join(home, \".local\", \"share\", \"factory\", \"notices\", \"pm-calc.md\"),",
		"	log: join(dir, \"requests.jsonl\"),",
		"	deadWatchLog: join(dir, \"dead-watches.txt\"),",
		"	replyHold: join(dir, \"reply-hold\"),",
		"};",
		"void test(\"a session whose test fails before it stops it\", async (t) => {",
		"\tconst pi = startPi(machine, {}, t);",
		"\tawait pi.ready();",
		"\tassert.equal(1, 2, \"deliberate failure: the session must still be stopped\");",
		"});",
		"",
	].join("\n");

	const { result, made, left } = runChild(child, 120_000);

	assert.equal(result.error, undefined, `the child test file exits promptly instead of hanging on the leaked session: ${result.error}\n${result.stdout}${result.stderr}`);
	assert.notEqual(result.status, 0, `the child test file fails on purpose, got: ${result.stdout}${result.stderr}`);
	assert.match(
		`${result.stdout}${result.stderr}`,
		/deliberate failure: the session must still be stopped/,
		"the child failed inside its test, after the session was ready, not at its imports",
	);
	assert.equal(made.length, 1, "one folder from the failing test");
	assert.equal(existsSync(made[0]), false, `the scratch folder is removed: ${made[0]}`);
	assert.deepEqual(left, [], "nothing factory-* is left under the child's tmpdir()");
});

/** The name of a check parent, as both makers name it: the owning pid, then the random part. */
const checkParentName = /^factory-check-\d+-[A-Za-z0-9]+$/;

/** Wait a little between polls, for a marker a child process writes. */
const waitBetweenPolls = (): Promise<void> => new Promise((resolve) => {setTimeout(resolve, 50);});

/** Read a marker file a child process writes once it is running, waiting until it appears
 * with content; a child that never gets there fails this test by the deadline, not by
 * hanging the suite. */
async function waitForMarker(path: string): Promise<string> {
	const deadline = Date.now() + 30_000;

	while (Date.now() < deadline) {
		if (existsSync(path)) {
			const text = readFileSync(path, "utf8").trim();

			if (text) {return text;}
		}

		await waitBetweenPolls();
	}

	assert.fail(`the child never wrote its marker: ${path}`);
}

/** When a spawned child exits, and how: its exit code, or the signal that ended it. */
const waitForExit = (child: ChildProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null }> =>
	new Promise((resolve) => {
		child.once("close", (code, signal) => resolve({ code, signal }));
	});

/** Signal a spawned child's whole process group, as Archon ending a Run signals the check:
 * the check shell and the test processes under it get the signal together. */
const signalGroup = (child: ChildProcess, signal: NodeJS.Signals): void => {
	assert.ok(child.pid, "the child has a process id to signal");

	try {
		process.kill(-child.pid, signal);
	} catch {
		child.kill(signal);
	}
};

/** What the hanging child writes in its marker: its scratch folder, its pid and that folder's parent. */
type RecordedChild = { dir: string; pid: number; parent: string };

/** Whether a parsed marker holds the three fields the child wrote, so the test reads them by that shape or fails naming it. */
const isRecordedChild = (value: unknown): value is RecordedChild =>
	typeof value === "object" && value !== null && "dir" in value && typeof value.dir === "string" && "pid" in value && typeof value.pid === "number" && "parent" in value && typeof value.parent === "string";

void test("a test file killed outright leaves its check parent, which the next test file sweeps at its start", { timeout: 120_000 }, async () => {
	// A check killed outright (SIGKILL, a cancel) never runs its file-end cleanup, so its
	// parent and every folder in it stay in $TMPDIR. The next test file to import the helper
	// sweeps parents whose owning process is gone — and only those, so a check still running
	// in parallel keeps its scratch.
	const helper = join(root, "tests", "fixtures", "scratch.ts");
	const holder = scratchDir("factory-scratch-test-");
	const childTmp = join(holder, "tmp");
	const marker = join(holder, "killed.txt");
	mkdirSync(childTmp, { recursive: true });

	const hanging = [
		`import { scratchDir } from ${JSON.stringify(helper)};`,
		'import { writeFileSync } from "node:fs";',
		'import { dirname } from "node:path";',
		'import { test } from "node:test";',
		"const dir = scratchDir(\"factory-scratch-child-\");",
		String.raw`writeFileSync(process.env.SCRATCH_MARKER, JSON.stringify({ dir, pid: process.pid, parent: dirname(dir) }) + "\n");`,
		"void test(\"a test that never ends, as a killed check leaves it\", async () => {",
		"\tawait new Promise((resolve) => setTimeout(resolve, 120_000));",
		"});",
		"",
	].join("\n");

	const hangingFile = join(holder, "hanging.test.ts");
	writeFileSync(hangingFile, hanging);

	const env = { ...process.env, TMPDIR: childTmp, SCRATCH_MARKER: marker };
	delete env.NODE_TEST_CONTEXT;

	const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", hangingFile], {
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});

	let recorded: RecordedChild | undefined;

	try {
		// The child writes this marker itself, as JSON holding its scratch folder, its pid
		// and its parent; the guard takes the value only when it holds those three fields.
		const parsed: unknown = JSON.parse(await waitForMarker(marker));

		if (!isRecordedChild(parsed)) {assert.fail("the child marker holds its scratch folder, its pid and its parent");}

		recorded = parsed;
		// The test runner spawns the test file as its own child, and that child — not the
		// runner this test spawned — owns the check parent and is the process a killed
		// check takes with it.
		assert.match(basename(recorded.parent), checkParentName, "the child's folders sit under one check parent named for its process");
		assert.ok(basename(recorded.parent).startsWith(`factory-check-${recorded.pid}-`), "the check parent is named for the process that made it");
		assert.ok(existsSync(recorded.dir), "the child's scratch folder exists while it runs");

		process.kill(recorded.pid, "SIGKILL");
		await waitForExit(child);
		assert.ok(existsSync(recorded.parent), "the killed child's check parent is still there: nothing ran to remove it");

		// The next test file against the same $TMPDIR imports the helper, which sweeps the
		// dead child's parent at its start, then makes and removes its own.
		const next = [
			`import { scratchDir } from ${JSON.stringify(helper)};`,
			'import { existsSync } from "node:fs";',
			'import { test } from "node:test";',
			"void test(\"the next test file makes a scratch folder\", () => {",
			"\tconst dir = scratchDir(\"factory-scratch-child-\");",
			"\tif (!existsSync(dir)) {throw new Error(\"no scratch folder under the swept tmpdir\");}",
			"});",
			"",
		].join("\n");

		const nextFile = join(holder, "next.test.ts");
		writeFileSync(nextFile, next);

		const result = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", nextFile], {
			encoding: "utf8",
			env,
		});

		assert.equal(result.status, 0, `the next test file passes: ${result.stdout}${result.stderr}`);
		assert.equal(existsSync(recorded.parent), false, "the next start swept the killed child's check parent");
		assert.deepEqual(readdirSync(childTmp), [], "nothing factory-* is left under the tmpdir after the sweep and the next file's own cleanup");
	} finally {
		if (child.exitCode === null && child.signalCode === null) {child.kill("SIGKILL");}

		if (recorded) {
			try {
				process.kill(recorded.pid, "SIGKILL");
			} catch {
				// Already gone, which is the state the sweep below requires.
			}
		}
	}
});

/** Seed a direct factory folder in `folder`, one untouched for seven hours and one fresh, each holding the file a killed check would leave. */
const seedStaleAndFreshFolders = (folder: string) => {
	const stale = join(folder, "factory-install-stale0");
	const fresh = join(folder, "factory-install-fresh0");
	mkdirSync(stale, { recursive: true });
	mkdirSync(fresh, { recursive: true });
	writeFileSync(join(stale, "leftover"), "left by a killed check\n");
	writeFileSync(join(fresh, "leftover"), "still in use\n");
	const sevenHoursAgo = new Date(Date.now() - 7 * 3_600_000);
	utimesSync(stale, sevenHoursAgo, sevenHoursAgo);

	return { stale, fresh };
};

void test("the next test file sweeps a direct factory folder that has stood six hours, as a check from before check parents left it, and leaves a fresh one alone", () => {
	// Before every folder sat under a check parent, a killed check left its factory-*
	// folders directly in $TMPDIR, with no pid in the name for the sweep to judge them by.
	// Six hours untouched is the line: a folder a test is still writing to is minutes old,
	// whatever its top folder's stamp, and one stood that long is a leftover.
	const helper = join(root, "tests", "fixtures", "scratch.ts");
	const holder = scratchDir("factory-scratch-test-");
	const childTmp = join(holder, "tmp");
	mkdirSync(childTmp, { recursive: true });
	const { stale, fresh } = seedStaleAndFreshFolders(childTmp);

	const next = [
		`import { scratchDir } from ${JSON.stringify(helper)};`,
		'import { existsSync, writeFileSync } from "node:fs";',
		'import { join } from "node:path";',
		'import { test } from "node:test";',
		"void test(\"the next test file makes a scratch folder\", () => {",
		"\tconst dir = scratchDir(\"factory-scratch-child-\");",
		"\tif (!existsSync(dir)) {throw new Error(\"no scratch folder under the swept tmpdir\");}",
		"\twriteFileSync(join(dir, \"made\"), \"made\\n\");",
		"});",
		"",
	].join("\n");

	const nextFile = join(holder, "next.test.ts");
	writeFileSync(nextFile, next);
	const env = { ...process.env, TMPDIR: childTmp };
	delete env.NODE_TEST_CONTEXT;

	const result = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", nextFile], {
		encoding: "utf8",
		env,
	});

	assert.equal(result.status, 0, `the next test file passes: ${result.stdout}${result.stderr}`);
	assert.equal(existsSync(stale), false, "the direct factory folder stood six hours is swept at the next start");
	assert.equal(readFileSync(join(fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct factory folder is left alone, with its contents");
	assert.deepEqual(readdirSync(childTmp).filter((name) => checkParentName.test(name)), [], "the next file's own check parent is removed when it ends");
});

/** One stand-in for running scripts/check against a stand-in `node`: the check's every test goes
 * to the stand-in, which records the $TMPDIR it was given. The stand-in is the edge (the
 * JavaScript runtime), so the check shell around it is the real thing. Only the check's own
 * test invocation, the one carrying `--test`, is stood in for: every other call a check makes
 * through `node` — the shared install's `npm ci` (run by bin/shared-deps, which the check
 * calls before linting) preparing the linter a fresh checkout does not have, and the
 * linter itself, both of which start through a node shebang — passes through to the real node
 * this process runs on, or the stand-in would swallow the install and leave no linter to run. */
type CheckStandIn = {
	outerTmp: string;
	tmpdirRecord: string;
	stubBin: string;
};

const checkStandIn = (): CheckStandIn => {
	const holder = scratchDir("factory-scratch-test-");
	const outerTmp = join(holder, "tmp");
	const stubBin = join(holder, "bin");
	mkdirSync(outerTmp, { recursive: true });
	mkdirSync(stubBin, { recursive: true });
	writeFileSync(
		join(stubBin, "node"),
		[
			"#!/bin/sh",
			"for arg in \"$@\"; do",
			"if [ \"$arg\" = \"--test\" ]; then",
			// The folder is made before the record is written, so a reader that waits on
			// the record can trust the folder is there: under load the two writes are not
			// one step, and the record alone once raced ahead of the folder.
			"mkdir -p \"$TMPDIR/factory-from-node\"",
			String.raw`printf '%s\n' "$TMPDIR" > "$CHECK_TMP_RECORD"`,
			"if [ \"$CHECK_STUB_MODE\" = hang ]; then sleep 60; fi",
			"exit \"${CHECK_STUB_EXIT:-0}\"",
			"fi",
			"done",
			"exec " + JSON.stringify(process.execPath) + " \"$@\"",
			"",
		].join("\n"),
		{ mode: 0o755 },
	);

	return { outerTmp, tmpdirRecord: join(holder, "check-tmp.txt"), stubBin };
};

/** Run scripts/check with its stand-in node first on PATH, in its own process group
 * so a test can signal the check and its test processes together, as Archon does. */
const spawnCheck = (standIn: CheckStandIn, mode: "pass" | "hang") => {
	const env = {
		...process.env,
		PATH: `${standIn.stubBin}:${process.env.PATH}`,
		TMPDIR: standIn.outerTmp,
		CHECK_STUB_MODE: mode,
		CHECK_TMP_RECORD: standIn.tmpdirRecord,
	};

	delete env.NODE_TEST_CONTEXT;

	const child = spawn("sh", [join(root, "scripts", "check")], {
		detached: true,
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});

	let output = "";
	child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
	child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });

	return { child, output: (): string => output };
};

void test("scripts/check removes the one parent scratch folder it gave the tests when the check ends", { timeout: 120_000 }, async () => {
	const standIn = checkStandIn();
	const { child, output } = spawnCheck(standIn, "pass");
	const { code, signal } = await waitForExit(child);
	assert.equal(signal, null, `the check ends itself, got: ${output()}`);
	assert.equal(code, 0, `the check passes with its stand-in node: ${output()}`);
	assert.match(output(), /check passed/, "the check ran to its end");

	const parent = (await waitForMarker(standIn.tmpdirRecord)).trim();
	assert.match(basename(parent), checkParentName, "the tests ran under one parent named for the check process");
	assert.equal(existsSync(join(parent, "factory-from-node")), false, "the parent the stand-in node wrote into is removed when the check ends");
	assert.equal(existsSync(parent), false, "the check's parent folder itself is gone");
});

void test("scripts/check removes its parent when the check is ended by a signal, as Archon ends a Run", { timeout: 120_000 }, async () => {
	const standIn = checkStandIn();
	const { child, output } = spawnCheck(standIn, "hang");

	try {
		const parent = (await waitForMarker(standIn.tmpdirRecord)).trim();
		assert.ok(existsSync(join(parent, "factory-from-node")), "the tests are running under the check's parent");

		signalGroup(child, "SIGTERM");
		const { code } = await waitForExit(child);
		assert.equal(code, 143, `the check reports the termination that ended it: ${output()}`);
		assert.equal(existsSync(parent), false, "the ended check's parent is removed, not left for the next check to find");
	} finally {
		if (child.exitCode === null && child.signalCode === null) {signalGroup(child, "SIGKILL");}
	}
});

void test("the next scripts/check sweeps a parent left by a check killed outright and leaves a running check's parent alone", { timeout: 120_000 }, async () => {
	const standIn = checkStandIn();
	// A parent from a check whose process is gone (no process carries this pid), and one
	// from a check still running (this test process): the sweep takes the first, keeps the second.
	const deadParent = join(standIn.outerTmp, "factory-check-999999-seeded0");
	const liveParent = join(standIn.outerTmp, `factory-check-${process.pid}-seeded0`);
	mkdirSync(deadParent, { recursive: true });
	mkdirSync(liveParent, { recursive: true });
	writeFileSync(join(deadParent, "leftover"), "left by a killed check\n");
	writeFileSync(join(liveParent, "leftover"), "still in use\n");

	const first = spawnCheck(standIn, "hang");
	let killedParent: string;

	try {
		killedParent = (await waitForMarker(standIn.tmpdirRecord)).trim();
		assert.ok(existsSync(join(killedParent, "factory-from-node")), "the first check is running under its parent");

		signalGroup(first.child, "SIGKILL");
		await waitForExit(first.child);
		assert.ok(existsSync(killedParent), "a check killed outright cannot remove its parent: it is the next check's to sweep");

		const second = spawnCheck(standIn, "pass");
		const { code } = await waitForExit(second.child);
		assert.equal(code, 0, `the next check passes: ${second.output()}`);
		assert.equal(existsSync(killedParent), false, "the next check swept the killed check's parent at its start");
		assert.equal(existsSync(deadParent), false, "a seeded parent of a gone process is swept too");
		assert.equal(readFileSync(join(liveParent, "leftover"), "utf8"), "still in use\n", "a running check's parent is left alone, with its contents");
	} finally {
		if (first.child.exitCode === null && first.child.signalCode === null) {signalGroup(first.child, "SIGKILL");}
	}
});

void test("the next scripts/check sweeps a direct factory folder that has stood six hours and leaves a fresh one alone", { timeout: 120_000 }, async () => {
	// The same stale-direct rule at the check shell's own start sweep: a folder from before
	// check parents (or a helper killed outright) carries no pid, so six hours untouched
	// is the line between work in flight and a leftover.
	const standIn = checkStandIn();
	const { stale, fresh } = seedStaleAndFreshFolders(standIn.outerTmp);

	const { child, output } = spawnCheck(standIn, "pass");
	const { code } = await waitForExit(child);
	assert.equal(code, 0, `the check passes: ${output()}`);
	assert.equal(existsSync(stale), false, "the direct factory folder stood six hours is swept at the check's start");
	assert.equal(readFileSync(join(fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct factory folder is left alone, with its contents");
});
