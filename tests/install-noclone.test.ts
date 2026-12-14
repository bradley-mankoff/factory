/**
 * Installing from an unpacked release with no clone kept (fac-y6zb.1): install runs whole
 * from a copy of the Factory's tree with no .git folder, as a release archive unpacks, and
 * after that copy is deleted, setting up a project (factory new) and every step of the
 * guided setup still run from the Factory's own installed folder. Install records which
 * version it installed and where from, and `factory version` prints that record: the
 * release's version and its source after a release install, or the clone's commit after an
 * install from a checkout. The seam is the installed Factory on a temporary Mac: the test
 * installs from the copy, deletes it, and reads back what the installed commands do. The
 * network is never reached.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, profileValue, projectRepo, repoRoot, squashProfile, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

/** The release install.sh records when the installer passes a version and a source. */
const releaseVersion = "9.9.9-test";
const releaseSource = "https://example.com/factory/releases/tag/v9.9.9-test";

/** The commit identity the Profile names, as setup github writes it: GitHub's private address. */
const identity = "GIT_NAME='Test Newcomer'\nGIT_EMAIL=4242+test-newcomer@users.noreply.github.com\n";

/** The Factory root on the stand-in Mac, where install keeps its copies. */
const factoryRoot = (mac: Mac): string => join(mac.home, ".local", "share", "factory");

/** The unpacked release tree install keeps inside the Factory root. */
const releaseDir = (mac: Mac): string => join(factoryRoot(mac), "release");

/** The installed factory command. */
const factoryCommand = (mac: Mac): string => join(factoryRoot(mac), "bin", "factory");

/** The installed setup step, run the way a Mac with no clone runs it. */
const installedSetup = (mac: Mac, ...args: Array<string>) =>
	spawnSync(join(releaseDir(mac), "scripts", "setup"), args, { cwd: mac.home, encoding: "utf8", env: mac.env });

/** One installed setup step with the person's yes, which must succeed. */
const setupWithYes = (mac: Mac, step: string, ...rest: Array<string>): string => {
	const result = installedSetup(mac, step, "--yes", ...rest);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout;
};

/**
 * A copy of the Factory's tree with no .git folder, as a release archive unpacks: the
 * working tree's files, including uncommitted changes, minus the git folder, the Beads
 * database, the live secrets and the build tooling a release never ships.
 */
const unpackedCopy = (): string => {
	const copy = scratchDir("factory-release-");
	mkdirSync(copy, { recursive: true });
	execFileSync("rsync", ["-a", "--exclude", ".git", "--exclude", ".beads", "--exclude", ".archon", "--exclude", "node_modules", `${repoRoot}/`, copy]);

	return copy;
};

/**
 * Installs from an unpacked copy with the release's version and source, then deletes it.
 * Returns what install printed, so a test reads its lines.
 */
const installFromUnpacked = (
	mac: Mac,
	extraEnv: NodeJS.ProcessEnv = {},
): { status: number | null; stdout: string; stderr: string } => {
	const copy = unpackedCopy();

	try {
		const result = spawnSync(join(copy, "scripts", "install.sh"), [], {
			cwd: mac.home,
			encoding: "utf8",
			env: { ...mac.env, FACTORY_VERSION: releaseVersion, FACTORY_SOURCE: releaseSource, ...extraEnv },
		});
		assert.equal(result.status, 0, result.stderr || result.stdout);

		return result;
	} finally {
		rmSync(copy, { recursive: true, force: true });
	}
};

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** herdr, as far as `factory new` can tell: it logs each call, answers a workspace create with a pane, and on `pane run` touches
 * HERDR_STATUS_FILE, as a started Manager's session taking its Notices would. */
const herdrStub = (mac: Mac): { dir: string; log: string } => {
	const dir = join(mac.home, "herdr-stub");
	const log = join(mac.home, "herdr.log");
	stub(
		join(dir, "herdr"),
		`printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
	"workspace create")
		printf '{"result":{"root_pane":{"pane_id":"w1-1"}}}\\n'
		;;
	"pane run")
		if [ -n "$HERDR_STATUS_FILE" ]; then mkdir -p "$(dirname "$HERDR_STATUS_FILE")"; touch "$HERDR_STATUS_FILE"; fi
		;;
esac
exit 0`,
	);

	return { dir, log };
};

/** Run the installed `factory new` with the herdr stand-in first on PATH. */
const factoryNew = (mac: Mac, ...args: Array<string>) => {
	const herdr = herdrStub(mac);

	return spawnSync(factoryCommand(mac), ["new", ...args], {
		cwd: mac.home,
		encoding: "utf8",
		env: {
			...mac.env,
			PATH: `${herdr.dir}:${mac.env.PATH}`,
			HERDR_LOG: herdr.log,
			HERDR_STATUS_FILE: join(factoryRoot(mac), "notices", `pm-${args[0]}.status`),
		},
	});
};

void test("install from an unpacked copy with no .git lays the release tree in the Factory's own folder", () => {
	onMac(makeMac({}), (mac) => {
		installFromUnpacked(mac);

		for (const path of [
			"scripts/install.sh",
			"scripts/setup",
			"scripts/install-workflows",
			"config/profile",
			"GLOSSARY.md",
			"workflows/factory/factory-build/factory-build.yaml",
			"bin/factory",
		]) {
			assert.ok(existsSync(join(releaseDir(mac), path)), `the installed release tree holds ${path}`);
		}

		assert.equal(existsSync(join(releaseDir(mac), ".git")), false, "the installed tree keeps no git folder");
	});
});

void test("an install from an unpacked release prints no line of the maintainer's map and builds no map", () => {
	onMac(makeMac({}), (mac) => {
		const result = installFromUnpacked(mac);

		const printed = `${result.stdout}\n${result.stderr}`;
		assert.equal(
			printed.split("\n").filter((line) => line.startsWith("missing: ")).length,
			0,
			"no line names one of the maintainer's listed paths as missing",
		);
		assert.equal(printed.includes("no core view"), false, "no line says the core view is missing");
		assert.equal(existsSync(join(factoryRoot(mac), "map.html")), false, "the release install builds no map");
	});
});

/** A guard that checks an embedded core view carries a positive count, before the test reads it. */
function hasPositiveCoreTotal(value: unknown): value is { total: number } {
	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		"total" in value &&
		typeof value.total === "number" &&
		value.total > 0
	);
}

void test("an install from a clone renders the map with its core view and prints no 'no core view' line", () => {
	onMac(makeMac({}), (mac) => {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const printed = `${result.stdout}\n${result.stderr}`;
		assert.equal(printed.includes("no core view"), false, "the clone install prints no 'no core view' line");

		const page = join(factoryRoot(mac), "map.html");
		assert.ok(existsSync(page), "the clone install builds the Factory map");
		const match = /<script type="application\/json" id="core-data">([\s\S]*?)<\/script>/.exec(readFileSync(page, "utf8"));
		assert.ok(match, "the map page carries a core view");
		const core: unknown = JSON.parse(match[1]);
		assert.ok(hasPositiveCoreTotal(core), "the core view counts the clone's core files, not null");
	});
});

void test("the release install records the release's version and where it was installed from", () => {
	onMac(makeMac({}), (mac) => {
		installFromUnpacked(mac);

		const record: unknown = JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8"));
		assert.deepEqual(record, { version: releaseVersion, source: releaseSource });
	});
});

void test("factory version prints the release's version and where it was installed from", () => {
	onMac(makeMac({}), (mac) => {
		installFromUnpacked(mac);

		const result = spawnSync(factoryCommand(mac), ["version"], { cwd: mac.home, encoding: "utf8", env: mac.env });
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(result.stdout.includes(releaseVersion), "the version command prints the release's version");
		assert.ok(result.stdout.includes(releaseSource), "the version command prints where it was installed from");
	});
});

void test("a release install inside a home folder kept in git still records the release, never the home repo's commit", () => {
	onMac(makeMac({}), (mac) => {
		// A person who keeps their settings in git: the home folder itself is a repo, so a
		// clone check that searches parent folders would find it from the installed tree.
		execFileSync("git", ["init", "-q", mac.home]);
		const gitIdentity = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
		execFileSync("git", ["-C", mac.home, ...gitIdentity, "add", "-A"]);
		execFileSync("git", ["-C", mac.home, ...gitIdentity, "commit", "-qm", "home"]);
		const homeCommit = execFileSync("git", ["-C", mac.home, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

		installFromUnpacked(mac);

		assert.deepEqual(
			JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
			{ version: releaseVersion, source: releaseSource },
			"the install records the release's version, not the home repo's commit",
		);

		const reinstalled = installedSetup(mac, "factory", "--yes");
		assert.equal(reinstalled.status, 0, reinstalled.stderr || reinstalled.stdout);
		assert.deepEqual(
			JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
			{ version: releaseVersion, source: releaseSource },
			"reinstalling from the installed tree inside a git home keeps the release's version",
		);

		const printed = spawnSync(factoryCommand(mac), ["version"], { cwd: mac.home, encoding: "utf8", env: mac.env });
		assert.equal(printed.status, 0, printed.stderr || printed.stdout);
		assert.equal(printed.stdout.includes(homeCommit), false, "the version command never names the home repo's commit");
	});
});

void test("factory version with a version file that holds no record names the install again, never a traceback", () => {
	onMac(makeMac({}), (mac) => {
		installFromUnpacked(mac);
		writeFileSync(join(factoryRoot(mac), "version.json"), "[]\n");

		const result = spawnSync(factoryCommand(mac), ["version"], { cwd: mac.home, encoding: "utf8", env: mac.env });
		assert.notEqual(result.status, 0, "the command stops with no usable record");
		assert.ok(result.stderr.includes("no version is recorded"), `the person is told to install again: ${result.stderr}`);
		assert.equal(result.stderr.includes("Traceback"), false, "the person sees no traceback");
	});
});

void test("factory version after an install from a clone says it came from a clone and names the commit", () => {
	onMac(makeMac({}), (mac) => {
		const env = { ...mac.env };
		delete env.FACTORY_VERSION;
		delete env.FACTORY_SOURCE;
		const result = spawnSync(join(repoRoot, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env });
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
		const printed = spawnSync(factoryCommand(mac), ["version"], {
			cwd: mac.home,
			encoding: "utf8",
			env: mac.env,
		});
		assert.equal(printed.status, 0, printed.stderr || printed.stdout);
		assert.match(printed.stdout, /clone/, "the version command says the Mac installs from a clone");
		assert.ok(printed.stdout.includes(commit), "the version command names the clone's commit");
	});
});

void test("factory new still sets up a project after the unpacked copy is gone", () => {
	onMac(makeMac({ profile: squashProfile, profileExtra: identity, ghSignedIn: true }), (mac) => {
		installFromUnpacked(mac);

		const name = "demo-project";
		const result = factoryNew(mac, name);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const folder = join(mac.home, "Projects", name);
		assert.equal(
			execFileSync("git", ["-C", folder, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim(),
			"main",
			"the project's branch is main",
		);
		assert.ok(existsSync(join(folder, ".beads")), "the project has a Beads database");
		assert.match(
			readFileSync(join(folder, ".archon", ".env"), "utf8"),
			/^FACTORY_CHECK=/m,
			"the project's settings name a check command",
		);
		assert.ok(
			readFileSync(join(mac.home, ".config", "factory", "projects"), "utf8").split("\n").includes(folder),
			"the project's folder is on the list install sets up",
		);
	});
});

void test("the factory step reinstalls the Factory from its own folder after the copy is gone", () => {
	onMac(makeMac({}), (mac) => {
		installFromUnpacked(mac);

		const result = installedSetup(mac, "factory", "--yes");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(join(factoryRoot(mac), "bin", "factory")), "the Factory's commands are still installed");
		assert.ok(
			existsSync(join(releaseDir(mac), "workflows", "factory", "factory-build", "factory-build.yaml")),
			"the installed release tree still holds the core Workflows",
		);
		assert.deepEqual(
			JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
			{ version: releaseVersion, source: releaseSource },
			"reinstalling from the installed tree keeps the release's version",
		);
	});
});

void test("the github step connects from the installed copy after the unpacked one is gone", () => {
	onMac(makeMac({}), (mac) => {
		installFromUnpacked(mac);

		const printed = setupWithYes(mac, "github");
		assert.equal(
			profileValue(mac.home, mac.profile, "GIT_EMAIL"),
			"4242+test-newcomer@users.noreply.github.com",
			"commits carry GitHub's private address",
		);
		assert.ok(printed.includes("4242+test-newcomer@users.noreply.github.com"), "the person is told the address");
	});
});

void test("the models, projects, addons and phone steps run from the installed copy after the copy is gone", () => {
	onMac(makeMac({}), (mac) => {
		installFromUnpacked(mac);

		assert.match(setupWithYes(mac, "models"), /\/login/, "with no sign-in the person is sent to pi's own /login");
		setupWithYes(mac, "projects");
		assert.ok(existsSync(join(mac.home, "Projects")), "the projects step makes the suggested folder");
		assert.equal(profileValue(mac.home, mac.profile, "PROJECTS_DIR"), join(mac.home, "Projects"));
		setupWithYes(mac, "addons");
		assert.equal(profileValue(mac.home, mac.profile, "FACTORY_ADDONS"), "archon-bar archon-web bead-preview commands login-jobs");
		assert.match(setupWithYes(mac, "phone"), /No phone connection is set up/, "the phone stays off by default");
		assert.equal(profileValue(mac.home, mac.profile, "PHONE"), "none");
	});
});

void test("the core tool steps run from the installed copy after the unpacked one is gone", () => {
	onMac(makeMac({}), (mac) => {
		installFromUnpacked(mac);

		for (const step of ["archon", "beads", "gh", "herdr"]) {
			const result = installedSetup(mac, step, "--yes");
			assert.equal(result.status, 0, `${step} still runs from the installed copy: ${result.stderr || result.stdout}`);
		}
	});
});

void test("a new project without a commit identity names the installed setup command, never the repo", () => {
	onMac(makeMac({ profile: squashProfile, ghSignedIn: true }), (mac) => {
		installFromUnpacked(mac);

		const result = factoryNew(mac, "demo-project");
		assert.notEqual(result.status, 0, "the command stops with no commit identity");
		assert.ok(
			result.stderr.includes("release/scripts/setup github --yes"),
			`the refusal names the installed setup command: ${result.stderr}`,
		);
		assert.equal(result.stderr.includes("In the Factory's repo"), false, "the refusal names no repo to run it in");
	});
});

void test("publishing with no GitHub connection names the installed setup command, never the repo", () => {
	onMac(makeMac({}), (mac) => {
		installFromUnpacked(mac);
		const repo = projectRepo(mac);

		const result = spawnSync(factoryCommand(mac), ["publish"], { cwd: repo, encoding: "utf8", env: mac.env });
		assert.notEqual(result.status, 0, "the command stops with GitHub unconnected");
		assert.ok(
			result.stderr.includes("release/scripts/setup github --yes"),
			`the refusal names the installed setup command: ${result.stderr}`,
		);
		assert.equal(result.stderr.includes("In the Factory's repo"), false, "the refusal names no repo to run it in");
	});
});

void test("a local project's welcome names the installed setup command for connecting later", () => {
	onMac(makeMac({ profile: squashProfile, profileExtra: identity }), (mac) => {
		installFromUnpacked(mac);

		const result = factoryNew(mac, "demo-project");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(
			result.stdout.includes("release/scripts/setup github --yes"),
			`the welcome names the installed setup command: ${result.stdout}`,
		);
		assert.ok(
			logOf(mac.logs.gh).includes("repo create") === false,
			"no repo is created while GitHub is unconnected",
		);
	});
});
