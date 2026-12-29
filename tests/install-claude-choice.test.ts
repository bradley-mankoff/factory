/**
 * Claude only on request at install (fac-as77.19.1): a plain install ships no Claude bridge
 * in either Factory pi folder and writes a blank Chains file naming no model; `--claude`
 * records CLAUDE=yes in the Mac's Profile and installs the bridge into both folders, while
 * install still ships no models and writes the same blank Chains file (fac-as77.29.2). A Mac
 * whose Factory pi folders already hold the bridge counts as having chosen Claude: install
 * writes the choice into its Profile the first time it sees the bridge and changes nothing else
 * about its model lists. Adding `--claude` to a Mac that already has model lists leaves them
 * alone and says in one sentence how to put Claude in them. The seam is installation:
 * scripts/install.sh runs as a person runs it on a stand-in Mac, and the test reads back the Profile, the
 * package lists, the git folders and the model lists install leaves. Nothing here looks inside
 * install.sh. That the one-command installer passes `--claude` on is in tests/install-command.test.ts.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installedMac, makeMac, pinnedValue, profileValue } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

const bridge = pinnedValue("CLAUDE_BRIDGE");

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks one Factory pi folder's settings before the test reads its package list. */
function isFolderSettings(value: unknown): value is { packages: Array<string> } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("packages" in value)) {
		return false;
	}

	return Array.isArray(value.packages) && value.packages.every(isString);
}

/** One Factory pi folder on the stand-in Mac. */
const piFolder = (home: string, agent: "pi-agent" | "pm-agent"): string =>
	join(home, ".local", "share", "factory", agent);

/** The packages one Factory pi folder's settings name. */
const packagesOf = (home: string, agent: "pi-agent" | "pm-agent"): Array<string> => {
	const settings: unknown = JSON.parse(readFileSync(join(piFolder(home, agent), "settings.json"), "utf8"));

	if (!isFolderSettings(settings)) {
		throw new Error(`the ${agent} settings name no package list`);
	}

	return settings.packages;
};

/** The Claude bridge's git folder in one Factory pi folder, where pi puts a git package. */
const bridgeGitFolder = (home: string, agent: "pi-agent" | "pm-agent"): string =>
	join(piFolder(home, agent), "git", "github.com", "bradley-mankoff", "pi-claude-bridge");

/** The model lists at the path the shipped Profile names. */
const chainsFile = (mac: Mac): string => join(mac.home, ".config", "factory", "chains.json");

type ChainsEntry = { model: string; thinking: string };

type Chains = Record<string, Array<ChainsEntry>>;

/** A guard that checks one Chains entry before the test reads its model. */
function isChainsEntry(value: unknown): value is ChainsEntry {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	return "model" in value && isString(value.model) && "thinking" in value && isString(value.thinking);
}

/** A guard that checks the Chains file before the test reads its roles. */
function isChains(value: unknown): value is Chains {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	return Object.values(value).every((entries) => Array.isArray(entries) && entries.every(isChainsEntry));
}

/** The models a Chains file names, every role in order. */
const modelsOf = (path: string): Array<string> => {
	const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));

	if (!isChains(parsed)) {
		throw new Error(`${path} does not print a role map`);
	}

	return Object.values(parsed).flat().map((entry) => entry.model);
};

/** Runs install on the stand-in Mac and fails the test when install itself fails. */
const installOk = (mac: Mac, args: Array<string> = []): { stdout: string; stderr: string } => {
	const result = mac.install(args);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result;
};

/** Removes the stand-in Mac's scratch folder. */
const removeMac = (mac: Mac): void => {
	rmSync(dirname(mac.home), { recursive: true, force: true });
};

void test("a plain install on a blank Mac leaves no Claude bridge in either Factory pi folder and writes a blank Chains file naming no Claude model", () => {
	const mac = installedMac({ bare: true });

	try {
		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.ok(
				!packagesOf(mac.home, agent).some((source) => source.includes("pi-claude-bridge")),
				`the ${agent} package list names no bridge: ${JSON.stringify(packagesOf(mac.home, agent))}`,
			);
			assert.equal(existsSync(bridgeGitFolder(mac.home, agent)), false, `the ${agent} git folder holds no bridge`);
		}

		assert.deepEqual(JSON.parse(readFileSync(chainsFile(mac), "utf8")), {}, "a plain install writes a blank Chains file");
		assert.ok(
			!modelsOf(chainsFile(mac)).some((model) => model.startsWith("claude-bridge/")),
			"the model lists a plain install writes name no claude-bridge model",
		);
		assert.equal(profileValue(mac.home, mac.profile, "CLAUDE"), "no", "a plain install records CLAUDE=no in the Profile, Claude not used");
	} finally {
		removeMac(mac);
	}
});

void test("install with --claude records the choice in the Profile, installs the bridge in both folders and writes a blank Chains file", () => {
	const mac = installedMac({ bare: true, installArgs: ["--claude"] });

	try {
		assert.equal(profileValue(mac.home, mac.profile, "CLAUDE"), "yes", "--claude writes CLAUDE=yes into the Mac's Profile");

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.ok(packagesOf(mac.home, agent).includes(bridge), `the ${agent} package list names the bridge`);
			assert.ok(existsSync(bridgeGitFolder(mac.home, agent)), `the ${agent} git folder holds the bridge`);
		}

		assert.deepEqual(JSON.parse(readFileSync(chainsFile(mac), "utf8")), {}, "install ships no models, so the Chains file it writes is blank");
	} finally {
		removeMac(mac);
	}
});

void test("a plain install then --claude adds the bridge without claiming a blank model list already exists", () => {
	const mac = installedMac({ bare: true });

	try {
		assert.deepEqual(JSON.parse(readFileSync(chainsFile(mac), "utf8")), {}, "a plain install writes a blank Chains file");
		assert.equal(profileValue(mac.home, mac.profile, "CLAUDE"), "no", "a plain install records CLAUDE=no, Claude not used");

		const result = installOk(mac, ["--claude"]);
		const out = `${result.stdout}\n${result.stderr}`;
		assert.equal(profileValue(mac.home, mac.profile, "CLAUDE"), "yes", "--claude on a plain-installed Mac records the choice");

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.ok(packagesOf(mac.home, agent).includes(bridge), `the ${agent} package list names the bridge`);
			assert.ok(existsSync(bridgeGitFolder(mac.home, agent)), `the ${agent} git folder holds the bridge`);
		}

		assert.deepEqual(JSON.parse(readFileSync(chainsFile(mac), "utf8")), {}, "the blank Chains file stays blank");
		assert.doesNotMatch(out, /model lists already exist|added no Claude models/, "install does not claim blank model lists already exist");
	} finally {
		removeMac(mac);
	}
});

void test("a later install without --claude keeps the bridge on a Mac that has it, writes the Claude choice where the Profile names none, and keeps the model lists unchanged", () => {
	const mac = installedMac({ bare: true, installArgs: ["--claude"] });

	try {
		// The Profile of a Mac that chose Claude before there was a choice to record.
		writeFileSync(mac.profile, readFileSync(mac.profile, "utf8").replace(/^CLAUDE=.*$/m, ""));
		const mine = `${JSON.stringify({ work: [{ model: "test/local-model", thinking: "max" }], landing: [{ model: "test/landing-model", thinking: "low" }] }, null, 2)}\n`;
		writeFileSync(chainsFile(mac), mine);

		installOk(mac);

		assert.equal(profileValue(mac.home, mac.profile, "CLAUDE"), "yes", "install writes the Claude choice the first time it sees the bridge");
		assert.equal(readFileSync(chainsFile(mac), "utf8"), mine, "the Mac's model lists are unchanged");

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.ok(packagesOf(mac.home, agent).includes(bridge), `the ${agent} package list still names the bridge`);
			assert.ok(existsSync(bridgeGitFolder(mac.home, agent)), `the ${agent} git folder still holds the bridge`);
		}
	} finally {
		removeMac(mac);
	}
});

void test("install with --claude on a Mac that already has model lists adds no Claude models to them and says how to put Claude in them", () => {
	const mac = makeMac({ bare: true });

	try {
		const mine = `${JSON.stringify({ work: [{ model: "test/local-model", thinking: "max" }], landing: [{ model: "test/landing-model", thinking: "low" }] }, null, 2)}\n`;
		const path = chainsFile(mac);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, mine);

		const result = installOk(mac, ["--claude"]);

		assert.equal(readFileSync(path, "utf8"), mine, "the existing model lists are unchanged");
		assert.match(
			`${result.stdout}\n${result.stderr}`,
			/added no Claude models to them[^\n]*put Claude in them/,
			"install says in one sentence how to put Claude in the existing lists",
		);
		assert.match(
			`${result.stdout}\n${result.stderr}`,
			/scripts\/setup models --yes --edit/,
			"install names the setup step scripts/setup models --yes --edit as the way to put Claude in the existing lists",
		);
	} finally {
		removeMac(mac);
	}
});
