/**
 * The Factory's pi starts with the node install chose, never the first node on PATH
 * (fac-as77.55). The seam is the command on the stand-in Mac: the test puts a node that
 * cannot start first on PATH, runs install.sh, then starts commands/pi with that broken node
 * still first and reads back what the stand-in pi did. One case reads the launcher install
 * wrote, because a working node also stands later on that PATH, so only the name install
 * gave the chosen node shows the empty segment was walked first. Nothing here reads the script's
 * insides.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { logOf, makeMac, pinnedValue, projectRepo, repoRoot, squashProfile, stub } from "./fixtures/install-mac.ts";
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
		// stand-in pi's own doubled lines are not exercised here; it starts with an env
		// node line, and only the chosen_node line in the launcher is what this case checks.
		const working = join(dirname(mac.home), "work'ing $node `tick`");
		mkdirSync(working, { recursive: true });

		// A link to the test runner's own node, not a copy: a real node finds its
		// library beside where it stands, so only the link can carry the quoted
		// folder's name and still start.
		symlinkSync(process.execPath, join(working, "node"));

		// Install itself needs the rest of the Mac's PATH (dirname, mkdir and the like);
		// only its node candidates narrow to the broken folder and the quoted one.
		const env = { ...mac.env, PATH: `${broken}:${working}:${mac.env.PATH}`, FACTORY_NODE_FALLBACKS: "" };

		const installed = spawnSync(join(repoRoot, "scripts", "install.sh"), ["--versions"], { cwd: mac.home, encoding: "utf8", env });
		assert.equal(installed.status, 0, `install completes: ${installed.stdout}${installed.stderr}`);

		const ran = spawnSync(launcherFor(mac), ["--version"], { cwd: mac.home, encoding: "utf8", env });
		assert.equal(ran.status, 0, `pi starts through the quoted path: ${ran.stderr}`);
		assert.equal(ran.stdout.trim(), pinnedValue("manager_pi_version"), "the Factory's pinned pi answered");
	});
});

void test("install runs a tool that starts with an env node line through the node it chose, with a broken node first on PATH", () => {
	onMac((mac) => {
		projectRepo(mac);
		const broken = brokenNodeFolder(mac);
		// The tool install must run to bring pi in is the stand-in npm already on this Mac.
		// Make it start the way npm itself does, with an env node line, and put the broken
		// node first on PATH: env then takes the broken node, so only the shim folder
		// install leads PATH with can run it. A link to the test runner's own node
		// stands where a working node stands, as in the quoted-path test above.
		// This Mac starts with the pinned pi already in place, so install would find it
		// and never call npm. Take that copy away, as a Mac with no pi yet stands, so
		// install must bring pi in through npm, the env-node tool above.
		rmSync(join(mac.home, ".local", "share", "factory", "pi", "node_modules", ".bin", "pi"), { force: true });
		const macBin = mac.env.PATH.split(":")[0];
		const npmPath = join(macBin, "npm");
		const npmBody = readFileSync(npmPath, "utf8").replace(/^#!.*\n/, "#!/usr/bin/env node\n");
		putProgram(npmPath, npmBody);
		const working = join(dirname(mac.home), "working-node");
		mkdirSync(working, { recursive: true });
		symlinkSync(process.execPath, join(working, "node"));
		const env = { ...mac.env, PATH: `${broken}:${working}:${mac.env.PATH}`, FACTORY_NODE_FALLBACKS: "" };

		const installed = spawnSync(join(repoRoot, "scripts", "install.sh"), ["--versions"], { cwd: mac.home, encoding: "utf8", env });
		assert.equal(installed.status, 0, `install completes through the shim: ${installed.stdout}${installed.stderr}`);
		assert.match(logOf(mac.logs.npm), /@earendil-works\/pi-coding-agent@/, "the env-node tool ran and installed the pinned pi");
	});
});

void test("install chooses the node the empty PATH segment names, in the folder it stands in", () => {
	onMac((mac) => {
		projectRepo(mac);
		// An empty PATH segment stands for the current directory, as it does in PATH
		// itself: a leading empty segment names a node in the folder install stands
		// in. The broken stub stands after it, so only the empty segment can give
		// install a node it can start. That node is a link to the test runner's own
		// node, as in the quoted-path test above, so install can go on to run the
		// stand-ins through the shim it leads PATH with, and the launcher it writes
		// names that node by the absolute path install made from where it stood.
		const broken = brokenNodeFolder(mac);
		const standing = join(dirname(mac.home), "standing-folder");
		mkdirSync(standing, { recursive: true });
		symlinkSync(process.execPath, join(standing, "node"));
		const env = { ...mac.env, PATH: `:${broken}:${mac.env.PATH}`, FACTORY_NODE_FALLBACKS: "" };

		const installed = spawnSync(join(repoRoot, "scripts", "install.sh"), ["--versions"], { cwd: standing, encoding: "utf8", env });
		assert.equal(installed.status, 0, `install completes: ${installed.stdout}${installed.stderr}`);
		assert.ok(readFileSync(launcherFor(mac), "utf8").includes(`'${join(realpathSync(standing), "node")}'`), "the launcher names the node in the folder install stood in");
	});
});

void test("install fails with one plain sentence when no node starts", () => {
	onMac((mac) => {
		projectRepo(mac);
		const broken = brokenNodeFolder(mac);
		// No folder on this PATH holds a working node, and no folder here is probed:
		// every folder is one this test made. The broken stub stands first. The
		// stand-in bin folder follows, so install's brew stand-in is still met and no
		// other stand-in there is a node. After it stands a folder this test made of
		// links to this Mac's own commands: one link for each command on the
		// runner's PATH, except node, npm and npx,
		// which are left out so no link can start a working node for install to find.
		// Install still finds the tools it runs before choosing a node (git, rsync,
		// python3 and the shell's own commands) through those links. Probing the
		// runner's nodes or naming the host's own folders would import the host Mac
		// into the stand-in world, and a host folder that did hold a node would let
		// this case pass for the wrong reason.
		const macBin = mac.env.PATH.split(":")[0];
		const systemBin = join(dirname(mac.home), "system-bin");
		mkdirSync(systemBin, { recursive: true });

		for (const folder of (process.env.PATH ?? "").split(":")) {
			if (!folder) {continue;}

			let names: Array<string>;

			try {
				names = readdirSync(folder);
			} catch {
				continue;
			}

			for (const name of names) {
				if (name === "node" || name === "npm" || name === "npx" || existsSync(join(systemBin, name))) {continue;}

				try {
					symlinkSync(join(folder, name), join(systemBin, name));
				} catch {
					// A folder that vanished or a name another folder already linked.
				}
			}
		}

		const env = { ...mac.env, PATH: [broken, macBin, systemBin].join(":"), FACTORY_NODE_FALLBACKS: "" };

		const installed = spawnSync(join(repoRoot, "scripts", "install.sh"), ["--versions"], { cwd: mac.home, encoding: "utf8", env });
		assert.notEqual(installed.status, 0, `install stops: ${installed.stdout}${installed.stderr}`);
		assert.match(installed.stderr, /no node on this Mac starts/);
		assert.equal(installed.stderr.trim().split("\n").length, 1, "install says it in one line");
	});
});
