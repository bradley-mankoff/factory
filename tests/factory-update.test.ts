/**
 * factory update brings a Mac to the newest release, and refuses while a Run is in
 * flight (fac-y6zb.4). The seam is the command, run against a local release source in
 * place of GitHub: a temporary Mac installed from an unpacked copy at one version, a
 * folder of versioned release trees as the source, and a stand-in archon on PATH that
 * answers `workflow runs --all` from a fixture the test owns. A test reads back what the
 * command prints, its exit status and the files it leaves, and the network is never
 * reached. Prior art: tests/install-noclone.test.ts for the unpacked install, and
 * tests/pm-update.test.ts for the Runs-in-flight check.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, projectRepo, repoRoot, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The Factory root on the stand-in Mac, where install keeps its copies. */
const factoryRoot = (mac: Mac): string => join(mac.home, ".local", "share", "factory");

/** The unpacked release tree install keeps inside the Factory root. */
const releaseDir = (mac: Mac): string => join(factoryRoot(mac), "release");

/** The installed factory command. */
const factoryCommand = (mac: Mac): string => join(factoryRoot(mac), "bin", "factory");

/** The bytes of the version record install left. */
const versionRecord = (mac: Mac): string => readFileSync(join(factoryRoot(mac), "version.json"), "utf8");

/**
 * A copy of the Factory's tree with no .git folder, as a release archive unpacks: the
 * working tree's files, minus the git folder, the Beads database, the live project
 * environment and the build tooling a release never ships.
 */
const unpackedCopy = (): string => {
	const copy = join(tmpdir(), `factory-release-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`);
	mkdirSync(copy, { recursive: true });
	execFileSync("rsync", ["-a", "--exclude", ".git", "--exclude", ".beads", "--exclude", ".archon", "--exclude", "node_modules", `${repoRoot}/`, copy]);

	return copy;
};

/** Installs from an unpacked copy with the release's version and source, then deletes it. */
const installRelease = (mac: Mac, version: string, source: string): void => {
	const copy = unpackedCopy();

	try {
		const result = spawnSync(join(copy, "scripts", "install.sh"), [], {
			cwd: mac.home,
			encoding: "utf8",
			env: { ...mac.env, FACTORY_VERSION: version, FACTORY_SOURCE: source },
		});
		assert.equal(result.status, 0, result.stderr || result.stdout);
	} finally {
		rmSync(copy, { recursive: true, force: true });
	}
};

/** A folder of local releases, holding one unpacked tree per version, named for it. */
const releasesRoot = (): string => mkdtempSync(join(tmpdir(), "factory-releases-"));

/** Adds a version to the local source as a full unpacked tree carrying one marker file. */
const releaseTree = (releases: string, version: string, marker: string): void => {
	const copy = unpackedCopy();
	writeFileSync(join(copy, "RELEASE_MARKER"), marker);
	execFileSync("mv", [copy, join(releases, version)]);
};

/** Adds a version to the local source as an empty folder, for a test that never installs it. */
const emptyRelease = (releases: string, version: string): void => {
	mkdirSync(join(releases, version), { recursive: true });
};

/**
 * Runs the installed `factory update` with a stand-in archon first on PATH: the
 * stand-in answers `workflow runs --all` from the Runs fixture the test owns, so the
 * command sees the Runs in flight the test names. The stand-in and its fixture live
 * beside the temporary HOME, so the Mac's own files stay as install left them.
 */
const runUpdate = (mac: Mac, runsJson: string, cwd?: string) => {
	const root = dirname(mac.home);
	const dir = join(root, "update-bin");
	const fixture = join(root, "update-runs.json");
	mkdirSync(dir, { recursive: true });
	writeFileSync(fixture, runsJson);
	stub(
		join(dir, "archon"),
		`if [ "$1" = workflow ] && [ "$2" = runs ]; then cat "$FACTORY_UPDATE_RUNS"; else printf '{}\\n'; fi\nexit 0`,
	);

	return spawnSync(factoryCommand(mac), ["update"], {
		cwd: cwd ?? mac.home,
		encoding: "utf8",
		env: { ...mac.env, PATH: `${dir}:${mac.env.PATH}`, FACTORY_UPDATE_RUNS: fixture },
	});
};

/** Removes the temporary Mac and the local release source beside it. */
const cleanUp = (mac: Mac, releases?: string): void => {
	rmSync(dirname(mac.home), { recursive: true, force: true });

	if (releases) {rmSync(releases, { recursive: true, force: true });}
};

void test("against a local source holding a newer release, factory update installs it and the version changes", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		releaseTree(releases, "1.1", "release 1.1\n");
		writeFileSync(join(releaseDir(mac), "STALE"), "stale\n");

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const printed = spawnSync(factoryCommand(mac), ["version"], { cwd: mac.home, encoding: "utf8", env: mac.env });
		assert.equal(printed.status, 0, printed.stderr || printed.stdout);
		assert.match(printed.stdout, /version: 1\.1/, "the version command prints the newer release");
		assert.deepEqual(JSON.parse(versionRecord(mac)), { version: "1.1", source: releases });
		assert.equal(readFileSync(join(releaseDir(mac), "RELEASE_MARKER"), "utf8"), "release 1.1\n", "the release folder carries the newer tree");
		assert.equal(existsSync(join(releaseDir(mac), "STALE")), false, "the release folder is replaced whole, so a stale file is gone");
		assert.match(result.stdout, /pick the change up at their next start/, "running Managers are told a restart picks the change up");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("an update leaves the Profile, the Chains file, the person's Workflow groups and the registered projects unchanged", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		const repo = projectRepo(mac);
		installRelease(mac, "1.0", releases);
		releaseTree(releases, "1.1", "release 1.1\n");

		// The person's own choices on top of what install left.
		const profile = join(mac.home, ".config", "factory", "profile");
		writeFileSync(profile, `${readFileSync(profile, "utf8")}\n# the person's own choice\nPHONE=heeler\n`);
		const chains = join(mac.home, ".config", "factory", "chains.json");
		const library = join(mac.home, ".local", "share", "factory", "archon", "workflows");
		const mine = join(library, "other", "mine", "mine.yaml");
		const projects = join(mac.home, ".config", "factory", "projects");
		const projectEnv = join(repo, ".archon", ".env");
		const before = new Map([
			["profile", readFileSync(profile, "utf8")],
			["chains", readFileSync(chains, "utf8")],
			["mine", readFileSync(mine, "utf8")],
			["projects", readFileSync(projects, "utf8")],
			["projectEnv", readFileSync(projectEnv, "utf8")],
		]);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const [name, bytes] of before) {
			const after =
				name === "profile"
					? readFileSync(profile, "utf8")
					: name === "chains"
						? readFileSync(chains, "utf8")
						: name === "mine"
							? readFileSync(mine, "utf8")
							: name === "projects"
								? readFileSync(projects, "utf8")
								: readFileSync(projectEnv, "utf8");
			assert.equal(after, bytes, `${name} is byte for byte unchanged`);
		}
	} finally {
		cleanUp(mac, releases);
	}
});

void test("with a Run running, factory update refuses, names the Run, and changes nothing", () => {
	const mac = makeMac({});

	try {
		projectRepo(mac);
		const releases = releasesRoot();
		installRelease(mac, "1.0", releases);
		const before = versionRecord(mac);
		const glossary = join(releaseDir(mac), "GLOSSARY.md");
		const glossaryBefore = readFileSync(glossary, "utf8");

		const result = runUpdate(mac, JSON.stringify({ runs: [{ id: "abc123", status: "running" }] }));
		assert.notEqual(result.status, 0, "a Run in flight refuses");
		assert.match(`${result.stdout}${result.stderr}`, /abc123/, "the refusal names the Run it waits for");
		assert.equal(versionRecord(mac), before, "the version record is unchanged");
		assert.equal(readFileSync(glossary, "utf8"), glossaryBefore, "the release folder is unchanged");
		rmSync(releases, { recursive: true, force: true });
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with a Run paused, factory update refuses, names the Run, and changes nothing", () => {
	const mac = makeMac({});

	try {
		projectRepo(mac);
		const releases = releasesRoot();
		installRelease(mac, "1.0", releases);
		const before = versionRecord(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [{ id: "def456", status: "paused" }] }));
		assert.notEqual(result.status, 0, "a paused Run refuses");
		assert.match(`${result.stdout}${result.stderr}`, /def456/, "the refusal names the Run it waits for");
		assert.equal(versionRecord(mac), before, "the version record is unchanged");
		rmSync(releases, { recursive: true, force: true });
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with the newest release already installed, factory update says so and changes nothing", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.1", releases);
		emptyRelease(releases, "1.1");
		const before = versionRecord(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /already at the newest release/, "it says the newest is already installed");
		assert.equal(versionRecord(mac), before, "it changes nothing");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("on a Mac installed from a clone, factory update says so and changes nothing", () => {
	const mac = makeMac({});

	try {
		projectRepo(mac);
		const installed = mac.install();
		assert.equal(installed.status, 0, installed.stderr || installed.stdout);
		const before = versionRecord(mac);
		assert.match(before, /clone at commit/, "the test Mac installs from a clone");

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(`${result.stdout}${result.stderr}`, /clone/, "it says the Mac installs from a clone");
		assert.equal(versionRecord(mac), before, "it changes nothing");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
