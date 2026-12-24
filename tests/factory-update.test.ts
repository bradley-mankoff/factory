/**
 * factory update brings a Mac to the newest release, and refuses while a Run is in
 * flight (fac-y6zb.4). The seam is the command, run against a local release source in
 * place of GitHub: a temporary Mac installed from an unpacked copy at one version, a
 * folder of versioned release trees as the source, and a stand-in archon on PATH that
 * answers `workflow runs --all` from a fixture the test owns. A test reads back what the
 * command prints, its exit status and the files it leaves, and the network is never
 * reached. Prior art: tests/install-noclone.test.ts for the unpacked install. The
 * extensions refresh tests moved here from the pm launcher seam when
 * `factory update --extensions` took ownership of the refresh (fac-as77.66.1);
 * tests/pm-update.test.ts now proves only that the old pm spelling points to this
 * command and refreshes nothing. A decoy pi
 * first on PATH logs to its own file, apart from the Factory's pi log, so a refresh
 * that fell back to the person's pi is seen instead of passing as the Factory's pi.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, pinnedValue, projectRepo, stub, unpackedCopy } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { herdrStandIn } from "./fixtures/herdr-stand-in.ts";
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
const allFactoryRoles = ["pm", "em", "eo", "gm", "work", "spec-review", "standards-review", "demo", "scout", "watchdog"];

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

	// A stand-in herdr for the stale-Manager restart the update makes
	// (fac-as77.127.1): the one shared stand-in in tests/fixtures/herdr-stand-in.ts
	// (fac-as77.127.4), answering pane listings, reads and process-info from fixture
	// files beside the temporary HOME a test owns through the HERDR_* environment
	// variables below, a `/quit` taking pi out of a pane's foreground and a Manager
	// start putting it back, every call logged, so a test reads the quit and the
	// start command the update typed. Any other call (install's herdr integration
	// among them) simply succeeds.
	const herdrPanesFile = join(root, "herdr-panes.json");
	const herdrForegroundFile = join(root, "herdr-foreground.json");
	const herdrReadsDir = join(root, "herdr-reads");
	mkdirSync(herdrReadsDir, { recursive: true });

	if (!existsSync(herdrPanesFile)) {
		writeFileSync(herdrPanesFile, "[]");
	}

	if (!existsSync(herdrForegroundFile)) {
		writeFileSync(herdrForegroundFile, "{}");
	}

	writeFileSync(join(root, "herdr.log"), "");
	stub(join(dir, "herdr"), herdrStandIn, "/usr/bin/env python3");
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
			HERDR_LOG: join(root, "herdr.log"),
			HERDR_PANES_FILE: herdrPanesFile,
			HERDR_READS_DIR: herdrReadsDir,
			HERDR_FOREGROUND_FILE: herdrForegroundFile,
			HERDR_LIST_FAIL_FILE: join(root, "herdr-list-fails"),
			HERDR_FAIL_RUN_FILE: join(root, "herdr-fail-run.txt"),
			...extraEnv,
		},
	});
};


/** The herdr calls the update's stand-in recorded since the last runUpdate cleared the log. */
const herdrCalls = (mac: Mac): Array<string> => {
	const log = join(dirname(mac.home), "herdr.log");

	return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
};

/** One Manager pane fixture for the update's herdr stand-in, with pi in its foreground. */
type UpdatePane = {
	pane_id: string;
	label: string;
	cwd: string;
	focused: boolean;
	agent: string;
	agent_status: string;
	agent_session?: { value: string };
};

/**
 * Names the panes and foreground processes the update's herdr stand-in answers with,
 * so the stale-Manager restart sees exactly the panes a test means. A pane's pi
 * pid is 1, whose pid record the fixture ages: pid 1 always lives, so the install
 * the update runs keeps that record instead of deleting a dead Manager's.
 */
const setUpdatePanes = (mac: Mac, panes: Array<UpdatePane>): void => {
	const root = dirname(mac.home);
	writeFileSync(join(root, "herdr-panes.json"), JSON.stringify(panes));
	const foreground: Record<string, { argv0: string; pid: number }> = {};

	for (const pane of panes) {
		foreground[pane.pane_id] = { argv0: "pi", pid: 1 };
	}

	writeFileSync(join(root, "herdr-foreground.json"), JSON.stringify(foreground));
};

/** A session file in the Managers' folder for cwd, aged two hours, as pi left it. */
const updateSession = (mac: Mac, cwd: string, name: string): string => {
	const encoded = `--${cwd.replace(/^\//, "").replaceAll(/[/\\:]/g, "-")}--`;
	const dir = join(managersFolder(mac), "sessions", encoded);
	mkdirSync(dir, { recursive: true });
	const file = join(dir, name);
	writeFileSync(file, `${JSON.stringify({ type: "session", version: 3, id: name.replace(".jsonl", ""), cwd })}\n`);
	const then = Date.now() / 1000 - 7200;
	utimesSync(file, then, then);

	return file;
};

/** Ages pid 1's launcher pid record to two hours ago, so a Manager on it started before any update the test runs. */
const ageUpdatePidRecord = (mac: Mac): void => {
	const dir = join(managersFolder(mac), "pids");
	mkdirSync(dir, { recursive: true });
	const file = join(dir, "1");
	writeFileSync(file, "1\n");
	const then = Date.now() / 1000 - 7200;
	utimesSync(file, then, then);
};

/** Makes the update's herdr stand-in refuse its pane list, as a herdr that cannot be read does. */
const failHerdrList = (mac: Mac): void => {
	writeFileSync(join(dirname(mac.home), "herdr-list-fails"), "fail\n");
};

/** Makes the update's herdr stand-in refuse a start command typed into one pane. */
const failHerdrStart = (mac: Mac, paneId: string): void => {
	writeFileSync(join(dirname(mac.home), "herdr-fail-run.txt"), `${paneId}\n`);
};

/** The Managers' pi folder install made, the one folder every Manager starts from. */
const managersFolder = (mac: Mac): string => join(factoryRoot(mac), "pm-agent");

/** The Runs' pi folder install made. */
const runsFolder = (mac: Mac): string => join(factoryRoot(mac), "pi-agent");

/** The pi calls the installed pi stand-in recorded, as the folder each ran for and its arguments. */
const piCalls = (mac: Mac): Array<{ folder: string; args: string }> =>
	readFileSync(mac.logs.pi, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const tab = line.indexOf("\t");

			return { folder: line.slice(0, tab), args: line.slice(tab + 1) };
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


void test("against a local source holding a newer release, factory update installs it and restarts a stale idle Manager on its own conversation, naming the restart", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		const repo = projectRepo(mac);
		installRelease(mac, "1.0", releases);
		releaseTree(releases, "1.1", "release 1.1\n");
		const session = updateSession(mac, repo, "2026-12-20T01-00-00-000Z_pm-session.jsonl");
		ageUpdatePidRecord(mac);
		setUpdatePanes(mac, [
			{ pane_id: "w1:p1", label: "pm-repo", cwd: repo, focused: false, agent: "pi", agent_status: "idle", agent_session: { value: session } },
		]);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(JSON.parse(versionRecord(mac)), { version: "1.1", source: releases });
		assert.match(result.stdout, /factory: updated from 1\.0 to 1\.1/, "the update names the release it installed");
		assert.doesNotMatch(result.stdout, /pick the change up at their next start/, "the update no longer leaves running Managers to their next start");
		assert.match(result.stdout, /restarted pm-repo \(pm\) on its own conversation/, "the output names the stale Manager the update restarted");
		const runs = herdrCalls(mac).filter((call) => call.startsWith("pane run "));
		assert.equal(runs.length, 2, `the restart is a quit and then a start: ${runs.join("; ")}`);
		assert.match(runs[0], /^pane run w1:p1 \/quit$/, "the Manager is quit first");
		assert.ok(runs[1].includes("project-manager/pm"), `the start runs the Project Manager launcher: ${runs[1]}`);
		assert.ok(runs[1].includes(`--session ${session}`), `the start resumes its own conversation by its full session path: ${runs[1]}`);
	} finally {
		cleanUp(mac, releases);
	}
});

void test("factory update --extensions restarts a stale idle Manager the same way and no longer tells the person to restart panes by hand", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		const repo = projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const session = updateSession(mac, repo, "2026-12-20T01-00-00-000Z_pm-session.jsonl");
		ageUpdatePidRecord(mac);
		setUpdatePanes(mac, [
			{ pane_id: "w1:p1", label: "pm-repo", cwd: repo, focused: false, agent: "pi", agent_status: "idle", agent_session: { value: session } },
		]);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /restarted pm-repo \(pm\) on its own conversation/, "the refresh restarted the stale Manager and names it");
		assert.doesNotMatch(result.stdout, /restart each Manager pane with pm/, "the refresh no longer tells the person to restart panes by hand");
		const runs = herdrCalls(mac).filter((call) => call.startsWith("pane run "));
		assert.equal(runs.length, 2, `the restart is a quit and then a start: ${runs.join("; ")}`);
		assert.ok(runs[1].includes(`--session ${session}`), `the start resumes its own conversation: ${runs[1]}`);
	} finally {
		cleanUp(mac, releases);
	}
});

void test("with herdr unreadable, factory update still installs and succeeds and says in one line that no Manager was restarted", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		const repo = projectRepo(mac);
		installRelease(mac, "1.0", releases);
		releaseTree(releases, "1.1", "release 1.1\n");
		const session = updateSession(mac, repo, "2026-12-20T01-00-00-000Z_pm-session.jsonl");
		ageUpdatePidRecord(mac);
		setUpdatePanes(mac, [
			{ pane_id: "w1:p1", label: "pm-repo", cwd: repo, focused: false, agent: "pi", agent_status: "idle", agent_session: { value: session } },
		]);
		failHerdrList(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(JSON.parse(versionRecord(mac)), { version: "1.1", source: releases }, "the update installed despite herdr");
		const saying = result.stdout.split("\n").filter((line) => line.includes("no Manager was restarted because herdr could not be read"));
		assert.equal(saying.length, 1, `one line says no Manager was restarted because herdr could not be read: ${result.stdout}`);
		assert.equal(herdrCalls(mac).filter((call) => call.startsWith("pane run ")).length, 0, "nothing was restarted");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("with the stale Manager restart helper missing, factory update --extensions still succeeds and names the helper, not herdr, as what could not run", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		installRelease(mac, "1.0", releases);
		rmSync(join(factoryRoot(mac), "bin", "restart-stale-managers"));

		const result = runUpdate(mac, JSON.stringify({ runs: [] }), ["update", "--extensions"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /stale Manager restart helper/, `the output names the helper that could not run: ${result.stdout}`);
		assert.doesNotMatch(result.stdout, /no Manager was restarted because herdr could not be read/, "a missing helper is never blamed on herdr");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("one pane whose restart fails first is named by factory update, does not fail the update, and does not stop the other restart", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		const repo = projectRepo(mac);
		installRelease(mac, "1.0", releases);
		releaseTree(releases, "1.1", "release 1.1\n");
		const first = updateSession(mac, repo, "2026-12-20T01-00-00-000Z_pm-session.jsonl");
		const second = updateSession(mac, repo, "2026-12-20T02-00-00-000Z_pm-other-session.jsonl");
		ageUpdatePidRecord(mac);
		// The refused pane stands first, so the other Manager restarting after it proves the update goes on past a failure.
		setUpdatePanes(mac, [
			{ pane_id: "w1:p2", label: "pm-other", cwd: repo, focused: false, agent: "pi", agent_status: "idle", agent_session: { value: second } },
			{ pane_id: "w1:p1", label: "pm-repo", cwd: repo, focused: false, agent: "pi", agent_status: "idle", agent_session: { value: first } },
		]);
		failHerdrStart(mac, "w1:p2");

		const result = runUpdate(mac, JSON.stringify({ runs: [] }));

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(JSON.parse(versionRecord(mac)), { version: "1.1", source: releases }, "the update installed despite the failed restart");
		assert.match(result.stdout, /restarted pm-repo \(pm\)/, "the other Manager still restarted");
		assert.match(result.stdout, /could not restart pm-other/, "the failed pane is named in the output");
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

void test("with a Run running, factory update refuses, names the Run, and changes nothing", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const before = versionRecord(mac);
		const glossary = join(releaseDir(mac), "GLOSSARY.md");
		const glossaryBefore = readFileSync(glossary, "utf8");

		const result = runUpdate(mac, JSON.stringify({ runs: [{ id: "abc123", status: "running" }] }));
		assert.notEqual(result.status, 0, "a Run in flight refuses");
		assert.match(`${result.stdout}${result.stderr}`, /abc123/, "the refusal names the Run it waits for");
		assert.equal(versionRecord(mac), before, "the version record is unchanged");
		assert.equal(readFileSync(glossary, "utf8"), glossaryBefore, "the release folder is unchanged");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("with a Run paused, factory update refuses, names the Run, and changes nothing", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const before = versionRecord(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [{ id: "def456", status: "paused" }] }));
		assert.notEqual(result.status, 0, "a paused Run refuses");
		assert.match(`${result.stdout}${result.stderr}`, /def456/, "the refusal names the Run it waits for");
		assert.equal(versionRecord(mac), before, "the version record is unchanged");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("with a Run pending, factory update refuses, names the Run, and changes nothing", () => {
	// A pending Run is about to start on a busy checkout, so an update under
	// it breaks it exactly as an update under a running Run does.
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);
		const before = versionRecord(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [{ id: "ghi789", status: "pending" }] }));
		assert.notEqual(result.status, 0, "a pending Run refuses");
		assert.match(`${result.stdout}${result.stderr}`, /ghi789 \(pending\)/, "the refusal names the pending Run it waits for");
		assert.equal(versionRecord(mac), before, "the version record is unchanged");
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

void test("on a Mac with no registered project, a Run in flight still refuses factory update, naming the Run", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		installRelease(mac, "1.0", releases);
		// No project is registered either, as in the test above: the projects file is emptied.
		writeFileSync(join(mac.home, ".config", "factory", "projects"), "");
		const before = versionRecord(mac);

		const result = runUpdate(mac, JSON.stringify({ runs: [{ id: "unregistered1", status: "running" }] }));
		assert.notEqual(result.status, 0, "a Run in flight refuses even with no project registered");
		assert.match(`${result.stdout}${result.stderr}`, /unregistered1 \(running\)/, "the refusal names the Run it waits for");
		assert.doesNotMatch(`${result.stdout}${result.stderr}`, /Archon could not be read/, "a missing project is never blamed on Archon");
		assert.equal(versionRecord(mac), before, "the version record is unchanged");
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
				{ folder: runsFolder(mac), args: "update --extensions" },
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

void test("with a Run in flight, factory update --extensions refreshes the Managers, leaves the Runs' extensions alone saying so, and still refreshes the model catalogs", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);

		const result = runUpdate(mac, JSON.stringify({ runs: [{ id: "abc123", status: "running" }] }), ["update", "--extensions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			piCalls(mac),
			[
				{ folder: managersFolder(mac), args: "update --extensions" },
				{ folder: managersFolder(mac), args: "update --models" },
				{ folder: runsFolder(mac), args: "update --models" },
			],
			"the Managers' folder is refreshed, the Runs' extensions are never touched while a Run is in flight, and both model catalogs still refresh because that rewrite interrupts no session",
		);
		assertDecoyPiNeverRan(mac);
		assert.match(result.stdout, /Runs' extensions: skipped/, "the output says plainly that the Runs were skipped");
		assert.match(result.stdout, /abc123/, "the output names the Run in flight");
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
				`${runsFolder(mac)} update --extensions`,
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

void test("with a paused Run, factory update --extensions leaves the Runs' extensions alone and still refreshes the model catalogs", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);

		const result = runUpdate(mac, JSON.stringify({ runs: [{ id: "def456", status: "paused" }] }), ["update", "--extensions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			piCalls(mac),
			[
				{ folder: managersFolder(mac), args: "update --extensions" },
				{ folder: managersFolder(mac), args: "update --models" },
				{ folder: runsFolder(mac), args: "update --models" },
			],
			"a Run waiting at a Human gate resumes onto the same helpers, so its extensions are left alone while its model catalog still refreshes",
		);
		assert.match(result.stdout, /Runs' extensions: skipped/, "the output says plainly that the Runs were skipped");
		assert.match(result.stdout, /def456/, "the output names the paused Run in flight");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("with a pending Run, factory update --extensions leaves the Runs' extensions alone and still refreshes the model catalogs", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);

		const result = runUpdate(mac, JSON.stringify({ runs: [{ id: "ghi789", status: "pending" }] }), ["update", "--extensions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			piCalls(mac),
			[
				{ folder: managersFolder(mac), args: "update --extensions" },
				{ folder: managersFolder(mac), args: "update --models" },
				{ folder: runsFolder(mac), args: "update --models" },
			],
			"a pending Run is about to start, so refreshing its helpers under it is never safe, while its model catalog still refreshes",
		);
		assert.match(result.stdout, /Runs' extensions: skipped/, "the output says plainly that the Runs were skipped");
		assert.match(result.stdout, /ghi789 \(pending\)/, "the output names the pending Run it waited for");
	} finally {
		cleanUp(mac, releases);
	}
});

void test("when Archon cannot be read, factory update --extensions leaves the Runs' extensions alone and still refreshes the model catalogs", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		projectRepo(mac);
		installRelease(mac, "1.0", releases);

		const result = runUpdate(mac, "this is not JSON", ["update", "--extensions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			piCalls(mac),
			[
				{ folder: managersFolder(mac), args: "update --extensions" },
				{ folder: managersFolder(mac), args: "update --models" },
				{ folder: runsFolder(mac), args: "update --models" },
			],
			"a check that cannot see the state treats a Run as in flight for extensions, while the model catalogs still refresh",
		);
		assert.match(result.stdout, /Runs' extensions: skipped, because Archon could not be read/, "the output says Archon could not be read");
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
				{ folder: runsFolder(mac), args: "update --extensions" },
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

void test("on a Mac with no registered project, a Run in flight still holds factory update --extensions back from the Runs' folder, naming the Run", () => {
	const mac = makeMac({});
	const releases = releasesRoot();

	try {
		installRelease(mac, "1.0", releases);
		// No project is registered either, as in the test above: the projects file is emptied.
		writeFileSync(join(mac.home, ".config", "factory", "projects"), "");
		const outside = join(dirname(mac.home), "outside");
		mkdirSync(outside, { recursive: true });

		const result = runUpdate(
			mac,
			JSON.stringify({ runs: [{ id: "unregistered1", status: "running" }] }),
			["update", "--extensions"],
			outside,
		);

		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			piCalls(mac),
			[
				{ folder: managersFolder(mac), args: "update --extensions" },
				{ folder: managersFolder(mac), args: "update --models" },
				{ folder: runsFolder(mac), args: "update --models" },
			],
			"the fallback folder reads Archon's Runs, so a Run in flight holds the Runs' extensions back while its model catalog still refreshes",
		);
		assert.match(result.stdout, /Runs' extensions: skipped, because a Run is still in flight/, "the output says a Run is still in flight");
		assert.match(result.stdout, /unregistered1/, "the output names the Run in flight");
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
				{ folder: runsFolder(mac), args: "update --extensions" },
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
