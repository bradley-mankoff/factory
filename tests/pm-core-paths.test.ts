/**
 * A Project Manager on any Mac is told the core Workflows are installed and never
 * edited, and its instructions name no path of the Human's (fac-y6zb.6). The seam is
 * the files a customer's Manager reads: the shared rules and role files under
 * project-manager/ and the core Workflows' README the Epic Manager file points to,
 * workflows/factory/README.md.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const emFile = readFileSync(join(root, "project-manager", "em.md"), "utf8");

const managerFiles: Array<[string, string]> = [
	["project-manager/shared.md", readFileSync(join(root, "project-manager", "shared.md"), "utf8")],
	["project-manager/instructions.md", readFileSync(join(root, "project-manager", "instructions.md"), "utf8")],
	["project-manager/em.md", emFile],
	["project-manager/gm.md", readFileSync(join(root, "project-manager", "gm.md"), "utf8")],
];

const router = readFileSync(join(root, "workflows", "factory", "README.md"), "utf8");
const both: Array<[string, string]> = [...managerFiles, ["workflows/factory/README.md", router]];

void test("the Manager's instructions and the core router name no fixed path for the Factory's repo or a home folder", () => {
	for (const [name, text] of both) {
		assert.doesNotMatch(text, /~\/Developer/, `${name} names a home developer folder`);
		assert.doesNotMatch(text, /\/Users\//, `${name} names a Mac home folder`);
		assert.doesNotMatch(text, /Developer\/projects\/factory/, `${name} names the Factory's repo by path`);
		assert.doesNotMatch(text, /\bother\//, `${name} names the Human's own group by its fixed name`);
	}
});

void test("the Epic Manager file says the core Workflows are installed and never edited in place", () => {
	assert.match(emFile, /part of the installed Factory/, "the Epic Manager file says the core is installed");
	assert.match(emFile, /never\s+edited in place/, "the Epic Manager file forbids editing the core in place");
});

void test("the Epic Manager file sends the person's own Workflows and forks to the person's own group", () => {
	assert.match(emFile, /person's own group/, "the Epic Manager file names the person's own group");
	assert.match(emFile, /fork/i, "the Epic Manager file names forking a core Workflow");
});

void test("the Epic Manager file describes changing a core Workflow only as the maintainer's work in the Factory's repo", () => {
	assert.match(emFile, /maintainer/, "the Epic Manager file names the maintainer");
	assert.match(emFile, /Factory's repo/, "the Epic Manager file names the Factory's repo without a path");
});

void test("the core router says the same: installed, never edited in place, own group, maintainer's work", () => {
	assert.match(router, /part of the installed Factory/, "the router says the core is installed");
	assert.match(router, /never\s+edited in place/, "the router forbids editing the core in place");
	assert.match(router, /person's own/, "the router sends own Workflows and forks to the person's own group");
	assert.match(router, /maintainer/, "the router names the maintainer");
});
