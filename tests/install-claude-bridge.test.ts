/**
 * A customer's Runs reach Claude because install applies the Factory's Claude bridge
 * fix to the Runs' pi (fac-mre8.8). Every Run's Claude call goes through the Claude
 * bridge (pi-claude-bridge 0.13.2), which Run nodes load inside Archon 0.18.0's
 * compiled program. There its bundledClaudeExecutable() resolves the SDK with
 * createRequire(...).resolve('@anthropic-ai/claude-agent-sdk'), which fails inside
 * the compiled binary, so every Claude call fails and the node falls to the next
 * model. Install carries the fix as a patch beside the Runs' pi setup and applies
 * it to the bridge in the Runs' pi folder after installing the bridge, only when
 * the installed bridge is exactly 0.13.2 and the patch is not already in place.
 * The seam is installation: scripts/install.sh runs on a temporary Mac with
 * stand-ins at the system's edges and a stand-in bridge folder holding the stock
 * 0.13.2 cc-child.ts, never the network, and the test reads back the file install
 * leaves. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, pinnedValue } from "./fixtures/install-mac.ts";

const repoRoot = join(import.meta.dirname, "..");

/** The bridge copy in the Runs' pi folder, which Run nodes load. */
const runBridgeDir = (home: string): string =>
	join(home, ".local", "share", "factory", "pi-agent", "npm", "node_modules", "pi-claude-bridge");

/** The bridge copy in the Managers' pi folder, which Managers load. */
const managerBridgeDir = (home: string): string =>
	join(home, ".local", "share", "factory", "pm-agent", "npm", "node_modules", "pi-claude-bridge");

/** The stock 0.13.2 cc-child.ts this repo keeps as a fixture, never fetched. */
const stockCcChild = (): string =>
	readFileSync(join(repoRoot, "tests", "fixtures", "claude-bridge-stock-cc-child.ts"), "utf8");

/** A stand-in bridge at one version holding the stock cc-child.ts. */
const seedBridge = (dir: string, version: string, ccChild: string): void => {
	mkdirSync(join(dir, "src"), { recursive: true });
	writeFileSync(join(dir, "package.json"), `{"name": "pi-claude-bridge", "version": "${version}"}\n`);
	writeFileSync(join(dir, "src", "cc-child.ts"), ccChild);
};

void test("install pins the one bridge the patch is for, 0.13.2", () => {
	assert.equal(pinnedValue("bridge"), "pi-claude-bridge@0.13.2");
});

void test("on the stand-in Mac, install patches a stock 0.13.2 bridge in the Runs' pi folder", () => {
	const mac = makeMac();
	seedBridge(runBridgeDir(mac.home), "0.13.2", stockCcChild());

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const patched = readFileSync(join(runBridgeDir(mac.home), "src", "cc-child.ts"), "utf8");
		assert.match(patched, /function findSdkPackageJson/, "the patch adds the walker");
		assert.match(
			patched,
			/fileURLToPath\(import\.meta\.url\)/,
			"the walker starts from its own folder",
		);
		assert.match(
			patched,
			/node_modules.*@anthropic-ai\/claude-agent-sdk.*package\.json/,
			"the walker looks for the SDK's package.json up the tree",
		);
		assert.doesNotMatch(
			patched,
			/createRequire\(import\.meta\.url\)\.resolve\(SDK_PACKAGE\)/,
			"the failing bare-name resolve is gone",
		);
		assert.match(
			patched,
			/createRequire\(findSdkPackageJson\(\)\)/,
			"the SDK is required through the walked package.json",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the patched cc-child.ts finds the SDK by walking up from its own folder", () => {
	const mac = makeMac();
	seedBridge(runBridgeDir(mac.home), "0.13.2", stockCcChild());

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const patched = readFileSync(join(runBridgeDir(mac.home), "src", "cc-child.ts"), "utf8");
		const found = patched.match(/function findSdkPackageJson\(\): string \{[\s\S]*?\n\}/);
		assert.ok(found, "the patched file holds the walker");
		const sandbox = mkdtempSync(join(tmpdir(), "factory-bridge-walk-"));
		try {
			const sdkPkg = join(sandbox, "node_modules", "@anthropic-ai", "claude-agent-sdk", "package.json");
			mkdirSync(dirname(sdkPkg), { recursive: true });
			writeFileSync(sdkPkg, '{"name": "@anthropic-ai/claude-agent-sdk"}\n');
			const deep = join(sandbox, "a", "b");
			mkdirSync(deep, { recursive: true });
			const direct = join(deep, "direct.mjs");
			const walkerJs = found[0].replace("function findSdkPackageJson(): string {", "function findSdkPackageJson() {");
			writeFileSync(
				direct,
				`import { existsSync } from "node:fs";\nimport { dirname, join } from "node:path";\nimport { fileURLToPath } from "node:url";\n${walkerJs}\nconsole.log(findSdkPackageJson());\n`,
			);
			const output = execFileSync("node", [direct], { encoding: "utf8" }).trim();
			assert.equal(output, join(realpathSync(sandbox), "node_modules", "@anthropic-ai", "claude-agent-sdk", "package.json"), "walking up from the file finds the SDK's package.json");
		} finally {
			rmSync(sandbox, { recursive: true, force: true });
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second install leaves the patched file byte for byte unchanged", () => {
	const mac = makeMac();
	seedBridge(runBridgeDir(mac.home), "0.13.2", stockCcChild());

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		const afterFirst = readFileSync(join(runBridgeDir(mac.home), "src", "cc-child.ts"), "utf8");
		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		const afterSecond = readFileSync(join(runBridgeDir(mac.home), "src", "cc-child.ts"), "utf8");
		assert.equal(afterSecond, afterFirst, "a second install changes nothing");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Managers' pi folder's bridge is left unpatched", () => {
	const mac = makeMac();
	const stock = stockCcChild();
	seedBridge(runBridgeDir(mac.home), "0.13.2", stock);
	seedBridge(managerBridgeDir(mac.home), "0.13.2", stock);

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(
			readFileSync(join(managerBridgeDir(mac.home), "src", "cc-child.ts"), "utf8"),
			stock,
			"the Managers' bridge keeps its stock file",
		);
		assert.match(
			readFileSync(join(runBridgeDir(mac.home), "src", "cc-child.ts"), "utf8"),
			/function findSdkPackageJson/,
			"the Runs' bridge is still patched",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with another installed bridge version, install changes nothing and names the version the patch is for", () => {
	const mac = makeMac();
	const stock = stockCcChild();
	seedBridge(runBridgeDir(mac.home), "0.14.0", stock);

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(
			readFileSync(join(runBridgeDir(mac.home), "src", "cc-child.ts"), "utf8"),
			stock,
			"any other version keeps its stock file",
		);
		const output = `${result.stdout}\n${result.stderr}`;
		const lines = output.split("\n").filter((line) => line.includes("elidickinson/pi-claude-bridge#308"));
		assert.equal(lines.length, 1, `install prints one line naming the upstream issue, got: ${output}`);
		assert.match(lines[0], /0\.13\.2/, "that line names the version the patch is for");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the map names the patch file", () => {
	const map = readFileSync(join(repoRoot, "map", "paths.txt"), "utf8");
	assert.match(map, /claude-bridge-0\.13\.2\.patch/, "the map lists the patch");
});

void test("an already patched bridge is left alone with no extra line", () => {
	const mac = makeMac();
	seedBridge(runBridgeDir(mac.home), "0.13.2", stockCcChild());

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		const patched = readFileSync(join(runBridgeDir(mac.home), "src", "cc-child.ts"), "utf8");
		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(readFileSync(join(runBridgeDir(mac.home), "src", "cc-child.ts"), "utf8"), patched);
		const output = `${second.stdout}\n${second.stderr}`;
		assert.ok(
			!output.includes("elidickinson/pi-claude-bridge#308"),
			"an already patched 0.13.2 bridge prints no version line",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the patch file holds the shipped fix", () => {
	const patch = readFileSync(join(repoRoot, "pi-agent", "claude-bridge-0.13.2.patch"), "utf8");
	assert.match(patch, /function findSdkPackageJson/, "the patch adds the walker");
	assert.match(patch, /createRequire\(findSdkPackageJson\(\)\)/, "the patch uses the walker");
	assert.ok(!patch.includes("Scratch test"), "the patch comment says why it exists, not its history");
	assert.ok(existsSync(join(repoRoot, "tests", "fixtures", "claude-bridge-stock-cc-child.ts")));
});
