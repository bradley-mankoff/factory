/**
 * A terminal whose PATH lacks Homebrew's bin folder (fac-y6zb.11): Homebrew's installer
 * leaves adding its folder to PATH as a hand step, and many skip it. install.sh and
 * scripts/setup call npm, bd, gh and herdr by bare name, so a second install from such a
 * terminal dies with "command not found". The seam is the command on the stand-in Mac: the
 * test runs install.sh and scripts/setup with a PATH that holds no Homebrew tool, Homebrew
 * present only at one prefix with node and npm there, and reads back the exit status, what
 * was printed and what the Mac keeps. Nothing here reads the scripts' insides. It misses a
 * real Mac's prefixes, which the blank test Mac covers live.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, projectRepo, repoRoot, squashProfile } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The Factory root on the stand-in Mac, which the install fills. */
const factoryRoot = (mac: Mac): string => join(mac.home, ".local", "share", "factory");

/** Run the test's body on its own temporary Mac, then remove the Mac. */
const onMac = (body: (mac: Mac) => void, options: Parameters<typeof makeMac>[0] = {}): void => {
	const mac = makeMac(options);

	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/**
 * A Mac whose terminal PATH holds no Homebrew tool, with Homebrew present only at one
 * prefix: the tools the fixture's brew installs (node with npm, bd, gh, herdr) are seeded
 * through the fixture's brew, then moved beside a copy of its brew into a prefix folder
 * off PATH. brew itself is moved too, so the shell starts with no brew, npm, bd, gh or
 * herdr. FACTORY_BREW_CANDIDATES names that one prefix brew the way the one-command
 * installer lets a test name its prefixes, so the run never touches this Mac's Homebrew.
 */
const prefixOnlyMac = (mac: Mac): { prefixBin: string; env: NodeJS.ProcessEnv } => {
	for (const formula of ["node", "beads", "gh", "herdr"]) {
		const seeded = spawnSync("brew", ["install", formula], { cwd: mac.home, encoding: "utf8", env: mac.env });
		assert.equal(seeded.status, 0, `the fixture's brew installs ${formula}: ${seeded.stderr || seeded.stdout}`);
	}

	const prefixBin = join(dirname(mac.home), "brew-prefix", "bin");
	mkdirSync(prefixBin, { recursive: true });
	const stubBin = mac.env.PATH.split(":")[0];
	renameSync(join(stubBin, "brew"), join(prefixBin, "brew"));
	for (const name of readdirSync(join(mac.home, ".homebrew", "bin"))) {
		renameSync(join(mac.home, ".homebrew", "bin", name), join(prefixBin, name));
	}
	rmSync(join(mac.home, ".homebrew", "bin"), { recursive: true, force: true });

	const missing = spawnSync("sh", ["-c", "command -v brew || command -v npm || command -v bd || command -v gh || command -v herdr"], {
		cwd: mac.home,
		encoding: "utf8",
		env: mac.env,
	});
	assert.equal(missing.stdout.trim(), "", "the terminal starts with no Homebrew tool on PATH");

	return { prefixBin, env: { ...mac.env, FACTORY_BREW_CANDIDATES: join(prefixBin, "brew") } };
};

void test("install.sh with Homebrew only at its prefix completes through Homebrew's own environment", () => {
	onMac(
		(mac) => {
			const { prefixBin, env } = prefixOnlyMac(mac);
			projectRepo(mac);

			const result = spawnSync(join(repoRoot, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env });
			const output = `${result.stdout}${result.stderr}`;
			assert.equal(result.status, 0, `install completes: ${output}`);
			assert.equal(output.includes("command not found"), false, "no step dies with command not found");
			assert.ok(existsSync(join(factoryRoot(mac), "bin", "factory")), "the Factory's commands are installed");
			assert.ok(existsSync(join(factoryRoot(mac), "version.json")), "the install records its version");
			assert.notEqual(logOf(mac.logs.npm).trim(), "", "npm ran, so it was found through the prefix");

			const herdrJob = readFileSync(join(mac.home, "Library", "LaunchAgents", "factory.herdr.plist"), "utf8");
			assert.ok(herdrJob.includes(join(prefixBin, "herdr")), "the login job runs the herdr the prefix holds");
			assert.equal(output.includes("bd is not installed"), false, "bd was found, so the project keeps its root Bead path");
		},
		{ profile: squashProfile, blank: true },
	);
});

void test("scripts/setup gh with Homebrew only at its prefix finds gh through its shell lines", () => {
	onMac((mac) => {
		const seeded = spawnSync("brew", ["install", "gh"], { cwd: mac.home, encoding: "utf8", env: mac.env });
		assert.equal(seeded.status, 0, `the fixture's brew installs gh: ${seeded.stderr || seeded.stdout}`);

		const prefixBin = join(dirname(mac.home), "brew-prefix", "bin");
		mkdirSync(prefixBin, { recursive: true });
		const stubBin = mac.env.PATH.split(":")[0];
		renameSync(join(stubBin, "brew"), join(prefixBin, "brew"));
		renameSync(join(mac.home, ".homebrew", "bin", "gh"), join(prefixBin, "gh"));
		const env: NodeJS.ProcessEnv = { ...mac.env, FACTORY_BREW_CANDIDATES: join(prefixBin, "brew") };

		const result = spawnSync(join(repoRoot, "scripts", "setup"), ["gh", "--yes"], { cwd: mac.home, encoding: "utf8", env });
		const output = `${result.stdout}${result.stderr}`;
		assert.equal(result.status, 0, `setup finds gh: ${output}`);
		assert.match(output, /gh is already here/, "the step leaves the prefix gh as it is");
		const installs = logOf(mac.logs.brew).trim().split("\n").filter((line) => line.startsWith("install "));
		assert.deepEqual(installs, ["install gh"], "Homebrew installed nothing more");
	}, { bare: true });
});

void test("install.sh with no Homebrew anywhere says in one sentence that Homebrew is missing and how to get it", () => {
	onMac((mac) => {
		const env: NodeJS.ProcessEnv = { ...mac.env, FACTORY_BREW_CANDIDATES: join(dirname(mac.home), "no-brew-here") };

		const result = spawnSync(join(repoRoot, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env });
		const output = `${result.stdout}${result.stderr}`;
		assert.notEqual(result.status, 0, "install stops with no Homebrew");
		assert.equal(output.includes("command not found"), false, "the person is not sent to a missing command");
		assert.match(output, /Homebrew/, "the person is told Homebrew is missing");
		assert.ok(output.includes("https://brew.sh"), "the one sentence carries Homebrew's install address");
		assert.equal(existsSync(join(factoryRoot(mac), "version.json")), false, "no version is recorded");
	}, { blank: true, noBrew: true });
});

void test("scripts/setup with no Homebrew anywhere says in one sentence that Homebrew is missing and how to get it", () => {
	onMac((mac) => {
		const env: NodeJS.ProcessEnv = { ...mac.env, FACTORY_BREW_CANDIDATES: join(dirname(mac.home), "no-brew-here") };

		const result = spawnSync(join(repoRoot, "scripts", "setup"), ["beads", "--yes"], { cwd: mac.home, encoding: "utf8", env });
		const output = `${result.stdout}${result.stderr}`;
		assert.notEqual(result.status, 0, "setup stops with no Homebrew");
		assert.equal(output.includes("command not found"), false, "the person is not sent to a missing command");
		assert.match(output, /Homebrew/, "the person is told Homebrew is missing");
		assert.ok(output.includes("https://brew.sh"), "the one sentence carries Homebrew's install address");
	}, { blank: true, noBrew: true });
});
