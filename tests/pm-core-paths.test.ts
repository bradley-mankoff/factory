/**
 * A Project Manager on any Mac is told the core Workflows are installed and never
 * edited, and its instructions name no path of the Human's (fac-y6zb.6). The seam is
 * the two files a customer's Manager reads: project-manager/instructions.md and the
 * core Workflows' README it points to, workflows/factory/README.md.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const instructions = readFileSync(join(root, "project-manager", "instructions.md"), "utf8");
const router = readFileSync(join(root, "workflows", "factory", "README.md"), "utf8");

const both: Array<[string, string]> = [
	["project-manager/instructions.md", instructions],
	["workflows/factory/README.md", router],
];

void test("the Manager's instructions and the core router name no fixed path for the Factory's repo or a home folder", () => {
	for (const [name, text] of both) {
		assert.doesNotMatch(text, /~\/Developer/, `${name} names a home developer folder`);
		assert.doesNotMatch(text, /\/Users\//, `${name} names a Mac home folder`);
		assert.doesNotMatch(text, /Developer\/projects\/factory/, `${name} names the Factory's repo by path`);
		assert.doesNotMatch(text, /\bother\//, `${name} names the Human's own group by its fixed name`);
	}
});

void test("the instructions say the core Workflows are installed and never edited in place", () => {
	assert.match(instructions, /part of the installed Factory/, "the instructions say the core is installed");
	assert.match(instructions, /never\s+edited in place/, "the instructions forbid editing the core in place");
});

void test("the instructions send the person's own Workflows and forks to the person's own group", () => {
	assert.match(instructions, /person's own group/, "the instructions name the person's own group");
	assert.match(instructions, /fork/i, "the instructions name forking a core Workflow");
});

void test("the instructions describe changing a core Workflow only as the maintainer's work in the Factory's repo", () => {
	assert.match(instructions, /maintainer/, "the instructions name the maintainer");
	assert.match(instructions, /Factory's repo/, "the instructions name the Factory's repo without a path");
});

void test("the core router says the same: installed, never edited in place, own group, maintainer's work", () => {
	assert.match(router, /part of the installed Factory/, "the router says the core is installed");
	assert.match(router, /never\s+edited in place/, "the router forbids editing the core in place");
	assert.match(router, /person's own/, "the router sends own Workflows and forks to the person's own group");
	assert.match(router, /maintainer/, "the router names the maintainer");
});
