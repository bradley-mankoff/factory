/**
 * The suite's scratch folders, removed when a test file ends, pass or fail (fac-hotw): a
 * day of Runs left over a hundred thousand factory-* folders in $TMPDIR because tests made
 * folders and removed them only on the happy path, or not at all. The seam is the shared
 * scratch helper in tests/fixtures/scratch.ts, run here in a child test process against
 * its own $TMPDIR, so this test reads back what the child's file-end cleanup left.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

void test("the scratch helper removes its folders when a test file ends, pass or fail", () => {
	const holder = scratchDir("factory-scratch-test-");
	const childTmp = join(holder, "tmp");
	const marker = join(holder, "made.txt");
	mkdirSync(childTmp, { recursive: true });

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
	const childFile = join(holder, "child.test.ts");
	writeFileSync(childFile, child);

	// The child runs its own test runner, so it must not inherit this file's
	// NODE_TEST_CONTEXT: with it, the child reports to a harness that is not there
	// and exits 0 having run nothing.
	const env = { ...process.env, TMPDIR: childTmp, SCRATCH_MARKER: marker };
	delete env.NODE_TEST_CONTEXT;
	const result = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", childFile], {
		encoding: "utf8",
		env,
	});

	// The child file failed, on purpose, in its second test; reaching this line with its
	// marker missing would mean the helper never ran, not that it cleaned up.
	assert.notEqual(result.status, 0, `the child test file fails on purpose, got: ${result.stdout}${result.stderr}`);
	assert.ok(existsSync(marker), "the child recorded the folders it made");
	const made = readFileSync(marker, "utf8").split("\n").filter(Boolean);
	assert.equal(made.length, 2, "one folder from the passing test, one from the failing test");
	for (const dir of made) {
		assert.equal(existsSync(dir), false, `the scratch folder is removed: ${dir}`);
	}

	const left = readdirSync(childTmp).filter((name) => name.startsWith("factory-"));
	assert.deepEqual(left, [], "nothing factory-* is left under the child's tmpdir()");
});
