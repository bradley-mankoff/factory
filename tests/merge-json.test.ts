/**
 * Merging JSON keys into a live settings or trust file is one operation, held by
 * bin/merge-json since fac-uf8d.3: scripts/install.sh merges with it and a Manager's
 * start trusts its checkout with it, so the two cannot drift apart. The seam is the
 * helper's own command: it merges a JSON file's keys, a JSON object's keys, or one
 * `--key` set to true into the live file, writes the file only when the merge changes
 * it, and leaves what was already there in place.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const helper = join(import.meta.dirname, "..", "bin", "merge-json");

/** Runs the helper and asserts it succeeded. */
const merge = (...args: Array<string>): void => {
	const result = spawnSync(helper, args, { encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);
};

void test("merging a JSON file's keys keeps the live file's own keys", () => {
	const dir = scratchDir("factory-merge-json-");
	const live = join(dir, "settings.json");
	const incoming = join(dir, "incoming.json");
	writeFileSync(live, '{\n  "own": 1\n}\n');
	writeFileSync(incoming, '{ "extra": true }\n');

	merge(live, incoming);

	assert.deepEqual(JSON.parse(readFileSync(live, "utf8")), { own: 1, extra: true }, "the merged file holds both files' keys");
});

void test("merging a JSON object given as an argument creates a missing live file holding its keys", () => {
	const dir = scratchDir("factory-merge-json-");
	const live = join(dir, "trust.json");

	merge(live, '{"a": true}');

	assert.deepEqual(JSON.parse(readFileSync(live, "utf8")), { a: true }, "a missing live file is created holding the object's keys");
});

void test("merging one --key trusts that folder beside what was already trusted", () => {
	// A Manager's start trusts the checkout it leads by folder path, which a shell
	// cannot safely build a JSON text around: --key takes the folder as one argument.
	const dir = scratchDir("factory-merge-json-");
	const live = join(dir, "trust.json");
	writeFileSync(live, '{\n  "already": true\n}\n');
	const folder = join(dir, 'a "quoted" folder');

	merge(live, "--key", folder);

	assert.deepEqual(
		JSON.parse(readFileSync(live, "utf8")),
		{ already: true, [folder]: true },
		"the folder is trusted under its own name, quotes and all, beside the folder already trusted",
	);
});

void test("a merge that changes nothing leaves the file untouched", () => {
	const dir = scratchDir("factory-merge-json-");
	const live = join(dir, "trust.json");
	writeFileSync(live, '{\n  "already": true\n}\n');
	const before = statSync(live);

	merge(live, "--key", "already");

	assert.equal(statSync(live).mtimeMs, before.mtimeMs, "the file is rewritten only when the merge changes it");
	assert.equal(readFileSync(live, "utf8"), '{\n  "already": true\n}\n', "and its bytes are as they were");
});
