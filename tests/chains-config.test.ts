/**
 * Install ships no models (fac-as77.29.2): the repo holds no Chains file to copy to a Mac,
 * and the Scout's and the Spec checker's definitions name their roles in the Chains file each
 * Mac owns (fac-as77.92.12). The blank file a fresh Mac gets, and the setup walk that fills it,
 * are proven at their own seams (tests/profile.test.ts and tests/setup-finish.test.ts);
 * nothing here loads the pi-chains package.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

void test("the repo ships no Chains file: install ships no models for a fresh Mac to copy", () => {
	assert.equal(existsSync(join(root, "config", "chains.json")), false, "no config/chains.json ships in the repo");
});

void test("the Scout runs on the Scout Chain: its agent definition names the role, not a model", () => {
	const definition = readFileSync(join(root, "pi-agent", "agents", "scout.md"), "utf8");
	const model = /^model:\s*(\S+)\s*$/m.exec(definition)?.[1];
	assert.equal(model, "chain/scout", "the Scout's agent definition names the Scout Chain");
});

void test("the Spec checker runs on its own Chain: its agent definition names the spec-check role, not a model", () => {
	const definition = readFileSync(join(root, "pi-agent", "agents", "spec-checker.md"), "utf8");
	const model = /^model:\s*(\S+)\s*$/m.exec(definition)?.[1];
	assert.equal(model, "chain/spec-check", "the Spec checker's agent definition names the spec-check Chain");
});
