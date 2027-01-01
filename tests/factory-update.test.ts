/**
 * `factory update`: a Mac installed from one release brought to a newer one beside the Runs that are
 * going, or once none is where the new release needs the Mac to itself (factory_core/upkeep.py), and its
 * extensions refreshed (factory_core/run_packages.py). A temporary Mac is installed
 * from an unpacked copy, a folder of release trees stands for GitHub, and a stand-in Archon answers
 * with the Runs a test names. A decoy pi first on PATH shows whether a refresh reached for the
 * person's own pi.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { commandsNaming, hangLimit } from "./fixtures/hang-limit.ts";
import { installedMac, logOf, pinnedValue, preparedMac, profileValue, projectRepo, stub, treeContents, unpackedCopy } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { once } from "./fixtures/once.ts";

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

/**
 * A Mac with one project that a release install left at the version named, its local release source
 * beside its home holding no releases yet: a copy of the template home this file built once with
 * `installRelease`, so a test that updates from it does not install afresh
 * (fac-as77.158.1). The source stands inside the template, so a copy's version record
 * names the copy's own source folder, retargeted with the rest of the home. Another `version` or
 * `source` is written into the record, which is all an install leaves of either.
 */
const installedReleaseMac = (version = "1.0", source?: string) => {
	const mac = preparedMac("release", (template) => {
		projectRepo(template);
		mkdirSync(join(dirname(template.home), "releases"), { recursive: true });
		installRelease(template, "1.0", join(dirname(template.home), "releases"));
	});

	const releases = join(dirname(mac.home), "releases");
	writeFileSync(join(factoryRoot(mac), "version.json"), `${JSON.stringify({ version, source: source ?? releases }, null, 2)}\n`);

	return { mac, releases };
};

/** Adds a version to the local source as a full unpacked tree carrying one marker file. */
const releaseTree = (releases: string, version: string, marker: string): void => {
	const copy = unpackedCopy();
	writeFileSync(join(copy, "RELEASE_MARKER"), marker);
	execFileSync("mv", [copy, join(releases, version)]);
};

/** The command an update names when a Factory role has no model on this Mac. */
const setupModelsCommand = "~/.local/share/factory/release/scripts/setup models --yes";

/** Every role the Factory uses, written out as a literal, so a test does not agree with the code by construction. */
const allFactoryRoles = ["pm", "em", "gm", "work", "work-advisor", "landing", "review", "spec-check", "demo", "scout"];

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
) => spawnSync(factoryCommand(mac), args, { cwd: cwd ?? mac.home, encoding: "utf8", env: updateEnv(mac, runsJson, extraEnv) });

/** The same, going on beside the test, with its status and all it said once it has ended. */
const startUpdate = (mac: Mac, runsJson: string): Promise<{ status: number | null; said: string }> => {
	const running = spawn(factoryCommand(mac), ["update"], { cwd: mac.home, env: updateEnv(mac, runsJson) });
	let said = "";
	running.stdout.on("data", (chunk) => {said += String(chunk);});
	running.stderr.on("data", (chunk) => {said += String(chunk);});

	return new Promise((resolve) => {running.on("close", (status) => {resolve({ status, said });});});
};

/** Puts those stand-ins in place, and gives the environment that has them first on PATH. */
function updateEnv(mac: Mac, runsJson: string, extraEnv: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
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

	return {
		...mac.env,
		PATH: `${dir}:${mac.env.PATH}`,
		FACTORY_UPDATE_RUNS: fixture,
		FACTORY_UPKEEP_LOOK_SECONDS: "0.1",
		...extraEnv,
	};
}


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

/** Whether an upkeep turn started by itself for this Mac, and no other Mac's, is still going. */
const turnIsGoing = (mac: Mac): boolean => commandsNaming(factoryRoot(mac)).some((line) => line.includes("upkeep --turn"));

/**
 * Waits until this Mac's upkeep turn has ended, within the five-minute hang limit. An update
 * returns once its turn has recorded the install's end, and the turn then still lets the Run
 * queue go, removes what it unpacked, and reads its state again, which creates its lock file
 * in the Mac's home: removing the Mac while it works fails with ENOTEMPTY, and looking for
 * what it removes while it works finds it still there. Waiting here, in the clean-up every
 * test shares, covers a test whose assertion failed first as well, because the finally that
 * calls it runs either way; a test that holds the turn back on purpose lets it go in its own
 * finally, before the clean-up, so the wait ends with the turn there too; no removal is
 * retried, which would hide the next process left behind.
 */
const waitForTurnEnd = async (mac: Mac): Promise<void> => {
	const hang = hangLimit();

	while (turnIsGoing(mac)) {
		hang.failIfHung("waiting for this Mac's upkeep turn to end");
		await pause(50);
	}
};

/** Waits for this Mac's upkeep turn to end, then removes the temporary Mac and the local release source beside it. */
const cleanUp = async (mac: Mac, releases?: string): Promise<void> => {
	await waitForTurnEnd(mac);
	rmSync(dirname(mac.home), { recursive: true, force: true });

	if (releases) {
		rmSync(releases, { recursive: true, force: true });
	}
};

/** A Mac on which the person made choices of his own after the first release was installed, brought to
 * a second one: the files that hold them as they stood before, and what the update printed. */
const updatedMac = once(() => {
	const { mac, releases } = installedReleaseMac();
	releaseTree(releases, "1.1", "release 1.1\n");
	writeFileSync(join(releaseDir(mac), "STALE"), "stale\n");

	const profile = join(mac.home, ".config", "factory", "profile");
	writeFileSync(profile, `${readFileSync(profile, "utf8")}\n# the person's own choice\nPHONE=heeler\n`);

	const before = [
		profile,
		join(mac.home, ".config", "factory", "chains.json"),
		join(factoryRoot(mac), "archon", "workflows", "other", "mine", "mine.yaml"),
		join(mac.home, ".config", "factory", "projects"),
		join(mac.home, "repo", ".archon", ".env"),
	].map((path) => ({ path, text: readFileSync(path, "utf8") }));

	const result = runUpdate(mac, JSON.stringify({ runs: [] }));
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return { mac, releases, before, printed: result.stdout };
});

void test("against a local source holding a newer release, factory update installs it and the version changes", () => {
	const { mac, releases, printed } = updatedMac();

	const version = spawnSync(factoryCommand(mac), ["version"], { cwd: mac.home, encoding: "utf8", env: mac.env });
	assert.equal(version.status, 0, version.stderr || version.stdout);
	assert.match(version.stdout, /version: 1\.1/, "the version command prints the newer release");
	assert.deepEqual(JSON.parse(versionRecord(mac)), { version: "1.1", source: releases });
	assert.equal(readFileSync(join(releaseDir(mac), "RELEASE_MARKER"), "utf8"), "release 1.1\n", "the release folder carries the newer tree");
	assert.equal(existsSync(join(releaseDir(mac), "STALE")), false, "the release folder is replaced whole, so a stale file is gone");
	assert.doesNotMatch(printed, /pick the change up at their next start/, "the update no longer leaves running Managers to pick the change up at their next start");
});

void test("an update leaves the Profile, the Chains file, the person's Workflow groups and the registered projects unchanged", () => {
	for (const { path, text } of updatedMac().before) {
		assert.equal(readFileSync(path, "utf8"), text, `${path} is byte for byte unchanged`);
	}
});

void test("against a local source holding a newer release as an archive, factory update installs it and leaves no unpacked tree behind", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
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
		// The update returned once its turn recorded the end; the turn still has to remove the
		// unpacked tree, so look for it left behind only once the turn has ended.
		await waitForTurnEnd(mac);
		assert.deepEqual(releaseFoldersHolding("RELEASE_MARKER"), [], "the unpacked archive tree is removed from $TMPDIR once installed, not left behind");
	} finally {
		await cleanUp(mac, releases);
	}
});

void test("against a GitHub source whose release archive cannot be unpacked, factory update ends and leaves no downloaded archive folder behind", async () => {
	const { mac } = installedReleaseMac("1.0", "https://github.com/example/repo");

	try {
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
		await cleanUp(mac);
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

/** One Run going and one paused, as Archon lists them. */
const oneGoingOnePaused = [{ id: "abc123", status: "running" }, { id: "def456", status: "paused" }];

/** The starts the Mac's Archon has been handed. */
const startsAtArchon = (mac: Mac): number => logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow run ")).length;

void test("with one Run going, one paused and one start waiting, factory update installs the new release at once, and the start goes once the installer has ended", async () => {
	const { mac, releases } = installedReleaseMac();
	const go = join(dirname(mac.home), "go-on");
	let update: ReturnType<typeof startUpdate> | undefined;

	try {
		releaseTree(releases, "1.1", "release 1.1\n");
		// The new installer waits in the middle until this test has looked.
		const installer = join(releases, "1.1", "scripts", "install.sh");
		writeFileSync(installer, readFileSync(installer, "utf8").replace("\ninstall_factory() {\n", `\ninstall_factory() {\n\ttouch "${go}.waits"\n\twhile [ ! -e "${go}" ]; do sleep 0.05; done\n`));

		// Paused first, so that the start waits though a place is free.
		writeFileSync(join(factoryRoot(mac), "paused"), "a test\n");

		const archon = (...args: Array<string>): string => spawnSync(join(factoryRoot(mac), "commands", "archon"), args, {
			cwd: join(mac.home, "repo"), encoding: "utf8", env: { ...mac.env, FACTORY_RUN_SPACING_SECONDS: "0" },
		}).stderr;

		assert.match(archon("workflow", "run", "factory-build", "--detach", "a waiting start"), /queued/);

		const started = startUpdate(mac, JSON.stringify({ runs: oneGoingOnePaused }));
		update = started;
		await until(() => existsSync(`${go}.waits`), "begun the installer");
		rmSync(join(factoryRoot(mac), "paused"));
		// The look that the login job factory.run-look makes.
		archon("factory", "look");
		assert.equal(startsAtArchon(mac), 0, "no Run starts under the installer");

		writeFileSync(go, "");
		const { status, said } = await started;
		assert.equal(status, 0, said);
		assert.match(said, /updated from 1\.0 to 1\.1/);
		assert.equal(JSON.parse(versionRecord(mac)).version, "1.1");
		await until(() => !queueIsHeld(mac), "let the queue go");
		archon("factory", "look");
		assert.equal(startsAtArchon(mac), 1, "the next look starts the one that waited");
	} finally {
		// Let the held installer go on, or the clean-up below would wait five minutes for a
		// turn that only this test can release, and its error would hide this test's own failure.
		writeFileSync(go, "");

		// The factory update started above follows the turn, polling its state in this Mac's
		// home until it ends, so it can recreate its folder and lock file while the clean-up
		// removes the Mac and hide this test's own failure behind ENOTEMPTY: wait for that
		// process too, within the same five-minute limit, before the clean-up waits for the turn.
		if (update) {
			await hangLimit().untilEnded(update, "waiting for the started factory update to end");
		}

		await cleanUp(mac, releases);
	}
});

/** What makes a release need the Mac to itself: the change to the Mac or to the release, and how it is said. */
const needsTheMac: Array<{ kind: string; make: (mac: Mac, release: string) => void; said: RegExp }> = [
	{
		kind: "another version of Archon",
		make: (mac) => {
			const archon = join(profileValue(mac.home, mac.profile, "ARCHON_HOME"), "bin", "archon");
			const program = readFileSync(archon, "utf8").replaceAll(`archon v${pinnedValue("archon_version")}`, "archon v0.18.0");
			rmSync(archon);
			stub(archon, program);
		},
		said: /because it brings Archon/,
	},
	{
		kind: "another number for the shared records",
		make: (_mac, release) => {
			const installer = join(release, "scripts", "install.sh");
			writeFileSync(installer, readFileSync(installer, "utf8").replace(/^shared_records=.*$/m, "shared_records=another"));
		},
		said: /because the version in use cannot share the Factory's records with it/,
	},
];

for (const { kind, make, said } of needsTheMac) {
	void test(`a release with ${kind} waits until no Run is going or paused, and then goes in`, async () => {
		const { mac, releases } = installedReleaseMac();

		try {
			releaseTree(releases, "1.1", "release 1.1\n");
			make(mac, join(releases, "1.1"));
			// The stamp covers files that hold the Mac's own paths, so the one the template's
			// install wrote is already stale on a copy. Written anew here, it moves again only
			// for what the release changed.
			assert.equal(spawnSync(factoryCommand(mac), ["managers", "--stamp"], { encoding: "utf8", env: mac.env }).status, 0);
			const stampBefore = readFileSync(join(factoryRoot(mac), "managers-stamp"), "utf8");
			writeFileSync(join(releases, "1.1", "project-manager", "em.md"), "# Another way to work\n");
			const before = versionRecord(mac);

			const asked = runUpdate(mac, JSON.stringify({ runs: oneGoingOnePaused }));
			assert.equal(asked.status, 0, asked.stderr);
			assert.match(asked.stdout, /release 1\.1 waits until 2 Runs have ended/);
			assert.match(asked.stdout, said);

			setRuns(mac, [{ id: "def456", status: "paused" }]);
			await until(() => /waits until 1 Run has ended/.test(upkeep(mac)), "looked again");
			assert.equal(versionRecord(mac), before, "a paused Run will finish on this version");

			setRuns(mac, []);
			await until(() => versionRecord(mac) !== before, "installed the release");
			await until(() => /update done/.test(upkeep(mac)) && !queueIsHeld(mac), "let the queue go");
			assert.notEqual(readFileSync(join(factoryRoot(mac), "managers-stamp"), "utf8"), stampBefore, "each Manager sees that what it runs on has changed");
		} finally {
			// Let the waiting release go in, or the clean-up below would wait five minutes for
			// a turn that only this test can release, and its error would hide this test's own failure.
			setRuns(mac, []);
			await cleanUp(mac, releases);
		}
	});
}

void test("an install that changes nothing a Manager loads tells no Manager to restart", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
		// The stamp hashes what a Manager loads at the Mac's own paths, so it is written anew on the copy.
		assert.equal(spawnSync(factoryCommand(mac), ["managers", "--stamp"], { encoding: "utf8", env: mac.env }).status, 0);
		const stamp = readFileSync(join(factoryRoot(mac), "managers-stamp"), "utf8");
		installRelease(mac, "1.1", releases);
		assert.equal(readFileSync(join(factoryRoot(mac), "managers-stamp"), "utf8"), stamp);
	} finally {
		await cleanUp(mac, releases);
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

void test("the Runs' extensions are refreshed at once while a Run builds or Archon cannot say, in a copy of the set in use", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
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
		await cleanUp(mac, releases);
	}
});

void test("two refreshes of the Runs' extensions at the same moment go one after the other, and neither is lost", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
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
		await cleanUp(mac, releases);
	}
});

void test("a refresh of the Runs' extensions that fails ends with an error and leaves the set in use", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
		const settings = join(runsFolder(mac), "settings.json");
		const parsed: unknown = JSON.parse(readFileSync(settings, "utf8"));
		assert.ok(isPackageList(parsed), "install left a package list");
		writeFileSync(settings, JSON.stringify({ ...parsed, packages: [...parsed.packages, "npm:gone-from-npm"] }));
		const before = setInUse(mac);
		const held = treeContents(before);
		const sets = setsOn(mac);

		const result = runUpdate(mac, building(), ["update", "--extensions"]);
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /404 gone-from-npm/);
		assert.equal(setInUse(mac), before);
		assert.deepEqual(treeContents(before), held);
		assert.deepEqual(setsOn(mac), sets, "the copy that could not be refreshed is gone");
	} finally {
		await cleanUp(mac, releases);
	}
});

void test("a replaced set is deleted by a later refresh once every Run it was in use for has ended, and never while Archon cannot say", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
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
		await cleanUp(mac, releases);
	}
});

void test("with the newest release already installed, factory update says so and changes nothing", async () => {
	const { mac, releases } = installedReleaseMac("1.1");

	try {
		emptyRelease(releases, "1.1");
		const before = versionRecord(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /already at the newest release/, "it says the newest is already installed");
		assert.equal(versionRecord(mac), before, "it changes nothing");
	} finally {
		await cleanUp(mac, releases);
	}
});

void test("on a Mac with no registered project, factory update rules out Runs in flight and proceeds", async () => {
	const { mac, releases } = installedReleaseMac("1.1");

	try {
		// No project is registered, as on a newcomer's Mac before their first project:
		// the projects file install left is emptied, and the update runs from the
		// home folder, which is inside no git repository.
		emptyRelease(releases, "1.1");
		writeFileSync(join(mac.home, ".config", "factory", "projects"), "");
		const before = versionRecord(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /already at the newest release/, "it rules out Runs in flight and reaches the newest-release check");
		assert.doesNotMatch(`${result.stdout}${result.stderr}`, /Archon could not be read/, "a missing project is never blamed on Archon");
		assert.equal(versionRecord(mac), before, "it changes nothing");
	} finally {
		await cleanUp(mac, releases);
	}
});

void test("on a Mac installed from a clone, factory update says so and changes nothing", async () => {
	const mac = installedMac();

	try {
		projectRepo(mac);
		const before = versionRecord(mac);
		assert.match(before, /clone at commit/, "the test Mac installs from a clone");

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(`${result.stdout}${result.stderr}`, /clone/, "it says the Mac installs from a clone");
		assert.equal(versionRecord(mac), before, "it changes nothing");
	} finally {
		await cleanUp(mac);
	}
});

const localCheckout = "file:/Users/me/work/pi-thing";

/** A Mac whose extensions were refreshed with no Run in flight, from the hardest place to do it: a folder in
 * no repo, on a Mac with no project, in a shell that names another pi folder, with a local checkout among
 * the packages. */
const refreshedMac = once(() => {
	const { mac } = installedReleaseMac();
	const settings = join(managersFolder(mac), "settings.json");
	const parsed: unknown = JSON.parse(readFileSync(settings, "utf8"));
	assert.ok(isPackageList(parsed), "install left a package list");
	writeFileSync(settings, `${JSON.stringify({ ...parsed, packages: [...parsed.packages, localCheckout] })}\n`);
	writeFileSync(join(mac.home, ".config", "factory", "projects"), "");
	const outside = join(dirname(mac.home), "outside");
	mkdirSync(outside);
	const before = versionRecord(mac);

	// In a Manager's pane PI_CODING_AGENT_DIR names the Managers' folder.
	const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"], outside, { PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi" });
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return { mac, before, result };
});

void test("factory update --extensions refreshes the Managers' folder and, with no Run in flight, the Runs' folder, from any folder and whatever pi folder the calling shell names", () => {
	const { mac, before, result } = refreshedMac();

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
});

void test("on a Mac with no registered project, factory update --extensions never blames Archon for it", () => {
	const { result } = refreshedMac();

	assert.doesNotMatch(`${result.stdout}${result.stderr}`, /Archon could not be read/);
});

void test("factory update --extensions reports a local checkout the Profile chose and leaves the package lists as they are", () => {
	const { mac, result } = refreshedMac();

	assert.match(
		result.stdout,
		new RegExp(`${patternFor(localCheckout).source} is a local checkout the Profile chose`),
		"the exception the Profile chose is named instead of silently passed over",
	);

	for (const [folder, kept] of [[managersFolder(mac), localCheckout], [managersFolder(mac), pinnedValue("PI_WEB_ACCESS")], [runsFolder(mac), pinnedValue("PI_WEB_ACCESS")]]) {
		const after: unknown = JSON.parse(readFileSync(join(folder, "settings.json"), "utf8"));
		assert.ok(isPackageList(after) && after.packages.includes(kept), `${kept} still stands in ${folder}, a pinned one at its version`);
	}
});

void test("with no Factory pi installed, factory update --extensions refuses naming scripts/install.sh, runs no pi and prints no traceback", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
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
		await cleanUp(mac, releases);
	}
});

void test("factory update --extensions with extra arguments is refused before anything is refreshed", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions", "--all"]);
		assert.notEqual(result.status, 0, "extra arguments refuse");
		assert.match(`${result.stdout}${result.stderr}`, /usage: factory update \[--extensions\]/, "the refusal names the factory spelling");
		assert.deepEqual(piCalls(mac), [], "nothing is refreshed when the command is not exactly factory update --extensions");
	} finally {
		await cleanUp(mac, releases);
	}
});

void test("a wrong argument to factory update prints usage: factory update [--extensions] and refreshes nothing", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--bogus"]);
		assert.notEqual(result.status, 0, "a wrong argument refuses");
		assert.match(`${result.stdout}${result.stderr}`, /usage: factory update \[--extensions\]/, "the refusal names the factory command's own usage line");
		assert.deepEqual(piCalls(mac), [], "nothing is refreshed on a wrong argument");
	} finally {
		await cleanUp(mac, releases);
	}
});

void test("factory update names a role the new release adds with no model as its last output, and still succeeds", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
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
		await cleanUp(mac, releases);
	}
});

void test("factory update --extensions names each role with no model as its last output, and still succeeds", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
		writeMacChains(mac, ["demo", "scout"]);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const last = lastPrintedLine(result.stdout);
		assert.ok(last.includes("demo"), `the last output names the demo role: ${result.stdout}`);
		assert.ok(last.includes("scout"), "the last output names the scout role");
		assert.ok(last.includes(setupModelsCommand), "the last output gives the command that sets the missing roles");
	} finally {
		await cleanUp(mac, releases);
	}
});

void test("factory update --extensions with every role set prints nothing about roles", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
		writeMacChains(mac, []);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.doesNotMatch(result.stdout, /model roles|roles have no model|could not be checked/, `no line about model roles at all, the could-not-be-checked line included: ${result.stdout}`);
		assert.ok(!result.stdout.includes(setupModelsCommand), "no line gives the command that sets the model roles");
	} finally {
		await cleanUp(mac, releases);
	}
});

void test("when the missing-roles check cannot run, factory update still succeeds and says so in one line", async () => {
	const { mac, releases } = installedReleaseMac();

	try {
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
		await cleanUp(mac, releases);
	}
});
