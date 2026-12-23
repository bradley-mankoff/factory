/**
 * New Epics open under the project's root Bead, and Managers treat the GM's
 * messages as the person's words (fac-3s1x.3). Every project's Beads holds one root
 * Bead standing for the project itself (fac-3s1x.1): the one Epic labelled
 * project-root with no parent (a child made under the root by hand inherits the label,
 * fac-mre8.31), with every Epic of the project nested under it. The planning skills
 * that open an Epic (grilling, wayfinder for a Map, to-spec for each Spec from a Map)
 * open it under that root Bead, so the roadmap tree stays whole; a new Epic's id
 * gains one part and existing ids do not change. The Project Manager's instructions
 * leave the root Bead's roadmap fields to the person through the GM, their one
 * writer, keep the root Bead's ownership statement (Owns; Does not own, naming the
 * project that does; Reads from) current in the same change that moves what the
 * project owns in or out, and treat a Notice from the GM carrying the person's words
 * as the person's own message. The seam is the guidance text itself, as the agent reads it:
 * the three skill files and the Manager's instructions. The same file also guards the
 * design document, the glossary and the map of paths (fac-as77.23.4): each other project
 * is named there in one line pointing to its ownership statement on its root Bead, and
 * neither stale usage fact (no helper reads the plan's usage; a one-hour retry for a
 * used-up account with no reset time) stands in the design document or the glossary.
 * Prior art:
 * tests/prompt-guidance.test.ts (text the agent reads) and tests/to-beads-labels.test.ts
 * (a skill's command run as written by the real bd).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

const grilling = readFileSync(join(root, "skills", "grilling", "SKILL.md"), "utf8");
const wayfinder = readFileSync(join(root, "skills", "wayfinder", "SKILL.md"), "utf8");
const toSpec = readFileSync(join(root, "skills", "to-spec", "SKILL.md"), "utf8");
const instructions = readFileSync(join(root, "project-manager", "instructions.md"), "utf8");
const sharedInstructions = readFileSync(join(root, "project-manager", "shared.md"), "utf8");
const spec = readFileSync(join(root, "2026-10-16-factory-stack.md"), "utf8");
const glossary = readFileSync(join(root, "GLOSSARY.md"), "utf8");
const mapPaths = readFileSync(join(root, "map", "paths.txt"), "utf8");

void test("grilling opens the Idea's Epic under the project's root Bead", () => {
	assert.match(grilling, /under the project's root Bead/);
	assert.match(grilling, /--parent=<root id>/);
	assert.match(grilling, /--no-inherit-labels/);
	assert.match(grilling, /project-root/);
});

void test("wayfinder opens the Map under the project's root Bead", () => {
	assert.match(wayfinder, /under the project's root Bead/);
	assert.match(wayfinder, /--parent=<root id> --no-inherit-labels --labels=wayfinder:map/);
	assert.match(wayfinder, /project-root/);
});

void test("wayfinder's Specs become Epics under the project's root Bead", () => {
	assert.match(wayfinder, /to-spec.*makes one Epic per Spec/);
	assert.match(wayfinder, /under the project's root Bead/);
});

void test("to-spec makes a new Epic under the project's root Bead", () => {
	assert.match(toSpec, /under the project's root Bead/);
	assert.match(toSpec, /--parent=<root id> --no-inherit-labels/);
	assert.match(toSpec, /project-root/);
});

void test("the planning skills name the root Bead as the project-root Epic with no parent", () => {
	// A child made under the root by hand inherits its project-root label, so the
	// label alone does not name the root: the root is the labelled Epic with no
	// parent (fac-mre8.31).
	for (const [name, skill] of [
		["grilling", grilling],
		["wayfinder", wayfinder],
		["to-spec", toSpec],
	] as const) {
		const flat = skill.replaceAll(/\s+/g, " ");
		assert.match(flat, /Epic labelled `project-root`[^.]*no parent/, `${name} names the root Bead as the labelled Epic with no parent`);
	}
});

void test("the Manager's instructions name the root Bead as the project-root Epic with no parent", () => {
	const flat = instructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /Epic labelled `project-root`[^.]*no parent/);
	assert.match(flat, /A child carrying `project-root` is still not the root Bead/, "a child carrying project-root is still not the root Bead");
	assert.match(sharedInstructions.replaceAll(/\s+/g, " "), /Every `bd create --parent[^`]*` passes `--no-inherit-labels`/, "the shared rules hold the one rule: every bd create --parent passes --no-inherit-labels, so a child never inherits the root's label");
});

void test("the Manager leaves the root Bead's roadmap fields alone", () => {
	assert.match(instructions, /leaves? the .*root Bead's roadmap fields alone/i);
	assert.match(instructions, /priority/);
	assert.match(instructions, /due date/);
	assert.match(instructions, /labels/);
	assert.match(instructions, /status/);
	assert.match(instructions, /one writer/);
});

void test("the Manager's instructions say the Manager keeps the root Bead's ownership statement current in the same change that moves ownership, and never touches the roadmap fields", () => {
	const flat = instructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /ownership statement/, "the instructions name the root Bead's ownership statement");
	assert.match(flat, /Owns; Does not own, each line naming the project that does; and Reads from/, "the statement has its three parts, with Does not own naming who does");
	assert.match(flat, /in the same change/, "the statement is updated in the same change");
	assert.match(flat, /moves something this project owns in or out/, "that same-change update follows a move of ownership in or out");
	assert.match(flat, /never set its priority, due date, labels or status yourself/, "the Manager never sets the roadmap fields");
	assert.match(flat, /person, through the GM, is their one writer/, "the roadmap fields stay the person's through the GM");
});

void test("the design document and glossary state neither stale usage fact", () => {
	for (const [name, text] of [["the design document", spec], ["the glossary", glossary]] as const) {
		assert.doesNotMatch(text, /No helper reads the plan's usage/, `${name} does not say no helper reads the plan's usage`);
		assert.doesNotMatch(text, /one hour (?:when|after)[^.]*names none|one hour after the account was marked used up/, `${name} does not state the one-hour retry for a used-up account with no reset time`);
	}
});

void test("the design document and glossary state the true usage facts pi-chains owns", () => {
	assert.match(glossary, /twenty minutes after the account was marked used up when the message names none/, "the glossary states pi-chains' twenty-minute fallback");
	assert.match(spec, /pi-chains reads each account's 5-hour usage and reset time/, "the design document states pi-chains reads the usage");
});

/**
 * Asserts that the one line in `text` starting with `prefix` points to its ownership
 * statement on its root Bead, naming the line by `what` when it is missing or silent.
 */
function assertOneLinePointsToRootBead(text: string, prefix: string, what: string): void {
	const line = text.split("\n").find((candidate) => candidate.startsWith(prefix));
	assert.ok(line, `${what} has a line starting ${prefix}`);
	assert.match(line, /ownership statement on its root Bead/, `${what} is one line pointing to its statement`);
}

void test("the design document names each other pi package in one line pointing to its root Bead statement", () => {
	for (const name of ["pi-beads", "pi-links", "pi-chains", "pi-herdr-ding", "pi-flows", "pi-bash-timeout", "pi-soft-delete"]) {
		assertOneLinePointsToRootBead(spec, `- \`${name}\``, `the design document's ${name} line`);
	}
});

void test("the map names each other project in one line pointing to its root Bead statement", () => {
	const otherProjects = [
		"socratic-dialogue-facilitator",
		"health-chat",
		"news",
		"radiosilence",
		"usage-bar",
		"pi-plain-voice",
		"pi-draft-stash",
		"auto-close-tab-ext",
		"pi-links",
		"pi-chains",
		"pi-flows",
		"pi-beads",
		"pi-bash-timeout",
		"pi-herdr-ding",
		"pi-soft-delete",
		"pi-notices",
		"herdr-click-open",
		"archon-bar",
		"opencode_go_newsletter",
		"pi-image-paste",
	];

	for (const name of otherProjects) {
		assertOneLinePointsToRootBead(mapPaths, `~/Developer/projects/${name}  —`, `the map's ${name} line`);
	}
});

void test("a Notice from the GM carrying the person's words is the person's own message", () => {
	assert.match(instructions, /From the GM, on the person's word/);
	assert.match(instructions, /as if.*typed it into this pane|treated as the person's own message/);
});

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

/** A guard that checks the labels before the test reads which ones a Bead carries. */
function isStringList(value: unknown): value is Array<string> {
	return Array.isArray(value) && value.every(isString);
}

/** One Bead as bd shows it. */
const showBead = (cwd: string, id: string): JsonRecord => {
	const parsed: unknown = JSON.parse(bd(cwd, ["show", id, "--json"]));

	if (!Array.isArray(parsed) || parsed.length === 0) {
		throw new Error(`bd showed no Bead for ${id}`);
	}

	const first: unknown = parsed[0];

	if (!isRecord(first)) {
		throw new Error(`bd showed no Bead for ${id}`);
	}

	return first;
};

void test("an Epic the grilling command makes under the root nests under it with a dotted id and carries none of its project-root label", () => {
	const dir = scratchDir("fac-3s1x3-");

	try {
		const clone = join(dir, "clone");
		spawnSync("git", ["init", "-q", clone]);
		bd(clone, ["init", "--role", "maintainer", "-q"]);

		const made = spawnSync("bd", ["create", "--silent", "--type=epic", "--title=Roadmap", "--labels=project-root"], {
			cwd: clone,
			encoding: "utf8",
		});

		assert.equal(made.status, 0, made.stderr || made.stdout);
		const rootId = made.stdout.trim();
		assert.match(rootId, /^[a-z]+-[a-z0-9]+$/, "bd hands back the root Bead's id");
		const rootBead = showBead(clone, rootId);
		assert.ok(
			isStringList(rootBead["labels"]) && rootBead["labels"].includes("project-root"),
			`${rootId} carries the project-root label the check gives it`,
		);

		// The inline create command of the grilling skill, with its placeholders filled in.
		const inline = grilling.match(/`(bd create --type=epic --parent=<root id>[^`]*)`/)?.[1];
		assert.ok(inline, "the grilling skill gives an inline bd create command for the Idea's Epic");
		const command = inline.replace("<root id>", rootId).replace('"<the Idea in a few words>"', '"An Idea"');
		const run = spawnSync("bash", ["-c", command], { cwd: clone, encoding: "utf8" });
		assert.equal(run.status, 0, run.stderr || run.stdout);

		// The skill's command prints a human line rather than a bare id, so read the
		// new Epic's id out of what it printed, as a caller reading the output would.
		const childId = run.stdout.trim().match(/[a-z]+-[a-z0-9.]+/)?.[0] ?? "";
		assert.match(childId, /^[a-z]+-[a-z0-9.]+$/, `the command names the Epic it made: ${run.stdout.trim()}`);
		assert.ok(childId.startsWith(`${rootId}.`), `${childId} gains one part under ${rootId}, as fac-k2m.4`);
		const child = showBead(clone, childId);
		assert.equal(child["parent"], rootId, `${childId} nests under ${rootId}`);
		const labels = child["labels"];
		assert.ok(
			!isStringList(labels) || !labels.includes("project-root"),
			`${childId}, made under ${rootId}, carries none of the root's project-root label`,
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
