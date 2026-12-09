/**
 * The README's first screen tells a stranger what sets the Factory apart, how it
 * fits together, and how to start (fac-mre8.18). The seam is the README itself as
 * GitHub shows it to a stranger: what a person reads top to bottom, in order,
 * without following any link. The expected words and times are the Human's settled
 * ones (fac-mre8.12, Q58, Q59, Q65, Q70), written here as literals.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const readme = readFileSync(join(root, "README.md"), "utf8");

/** Where a marker sits in the README, failing the test when it is absent. */
const at = (marker: string): number => {
	const index = readme.indexOf(marker);
	assert.ok(index >= 0, `the README names ${marker}`);
	return index;
};

void test("the README opens with what sets the Factory apart, in the Human's four points", () => {
	const firstScreen = readme.slice(0, at("```mermaid"));
	assert.match(firstScreen, /several ways in/i, "the first point is several ways in");
	assert.match(firstScreen, /\bGM\b/, "the first point names the GM");
	assert.match(firstScreen, /\bPM\b/, "the first point names a PM per project");
	assert.match(firstScreen, /\bEM\b/, "the first point names an EM per Epic");
	assert.match(firstScreen, /customiz/i, "a point says the Factory is customizable");
	assert.match(firstScreen, /scales with intelligence/i, "a point says it scales with intelligence");
	assert.match(firstScreen, /agents write their own Archon Workflows/i, "the scaling point says agents write their own Workflows");
	assert.match(firstScreen, /lean but structured/i, "a point says lean but structured");
	assert.match(firstScreen, /predictable and consistent/i, "that point says predictable and consistent");
});

void test("one Mermaid diagram shows both the nesting of the tools and the chain of agents", () => {
	const diagram = readme.slice(at("```mermaid"), readme.indexOf("```", at("```mermaid") + 3));
	for (const word of ["Terminal", "herdr", "pi", "Beads", "Archon"]) {
		assert.match(diagram, new RegExp(word, "i"), `the diagram names ${word}`);
	}
	for (const word of ["GM", "PM", "EM", "Run", "Notice", "Human"]) {
		assert.match(diagram, new RegExp(`\\b${word}\\b`), `the diagram names ${word}`);
	}
});

void test("the first screen runs in order: apart, diagram, what you need, the one command, what happens next, factory new", () => {
	const order = [
		at("Several ways in"),
		at("```mermaid"),
		at("## What you need"),
		at("curl -fsSL https://raw.githubusercontent.com/bradley-mankoff/factory/main/scripts/install-command | sh"),
		at("15 to 35 minutes"),
		at("factory new <name>"),
	];
	for (let i = 1; i < order.length; i++) {
		assert.ok(order[i] > order[i - 1], `first-screen item ${i} comes after item ${i - 1}`);
	}
});

void test("what you need names a model provider, the Mac it was tested on, and Homebrew", () => {
	const needed = readme.slice(at("## What you need"), at("## Install"));
	assert.match(needed, /at least one model provider/i, "it says a person needs at least one model provider");
	assert.match(needed, /anything pi accepts/i, "it says anything pi accepts works");
	assert.match(needed, /Claude bridge/i, "it names the Claude bridge for a Claude subscription");
	assert.match(needed, /Apple-silicon/i, "it names an Apple-silicon Mac");
	assert.match(needed, /macOS 26/, "it names macOS 26");
	assert.match(needed, /untested/i, "anything else is called untested");
	assert.match(needed, /Homebrew/, "it names Homebrew");
});

void test("what happens next says how long Homebrew, the install and the guided setup take", () => {
	const next = readme.slice(at("## Install"), at("## Set up a project"));
	assert.match(next, /Homebrew first/i, "it says Homebrew comes first when missing");
	assert.match(next, /15 to 35 minutes/, "it times Homebrew on a blank Mac");
	assert.match(next, /about 20 minutes/, "it times the install at about 20 minutes");
	assert.match(next, /guided setup/i, "it names the short guided setup");
});

void test("the design detail sits below the first screen under its own heading, and no line count is claimed under 5,000", () => {
	const built = readme.indexOf("## How the Factory is built");
	assert.ok(built > at("factory new <name>"), "the built heading sits below your first project");
	assert.ok(readme.indexOf("project-manager/status-check.ts", built) > built, "the extensions detail sits under that heading");
	assert.doesNotMatch(readme, /under 5,?000/i, "the README claims no count under 5,000 lines");
	assert.doesNotMatch(readme, /fewer than 5,?000/i, "the README claims no count under 5,000 lines");
});
