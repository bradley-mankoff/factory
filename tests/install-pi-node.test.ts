/**
 * The Factory's pi starts with the node install chose, never the first node on PATH
 * (fac-as77.55). The seam is the command on the stand-in Mac: the test puts a node that
 * cannot start first on PATH, runs install.sh, then starts commands/pi with that broken node
 * still first and reads back what the stand-in pi did. Nothing here reads the script's
 * insides.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, pinnedValue, projectRepo, repoRoot, squashProfile, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** Run the test's body on its own temporary Mac, then remove the Mac. */
const onMac = (body: (mac: Mac) => void): void => {
	const mac = makeMac({ profile: squashProfile });

	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** The launcher install writes on the stand-in Mac. */
const launcherFor = (mac: Mac): string => join(mac.home, ".local", "share", "factory", "commands", "pi");

/** A folder holding a `node` that dies the way Homebrew's did: a missing library. */
const brokenNodeFolder = (mac: Mac): string => {
	const folder = join(dirname(mac.home), "broken-node");
	stub(join(folder, "node"), "echo 'dyld: Library not loaded: libllhttp.9.4.dylib' >&2\nexit 134");

	return folder;
};

void test("install picks the working node and commands/pi runs through it with a broken node first on PATH", () => {
	onMac((mac) => {
		projectRepo(mac);
		const broken = brokenNodeFolder(mac);
		const env = { ...mac.env, PATH: `${broken}:${mac.env.PATH}` };

		const installed = spawnSync(join(repoRoot, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env });
		assert.equal(installed.status, 0, `install completes: ${installed.stdout}${installed.stderr}`);

		const ran = spawnSync(launcherFor(mac), ["--version"], { cwd: mac.home, encoding: "utf8", env });
		assert.equal(ran.status, 0, `pi starts although the broken node is first on PATH: ${ran.stderr}`);
		assert.equal(ran.stdout.trim(), pinnedValue("manager_pi_version"), "the Factory's pinned pi answered");
	});
});

void test("commands/pi runs through a chosen node in a folder holding a quote, a dollar and a backtick", () => {
	onMac((mac) => {
		projectRepo(mac);
		const broken = brokenNodeFolder(mac);
		// The working node stands in a folder whose name would break out of the double
		// quotes the launcher once used: a single quote, a dollar and a backtick. The
		// stand-in pi's own doubled lines are not exercised here; its interpreter is
		// this host's node by absolute path, so its env line never reaches choose_node.
		const working = join(dirname(mac.home), "work'ing $node `tick`");
		mkdirSync(working, { recursive: true });

		// A link to the test runner's own node, not a copy: a real node finds its
		// library beside where it stands, so only the link can carry the quoted
		// folder's name and still start.
		symlinkSync(process.execPath, join(working, "node"));

		// Install itself needs the rest of the Mac's PATH (dirname, mkdir and the like);
		// only its node candidates narrow to the broken folder and the quoted one.
		const env = { ...mac.env, PATH: `${broken}:${working}:${mac.env.PATH}`, FACTORY_NODE_FALLBACKS: "" };

		const installed = spawnSync(join(repoRoot, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env });
		assert.equal(installed.status, 0, `install completes: ${installed.stdout}${installed.stderr}`);

		const ran = spawnSync(launcherFor(mac), ["--version"], { cwd: mac.home, encoding: "utf8", env });
		assert.equal(ran.status, 0, `pi starts through the quoted path: ${ran.stderr}`);
		assert.equal(ran.stdout.trim(), pinnedValue("manager_pi_version"), "the Factory's pinned pi answered");
	});
});

void test("install fails with one plain sentence when no node starts", () => {
	onMac((mac) => {
		projectRepo(mac);
		const broken = brokenNodeFolder(mac);
		const noWorkingNode = mac.env.PATH.split(":").filter((dir) => spawnSync(join(dir, "node"), ["--version"]).status !== 0);
		const env = { ...mac.env, PATH: [broken, ...noWorkingNode].join(":"), FACTORY_NODE_FALLBACKS: "" };

		const installed = spawnSync(join(repoRoot, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env });
		assert.notEqual(installed.status, 0, "install stops");
		assert.match(installed.stderr, /no node on this Mac starts/);
		assert.equal(installed.stderr.trim().split("\n").length, 1, "install says it in one line");
	});
});
