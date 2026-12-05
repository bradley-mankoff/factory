/**
 * A map Bead that wayfinder makes under its Map does not copy the Map's wayfinder:map label (fac-7gu).
 * `bd create --parent` copies the parent's labels onto the child unless the child is made
 * with `--no-inherit-labels`, so every spike under a Map would carry wayfinder:map and a
 * build loop reading that label would take each spike for a Map. The seam is the spike
 * command the wayfinder skill gives, run as written by the real `bd` in a fresh git clone
 * under the OS temp folder, with the Map's id put where the skill writes `<map id>`. A stand-in
 * `bd` would only echo what the test assumed bd does, so this check runs bd itself and reads the
 * spike's labels back through `bd show --json`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { repoRoot } from "./fixtures/install-mac.ts";

/** The label a Map carries, which none of its map Beads may inherit. */
const mapLabel = "wayfinder:map";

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

/** A guard that checks the labels before the test reads which map they carry. */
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

void test("a map Bead wayfinder makes under its Map carries none of the Map's wayfinder:map label", () => {
	const root = mkdtempSync(join(tmpdir(), "fac-7gu-wayfinder-"));

	try {
		const clone = join(root, "clone");
		spawnSync("git", ["init", "-q", clone]);
		bd(clone, ["init", "--role", "maintainer", "-q"]);

		const map = bd(clone, ["create", "--silent", "--type=epic", `--labels=${mapLabel}`, "--title=Idea"]).trim();
		// The Map must carry the label, or the check below would pass with nothing to inherit.
		assert.ok(labelsOf(clone, map).includes(mapLabel), `${map} carries ${mapLabel}`);

		// The inline spike command of the wayfinder skill, with its placeholders filled in and
		// the question's heredoc given as the skill says it is written: quoted, after the command.
		const skill = readFileSync(join(repoRoot, "skills", "wayfinder", "SKILL.md"), "utf8");
		const inline = skill.match(/`(bd create --silent --type=spike --parent=<map id>[^`]*)`/)?.[1];
		assert.ok(inline, "the wayfinder skill gives an inline bd create command for a map Bead");

		const command = inline
			.replace("<map id>", map)
			.replace("wayfinder:<kind>", "wayfinder:grilling")
			.replace('"<the question in a few words>"', '"Is it settled"')
			.concat(" <<'BEAD'\nWhether the Idea holds.\nBEAD");

		const made = spawnSync("bash", ["-c", command], { cwd: clone, encoding: "utf8" });
		assert.equal(made.status, 0, made.stderr || made.stdout);

		const spike = made.stdout.trim();
		const labels = labelsOf(clone, spike);
		assert.ok(labels.includes("wayfinder:grilling"), `${spike} carries its own kind label`);
		assert.deepEqual(
			labels.filter((label) => label === mapLabel),
			[],
			`${spike}, made under ${map}, carries none of the Map's ${mapLabel} label`,
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
