/**
 * The two version sets (fac-88m.1, fac-aan, fac-zz7.2): the build set is Archon with the pi
 * it bundles, which moves only when Archon does, and the Manager set is the Factory's own pi,
 * which moves ahead of the builds. One Claude bridge is installed in both Factory pi folders
 * and in the Managers' settings on a Mac that chose Claude; the shipped settings files name no
 * bridge, and install adds it when Claude is chosen. The top of scripts/install.sh is where
 * each set is written. The seam is the published files: the installer read for its pinned
 * values, which its map line calls the contract ("its top holds the two version sets"), the
 * shipped settings files that leave the bridge out, and the spec, the map and the pi folder's
 * README read the way a stranger reads them.
 * This catches a bump that reaches the installer but not the documents, or the documents but
 * not the installer; it misses whether this Mac really runs the sets, which the Run's
 * acceptance test proves by installing them.
 */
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

/** The spec's current version paragraph, which ends where the Claude Code decision starts. */
const versionSection = (): string => {
	const spec = read("2026-10-16-factory-stack.md");
	const start = spec.indexOf("### Versions it is built against");
	const end = spec.indexOf("No session runs in Claude Code");
	assert.ok(start >= 0 && end > start, "the spec keeps its Versions section before the Claude Code decision");

	return spec.slice(start, end);
};

void test("the build set pins Archon 0.19.0 and the pi it bundles, 1.9.0", () => {
	assert.equal(pinnedValue("archon_version"), "0.19.0");
	assert.equal(pinnedValue("build_pi_version"), "1.9.0");
});

void test("the Manager set pins the Factory's own pi at 1.11.0", () => {
	assert.equal(pinnedValue("manager_pi_version"), "1.11.0");
});

void test("one pi-claude-bridge fork, v0.13.4-factory.2, is pinned for both Factory pi folders", () => {
	assert.equal(pinnedValue("bridge"), "git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.2");
});

void test("the Run folder's shipped settings name no bridge, which install adds only on a Mac that chose Claude", () => {
	const settings = settingsOf("pi-agent/settings.json");
	assert.ok(!settings.packages.includes("git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.2"), `the Run folder ships no bridge: ${JSON.stringify(settings.packages)}`);
});

void test("the Managers' shipped agent settings name no bridge, which install adds only on a Mac that chose Claude", () => {
	const settings = settingsOf("project-manager/agent-settings.json");
	assert.ok(!settings.packages.includes("git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.2"), `the Managers ship no bridge: ${JSON.stringify(settings.packages)}`);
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

void test("the spec's version section names the build set and the Manager set", () => {
	const section = versionSection();
	assert.match(section, /^- Archon 0\.19\.0, its binary at/m);
	assert.match(section, /^- the Factory's own pi 1\.11\.0, the Manager set, in `~\/\.local\/share\/factory\/pi\/`/m);
	assert.match(section, /1\.9\.0 \(Archon's `bun\.lock` at tag v0\.19\.0\)/);
});

void test("the spec's version section names each pin the installer reads", () => {
	const section = versionSection();

	for (const name of ["archon_version", "build_pi_version", "manager_pi_version", "bridge"]) {
		assert.match(section, new RegExp(`\`${name}\``), `the spec names the ${name} pin`);
	}
});

void test("the map names the two version sets the install pins", () => {
	const map = read("map/paths.txt");
	assert.match(
		map,
		/its top holds the two version sets: the build set, Archon 0\.19\.0 with the pi it bundles, 1\.9\.0, and the Manager set, the Factory's own pi 1\.11\.0; both Factory pi folders take the Factory's pi-claude-bridge fork, git:github\.com\/bradley-mankoff\/pi-claude-bridge@v0\.13\.4-factory\.2/,
	);
	assert.match(map, /#308/, "the map names the upstream issue the fork waits on");
	assert.match(map, /Archon 0\.19\.0 runs Workflows on pi/);
	assert.match(map, /The Archon 0\.19\.0 binary/);
});

void test("the map names no Archon this Mac does not run", () => {
	assert.equal(
		read("map/paths.txt").includes("0.12.1"),
		false,
		"the map is this Mac's, so it names no earlier Archon as installed",
	);
});

void test("the pi folder's README places the package lookup in the Archon the install pins", () => {
	const readme = read("pi-agent/README.md");
	assert.match(readme, /Archon 0\.19\.0 loads this folder's packages/);
	assert.match(
		readme,
		/community\/pi\/session-setup\.ts`, LOOKUP-2/,
		"the source the README cites is where the pinned release does the lookup",
	);
});

void test("the pi folder's README names the build set and the Manager set", () => {
	const readme = read("pi-agent/README.md");
	assert.match(readme, /the build set, Archon 0\.19\.0 with its bundled pi 1\.9\.0/);
	assert.match(readme, /the Manager set, the Factory's own pi 1\.11\.0/);
});

void test("the pi folder's README names the one bridge both Factory pi folders install on a Mac that chose Claude", () => {
	assert.match(read("pi-agent/README.md"), /One Claude bridge is installed in both folders on a Mac that chose Claude: the Factory's fork, github\.com\/bradley-mankoff\/pi-claude-bridge at v0\.13\.4-factory\.2, which is upstream 0\.13\.4 plus five commits/);
});
