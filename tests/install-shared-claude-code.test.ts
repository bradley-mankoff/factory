/**
 * With Claude chosen, the bridge uses the Claude Code already on the Mac instead of its
 * own copy (fac-as77.19.2): install finds the person's claude (the one the shell finds,
 * then the folders Anthropic's installer and Homebrew put it in), installs the bridge
 * into each Factory pi folder without its optional bundled Claude Code package (the
 * `@anthropic-ai/claude-agent-sdk-<platform>` package the Agent SDK ships, about
 * 321 MB), and writes the found program's path into each folder's claude-bridge.json
 * as provider.pathToClaudeCodeExecutable. A folder that already holds the bundled copy
 * loses it on that install. The seam is installation: scripts/install.sh runs as a
 * person runs it on a stand-in Mac whose stand-in pi puts the bridge and its bundled
 * platform package where real pi and npm put them, and downloads that package exactly
 * when real pi's npm command line does not skip optional dependencies (real pi passes
 * --omit=dev itself, which replaces any inherited npm_config_omit, so skipping has to
 * ride pi's own npmCommand setting). The stand-in pi records each download in the folder root,
 * outside the platform package, so a test can tell never-downloaded from
 * downloaded-then-removed, and the
 * test reads back the folders and bridge settings install leaves.
 *
 * Getting Claude Code onto a Mac that has none (fac-as77.19.3): with Claude chosen and
 * no claude anywhere, install runs Anthropic's official installer
 * (`curl -fsSL https://claude.ai/install.sh | bash`, which the stand-in curl serves),
 * then looks again and names the claude it put in ~/.local/bin. When Claude Code is
 * still missing after the installer, install says so in one sentence naming what to do,
 * installs no bridge into either Factory pi folder, and finishes the rest; a folder an
 * earlier install left holding a bridge with no bundled copy and no claude behind it
 * loads no bridge either, so no bridge is left with no program behind it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, pinnedValue } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

const bridge = pinnedValue("bridge");

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

type FolderSettings = { packages: Array<string>; npmCommand?: Array<string> };

/** A guard that checks folder settings before the test reads their package list or npmCommand. */
function isFolderSettings(value: unknown): value is FolderSettings {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("packages" in value) || !Array.isArray(value.packages) || !value.packages.every(isString)) {
		return false;
	}

	if (!("npmCommand" in value)) {
		return true;
	}

	return Array.isArray(value.npmCommand) && value.npmCommand.every(isString);
}

type BridgeSettings = { provider?: { pathToClaudeCodeExecutable?: string } };

/** A guard that checks the bridge settings before the test reads their claude path. */
function isBridgeSettings(value: unknown): value is BridgeSettings {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("provider" in value)) {
		return true;
	}

	const provider = value.provider;

	if (typeof provider !== "object" || provider === null || Array.isArray(provider)) {
		return false;
	}

	if (!("pathToClaudeCodeExecutable" in provider)) {
		return true;
	}

	return isString(provider.pathToClaudeCodeExecutable);
}

/** One Factory pi folder on the stand-in Mac. */
const piFolder = (home: string, agent: "pi-agent" | "pm-agent"): string =>
	join(home, ".local", "share", "factory", agent);

/** The Agent SDK's bundled platform packages under one folder, by the name npm gives them. */
const bundledPlatformPackages = (folder: string): Array<string> => {
	if (!existsSync(folder)) {return [];}

	return readdirSync(folder, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isDirectory() && /^claude-agent-sdk-(darwin|linux|win32)-/.test(entry.name))
		.map((entry) => entry.name);
};

/** The bundled platform packages the stand-in pi downloaded into one folder, as it recorded them in the folder root. */
const downloadedBundled = (folder: string): Array<string> => {
	const log = join(folder, "bundled-downloads.log");

	return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
};

/** The npmCommand one folder's settings.json names, when install left one behind. */
const settingsNpmCommandIn = (home: string, agent: "pi-agent" | "pm-agent"): Array<string> | undefined => {
	const settings: unknown = JSON.parse(readFileSync(join(piFolder(home, agent), "settings.json"), "utf8"));

	if (!isFolderSettings(settings)) {
		throw new Error(`the ${agent} settings print no package list`);
	}

	return settings.npmCommand;
};

/** The claude path one folder's claude-bridge.json names for the bridge. */
const claudePathIn = (home: string, agent: "pi-agent" | "pm-agent"): string | undefined => {
	const settings: unknown = JSON.parse(readFileSync(join(piFolder(home, agent), "claude-bridge.json"), "utf8"));

	if (!isBridgeSettings(settings)) {
		throw new Error(`the ${agent} bridge settings print no object`);
	}

	return settings.provider?.pathToClaudeCodeExecutable;
};

/** Runs install on the stand-in Mac and fails the test when install itself fails. */
const installOk = (mac: Mac, args: Array<string> = []): { stdout: string; stderr: string } => {
	const result = mac.install(args);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result;
};

/** The packages one Factory pi folder's settings name, as a session there loads them. */
const packagesIn = (home: string, agent: "pi-agent" | "pm-agent"): Array<string> => {
	const settings: unknown = JSON.parse(readFileSync(join(piFolder(home, agent), "settings.json"), "utf8"));

	if (!isFolderSettings(settings)) {
		throw new Error(`the ${agent} settings print no package list`);
	}

	return settings.packages;
};

/** The Claude bridge's git folder in one Factory pi folder, where pi puts a git package. */
const bridgeGitFolder = (home: string, agent: "pi-agent" | "pm-agent"): string =>
	join(piFolder(home, agent), "git", "github.com", "bradley-mankoff", "pi-claude-bridge");

/** The lines of install's output that say Claude Code was not found. */
const missingLines = (result: { stdout: string; stderr: string }): Array<string> =>
	`${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.includes("Claude Code was not found"));

/** Seeds one Factory pi folder as an install with a found Claude Code left it (fac-as77.19.2):
 * the bridge's git folder with no bundled copy, settings naming the bridge, and bridge
 * settings naming a claude that is no longer there. */
const seedBridgeWithoutBundled = (home: string, agent: "pi-agent" | "pm-agent"): void => {
	const folder = piFolder(home, agent);
	mkdirSync(bridgeGitFolder(home, agent), { recursive: true });
	writeFileSync(join(folder, "settings.json"), `${JSON.stringify({ packages: [bridge] }, null, 2)}\n`);
	writeFileSync(
		join(folder, "claude-bridge.json"),
		`${JSON.stringify({ provider: { pathToClaudeCodeExecutable: join(home, ".local", "bin", "claude") } }, null, 2)}\n`,
	);
};

/** Removes the stand-in Mac's scratch folder. */
const removeMac = (mac: Mac): void => {
	rmSync(dirname(mac.home), { recursive: true, force: true });
};

/** Seeds one Factory pi folder as an install before fac-as77.19.2 left it: the bridge's
 * git folder holding the bundled platform package, and settings naming the bridge. */
const seedBundledBridge = (home: string, agent: "pi-agent" | "pm-agent"): void => {
	const folder = piFolder(home, agent);

	const platform = join(
		folder, "git", "github.com", "bradley-mankoff", "pi-claude-bridge",
		"node_modules", "@anthropic-ai", "claude-agent-sdk-darwin-arm64",
	);

	mkdirSync(platform, { recursive: true });
	writeFileSync(join(platform, "claude"), "the bundled Claude Code\n");
	writeFileSync(join(folder, "settings.json"), `${JSON.stringify({ packages: [bridge] }, null, 2)}\n`);
};

/** The folder the stand-in Mac's PATH finds claude in, its first PATH entry. */
const pathClaude = (mac: Mac): string => join(mac.env.PATH!.split(":")[0], "claude");

void test("install with --claude on a Mac whose PATH has claude installs the bridge with no bundled copy and names that claude in both folders", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		installOk(mac, ["--claude"]);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const folder = piFolder(mac.home, agent);
			assert.deepEqual(
				bundledPlatformPackages(folder),
				[],
				`the ${agent} folder holds no claude-agent-sdk platform package`,
			);
			assert.equal(
				claudePathIn(mac.home, agent),
				pathClaude(mac),
				`the ${agent} bridge settings name the claude on PATH by its path`,
			);
			assert.ok(
				existsSync(join(folder, "git", "github.com", "bradley-mankoff", "pi-claude-bridge", "node_modules", "@anthropic-ai", "claude-agent-sdk")),
				`the ${agent} folder keeps the Agent SDK itself beside the bridge`,
			);
			assert.deepEqual(
				downloadedBundled(folder),
				[],
				`the ${agent} folder never downloaded the bundled platform package`,
			);
			assert.equal(
				settingsNpmCommandIn(mac.home, agent),
				undefined,
				`the ${agent} folder settings keep no npmCommand install set for the bridge install`,
			);
		}

		assert.equal(
			logOf(mac.logs.curl).includes("https://claude.ai/install.sh"),
			false,
			"install runs no Claude installer when the Mac already has Claude Code",
		);
	} finally {
		removeMac(mac);
	}
});

void test("a folder that already holds the bundled Claude Code loses it on the next install with Claude chosen, and its bridge settings name the found claude", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		seedBundledBridge(mac.home, "pi-agent");
		seedBundledBridge(mac.home, "pm-agent");

		installOk(mac, ["--claude"]);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.deepEqual(
				bundledPlatformPackages(piFolder(mac.home, agent)),
				[],
				`the ${agent} folder no longer holds the bundled Claude Code install removed`,
			);
			assert.equal(
				claudePathIn(mac.home, agent),
				pathClaude(mac),
				`the ${agent} bridge settings now name the found claude`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("install finds Claude Code in Anthropic installer's folder when the shell's PATH has none", () => {
	const mac = makeMac({ bare: true, claudeInLocalBin: true });

	try {
		installOk(mac, ["--claude"]);

		const found = join(mac.home, ".local", "bin", "claude");

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.equal(
				claudePathIn(mac.home, agent),
				found,
				`the ${agent} bridge settings name the claude in ~/.local/bin`,
			);
			assert.deepEqual(
				bundledPlatformPackages(piFolder(mac.home, agent)),
				[],
				`the ${agent} folder holds no bundled Claude Code copy`,
			);
			assert.deepEqual(
				downloadedBundled(piFolder(mac.home, agent)),
				[],
				`the ${agent} folder never downloaded the bundled platform package`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("a folder's own npmCommand survives the bridge install that borrows it, and the bundled package is still not downloaded", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const folder = piFolder(mac.home, agent);
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "settings.json"), `${JSON.stringify({ npmCommand: ["npm"] }, null, 2)}\n`);
		}

		installOk(mac, ["--claude"]);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.deepEqual(
				settingsNpmCommandIn(mac.home, agent),
				["npm"],
				`the ${agent} folder settings keep the npmCommand they already had`,
			);
			assert.deepEqual(
				downloadedBundled(piFolder(mac.home, agent)),
				[],
				`the ${agent} folder never downloaded the bundled platform package`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("install finds the claude on PATH before the one in Anthropic installer's folder", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true, claudeInLocalBin: true });

	try {
		installOk(mac, ["--claude"]);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.equal(
				claudePathIn(mac.home, agent),
				pathClaude(mac),
				`the ${agent} bridge settings name the PATH claude, ahead of ~/.local/bin`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("install with --claude on a Mac with no claude anywhere runs Anthropic's installer, then names the claude it put in place in both folders", () => {
	const mac = makeMac({ bare: true });

	try {
		installOk(mac, ["--claude"]);

		assert.ok(
			logOf(mac.logs.curl).includes("https://claude.ai/install.sh"),
			"install ran Anthropic's official Claude Code installer",
		);
		const installed = join(mac.home, ".local", "bin", "claude");
		assert.ok(existsSync(installed), "the installer put a claude in ~/.local/bin");

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const folder = piFolder(mac.home, agent);
			assert.equal(
				claudePathIn(mac.home, agent),
				installed,
				`the ${agent} bridge settings name the claude the installer put in place`,
			);
			assert.ok(existsSync(bridgeGitFolder(mac.home, agent)), `the ${agent} folder holds the bridge`);
			assert.deepEqual(
				bundledPlatformPackages(folder),
				[],
				`the ${agent} folder holds no bundled Claude Code copy`,
			);
			assert.deepEqual(
				downloadedBundled(folder),
				[],
				`the ${agent} folder never downloaded the bundled platform package`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("when Claude Code is still missing after the installer, install says so in one sentence, installs no bridge in either folder, and finishes the rest", () => {
	const mac = makeMac({ bare: true, claudeInstallerFails: true });

	try {
		const result = installOk(mac, ["--claude"]);

		assert.ok(
			logOf(mac.logs.curl).includes("https://claude.ai/install.sh"),
			"install ran Anthropic's official Claude Code installer before giving up",
		);
		const lines = missingLines(result);
		assert.equal(lines.length, 1, "install says Claude Code is missing in one sentence");
		assert.match(lines[0], /install Claude Code/, "the sentence names installing Claude Code as what to do");
		assert.doesNotMatch(lines[0], /bundled copy/, "the sentence offers no bundled-copy remedy, which the next install would take back out");
		assert.match(lines[0], /curl -fsSL https:\/\/raw\.githubusercontent\.com\/bradley-mankoff\/factory\/main\/scripts\/install-command \| sh -s -- --claude/, "the sentence names the pasted one-command installer, with --claude, as how to run install again");
		assert.ok(lines[0].endsWith("."), "the sentence ends the line");

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.ok(
				!packagesIn(mac.home, agent).some((source) => source.includes("pi-claude-bridge")),
				`the ${agent} package list names no bridge`,
			);
			assert.equal(existsSync(bridgeGitFolder(mac.home, agent)), false, `the ${agent} folder holds no bridge install put there`);
		}

		assert.ok(
			existsSync(join(mac.home, ".local", "share", "factory", "version.json")),
			"install finishes the rest, through writing its version record",
		);
		assert.ok(packagesIn(mac.home, "pm-agent").some((source) => source.includes("pi-chains")), "install still puts the other packages in place");
	} finally {
		removeMac(mac);
	}
});

void test("a folder an earlier install left with a bridge and no bundled copy loads no bridge when Claude Code is still missing after the installer", () => {
	const mac = makeMac({ bare: true, claudeInstallerFails: true });

	try {
		seedBridgeWithoutBundled(mac.home, "pi-agent");
		seedBridgeWithoutBundled(mac.home, "pm-agent");

		const result = installOk(mac, ["--claude"]);

		const lines = missingLines(result);
		assert.equal(lines.length, 1, "install says Claude Code is missing in one sentence");

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.ok(
				!packagesIn(mac.home, agent).some((source) => source.includes("pi-claude-bridge")),
				`the ${agent} package list loads no bridge with no program behind it`,
			);
			assert.equal(
				claudePathIn(mac.home, agent),
				undefined,
				`the ${agent} bridge settings name no claude that is not there`,
			);
		}

		assert.ok(
			existsSync(join(mac.home, ".local", "share", "factory", "version.json")),
			"install finishes the rest, through writing its version record",
		);
	} finally {
		removeMac(mac);
	}
});
