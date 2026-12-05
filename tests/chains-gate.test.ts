/**
 * The /chains save gate is a script because checking JSON is mechanical, never a model
 * call (fac-tue). The seam is the gate script's exit code on a file: valid JSON exits 0,
 * invalid JSON exits nonzero with the parse error shown, so a Manager who saves a broken
 * file is stopped before anything goes live.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const gate = join(root, "bin", "chains-gate");

/** What the gate reported: its exit code and its combined output. */
type GateResult = { status: number | null; output: string };

/** Run the gate on a file holding the text, returning its exit code and combined output. */
const runGate = (text: string): GateResult => {
	const dir = mkdtempSync(join(tmpdir(), "factory-chains-gate-"));

	try {
		const file = join(dir, "chains.json");
		writeFileSync(file, text);
		const result = spawnSync(gate, [file], { encoding: "utf8" });

		return { status: result.status, output: `${result.stdout}${result.stderr}` };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

void test("the save gate accepts a valid chains file", () => {
	const valid = `${JSON.stringify({ pm: [{ model: "opencode-go/muse-spark", thinking: "xhigh" }] }, null, 2)}\n`;
	const result = runGate(valid);
	assert.equal(result.status, 0, `valid JSON exits 0, got: ${result.output}`);
});

void test("the save gate refuses an invalid chains file with the error shown", () => {
	const result = runGate('{ "pm": [ } broken\n');
	assert.notEqual(result.status, 0, "invalid JSON exits nonzero so the save stops");
	assert.match(result.output, /Expecting|Unexpected|Invalid|error/i, "the parse error is shown");
});

void test("the save gate names a missing file in one line", () => {
	const dir = mkdtempSync(join(tmpdir(), "factory-chains-gate-"));

	try {
		const missing = join(dir, "no-such.json");
		const result = spawnSync(gate, [missing], { encoding: "utf8" });
		const output = `${result.stdout}${result.stderr}`;
		assert.notEqual(result.status, 0, "a missing file exits nonzero so the save stops");
		assert.match(output, /no such file/i, "the missing file is named");
		assert.doesNotMatch(output, /Traceback/, "no traceback, so the model shows the line as the error");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
