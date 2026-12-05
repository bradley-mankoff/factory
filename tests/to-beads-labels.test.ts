/**
 * A Bead that to-beads makes under an Epic does not copy the Epic's Ask labels (fac-7gu).
 * `bd create --parent` copies the parent's labels onto the child unless the child is made
 * with `--no-inherit-labels`, so an Epic carrying waiting-on-human, answered or
 * connector-failed would hand every Bead it has the same Ask. The seam is the command block
 * the to-beads skill gives, run as written by the real `bd` in a fresh git clone under the OS
 * temp folder, with the Epic's id put where the skill names `<epic id>`. A stand-in `bd` would
 * only echo what the test assumed bd does, so this check runs bd itself and reads the Bead's
 * labels back through `bd show --json`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { repoRoot } from "./fixtures/install-mac.ts";

/** The Ask labels an Epic can carry, which none of its Beads may inherit. */
const askLabels = ["waiting-on-human", "answered", "connector-failed"];

/** Runs bd in a folder and returns its output, failing the test when bd exits non-zero. */
const bd = (cwd: string, args: Array<string>): string => {
	const result = spawnSync("bd", args, { cwd, encoding: "utf8" });
	assert.equal(result.status, 0, `bd ${args.join(" ")}: ${result.stderr || result.stdout}`);

	return result.stdout;
};

/** The JSON values a parsed Bead can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed Bead, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the test reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks the labels before the test reads which Asks they carry. */
function isStringList(value: unknown): value is Array<string> {
	return Array.isArray(value) && value.every(isString);
}

/** The labels bd shows for one Bead or Epic. */
const labelsOf = (cwd: string, id: string): Array<string> => {
	const parsed: unknown = JSON.parse(bd(cwd, ["show", id, "--json"]));

	if (!Array.isArray(parsed) || parsed.length === 0) {
		throw new Error(`bd showed no Bead for ${id}`);
	}

	const first: unknown = parsed[0];

	if (!isRecord(first)) {
		throw new Error(`bd showed no Bead for ${id}`);
	}

	if (!("labels" in first)) {
		return [];
	}

	if (!isStringList(first.labels)) {
		throw new Error(`bd showed no label list for ${id}`);
	}

	return first.labels;
};

void test("a Bead to-beads makes under an Epic carrying the Ask labels carries none of them", () => {
	const root = mkdtempSync(join(tmpdir(), "fac-7gu-"));

	try {
		const clone = join(root, "clone");
		spawnSync("git", ["init", "-q", clone]);
		bd(clone, ["init", "--role", "maintainer", "-q"]);

		const epic = bd(clone, ["create", "--silent", "--type=epic", "--title=Idea", `--labels=${askLabels.join(",")}`]).trim();
		// The Epic must carry the labels, or the check below would pass with nothing to inherit.
		const epicLabels = labelsOf(clone, epic);
		assert.deepEqual(
			askLabels.filter((label) => epicLabels.includes(label)),
			askLabels,
			`${epic} carries the Ask labels the check gives it`,
		);

		// The fenced block of the to-beads skill that makes one Bead, with the Epic's id put in
		// where the skill writes <epic id>. The skill indents its list items, so each fence and
		// body line loses the fence's indent, the way a model types the command at column 0.
		const skill = readFileSync(join(repoRoot, "skills", "to-beads", "SKILL.md"), "utf8");

		const block = [...skill.matchAll(/^( *)```bash\n([\s\S]*?)\n\1```/gm)]
			.map(([, indent, body]) => body.split("\n").map((line) => line.replace(new RegExp(`^${indent}`), "")).join("\n"))
			.find((body) => body.includes("bd create --silent --parent=<epic id>"));

		assert.ok(block, "the to-beads skill has a bash block that makes a Bead under its Epic");
		const made = spawnSync("bash", ["-c", block.replaceAll("<epic id>", epic)], { cwd: clone, encoding: "utf8" });
		assert.equal(made.status, 0, made.stderr || made.stdout);

		const bead = made.stdout.trim();
		const labels = labelsOf(clone, bead);
		assert.deepEqual(
			labels.filter((label) => askLabels.includes(label)),
			[],
			`${bead}, made under ${epic}, carries none of the Epic's Ask labels`,
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
