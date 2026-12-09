/**
 * Install takes the Claude bridge from the Factory's fork, in both Factory pi folders
 * (fac-mre8.20). The fork is upstream pi-claude-bridge 0.13.2 plus one commit that makes
 * bundledClaudeExecutable() find the Claude Agent SDK by walking up from its own folder,
 * because inside Archon's compiled program the stock bare-name lookup fails. The pinned
 * source is therefore the fork's tag, git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.2-factory.1,
 * which pi keeps pinned. A Mac that still holds the old npm bridge loses its settings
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
import { logOf, makeMac, pinnedValue } from "./fixtures/install-mac.ts";

const repoRoot = join(import.meta.dirname, "..");

/** The fork source install pins for both Factory pi folders. */
const forkBridge = "git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.2-factory.1";

/** The old npm source a Mac installed before fac-mre8.20 still names, seeded here as that Mac's state. */
const oldNpmBridge = `npm:${"pi-claude-bridge"}@0.13.2`;

/** One Factory pi folder on the stand-in Mac. */
const piFolder = (home: string, agent: "pi-agent" | "pm-agent"): string =>
	join(home, ".local", "share", "factory", agent);

/** The pi calls install made, by the agent folder each ran for. */
const piCalls = (log: string): Array<{ folder: string; command: string }> =>
	log
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => {
			const tab = line.indexOf("\t");
			return tab < 0 ? { folder: line, command: "" } : { folder: line.slice(0, tab), command: line.slice(tab + 1) };
		});

/** The packages one Factory pi folder's settings name. */
const packagesOf = (home: string, agent: "pi-agent" | "pm-agent"): Array<string> =>
	JSON.parse(readFileSync(join(piFolder(home, agent), "settings.json"), "utf8")).packages;

/** Seeds one folder as a Mac install left it before fac-mre8.20: the npm bridge's entry and copy. */
const seedNpmBridge = (home: string, agent: "pi-agent" | "pm-agent"): void => {
	const folder = piFolder(home, agent);
	mkdirSync(join(folder, "npm", "node_modules", "pi-claude-bridge"), { recursive: true });
	writeFileSync(join(folder, "npm", "node_modules", "pi-claude-bridge", "package.json"), '{"version": "0.13.2"}\n');
	writeFileSync(join(folder, "settings.json"), `${JSON.stringify({ packages: [oldNpmBridge] }, null, 2)}\n`);
};

/** Runs install on the stand-in Mac and fails the test when install itself fails. */
const installOk = (mac: ReturnType<typeof makeMac>): void => {
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);
};

/** Removes the stand-in Mac's scratch folder. */
const removeMac = (mac: ReturnType<typeof makeMac>): void => {
	rmSync(dirname(mac.home), { recursive: true, force: true });
};

void test("install pins the Factory's fork of the bridge at v0.13.2-factory.1", () => {
	assert.equal(pinnedValue("bridge"), forkBridge);
});

void test("on the stand-in Mac, install takes the fork into both Factory pi folders and leaves no npm bridge in either", () => {
	const mac = makeMac();
	seedNpmBridge(mac.home, "pi-agent");
	seedNpmBridge(mac.home, "pm-agent");

	try {
		installOk(mac);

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
				!packages.some((source) => source.startsWith("npm:") && source.includes("claude-bridge")),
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

void test("a second install installs the bridge nothing again", () => {
	const mac = makeMac();
	seedNpmBridge(mac.home, "pi-agent");
	seedNpmBridge(mac.home, "pm-agent");

	try {
		installOk(mac);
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

void test("the patch file is gone and the map and install comment name the fork and upstream issue 308", () => {
	assert.equal(
		existsSync(join(repoRoot, "pi-agent", "claude-bridge-0.13.2.patch")),
		false,
		"the patch install used to apply no longer ships",
	);
	const map = readFileSync(join(repoRoot, "map", "paths.txt"), "utf8");
	assert.match(map, /bradley-mankoff\/pi-claude-bridge@v0\.13\.2-factory\.1/, "the map names the fork's pinned source");
	assert.match(map, /#308/, "the map names the upstream issue the fork waits on");
	const install = readFileSync(join(repoRoot, "scripts", "install.sh"), "utf8");
	assert.match(install, /bradley-mankoff\/pi-claude-bridge@v0\.13\.2-factory\.1/, "the version comment names the fork");
	assert.match(install, /#308/, "the version comment names when the fork can go away");
	assert.match(install, /fac-mre8\.9/, "the version comment names the recheck Bead");
	assert.doesNotMatch(install, /patch_claude_bridge/, "install has no step that applies a bridge patch");
});
