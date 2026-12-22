/**
 * With Claude chosen, the bridge uses the Claude Code already on the Mac instead of its
 * own copy (fac-as77.19.2): install finds the person's claude (the one the shell finds,
 * then the folders Anthropic's installer and Homebrew put it in), installs the bridge
 * into each Factory pi folder without its optional bundled Claude Code package (the
 * `@anthropic-ai/claude-agent-sdk-<platform>` package the Agent SDK ships, about
 * 321 MB), and writes the found program's path into each folder's claude-bridge.json
 * as provider.pathToClaudeCodeExecutable. A folder that already holds the bundled copy
 * loses it on that install, unless a session is running in that folder (fac-as77.68.1,
 * below). The seam is installation: scripts/install.sh runs as a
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
 *
 * Never pulling Claude Code out from under a running session (fac-as77.68.1): a session
 * read the bundled copy's path at its start, so an install removes an earlier install's
 * bundled copy from a Factory pi folder only when no session uses that folder, each
 * folder on its own, in a quick script with no model call. The Managers' folder is in
 * use while a Manager launcher's pid record in its pids/ folder names a live pid (the
 * record project-manager/start and project-manager/gm write just before exec'ing pi,
 * which keeps the pid; install deletes records whose pid is gone) -- real pi sets its
 * process title to "pi", which hides its environment from ps, so no process list is
 * read. The Runs' folder is in use while any Run is in flight, through the same runs
 * check bin/factory makes. When either check cannot tell -- no pid records
 * folder at all, a pid record whose name cannot be read as a pid, Archon unreadable --
 * the copy stays too, and install says so in one line naming the folder, for a later
 * install to remove. A
 * stand-in Manager session is a real node pi program left running that sets its
 * process title like real pi, and the test stands in that session's pid record as
 * its launcher writes it, and an install with Claude chosen closes by saying
 * running Managers keep the Claude Code they started with until they restart,
 * when they pick up this Mac's own Claude Code.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

/** The JSON values a bridge settings file can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A guard that checks a parsed JSON object before a test reads its fields. */
function isJsonRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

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

/** The bridge settings one folder holds: the whole file and its provider block. */
const bridgeSettingsIn = (home: string, agent: "pi-agent" | "pm-agent") => {
	const settings: unknown = JSON.parse(readFileSync(join(piFolder(home, agent), "claude-bridge.json"), "utf8"));

	if (!isJsonRecord(settings) || !isJsonRecord(settings.provider)) {
		throw new Error(`the ${agent} bridge settings print no provider object`);
	}

	return { top: settings, provider: settings.provider };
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

/** The lines of install's output that say a bundled Claude Code copy stays in one folder for a later install to remove. */
const keptBundledLines = (result: { stdout: string; stderr: string }): Array<string> =>
	`${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.includes("bundled Claude Code") && line.includes("later install"));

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
 * git folder holding the bundled platform package, and settings naming the bridge. The
 * Managers' folder also holds its empty pids/ folder, the record folder every Manager
 * launcher writes into: present with no live pid naming it, no Manager is running
 * there (fac-as77.68.1). */
const seedBundledBridge = (home: string, agent: "pi-agent" | "pm-agent"): void => {
	const folder = piFolder(home, agent);

	const platform = join(
		folder, "git", "github.com", "bradley-mankoff", "pi-claude-bridge",
		"node_modules", "@anthropic-ai", "claude-agent-sdk-darwin-arm64",
	);

	mkdirSync(platform, { recursive: true });
	writeFileSync(join(platform, "claude"), "the bundled Claude Code\n");
	writeFileSync(join(folder, "settings.json"), `${JSON.stringify({ packages: [bridge] }, null, 2)}\n`);

	if (agent === "pm-agent") {
		mkdirSync(join(folder, "pids"), { recursive: true });
	}
};

/** Seeds the pid record of a Manager that started and stopped before this test's
 * install: a record naming a pid no process holds any more, so an install deletes
 * it as stale. Returns the record's path. */
const seedStoppedManagerRecord = (home: string): string => {
	const stopped = spawnSync(process.execPath, ["-e", ""]);
	const recordFolder = join(piFolder(home, "pm-agent"), "pids");
	const record = join(recordFolder, String(stopped.pid));

	mkdirSync(recordFolder, { recursive: true });
	writeFileSync(record, `${stopped.pid}\n`);

	return record;
};

/** What a test does with a stand-in Manager session: stop it, in a finally. */
type RunningManagerSession = { stop: () => void };

/** A stand-in Manager session running in the Managers' folder: a pi program that stays
 * running with that folder as its PI_CODING_AGENT_DIR, as a Manager's pi does. Like real
 * pi it sets its process title to "pi" at its start, which hides its environment from
 * the process list, so nothing may read its folder there. This helper also stands in
 * the Manager launcher: as project-manager/start and project-manager/gm do just before
 * exec'ing pi, it writes the session's pid record into the folder's pids/ folder, and
 * exec keeps the pid, so the running pi and its record are one process. The record is
 * written here, synchronously at spawn, never by the session itself, so it stands
 * before any install the test runs reads it. Returns a stop for the test's finally. */
const runningManagerSession = (mac: Mac): RunningManagerSession => {
	const sessionFolder = join(dirname(mac.home), "session-bin");
	mkdirSync(sessionFolder, { recursive: true });
	const sessionPi = join(sessionFolder, "pi");
	writeFileSync(
		sessionPi,
		`#!${process.execPath}\n` +
			"process.title = \"pi\";\n" +
			"setTimeout(() => {}, 60000);\n",
	);
	chmodSync(sessionPi, 0o755);

	const child = spawn(sessionPi, [], {
		detached: true,
		stdio: "ignore",
		env: { ...mac.env, PI_CODING_AGENT_DIR: piFolder(mac.home, "pm-agent") },
	});

	child.unref();

	if (!child.pid) {throw new Error("the stand-in Manager session did not start");}

	const recordFolder = join(piFolder(mac.home, "pm-agent"), "pids");

	mkdirSync(recordFolder, { recursive: true });
	writeFileSync(join(recordFolder, String(child.pid)), `${child.pid}\n`);

	return {
		stop: () => {
			try {
				if (child.pid) {process.kill(-child.pid, "SIGKILL");}
			} catch {
				child.kill("SIGKILL");
			}
		},
	};
};

/** The folder the stand-in Mac's PATH finds claude in, its first PATH entry. */
const pathClaude = (mac: Mac): string => join(mac.env.PATH!.split(":")[0], "claude");

void test("install with --claude turns Claude Code's preset prompt off in both Factory pi folders, so a Claude model sees pi's own prompt", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		installOk(mac, ["--claude"]);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.equal(
				bridgeSettingsIn(mac.home, agent).provider.systemPromptPreset,
				false,
				`the ${agent} bridge settings set provider.systemPromptPreset false`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("install with --claude keeps every other key a folder's bridge settings already have", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const folder = piFolder(mac.home, agent);
			mkdirSync(folder, { recursive: true });
			writeFileSync(
				join(folder, "claude-bridge.json"),
				`${JSON.stringify(
					{
						provider: { customProviderKey: "mine" },
						customTopLevelKey: { kept: true },
					},
					null,
					2,
				)}\n`,
			);
		}

		installOk(mac, ["--claude"]);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const { top, provider } = bridgeSettingsIn(mac.home, agent);
			assert.equal(provider.systemPromptPreset, false, `the ${agent} bridge settings set provider.systemPromptPreset false`);
			assert.equal(provider.customProviderKey, "mine", `the ${agent} bridge settings keep the provider key install does not name`);
			assert.deepEqual(top.customTopLevelKey, { kept: true }, `the ${agent} bridge settings keep the top-level key install does not name`);
		}
	} finally {
		removeMac(mac);
	}
});

void test("install over a bridge settings file whose provider is not an object replaces it and leaves no saved copy behind", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const folder = piFolder(mac.home, agent);
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "claude-bridge.json"), `${JSON.stringify({ provider: null }, null, 2)}\n`);
		}

		installOk(mac, ["--claude"]);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.equal(
				bridgeSettingsIn(mac.home, agent).provider.systemPromptPreset,
				false,
				`the ${agent} bridge settings set provider.systemPromptPreset false over a provider that was not an object`,
			);
			assert.equal(
				existsSync(join(piFolder(mac.home, agent), "claude-bridge.json.before-merge")),
				false,
				`the ${agent} folder keeps no saved copy of its bridge settings after install`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("install with no Claude Code found over a bridge settings file whose provider is not an object replaces it and leaves the preset off", () => {
	const mac = makeMac({ bare: true, claudeInstallerFails: true });

	try {
		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const folder = piFolder(mac.home, agent);
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "claude-bridge.json"), `${JSON.stringify({ provider: null }, null, 2)}\n`);
		}

		installOk(mac, ["--claude"]);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			const { provider } = bridgeSettingsIn(mac.home, agent);
			assert.equal(provider.systemPromptPreset, false, `the ${agent} bridge settings set provider.systemPromptPreset false over a provider that was not an object`);
			assert.equal(provider.pathToClaudeCodeExecutable, undefined, `the ${agent} bridge settings name no claude that is not there`);
		}
	} finally {
		removeMac(mac);
	}
});

for (const agent of ["pi-agent", "pm-agent"] as const) {
	void test(`install over the ${agent} folder's bridge settings it cannot read as JSON leaves no saved copy behind`, () => {
		const mac = makeMac({ bare: true, claudeOnPath: true });

		try {
			const folder = piFolder(mac.home, agent);
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "claude-bridge.json"), "not json\n");

			const result = mac.install(["--claude"]);
			assert.notEqual(result.status, 0, `install stops when the ${agent} folder's bridge settings cannot be read as JSON`);
			assert.equal(
				existsSync(join(folder, "claude-bridge.json.before-merge")),
				false,
				`the ${agent} folder keeps no saved copy of its bridge settings when the merge stops install`,
			);
		} finally {
			removeMac(mac);
		}
	});
}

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
		// A Manager that started and stopped before this install: its pid record names a
		// pid no process holds any more, so the record is stale (fac-as77.68.1).
		const staleRecord = seedStoppedManagerRecord(mac.home);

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

		assert.equal(
			existsSync(staleRecord),
			false,
			"install deletes the pid record whose Manager is gone",
		);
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

void test("install over a folder a session is running in keeps its bundled Claude Code copy and says a later install removes it, while a folder with no session running in it loses its copy", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });
	let session: RunningManagerSession | undefined;

	try {
		seedBundledBridge(mac.home, "pi-agent");
		seedBundledBridge(mac.home, "pm-agent");
		session = runningManagerSession(mac);
		// Beside the running Manager's record, a stopped one's: install deletes it
		// even though the folder stays in use (fac-as77.68.1).
		const staleRecord = seedStoppedManagerRecord(mac.home);

		const result = installOk(mac, ["--claude"]);

		assert.equal(
			bundledPlatformPackages(piFolder(mac.home, "pm-agent")).length,
			1,
			"the pm-agent folder a session is running in keeps the bundled Claude Code copy it started with",
		);
		assert.equal(
			existsSync(staleRecord),
			false,
			"install deletes the stopped Manager's pid record while the running one's folder keeps its copy",
		);
		assert.deepEqual(
			bundledPlatformPackages(piFolder(mac.home, "pi-agent")),
			[],
			"the pi-agent folder no session is running in loses its bundled Claude Code copy",
		);
		const keepLines = keptBundledLines(result);

		assert.equal(keepLines.length, 1, "install says in one line that the bundled copy stays for a later install");
		assert.ok(
			keepLines[0].includes(piFolder(mac.home, "pm-agent")),
			"the keep line names the folder whose bundled copy stays",
		);
	} finally {
		if (session) {session.stop();}

		removeMac(mac);
	}
});

void test("an install with Claude chosen closes by saying running Managers keep the Claude Code they started with until they restart, when they pick up this Mac's own", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		const result = installOk(mac, ["--claude"]);

		const closing = `${result.stdout}\n${result.stderr}`
			.split("\n")
			.filter((line) => line.includes("Running Managers keep the Claude Code they started with"));

		assert.equal(closing.length, 1, "the closing message says running Managers keep the Claude Code they started with");
		assert.match(closing[0], /until they restart, when they pick up this Mac's own Claude Code/, "the closing message says they keep the old Claude Code until a restart picks up this Mac's own");
	} finally {
		removeMac(mac);
	}
});

void test("install over the Runs' folder while a Run is in flight keeps its bundled Claude Code copy and says a later install removes it, while the Managers' folder with no Manager running loses its copy", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		seedBundledBridge(mac.home, "pi-agent");
		seedBundledBridge(mac.home, "pm-agent");
		// Archon's stand-in answers its runs list with a Run in flight, as a Mac with
		// one running does (fac-as77.68.1).
		mac.env.ARCHON_STUB_RUNS_JSON = JSON.stringify({ runs: [{ id: "run-1", status: "running" }] });

		const result = installOk(mac, ["--claude"]);

		assert.equal(
			bundledPlatformPackages(piFolder(mac.home, "pi-agent")).length,
			1,
			"the pi-agent folder a Run is in flight from keeps the bundled Claude Code copy its pi started with",
		);
		assert.deepEqual(
			bundledPlatformPackages(piFolder(mac.home, "pm-agent")),
			[],
			"the pm-agent folder no Manager is running in loses its bundled Claude Code copy",
		);
		const keepLines = keptBundledLines(result);

		assert.equal(keepLines.length, 1, "install says in one line that the bundled copy stays for a later install");
		assert.ok(
			keepLines[0].includes(piFolder(mac.home, "pi-agent")),
			"the keep line names the folder whose bundled copy stays",
		);
	} finally {
		removeMac(mac);
	}
});

void test("when install cannot tell whether a session is running in a folder, it keeps that folder's bundled Claude Code copy", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		seedBundledBridge(mac.home, "pi-agent");
		seedBundledBridge(mac.home, "pm-agent");
		// The Managers' folder holds no pid records folder at all, so a Manager started
		// before launchers wrote records cannot be told from none running
		// (fac-as77.68.1); and Archon's runs list cannot be read, because the stand-in
		// answers it with text that is no JSON.
		rmSync(join(piFolder(mac.home, "pm-agent"), "pids"), { recursive: true, force: true });
		mac.env.ARCHON_STUB_RUNS_JSON = "this is not json";

		const result = installOk(mac, ["--claude"]);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.equal(
				bundledPlatformPackages(piFolder(mac.home, agent)).length,
				1,
				`the ${agent} folder keeps its bundled Claude Code copy when install cannot tell whether a session runs there`,
			);
		}

		const keepLines = keptBundledLines(result);

		assert.equal(keepLines.length, 2, "install says in one line per folder that the bundled copy stays for a later install");
	} finally {
		removeMac(mac);
	}
});

void test("a pid record naming a pid too large for any process to hold keeps that folder's bundled Claude Code copy, while a folder with no session running in it loses its copy", () => {
	const mac = makeMac({ bare: true, claudeOnPath: true });

	try {
		seedBundledBridge(mac.home, "pi-agent");
		seedBundledBridge(mac.home, "pm-agent");
		// A record naming a pid no operating system can hold is a record install
		// cannot tell by: it keeps the copy rather than read it as no session
		// running there (fac-as77.68.1).
		writeFileSync(join(piFolder(mac.home, "pm-agent"), "pids", "99999999999"), "99999999999\n");

		const result = installOk(mac, ["--claude"]);

		assert.equal(
			bundledPlatformPackages(piFolder(mac.home, "pm-agent")).length,
			1,
			"the pm-agent folder whose pid record cannot be told by keeps its bundled Claude Code copy",
		);
		assert.deepEqual(
			bundledPlatformPackages(piFolder(mac.home, "pi-agent")),
			[],
			"the pi-agent folder no session is running in loses its bundled Claude Code copy",
		);
		const keepLines = keptBundledLines(result);

		assert.equal(keepLines.length, 1, "install says in one line that the bundled copy stays for a later install");
		assert.ok(
			keepLines[0].includes(piFolder(mac.home, "pm-agent")),
			"the keep line names the folder whose bundled copy stays",
		);
	} finally {
		removeMac(mac);
	}
});
