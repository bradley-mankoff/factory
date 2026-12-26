/** The settings files the Factory ships, the package list the one add-on list ships, and
 * that the glossary names the versions install pins. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pinnedValue, repoRoot } from "./fixtures/install-mac.ts";

const read = (path: string): string => readFileSync(join(repoRoot, path), "utf8");

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** The pi settings this test reads: optionally the cache-warming switch and each model's
 * thinking level. The shipped files name no packages any more; the one add-on list does. */
type PiSettings = { cacheWarming?: string; modelThinkingLevels?: Record<string, string> };

/** A guard that checks the pi settings before the test reads the bridge they name. */
function isSettings(value: unknown): value is PiSettings {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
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

/** The shipped packages one pi loads from the one add-on list, through its own interface:
 * an empty Profile, so this Mac's own additions add none, and the flags say which conditional
 * programs the Mac has. */
const shippedPackages = (pi: "managers" | "runs", flags: Array<string> = []): Array<string> =>
	execFileSync("python3", ["-m", "factory_core.addons", "packages", "--profile", "/dev/null", "--pi", pi, "--only", "all", ...flags], {
		cwd: repoRoot,
		encoding: "utf8",
		env: { ...process.env, PYTHONPATH: join(repoRoot, "bin") },
	}).split("\n").filter((each) => each.length > 0);

void test("the shipped list names no bridge unconditionally, which install adds only on a Mac that has its program", () => {
	for (const pi of ["managers", "runs"] as const) {
		assert.ok(!shippedPackages(pi).includes(pinnedValue("CLAUDE_BRIDGE")), `the ${pi} ship no Claude bridge without Claude`);
		assert.ok(!shippedPackages(pi).includes(pinnedValue("GEMINI_BRIDGE")), `the ${pi} ship no Gemini bridge without agy`);
	}

	assert.equal(shippedPackages("runs", ["--claude"])[0], pinnedValue("CLAUDE_BRIDGE"), "with Claude, the Runs' bridge stands first in their list");
	assert.equal(shippedPackages("managers", ["--agy"])[0], pinnedValue("GEMINI_BRIDGE"), "with agy, the Gemini bridge stands first among the Managers' unconditional list");
});

void test("the shipped settings files name no packages, which the one add-on list now holds", () => {
	for (const path of ["pi-agent/settings.json", "project-manager/agent-settings.json"]) {
		assert.ok(!("packages" in settingsOf(path)), `${path} names no packages`);
	}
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
