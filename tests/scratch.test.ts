/**
 * The suite's scratch folders, removed when a test file ends, pass or fail (fac-hotw): a
 * day of Runs left over a hundred thousand factory-* folders in $TMPDIR because tests made
 * folders and removed them only on the happy path, or not at all. The seam is the shared
 * scratch helper in tests/fixtures/scratch.ts, run here in a child test process against
 * its own $TMPDIR, so this test reads back what the child's file-end cleanup left.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
