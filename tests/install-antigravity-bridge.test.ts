/**
 * Install puts the Gemini bridge in the Managers' pi folder only, and only on a
 * Mac that has agy (fac-as77.98). The bridge, @estebanforge/pi-antigravity-bridge,
 * reaches the person's Google AI plan through Google's own agy program; install
 * pins it exactly and gives the Managers' folder its settings under
 * antigravity-bridge/config.json: the ACP engine with lean-agent mode off, the
 * approval gate in shadow mode with its fallback set to allow (agy's native
 * mutating calls park as shadow pi tool calls in a Manager pane, so pi's own
 * extensions see them), a 15-minute silence cap and no whole-turn cap. The Runs'
 * folder gets no bridge: inside a Run node Archon's own tools replace the
 * bridge's shadow tools, so every agy command would run twice (fac-as77.99.1).
 *
 * The seam is installation: scripts/install.sh runs on a stand-in Mac whose
 * stand-in pi records what it installs and puts each package where pi puts it,
 * never the network; the test reads the calls pi recorded and the settings and
 * folders install leaves. What the settings then do to a real bridge turn is
 * tested in antigravity-bridge.test.ts, with a stub agy.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { isRecord, isString, recordOf } from "./fixtures/antigravity-mac.ts";
import type { JsonRecord } from "./fixtures/antigravity-mac.ts";
import { logOf, makeMac, piCalls, pinnedValue } from "./fixtures/install-mac.ts";

/** The bridge source install pins for the Managers' pi folder. */
const bridgeSource = "npm:@estebanforge/pi-antigravity-bridge@1.23.12";

/** A guard that checks a number before the test compares it. */
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** One Factory pi folder on the stand-in Mac. */
const piFolder = (home: string, agent: "pi-agent" | "pm-agent"): string =>
	join(home, ".local", "share", "factory", agent);

/** The packages one Factory pi folder's settings name. */
const packagesOf = (home: string, agent: "pi-agent" | "pm-agent"): Array<string> => {
	const packages = recordOf(join(piFolder(home, agent), "settings.json")).packages;

	if (!Array.isArray(packages) || !packages.every(isString)) {
		throw new Error(`${agent} settings name no package list`);
	}

	return packages;
};

/** One Factory pi folder's Gemini bridge settings, as install left them. */
const bridgeSettings = (home: string, agent: "pi-agent" | "pm-agent"): JsonRecord =>
	recordOf(join(piFolder(home, agent), "antigravity-bridge", "config.json"));

/** One field of a record, failing with its name when it is not a record. */
const recordField = (record: JsonRecord, name: string): JsonRecord => {
	const value = record[name];

	if (!isRecord(value)) {
		throw new Error(`${name} is not a JSON object: ${JSON.stringify(value)}`);
	}

	return value;
};

/** One number field of a record, failing with its name when it is not a number. */
const numberField = (record: JsonRecord, name: string): number => {
	const value = record[name];

	if (!isNumber(value)) {
		throw new Error(`${name} is not a number: ${JSON.stringify(value)}`);
	}

	return value;
};

/** Puts an agy on the stand-in Mac that appends its arguments to `log`, so a test can
 * show install never runs the person's agy. */
const agyThatLogs = (mac: ReturnType<typeof makeMac>, log: string): void => {
	const agy = join(dirname(mac.home), "bin", "agy");
	writeFileSync(agy, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\n`);
	chmodSync(agy, 0o755);
};

/** Runs install on the stand-in Mac and fails the test when install itself fails. */
const installOk = (mac: ReturnType<typeof makeMac>): void => {
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);
};

/** Every file under `folder`, depth-first, as a path relative to it. A folder is listed
 * as its files, so a folder a second install makes is never mistaken for a file. */
const treeOf = (folder: string): Array<string> => {
	if (!isFolder(folder)) {
		return [];
	}

	return readdirSync(folder)
		.sort()
		.flatMap((entry) => {
			const path = join(folder, entry);

			return isFolder(path) ? treeOf(path).map((each) => join(entry, each)) : [entry];
		});
};

/** Whether `path` is a folder (a symlink is followed; a file is not). */
const isFolder = (path: string): boolean => {
	try {
		readdirSync(path);

		return true;
	} catch {
		return false;
	}
};

/** Removes the stand-in Mac's scratch folder. */
const removeMac = (mac: ReturnType<typeof makeMac>): void => {
	rmSync(dirname(mac.home), { recursive: true, force: true });
};

void test("install pins the Gemini bridge at exactly 1.23.12", () => {
	assert.equal(pinnedValue("antigravity_bridge"), bridgeSource);
});

void test("on a Mac with agy, install takes the Gemini bridge into the Managers' pi folder and no other", () => {
	const mac = makeMac({ agy: true });

	try {
		installOk(mac);
		const calls = piCalls(logOf(mac.logs.pi));

		assert.ok(
			calls.some((call) => call.folder === piFolder(mac.home, "pm-agent") && call.command === `install ${bridgeSource}`),
			"install asks pi to install the Gemini bridge into the Managers' folder",
		);
		assert.ok(
			packagesOf(mac.home, "pm-agent").includes(bridgeSource),
			"the Managers' settings name the Gemini bridge",
		);
		assert.deepEqual(
			calls.filter((call) => call.folder === piFolder(mac.home, "pi-agent") && call.command.includes("pi-antigravity-bridge")),
			[],
			"install asks pi for no Gemini bridge in the Runs' folder",
		);
		assert.equal(
			packagesOf(mac.home, "pi-agent").includes(bridgeSource),
			false,
			"the Runs' settings name no Gemini bridge",
		);
		assert.equal(
			existsSync(join(piFolder(mac.home, "pi-agent"), "antigravity-bridge")),
			false,
			"the Runs' folder gets no Gemini bridge settings",
		);
		assert.deepEqual(
			treeOf(piFolder(mac.home, "pi-agent")).filter((path) => path.includes("antigravity")),
			[],
			"the Runs' folder holds no bridge file or folder",
		);
	} finally {
		removeMac(mac);
	}
});

void test("on a Mac without agy, install adds no bridge, writes no bridge settings and changes nothing else", () => {
	const mac = makeMac();

	try {
		installOk(mac);
		const calls = piCalls(logOf(mac.logs.pi));

		assert.deepEqual(
			calls.filter((call) => call.command.includes("antigravity")),
			[],
			"install asks pi for no Gemini bridge, in either folder",
		);

		for (const agent of ["pi-agent", "pm-agent"] as const) {
			assert.equal(
				existsSync(join(piFolder(mac.home, agent), "antigravity-bridge")),
				false,
				`${agent} gets no Gemini bridge settings`,
			);
			assert.equal(
				packagesOf(mac.home, agent).includes(bridgeSource),
				false,
				`${agent} settings name no Gemini bridge`,
			);
			assert.deepEqual(
				treeOf(piFolder(mac.home, agent)).filter((path) => path.includes("antigravity")),
				[],
				`${agent} holds no bridge file or folder`,
			);
			assert.ok(
				treeOf(piFolder(mac.home, agent)).includes("settings.json"),
				`${agent} still got install's own settings`,
			);
		}
	} finally {
		removeMac(mac);
	}
});

void test("the Managers' folder gets the pinned Gemini bridge settings", () => {
	const mac = makeMac({ agy: true });

	try {
		installOk(mac);

		const settings = bridgeSettings(mac.home, "pm-agent");
		assert.equal(settings.engine, "acp", "the Managers' folder runs the ACP engine");
		assert.equal(recordField(settings, "acp").leanAgentOptIn, false, "the Managers' folder leaves lean-agent mode off");
		const approvals = recordField(settings, "approvals");
		assert.equal(approvals.gateMode, "shadow", "the Managers' folder runs the approval gate in shadow mode");
		assert.equal(approvals.mode, "allow", "the Managers' folder allows a native call no dialog needs to answer");
		assert.equal(numberField(settings, "inactivityTimeoutMin"), 15, "the silence cap is 15 minutes");
		assert.equal(numberField(settings, "turnTimeoutMin"), 0, "no whole-turn cap");
	} finally {
		removeMac(mac);
	}
});

void test("an install keeps the Gemini settings the bridge saved itself and pins the rest", () => {
	const mac = makeMac({ agy: true });

	try {
		const folder = piFolder(mac.home, "pm-agent");
		mkdirSync(join(folder, "antigravity-bridge"), { recursive: true });
		writeFileSync(
			join(folder, "antigravity-bridge", "config.json"),
			`${JSON.stringify({ engine: "stream-json", bridgeTools: "mcp", acp: { savedOption: "kept" }, approvals: { mode: "deny" } }, null, 2)}\n`,
		);

		installOk(mac);

		const settings = bridgeSettings(mac.home, "pm-agent");
		assert.equal(settings.engine, "acp", "the pinned engine wins");
		assert.equal(settings.bridgeTools, "mcp", "the bridge's own saved choice survives");
		const acp = recordField(settings, "acp");
		assert.equal(acp.leanAgentOptIn, false, "the pinned lean-agent setting is set");
		assert.equal(acp.savedOption, "kept", "the bridge's own acp option survives");
		const approvals = recordField(settings, "approvals");
		assert.equal(approvals.mode, "allow", "the pinned fallback wins over the saved one");
		assert.equal(approvals.gateMode, "shadow", "the pinned gate mode is set");
	} finally {
		removeMac(mac);
	}
});

void test("an unreadable Gemini settings file fails the install and is left as it was", () => {
	const mac = makeMac({ agy: true });

	try {
		const folder = piFolder(mac.home, "pm-agent");
		mkdirSync(join(folder, "antigravity-bridge"), { recursive: true });
		const path = join(folder, "antigravity-bridge", "config.json");
		writeFileSync(path, "{not json\n");

		const result = mac.install();

		assert.notEqual(result.status, 0, "install fails rather than overwrite settings it cannot read");
		assert.equal(readFileSync(path, "utf8"), "{not json\n", "the settings file is left as it was");
	} finally {
		removeMac(mac);
	}
});

void test("a second install asks pi for the Gemini bridge in no folder again", () => {
	const mac = makeMac({ agy: true });

	try {
		installOk(mac);
		const afterFirst = logOf(mac.logs.pi).split("\n").length;
		installOk(mac);
		const secondRunCalls = piCalls(logOf(mac.logs.pi).split("\n").slice(afterFirst).join("\n"));
		assert.deepEqual(
			secondRunCalls.filter((call) => call.command === `install ${bridgeSource}`),
			[],
			"a second install asks pi for the Gemini bridge in no folder again",
		);
	} finally {
		removeMac(mac);
	}
});

void test("install configures the Gemini bridge without running agy, so a Mac can install before signing in", () => {
	const mac = makeMac({ agy: true });

	try {
		const log = join(mac.home, "agy.log");
		agyThatLogs(mac, log);

		installOk(mac);

		assert.equal(logOf(log), "", "install never runs the person's agy");
	} finally {
		removeMac(mac);
	}
});

void test("install writes nothing into the person's own pi folder", () => {
	const mac = makeMac({ agy: true });

	try {
		installOk(mac);

		assert.equal(
			existsSync(join(mac.home, ".pi", "agent", "antigravity-bridge")),
			false,
			"the person's own pi folder gets no Gemini bridge settings",
		);
		const settingsPath = join(mac.home, ".pi", "agent", "settings.json");

		if (existsSync(settingsPath)) {
			assert.equal(
				readFileSync(settingsPath, "utf8").includes("pi-antigravity-bridge"),
				false,
				"the person's own settings name no Gemini bridge",
			);
		}
	} finally {
		removeMac(mac);
	}
});
