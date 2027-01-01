/**
 * Install takes the Claude bridge from the Factory's fork, in both Factory pi folders
 * (fac-mre8.20). The fork is upstream pi-claude-bridge 0.13.4 plus eight Factory commits:
 * one that makes bundledClaudeExecutable() find the Claude Agent SDK by walking up from
 * its own folder, because inside Archon's compiled program the stock bare-name lookup
 * fails, one naming the original maintainer at the top of the fork README, one giving a
 * bash call that names no timeout 1800 seconds under a Claude model instead of 120, one
 * correcting the fork README's bash-timeout sentence to 1800 seconds (fac-as77.100.2),
 * one adding the two 5.6 clones to the bridge's GATED_MODELS list, Opus 5.6 and Sonnet
 * 5.6, so a Run on pi 1.9.0 lists them (on the Managers' pi 1.11.0 the clones stay inert
 * because its catalog lists the real models), one keeping Claude's prompt cache when a
 * section of the prompt changes mid-conversation, one recording how much of a reply's
 * cache was written for one hour apart from the rest, and one handing a failed command's
 * output over 10,000 characters to Claude whole up to 50,000 characters instead of
 * Claude Code showing only its first and last 5,000. The pinned source is therefore the
 * fork's tag, git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.5, which
 * pi keeps pinned.
 * A Mac that still holds the old npm bridge loses its settings
 * entry and its npm copy when install adds the git one, so the two never load together
 * and register the claude-bridge provider twice. The seam is installation:
 * scripts/install.sh runs on a stand-in Mac whose stand-in pi records what it installs
 * and puts each package where pi puts it, never the network; the test reads the calls pi
 * recorded and the settings and folders install leaves.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, piCalls, pinnedValue, preparedMac } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

const repoRoot = join(import.meta.dirname, "..");

/** The fork source install pins for both Factory pi folders. */
const forkBridge = "git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.5";

/** The fork source an earlier release pinned, seeded here as the tag a folder already holds. */
const earlierForkBridge = "git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.3";

/** The old npm source a Mac installed before fac-mre8.20 still names, seeded here as that Mac's state. */
const oldNpmBridge = "npm:pi-claude-bridge@0.13.2";

/** One Factory pi folder on the stand-in Mac. */
const piFolder = (home: string, agent: "pi-agent" | "pm-agent"): string =>
	join(home, ".local", "share", "factory", agent);

/** The JSON values a settings file can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A guard that checks a parsed JSON object before the test reads its fields. */
function isRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a text value before the test reads it. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks a parsed list of text values before the test reads its entries. */
function isStringList(value: unknown): value is Array<string> {
	return Array.isArray(value) && value.every(isString);
}

/** The packages one Factory pi folder's settings name. */
const packagesOf = (home: string, agent: "pi-agent" | "pm-agent"): Array<string> => {
	const parsed: unknown = JSON.parse(readFileSync(join(piFolder(home, agent), "settings.json"), "utf8"));

	if (!isRecord(parsed) || !isStringList(parsed.packages)) {
		throw new Error("the folder's settings name no package list");
	}

	return parsed.packages;
};

/** Seeds one folder as a Mac install left it before fac-mre8.20: the npm bridge's entry and copy. */
const seedNpmBridge = (home: string, agent: "pi-agent" | "pm-agent"): void => {
	const folder = piFolder(home, agent);
	mkdirSync(join(folder, "npm", "node_modules", "pi-claude-bridge"), { recursive: true });
	writeFileSync(join(folder, "npm", "node_modules", "pi-claude-bridge", "package.json"), '{"version": "0.13.2"}\n');
	writeFileSync(join(folder, "settings.json"), `${JSON.stringify({ packages: [oldNpmBridge] }, null, 2)}\n`);
};

/** Seeds one folder as a Mac install left it at the earlier fork tag: the fork's git copy and its settings entry. */
const seedEarlierForkBridge = (home: string, agent: "pi-agent" | "pm-agent"): void => {
	const folder = piFolder(home, agent);
	mkdirSync(join(folder, "git", "github.com", "bradley-mankoff", "pi-claude-bridge"), { recursive: true });
	writeFileSync(join(folder, "settings.json"), `${JSON.stringify({ packages: [earlierForkBridge] }, null, 2)}\n`);
};

/** Runs install on the stand-in Mac and fails the test when install itself fails. */
const installOk = (mac: Mac): void => {
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);
};

/** Removes the stand-in Mac's scratch folder. */
const removeMac = (mac: Mac): void => {
	rmSync(dirname(mac.home), { recursive: true, force: true });
};

/** A Mac whose install met the old npm bridge in both Factory pi folders. */
const npmBridgeMac = (): Mac =>
	preparedMac("npm-bridge-seeded", (template) => {
		seedNpmBridge(template.home, "pi-agent");
		seedNpmBridge(template.home, "pm-agent");
		installOk(template);
	});

void test("install pins the Factory's fork of the bridge at v0.13.4-factory.5", () => {
	assert.equal(pinnedValue("CLAUDE_BRIDGE"), forkBridge);
});

void test("on the stand-in Mac, install takes the fork into both Factory pi folders and leaves no npm bridge in either", () => {
	const mac = npmBridgeMac();

	try {
		const calls = piCalls(logOf(mac.logs.pi));

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const folder = piFolder(mac.home, agent);
			assert.ok(
				calls.some((call) => call.folder === folder && call.command === `install ${forkBridge}`),
				`install asks pi to install the fork into ${agent}`,
			);
			const packages = packagesOf(mac.home, agent);
			assert.ok(packages.includes(forkBridge), `${agent} settings name the fork: ${JSON.stringify(packages)}`);
			assert.ok(
				!packages.includes(oldNpmBridge),
				`${agent} settings leave no npm bridge entry: ${JSON.stringify(packages)}`,
			);
			assert.equal(
				existsSync(join(folder, "npm", "node_modules", "pi-claude-bridge")),
				false,
				`${agent} keeps no npm copy of the bridge beside the fork`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("a folder holding the fork at the earlier tag is moved to v0.13.4-factory.5", () => {
	const mac = makeMac();

	try {
		seedEarlierForkBridge(mac.home, "pi-agent");
		seedEarlierForkBridge(mac.home, "pm-agent");
		installOk(mac);

		const calls = piCalls(logOf(mac.logs.pi));

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const folder = piFolder(mac.home, agent);
			assert.ok(
				calls.some((call) => call.folder === folder && call.command === `install ${forkBridge}`),
				`install asks pi to move the fork in ${agent} to the pinned tag`,
			);
			const packages = packagesOf(mac.home, agent);
			assert.ok(packages.includes(forkBridge), `${agent} settings name the fork at the pinned tag: ${JSON.stringify(packages)}`);
			assert.ok(
				!packages.includes(earlierForkBridge),
				`${agent} settings leave no entry at the earlier tag: ${JSON.stringify(packages)}`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("a second install asks pi for the fork in no folder again", () => {
	const mac = npmBridgeMac();

	try {
		const afterFirst = logOf(mac.logs.pi).split("\n").length;
		installOk(mac);
		const secondRunCalls = piCalls(logOf(mac.logs.pi).split("\n").slice(afterFirst).join("\n"));
		assert.deepEqual(
			secondRunCalls.filter((call) => call.command === `install ${forkBridge}`),
			[],
			"a second install asks pi for the fork in no folder again",
		);
	} finally {
		removeMac(mac);
	}
});

void test("the patch file is gone and install applies no bridge patch", () => {
	assert.equal(
		existsSync(join(repoRoot, "pi-agent", "claude-bridge-0.13.2.patch")),
		false,
		"the patch install used to apply no longer ships",
	);
	const install = readFileSync(join(repoRoot, "scripts", "install.sh"), "utf8");
	assert.doesNotMatch(install, /patch_claude_bridge/, "install has no step that applies a bridge patch");
});
