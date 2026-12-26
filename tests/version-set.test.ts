/** The settings files the Factory ships, and that the glossary names the versions install pins. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pinnedValue, repoRoot } from "./fixtures/install-mac.ts";

const read = (path: string): string => readFileSync(join(repoRoot, path), "utf8");

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** The pi settings this test reads: a package list, and optionally the cache-warming switch and each model's thinking level. */
type PiSettings = { packages: Array<string>; cacheWarming?: string; modelThinkingLevels?: Record<string, string> };

/** A guard that checks the pi settings before the test reads the bridge they name. */
function isSettings(value: unknown): value is PiSettings {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("packages" in value)) {
		return false;
	}

	if (!Array.isArray(value.packages) || !value.packages.every(isString)) {
		return false;
	}

	if ("cacheWarming" in value && !isString(value.cacheWarming)) {
		return false;
	}

	if ("modelThinkingLevels" in value) {
		const levels = value.modelThinkingLevels;

		if (typeof levels !== "object" || levels === null || Array.isArray(levels) || !Object.values(levels).every(isString)) {
			return false;
		}
	}

	return true;
}

/** The pi settings as the file names them, failing with what the file holds instead. */
const settingsOf = (path: string): PiSettings => {
	const parsed: unknown = JSON.parse(read(path));

	if (!isSettings(parsed)) {
		throw new Error(`${path} names no settings this test can read`);
	}

	return parsed;
};

void test("the glossary names the versions install pins", () => {
	const words = /- \*\*Build set\*\* and \*\*Manager set\*\*: [^\n]*/.exec(read("GLOSSARY.md"))?.[0] ?? "";

	for (const pin of ["archon_version", "build_pi_version", "manager_pi_version"]) {assert.ok(words.includes(pinnedValue(pin)), pin);}
});

void test("the Run folder's shipped settings name no bridge, which install adds only on a Mac that chose Claude", () => {
	const settings = settingsOf("pi-agent/settings.json");
	assert.ok(!settings.packages.includes("git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.3"), `the Run folder ships no bridge: ${JSON.stringify(settings.packages)}`);
});

void test("the Managers' shipped agent settings name no bridge, which install adds only on a Mac that chose Claude", () => {
	const settings = settingsOf("project-manager/agent-settings.json");
	assert.ok(!settings.packages.includes("git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.3"), `the Managers ship no bridge: ${JSON.stringify(settings.packages)}`);
});

void test("the Managers' agent settings turn pi's background cache warming off", () => {
	const settings = settingsOf("project-manager/agent-settings.json");
	assert.equal(settings.cacheWarming, "off");
});

void test("the Run folder's shipped settings carry the 5.6 Claude models' thinking levels and no 5.5 model", () => {
	const settings = settingsOf("pi-agent/settings.json");
	assert.deepEqual(settings.modelThinkingLevels, {
		"claude-bridge/claude-opus-5-6": "high",
		"opencode-go/deepseek-v4.1-flash": "max",
		"opencode-go/muse-spark-1.3-contributor": "xhigh",
		"claude-bridge/claude-sonnet-5-6": "high",
	});
});

void test("the Run folder's settings turn pi's background cache warming off", () => {
	const settings = settingsOf("pi-agent/settings.json");
	assert.equal(settings.cacheWarming, "off");
});
