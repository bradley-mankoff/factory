/**
 * The demo label on the Beads the to-beads skill makes (fac-as77.31.3), the Epic Manager's
 * gated or ungated build for each, and the Ask labels a Bead made under an Epic must not
 * inherit (fac-7gu). The guidance checks read the guidance text itself, as
 * tests/manager-instructions.test.ts does.
 *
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
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { repoRoot } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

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

/** The guidance text with its whitespace collapsed, so a rule checked here is matched
 * across the line breaks the file wraps at. */
const flat = (text: string): string => text.replaceAll(/\s+/g, " ");

/** The to-beads skill with its whitespace collapsed, so each check reads the rule as written. */
const toBeadsSkill = (): string => flat(readFileSync(join(repoRoot, "skills", "to-beads", "SKILL.md"), "utf8"));

/** The Epic Manager file with its whitespace collapsed, so each check reads the rule as written. */
const epicManager = (): string => flat(readFileSync(join(repoRoot, "project-manager", "em.md"), "utf8"));

void test("the to-beads skill labels each Bead a person judges by looking at it with demo", () => {
	assert.match(toBeadsSkill(), /Each Bead a person judges by looking at it[^.]*carries the `demo` label/, "a Bead a person judges by looking at it carries the demo label");
});

void test("looking at it means a screen, a page, or a message or text a person reads, in the to-beads skill", () => {
	assert.match(toBeadsSkill(), /a screen, a page, or a message or text a person reads/, "looking at it means a screen, a page, or a message or text a person reads");
});

void test("the to-beads skill never labels data, numbers, schemas or internal tools with demo", () => {
	assert.match(toBeadsSkill(), /The label is never for data, numbers, schemas or internal tools/, "the demo label is never for data, numbers, schemas or internal tools");
});

void test("the to-beads skill gives demo on the bd create command for a Bead a person judges by looking at it", () => {
	assert.match(toBeadsSkill(), /gets `--labels=demo` on that command/, "such a Bead gets --labels=demo on the bd create command");
});

void test("a Bead carrying both demo and after-landing gets both labels on the bd create command, in the to-beads skill", () => {
	assert.match(toBeadsSkill(), /gets `--labels=demo,after-landing`/, "a Bead carrying both labels gets --labels=demo,after-landing");
});

void test("the Epic Manager file starts the gated build for a Bead labelled demo", () => {
	assert.match(epicManager(), /gated build \(`factory-build-gated`\) when the Bead carries the `demo` label/, "a Bead carrying the demo label gets the gated build");
});

void test("the Epic Manager file starts the ungated build for a Bead without the demo label", () => {
	assert.match(epicManager(), /ungated build \(`factory-build`\) when it does not/, "a Bead without the demo label gets the ungated build");
});

void test("a Bead to-beads makes under an Epic carrying the Ask labels carries none of them", () => {
	const root = scratchDir("fac-7gu-");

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
