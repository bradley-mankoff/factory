/**
 * Missing model roles: the check behind the Managers' model-roles block is a short
 * script, never a model call (fac-as77.29.3, the Epic's Spec, "The block"). The seam
 * is the script's exit code and lines on a Chains file: exit 1 printing each role
 * with no model while any is missing, exit 0 printing nothing when every role has
 * one. The roles are bin/archon-roles' list, written out here as a literal (from the
 * Epic's Spec, with eo third since
 * fac-as77.133.2), so the test does not agree with the code by construction.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const script = join(root, "bin", "missing-model-roles");

/** Every role the Factory uses, from the Epic fac-as77.29's Spec in its order, with eo third (fac-as77.133.2). */
const allRoles = ["pm", "em", "eo", "gm", "work", "work-advisor", "landing", "review", "spec-check", "demo", "scout"];

/** What the script reported: its exit code and its output lines. */
type ScriptResult = { status: number | null; lines: Array<string> };

/** Run the script on a file holding the text (or on a missing file when the text is
 * null), returning its exit code and the lines it printed to stdout. */
const runScript = (text: string | null): ScriptResult => {
	const dir = scratchDir("factory-missing-model-roles-");

	try {
		const file = join(dir, "chains.json");

		if (text !== null) {
			writeFileSync(file, text);
		}

		const result = spawnSync(script, [file], { encoding: "utf8" });

		return { status: result.status, lines: `${result.stdout}`.split("\n").filter((line) => line !== "") };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

/** A Chains object naming every role except the ones given, each with one model. */
const chainsObject = (missing: Array<string>) => {
	const chains: Record<string, Array<{ model: string; thinking: string }>> = {};

	for (const role of allRoles) {
		if (!missing.includes(role)) {
			chains[role] = [{ model: "test-provider/model", thinking: "medium" }];
		}
	}

	return chains;
};

/** A Chains file naming every role except the ones given, each with one model. */
const chainsText = (missing: Array<string>): string => `${JSON.stringify(chainsObject(missing), null, 2)}\n`;

void test("every role with a model exits 0 and prints nothing", () => {
	const result = runScript(chainsText([]));
	assert.equal(result.status, 0, "no role is missing, so the check passes");
	assert.deepEqual(result.lines, [], "no role is named");
});

void test("roles with no model are printed one per line and exit 1", () => {
	const result = runScript(chainsText(["demo", "scout"]));
	assert.equal(result.status, 1, "a role is missing, so the check fails");
	assert.deepEqual(result.lines, ["demo", "scout"], "each missing role is named and no role with a model is");
});

void test("a missing eo entry is reported exactly like a missing pm entry", () => {
	const missingEo = runScript(chainsText(["eo"]));
	assert.equal(missingEo.status, 1, "a role is missing, so the check fails");
	assert.deepEqual(missingEo.lines, ["eo"], "eo is named as the missing role");

	const missingPm = runScript(chainsText(["pm"]));
	assert.equal(missingPm.status, 1, "a role is missing, so the check fails");
	assert.deepEqual(missingPm.lines, ["pm"], "pm is named the same way, and eo, named in that file, is not");
});

void test("a Chains file holding review and still holding the two old lines is complete", () => {
	const chains = chainsObject([]);
	chains["spec-review"] = [{ model: "test-provider/old-spec-review", thinking: "high" }];
	chains["standards-review"] = [{ model: "test-provider/old-standards-review", thinking: "high" }];
	const result = runScript(`${JSON.stringify(chains, null, 2)}\n`);
	assert.equal(result.status, 0, "review has a model, so the old lines still standing name no missing role");
	assert.deepEqual(result.lines, [], "no role is named, old lines included");
});

void test("a Chains file holding the two old lines but no review names review as missing", () => {
	const chains = chainsObject(["review"]);
	chains["spec-review"] = [{ model: "test-provider/old-spec-review", thinking: "high" }];
	chains["standards-review"] = [{ model: "test-provider/old-standards-review", thinking: "high" }];
	const result = runScript(`${JSON.stringify(chains, null, 2)}\n`);
	assert.equal(result.status, 1, "review has no model, so the check fails");
	assert.deepEqual(result.lines, ["review"], "review alone is named; the old lines standing set no role");
});

void test("a Chains file without work-advisor names work-advisor as missing", () => {
	const result = runScript(chainsText(["work-advisor"]));
	assert.equal(result.status, 1, "work-advisor has no model, so the check fails");
	assert.deepEqual(result.lines, ["work-advisor"], "work-advisor alone is named");
});

void test("a role with an empty list counts as missing", () => {
	const chains = chainsObject([]);
	chains.demo = [];
	const result = runScript(`${JSON.stringify(chains, null, 2)}\n`);
	assert.equal(result.status, 1, "an empty list sets no model");
	assert.deepEqual(result.lines, ["demo"], "the empty role is named");
});

void test("a missing Chains file names every role and exits 1", () => {
	const result = runScript(null);
	assert.equal(result.status, 1, "no file sets any role");
	assert.deepEqual(result.lines, allRoles, "every role is named");
});

void test("a Chains file that is not JSON names every role and exits 1", () => {
	const result = runScript("{ not json\n");
	assert.equal(result.status, 1, "an unreadable file sets no role");
	assert.deepEqual(result.lines, allRoles, "every role is named");
});
