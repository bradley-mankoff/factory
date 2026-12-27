/**
 * `factory update`: a Mac installed from one release brought to a newer one, at once when nothing
 * builds and in the upkeep turn (factory_core/upkeep.py) when something does, and its extensions
 * refreshed, at once in either case (factory_core/run_packages.py). A temporary Mac is installed
 * from an unpacked copy, a folder of release trees stands for GitHub, and a stand-in Archon answers
 * with the Runs a test names. A decoy pi first on PATH shows whether a refresh reached for the
 * person's own pi.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { makeMac, pinnedValue, projectRepo, stub, treeContents, unpackedCopy } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

/** The Factory root on the stand-in Mac, where install keeps its copies. */
const factoryRoot = (mac: Mac): string => join(mac.home, ".local", "share", "factory");

/** The unpacked release tree install keeps inside the Factory root. */
const releaseDir = (mac: Mac): string => join(factoryRoot(mac), "release");

/** The JSON values a settings file can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A guard that checks a parsed JSON object before the test reads its fields. */
function isRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a text value before the test reads it. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks a settings document before the test reads or rewrites its package list. */
function isPackageList(value: unknown): value is { packages: Array<string> } {
	return isRecord(value) && Array.isArray(value.packages) && value.packages.every(isString);
}

/** The installed factory command. */
const factoryCommand = (mac: Mac): string => join(factoryRoot(mac), "bin", "factory");

/** The bytes of the version record install left. */
const versionRecord = (mac: Mac): string => readFileSync(join(factoryRoot(mac), "version.json"), "utf8");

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
const releasesRoot = (): string => scratchDir("factory-releases-");

/** Adds a version to the local source as a full unpacked tree carrying one marker file. */
const releaseTree = (releases: string, version: string, marker: string): void => {
	const copy = unpackedCopy();
	writeFileSync(join(copy, "RELEASE_MARKER"), marker);
	execFileSync("mv", [copy, join(releases, version)]);
};

/** The command an update names when a Factory role has no model on this Mac. */
const setupModelsCommand = "~/.local/share/factory/release/scripts/setup models --yes";

/** Every role the Factory uses, written out as a literal, so a test does not agree with the code by construction. */
const allFactoryRoles = ["pm", "em", "eo", "gm", "work", "spec-review", "standards-review", "demo", "scout"];

/** Writes the stand-in Mac's Chains file — the file its Profile names — holding one model for every role but the ones given. */
const writeMacChains = (mac: Mac, missing: Array<string>): void => {
	const setRoles = allFactoryRoles.filter((role) => !missing.includes(role));
	const chains = Object.fromEntries(setRoles.map((role) => [role, [{ model: "reply-test/reply", thinking: "medium" }]]));

	const file = join(mac.home, ".config", "factory", "chains.json");
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify(chains, null, 2)}\n`);
};

/** The last non-empty line a command printed. */
const lastPrintedLine = (stdout: string): string => {
	const lines = stdout.split("\n").filter(Boolean);

	return lines.at(-1) ?? "";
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
const runUpdate = (
	mac: Mac,
	runsJson: string,
	args: Array<string> = ["update"],
	cwd?: string,
	extraEnv: NodeJS.ProcessEnv = {},
) => {
	const root = dirname(mac.home);
	const dir = join(root, "update-bin");
	const fixture = join(root, "update-runs.json");
	mkdirSync(dir, { recursive: true });
	writeFileSync(fixture, runsJson);
	// The stand-in scopes like the real archon: without --all it answers for the
	// calling folder's project alone, here always idle, and with --all it answers
	// the Runs in flight across all projects from the fixture the test owns. A
	// refresh that scoped its check to the calling folder would not see a Run in
	// flight elsewhere and would fail the tests below.
	stub(
		join(dir, "archon"),
		[
			'if [ "$1" = workflow ] && [ "$2" = runs ]; then',
			'  case " $* " in',
			String.raw`    *\ --all\ *) cat "$FACTORY_UPDATE_RUNS";;`,
			String.raw`    *) printf '{"runs": []}\n';;`,
			"  esac",
			String.raw`else printf '{}\n'; fi`,
			"exit 0",
		].join("\n"),
	);
	// The person's pi as it stands first on PATH: a decoy logging to its own file,
	// apart from the Factory pi log makeMac's stand-ins share, and refusing its
	// caller, so a refresh reaching for a bare `pi` is caught by the log, the exit
	// status, and the tests that assert it never ran.
	stub(
		join(dir, "pi"),
		[`printf '%s\\t%s\\n' "$PI_CODING_AGENT_DIR" "$*" >> "${join(root, "decoy-pi.log")}"`, "exit 99"].join("\n"),
	);
	writeFileSync(join(root, "decoy-pi.log"), "");

	// The pi log holds every call install made; clear it so a test reads only the
	// calls the refresh itself made.
	writeFileSync(mac.logs.pi, "");

	return spawnSync(factoryCommand(mac), args, {
		cwd: cwd ?? mac.home,
		encoding: "utf8",
		env: {
			...mac.env,
			PATH: `${dir}:${mac.env.PATH}`,
			FACTORY_UPDATE_RUNS: fixture,
			FACTORY_UPKEEP_LOOK_SECONDS: "0.1",
			...extraEnv,
		},
	});
};


/** The Managers' pi folder install made, the one folder every Manager starts from. */
const managersFolder = (mac: Mac): string => join(factoryRoot(mac), "pm-agent");

/** The Runs' pi folder install made. */
const runsFolder = (mac: Mac): string => join(factoryRoot(mac), "pi-agent");

/** What piCalls names the pi folder made for one refresh, which leads to a copy of the Runs' packages and is gone afterwards. */
const copyOfRuns = "a copy of the Runs' folder";

/** The pi calls the installed pi stand-in recorded, as the folder each ran for and its arguments. */
const piCalls = (mac: Mac): Array<{ folder: string; args: string }> =>
	readFileSync(mac.logs.pi, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const tab = line.indexOf("\t");

			const folder = line.slice(0, tab);

			return { folder: [managersFolder(mac), runsFolder(mac)].includes(folder) ? folder : copyOfRuns, args: line.slice(tab + 1) };
		});

/** The calls the decoy pi on PATH recorded, each as its folder and arguments. */
const decoyPiCalls = (mac: Mac): Array<string> => {
	const log = join(dirname(mac.home), "decoy-pi.log");

	return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
};

/** Fails unless the person's pi on PATH never ran, so the Factory's own pi ran. */
const assertDecoyPiNeverRan = (mac: Mac): void => {
	assert.deepEqual(decoyPiCalls(mac), [], "the pi on PATH never ran; the Factory's own pi ran");
};

/** A pattern matching the given text literally, for naming a folder or package in output. */
const patternFor = (text: string): RegExp =>
	new RegExp(text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`));

/** The factory-release folders in $TMPDIR holding a file named `holding`: what an update that unpacks a release leaves behind if it does not remove its scratch. */
const releaseFoldersHolding = (holding: string): Array<string> =>
	readdirSync(tmpdir()).filter((name) => name.startsWith("factory-release-") && existsSync(join(tmpdir(), name, holding)));

/** Removes the temporary Mac and the local release source beside it. */
const cleanUp = (mac: Mac, releases?: string): void => {
	rmSync(dirname(mac.home), { recursive: true, force: true });

	if (releases) {
		rmSync(releases, { recursive: true, force: true });
	}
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
		assert.doesNotMatch(result.stdout, /pick the change up at their next start/, "the update no longer leaves running Managers to pick the change up at their next start");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("against a local source holding a newer release as an archive, factory update installs it and leaves no unpacked tree behind", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		// The 1.1 release as one archive, as a local source also holds them: the tree with
		// its marker, tarred whole, to be unpacked under $TMPDIR by the update itself.
		const copy = unpackedCopy();
		writeFileSync(join(copy, "RELEASE_MARKER"), "release 1.1\n");
		execFileSync("tar", ["-czf", join(releases, "1.1.tar.gz"), "-C", copy, "."]);
		rmSync(copy, { recursive: true, force: true });

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(JSON.parse(versionRecord(mac)), { version: "1.1", source: releases });
		assert.equal(readFileSync(join(releaseDir(mac), "RELEASE_MARKER"), "utf8"), "release 1.1\n", "the release folder carries the archived tree");
		assert.deepEqual(releaseFoldersHolding("RELEASE_MARKER"), [], "the unpacked archive tree is removed from $TMPDIR once installed, not left behind");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("against a GitHub source whose release archive cannot be unpacked, factory update ends and leaves no downloaded archive folder behind", () => {
	const mac = makeMac({});

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", "https://github.com/example/repo");
		// The GitHub channel at the edge stand-ins own: gh names the newest tag and curl
		// serves bytes that are no archive, so the unpack itself is what refuses.
		const bin = join(dirname(mac.home), "bin");
		stub(join(bin, "gh"), String.raw`printf 'v1.1\n'`);
		stub(join(bin, "curl"), [
			"out=",
			"while [ $# -gt 0 ]; do if [ \"$1\" = -o ]; then shift; out=$1; fi; shift; done",
			String.raw`printf 'not an archive\n' > "$out"`,
		].join("\n"));

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.notEqual(result.status, 0, `the update refuses the archive it cannot unpack: ${result.stdout}${result.stderr}`);
		assert.match(`${result.stdout}${result.stderr}`, /could not unpack/, "the refusal names the unpack that failed");
		assert.deepEqual(releaseFoldersHolding("release.tar.gz"), [], "the folder holding the downloaded archive is removed even when the unpack refuses, not left in $TMPDIR");
	} finally {
		cleanUp(mac);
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

		const paths = new Map([
			["profile", profile],
			["chains", chains],
			["mine", mine],
			["projects", projects],
			["projectEnv", projectEnv],
		]);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const [name, bytes] of before) {
			assert.equal(readFileSync(paths.get(name)!, "utf8"), bytes, `${name} is byte for byte unchanged`);
		}
	} finally {
		cleanUp(mac, releases);
	}
});

/** The Runs the stand-in Archon answers with from now on. */
const setRuns = (mac: Mac, runs: Array<{ id: string; status: string }>): void => writeFileSync(join(dirname(mac.home), "update-runs.json"), JSON.stringify({ runs }));

const until = async (holds: () => boolean, what: string): Promise<void> => {
	for (let tries = 0; tries < 600; tries += 1) {
		if (holds()) {return;}

		await pause(50);
	}

	throw new Error(`never ${what}`);
};

const upkeep = (mac: Mac): string => spawnSync(factoryCommand(mac), ["upkeep"], { encoding: "utf8", env: mac.env }).stdout;

const queueIsHeld = (mac: Mac): boolean => existsSync(join(factoryRoot(mac), "run-queue.held"));

void test("with Runs going an update takes its turn: it holds new builds back while one builds, waits for the person where one is paused, and then installs", async () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		releaseTree(releases, "1.1", "release 1.1\n");
		const before = versionRecord(mac);
		const stampBefore = readFileSync(join(factoryRoot(mac), "managers-stamp"), "utf8");
		writeFileSync(join(releases, "1.1", "project-manager", "em.md"), "# Another way to work\n");

		const asked = runUpdate(mac, JSON.stringify({ runs: [{ id: "abc123", status: "running" }] }));
		assert.equal(asked.status, 0, asked.stderr);
		assert.match(asked.stdout, /release 1\.1 takes its turn when they have ended/);
		await until(() => queueIsHeld(mac), "held new builds back");
		assert.equal(versionRecord(mac), before, "nothing changes under a build");
		assert.match(upkeep(mac), /waiting: update/);

		setRuns(mac, [{ id: "def456", status: "paused" }]);
		await until(() => !queueIsHeld(mac), "let new builds go while only a question of the person's is in the way");
		assert.equal(versionRecord(mac), before, "a paused Run will finish on these files");

		setRuns(mac, []);
		await until(() => versionRecord(mac) !== before, "installed the release");
		await until(() => !queueIsHeld(mac), "let the queue go");
		assert.match(upkeep(mac), /update done/);
		assert.notEqual(readFileSync(join(factoryRoot(mac), "managers-stamp"), "utf8"), stampBefore, "each Manager sees that what it runs on has changed");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("an install that changes nothing a Manager loads tells no Manager to restart", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const stamp = readFileSync(join(factoryRoot(mac), "managers-stamp"), "utf8");
		installRelease(mac, "1.1", releases);
		assert.equal(readFileSync(join(factoryRoot(mac), "managers-stamp"), "utf8"), stamp);
	} finally {
		cleanUp(mac, releases);
	}
});

/** The set of packages the Runs' pi folder leads to. */
const setInUse = (mac: Mac): string => {
	const set = dirname(realpathSync(join(runsFolder(mac), "npm")));
	assert.equal(dirname(realpathSync(join(runsFolder(mac), "git"))), set, "npm and git lead into one set");

	return set;
};

/** Every set on the Mac, the one in use and the ones replaced. */
const setsOn = (mac: Mac): Array<string> => {
	const folder = dirname(setInUse(mac));

	return readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => join(folder, entry.name)).sort();
};

/** Which version of pi-chains a Run's next step loads, as the stand-in pi counts them. */
const chainsVersion = (mac: Mac): string => readFileSync(join(runsFolder(mac), "git", "github.com", "bradley-mankoff", "pi-chains", "package.json"), "utf8");

const building = (...ids: Array<string>): string => JSON.stringify({ runs: ids.map((id) => ({ id, status: "running" })) });

const archonSilent = "this is not JSON";

const refresh = (mac: Mac, runs: string): void => {
	const result = runUpdate(mac, runs, ["update", "--extensions"]);
	assert.equal(result.status, 0, result.stderr);
};

void test("the Runs' extensions are refreshed at once while a Run builds or Archon cannot say, in a copy of the set in use", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);

		for (const [runs, version] of [[building("abc123"), 2], [archonSilent, 3]] as const) {
			const before = setInUse(mac);
			const held = treeContents(before);

			refresh(mac, runs);
			assert.equal(chainsVersion(mac), JSON.stringify({ version }), "the next step of a Run loads the refreshed packages");
			assert.notEqual(setInUse(mac), before);
			assert.deepEqual(treeContents(before), held, "a step that has begun keeps what it loaded");
			assert.equal(queueIsHeld(mac), false, "no build is held back");
			assert.equal(upkeep(mac), "no upkeep waits\n");
		}

		assertDecoyPiNeverRan(mac);
	} finally {
		cleanUp(mac, releases);
	}
});

void test("two refreshes of the Runs' extensions at the same moment go one after the other, and neither is lost", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		installRelease(mac, "1.0", releases);

		// The module itself, because the command refreshes the Managers' folder first, in place.
		const slowRefresh = `import os, sys, time
sys.path.insert(0, ${JSON.stringify(join(factoryRoot(mac), "bin"))})
from factory_core import run_packages
def update(folder):
    names = os.listdir(os.path.join(folder, "npm"))
    time.sleep(0.5)
    open(os.path.join(folder, "npm", f"refresh-{sum(name.startswith('refresh-') for name in names) + 1}"), "w").close()
run_packages.refresh(update)`;

		const both = spawnSync("sh", ["-c", 'python3 -c "$1" & first=$!; python3 -c "$1" && wait $first', "sh", slowRefresh], { encoding: "utf8", env: mac.env });
		assert.equal(both.status, 0, both.stderr);
		assert.deepEqual(readdirSync(join(runsFolder(mac), "npm")).filter((name) => name.startsWith("refresh-")).sort(), ["refresh-1", "refresh-2"]);
	} finally {
		cleanUp(mac, releases);
	}
});

void test("a refresh of the Runs' extensions that fails ends with an error and leaves the set in use", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const settings = join(runsFolder(mac), "settings.json");
		const parsed: unknown = JSON.parse(readFileSync(settings, "utf8"));
		assert.ok(isPackageList(parsed), "install left a package list");
		writeFileSync(settings, JSON.stringify({ ...parsed, packages: [...parsed.packages, "npm:gone-from-npm"] }));
		const before = setInUse(mac);
		const held = treeContents(before);

		const result = runUpdate(mac, building(), ["update", "--extensions"]);
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /404 gone-from-npm/);
		assert.equal(setInUse(mac), before);
		assert.deepEqual(treeContents(before), held);
		assert.deepEqual(setsOn(mac), [before], "the copy that could not be refreshed is gone");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("a replaced set is deleted by a later refresh once every Run it was in use for has ended, and never while Archon cannot say", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);

		const first = setInUse(mac);
		refresh(mac, building("early"));
		const second = setInUse(mac);
		refresh(mac, building("early", "late"));
		const third = setInUse(mac);
		assert.deepEqual(setsOn(mac), [first, second, third], "the Run that began on the first set still goes");

		refresh(mac, archonSilent);
		const fourth = setInUse(mac);
		assert.deepEqual(setsOn(mac), [first, second, third, fourth], "nothing is deleted on a guess");

		refresh(mac, building("late"));
		const fifth = setInUse(mac);
		assert.deepEqual(setsOn(mac), [second, third, fourth, fifth], "only the first set's Runs have all ended");

		refresh(mac, building());
		assert.deepEqual(setsOn(mac), [fifth, setInUse(mac)], "a set replaced while Archon was silent goes too, and the one replaced now stays");
	} finally {
		cleanUp(mac, releases);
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

void test("on a Mac with no registered project, factory update rules out Runs in flight and proceeds", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		// No project is registered, as on a newcomer's Mac before their first project:
		// the projects file install left is emptied, and the update runs from the
		// home folder, which is inside no git repository.
		installRelease(mac, "1.1", releases);
		emptyRelease(releases, "1.1");
		writeFileSync(join(mac.home, ".config", "factory", "projects"), "");
		const before = versionRecord(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /already at the newest release/, "it rules out Runs in flight and reaches the newest-release check");
		assert.doesNotMatch(`${result.stdout}${result.stderr}`, /Archon could not be read/, "a missing project is never blamed on Archon");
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

void test("factory update --extensions refreshes the Managers' folder and, with no Run in flight, the Runs' folder", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const before = versionRecord(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			piCalls(mac),
			[
				{ folder: managersFolder(mac), args: "update --extensions" },
				{ folder: copyOfRuns, args: "update --extensions" },
				{ folder: managersFolder(mac), args: "update --models" },
				{ folder: runsFolder(mac), args: "update --models" },
			],
			"both folders' extensions and then both model catalogs are refreshed in order, each with exactly update --extensions or update --models so pinned versions do not move",
		);
		assert.match(result.stdout, patternFor(managersFolder(mac)), "the output names the Managers' folder");
		assert.match(result.stdout, patternFor(runsFolder(mac)), "the output names the Runs' folder");
		assertDecoyPiNeverRan(mac);
		assert.doesNotMatch(result.stdout, /restart each Manager pane with pm/, "the refresh no longer tells the person to restart each Manager pane by hand");
		assert.equal(versionRecord(mac), before, "an extensions refresh installs no release");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("with no Factory pi installed, factory update --extensions refuses naming scripts/install.sh, runs no pi and prints no traceback", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		// No Factory pi stands behind this install: its link is taken away, so the
		// refresh has no Factory pi to run and must not fall back to the pi on PATH.
		rmSync(join(factoryRoot(mac), "commands", "pi"), { force: true });

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);
		assert.notEqual(result.status, 0, "a refresh with no Factory pi refuses");
		assert.match(`${result.stdout}${result.stderr}`, /no Factory pi/, "the refusal names the missing Factory pi");
		assert.match(`${result.stdout}${result.stderr}`, /scripts\/install\.sh/, "the refusal names the install that puts the Factory pi there");
		assert.doesNotMatch(`${result.stdout}${result.stderr}`, /Traceback/, "the refusal is one plain line, never a Python traceback");
		assert.deepEqual(piCalls(mac), [], "no pi ran");
		assertDecoyPiNeverRan(mac);
	} finally {
		cleanUp(mac, releases);
	}
});

void test("factory update --extensions works from any folder", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const outside = join(dirname(mac.home), "outside");
		mkdirSync(outside, { recursive: true });

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"], outside);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(
			piCalls(mac).map((call) => `${call.folder} ${call.args}`),
			[
				`${managersFolder(mac)} update --extensions`,
				`${copyOfRuns} update --extensions`,
				`${managersFolder(mac)} update --models`,
				`${runsFolder(mac)} update --models`,
			],
			"outside any repo both folders are still refreshed, Managers first, model catalogs last",
		);
	} finally {
		cleanUp(mac, releases);
	}
});

void test("factory update --extensions reports a local checkout the Profile chose and leaves it as it is", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const settings = join(managersFolder(mac), "settings.json");
		const parsed: unknown = JSON.parse(readFileSync(settings, "utf8"));
		assert.ok(isPackageList(parsed), "install left a package list");
		const local = "file:/Users/me/work/pi-thing";
		writeFileSync(settings, JSON.stringify({ ...parsed, packages: [...parsed.packages, local] }) + "\n");

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(
			result.stdout,
			new RegExp(patternFor(local).source + " is a local checkout the Profile chose"),
			"the exception the Profile chose is named instead of silently passed over",
		);
		const after: unknown = JSON.parse(readFileSync(settings, "utf8"));
		assert.ok(
			isPackageList(after) && after.packages.includes(local),
			"the local checkout the Profile chose is still in the package list, left as it is",
		);
	} finally {
		cleanUp(mac, releases);
	}
});

void test("factory update --extensions with extra arguments is refused before anything is refreshed", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions", "--all"]);
		assert.notEqual(result.status, 0, "extra arguments refuse");
		assert.match(`${result.stdout}${result.stderr}`, /usage: factory update \[--extensions\]/, "the refusal names the factory spelling");
		assert.deepEqual(piCalls(mac), [], "nothing is refreshed when the command is not exactly factory update --extensions");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("on a Mac with no registered project, factory update --extensions still reads Archon's Runs and refreshes the Runs' folder", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		// No project is registered, as on a newcomer's Mac before their first project:
		// the projects file install left is emptied, and the command runs from a
		// folder inside no git repository.
		installRelease(mac, "1.0", releases);
		writeFileSync(join(mac.home, ".config", "factory", "projects"), "");
		const outside = join(dirname(mac.home), "outside");
		mkdirSync(outside, { recursive: true });

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"], outside);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			piCalls(mac),
			[
				{ folder: managersFolder(mac), args: "update --extensions" },
				{ folder: copyOfRuns, args: "update --extensions" },
				{ folder: managersFolder(mac), args: "update --models" },
				{ folder: runsFolder(mac), args: "update --models" },
			],
			"with no project registered and no Run in flight, both folders' extensions and model catalogs are refreshed",
		);
		assert.doesNotMatch(`${result.stdout}${result.stderr}`, /Archon could not be read/, "a missing project is never blamed on Archon");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("factory update --extensions refreshes the Factory's folders whatever PI_CODING_AGENT_DIR the calling shell holds", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"], undefined, {
			// In a Manager's pane this variable names the Managers' folder; the
			// refresh must ignore it and refresh the Factory's own folders.
			PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi",
		});

		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			piCalls(mac),
			[
				{ folder: managersFolder(mac), args: "update --extensions" },
				{ folder: copyOfRuns, args: "update --extensions" },
				{ folder: managersFolder(mac), args: "update --models" },
				{ folder: runsFolder(mac), args: "update --models" },
			],
			"both Factory folders are refreshed, never the folder the calling shell named",
		);
	} finally {
		cleanUp(mac, releases);
	}
});

void test("factory update --extensions keeps the pinned packages at their versions", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const pinned = `npm:${pinnedValue("web_search")}`;

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const folder of [managersFolder(mac), runsFolder(mac)]) {
			const parsed: unknown = JSON.parse(readFileSync(join(folder, "settings.json"), "utf8"));
			assert.ok(
				isPackageList(parsed) && parsed.packages.includes(pinned),
				`the pinned package stays at its installed version in ${folder}`,
			);
		}

		for (const call of piCalls(mac)) {
			assert.ok(
				call.args === "update --extensions" || call.args === "update --models",
				"no call moves pi itself or forces a pinned source: " + call.args,
			);
		}
	} finally {
		cleanUp(mac, releases);
	}
});

void test("a wrong argument to factory update prints usage: factory update [--extensions] and refreshes nothing", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--bogus"]);
		assert.notEqual(result.status, 0, "a wrong argument refuses");
		assert.match(`${result.stdout}${result.stderr}`, /usage: factory update \[--extensions\]/, "the refusal names the factory command's own usage line");
		assert.deepEqual(piCalls(mac), [], "nothing is refreshed on a wrong argument");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("factory update names a role the new release adds with no model as its last output, and still succeeds", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		releaseTree(releases, "1.1", "release 1.1\n");

		// The new release adds a role only its own helper knows: every role this
		// release knows has a model in the Mac's Chains file, the new one has none,
		// so only the installed copy of the helper can name it.
		const newRolesFile = join(releases, "1.1", "bin", "archon-roles");
		const knownRoles = allFactoryRoles.join(" ");
		const newRoles = readFileSync(newRolesFile, "utf8");
		assert.ok(newRoles.includes(`all_roles="${knownRoles}"`), "the new release's helper starts from the roles this release knows");
		writeFileSync(newRolesFile, newRoles.replace(`all_roles="${knownRoles}"`, `all_roles="${knownRoles} newrole"`));
		writeMacChains(mac, []);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(JSON.parse(versionRecord(mac)), { version: "1.1", source: releases }, "the update installed the new release");
		const last = lastPrintedLine(result.stdout);
		assert.ok(last.includes("newrole"), `the last output names the role only the new release's helper knows: ${result.stdout}`);
		assert.ok(last.includes(setupModelsCommand), "the last output gives the command that sets the missing role");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("factory update --extensions names each role with no model as its last output, and still succeeds", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		writeMacChains(mac, ["demo", "scout"]);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const last = lastPrintedLine(result.stdout);
		assert.ok(last.includes("demo"), `the last output names the demo role: ${result.stdout}`);
		assert.ok(last.includes("scout"), "the last output names the scout role");
		assert.ok(last.includes(setupModelsCommand), "the last output gives the command that sets the missing roles");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("factory update --extensions with every role set prints nothing about roles", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		writeMacChains(mac, []);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.doesNotMatch(result.stdout, /model roles|roles have no model|could not be checked/, `no line about model roles at all, the could-not-be-checked line included: ${result.stdout}`);
		assert.ok(!result.stdout.includes(setupModelsCommand), "no line gives the command that sets the model roles");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("when the missing-roles check cannot run, factory update still succeeds and says so in one line", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		releaseTree(releases, "1.1", "release 1.1\n");
		// The new release installs no copy of the check, so the check cannot run
		// against the release the update just installed.
		rmSync(join(releases, "1.1", "bin", "missing-model-roles"));
		writeMacChains(mac, []);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(JSON.parse(versionRecord(mac)), { version: "1.1", source: releases }, "the update installed despite the check that cannot run");
		const saying = result.stdout.split("\n").filter((line) => line.includes("could not be checked"));
		assert.equal(saying.length, 1, `one line says the missing model roles could not be checked: ${result.stdout}`);
		assert.equal(lastPrintedLine(result.stdout), saying[0], "that line is the last thing the update prints");
	} finally {
		cleanUp(mac, releases);
	}
});
