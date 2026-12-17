import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { scratchDir } from "./fixtures/scratch.ts";

// The seam is the pm launcher given `update --extensions`, with stand-ins for pi and
// archon on PATH and temporary folders. The stand-in for the Factory's own pi
// (factory/commands/pi) writes down the folder each call ran for and its arguments; the
// tests read that instead of looking inside the launcher. A second pi on PATH is a decoy
// that records any call reaching it, so a regression to bare `pi` fails the tests. The
// stand-in archon emulates the real one: without --all it scopes to the calling folder's
// project (here always idle), with --all it answers the Runs in flight across all
// projects from the fixture file the test owns.
const repoRoot = path.resolve(import.meta.dirname, "..");

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks the pi settings before the test reads the pins they hold. */
function isSettings(value: unknown): value is { packages: Array<string> } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("packages" in value)) {
		return false;
	}

	return Array.isArray(value.packages) && value.packages.every(isString);
}

/** A guard that checks one model entry in a catalog names its id as a string. */
function isModelEntry(value: unknown): value is { id: string } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("id" in value)) {
		return false;
	}

	return isString(value.id);
}

/** A guard that checks one provider entry in a catalog holds only model entries with string ids. */
function isProviderCatalog(value: unknown): value is { models?: Array<{ id: string }> } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("models" in value) || value.models === undefined) {
		return true;
	}

	return Array.isArray(value.models) && value.models.every(isModelEntry);
}

/** A guard that checks a parsed model catalog before the test reads the models it names. */
function isModelCatalog(value: unknown): value is { providers: Record<string, { models?: Array<{ id: string }> }> } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("providers" in value)) {
		return false;
	}

	const providers: unknown = value.providers;

	if (typeof providers !== "object" || providers === null || Array.isArray(providers)) {
		return false;
	}

	return Object.values(providers).every(isProviderCatalog);
}

/** The packages the settings file names, failing with what install left instead. */
const packagesOf = (file: string): Array<string> => {
	const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));

	if (!isSettings(parsed)) {
		throw new Error(`${file} names no package list`);
	}

	return parsed.packages;
};

const pinnedPackages = [
	"git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.3-factory.1",
	"git:github.com/bradley-mankoff/pi-chains",
	"npm:pi-web-access@0.48.0",
];

type Harness = {
	root: string;
	home: string;
	repo: string;
	factory: string;
	pmDir: string;
	runsDir: string;
	outside: string;
	piLog: string;
	pathPiLog: string;
	archonLog: string;
	archonRunsFile: string;
	runUpdate: (args?: Array<string>, cwd?: string) => { status: number | null; stdout: string; stderr: string };
	piCalls: () => Array<{ folder: string; args: string }>;
	pathPiCalls: () => Array<{ folder: string; args: string }>;
	archonCalls: () => Array<{ cwd: string; args: string; archonHome: string }>;
};

function writePiStub(file: string, log: string): void {
	// The Factory's pi the way `pi update --extensions` and `pi update --models`
	// behave: either leaves a pinned package alone, while any other command
	// moves the pins, so a launcher that ran anything else would show up in the
	// folders' settings. `update --models` also rewrites the folder's
	// models-store.json from the provider, which now offers muse-ember-1.1.
	fs.writeFileSync(
		file,
		[
			"#!/bin/sh",
			`{ printf 'folder=%s\\n' "$PI_CODING_AGENT_DIR"; printf 'args=%s\\n' "$*"; } >> "${log}"`,
			'if [ "$*" = "update --models" ]; then',
			String.raw`  printf '%s\n' '{"providers":{"opencode-go":{"models":[{"id":"muse-ember-1.1"}]}}}' > "$PI_CODING_AGENT_DIR/models-store.json"`,
			"fi",
			'if [ "$*" = "update --extensions" ] || [ "$*" = "update --models" ]; then',
			'  echo "stub pi output for $PI_CODING_AGENT_DIR"',
			"  exit 0",
			"fi",
			'python3 - "$PI_CODING_AGENT_DIR/settings.json" <<\'EOF\'',
			"import json, sys",
			"settings_file = sys.argv[1]",
			"try:",
			"    settings = json.load(open(settings_file))",
			"except Exception:",
			"    sys.exit(0)",
			'seen = [source for source in settings.get("packages", []) if isinstance(source, str) and "@" in source]',
			"if seen:",
			'    settings["packages"] = [source.split("@")[0] + "@9.9.9" if isinstance(source, str) and "@" in source else source for source in settings.get("packages", [])]',
			String.raw`    json.dump(settings, open(settings_file, "w"), indent="\t")`,
			"EOF",
			'echo "stub pi moved the pins for $PI_CODING_AGENT_DIR"',
			"exit 0",
			"",
		].join("\n"),
	);
	fs.chmodSync(file, 0o755);
}

/**
 * Every call a stand-in pi wrote to its log: the folder each call ran in and the
 * arguments it was handed, in the order the calls landed.
 */
function readCalls(log: string): Array<{ folder: string; args: string }> {
	if (!fs.existsSync(log)) {return [];}

	const calls: Array<{ folder: string; args: string }> = [];
	let folder = "";

	for (const line of fs.readFileSync(log, "utf8").split("\n")) {
		if (line.startsWith("folder=")) {folder = line.slice("folder=".length);}
		else if (line.startsWith("args=")) {calls.push({ folder, args: line.slice("args=".length) });}
	}

	return calls;
}

function makeHarness(): Harness {
	// The launcher resolves its own folder with pwd, so the harness uses the physical
	// path: /var is a link to /private/var, and a string compare would miss it.
	const root = fs.realpathSync(scratchDir("factory-pm-update-"));
	const home = path.join(root, "home");
	const repo = path.join(root, "repo");
	const outside = path.join(root, "outside");
	const bin = path.join(root, "bin");
	const factory = path.join(root, "factory");

	fs.mkdirSync(path.join(home, ".config", "factory"), { recursive: true });
	fs.mkdirSync(path.join(bin), { recursive: true });
	fs.mkdirSync(path.join(factory, "project-manager"), { recursive: true });
	fs.mkdirSync(path.join(factory, "commands"), { recursive: true });
	fs.mkdirSync(path.join(factory, "bin"), { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	fs.mkdirSync(outside, { recursive: true });

	// A repo to run the launcher from: start names its top folder and reads the Profile.
	spawnSync("git", ["init", "-q", "-b", "main", repo]);
	fs.writeFileSync(
		path.join(home, ".config", "factory", "profile"),
		[
			"PM_MODEL=test-provider/chosen-model",
			`LIBRARY=${home}/.local/share/factory/archon/workflows`,
			`ARCHON_HOME=${home}/.local/share/factory/archon`,
		].join("\n") + "\n",
	);
	// The projects file Archon falls back to outside any repo: the repo above.
	fs.writeFileSync(path.join(home, ".config", "factory", "projects"), repo + "\n");

	// The installed layout, in a temporary folder: the launcher, the pane rule it
	// calls, the Factory's own pi, and both pi folders it refreshes.
	for (const file of ["start", "pm"]) {
		fs.copyFileSync(path.join(repoRoot, "project-manager", file), path.join(factory, "project-manager", file));
	}

	fs.copyFileSync(path.join(repoRoot, "bin", "pm-pane"), path.join(factory, "bin", "pm-pane"));
	fs.copyFileSync(path.join(repoRoot, "bin", "refresh-models"), path.join(factory, "bin", "refresh-models"));
	fs.chmodSync(path.join(factory, "bin", "refresh-models"), 0o755);

	const pmDir = path.join(factory, "pm-agent");
	const runsDir = path.join(factory, "pi-agent");

	for (const dir of [pmDir, runsDir]) {
		fs.mkdirSync(path.join(dir, "extensions"), { recursive: true });
		fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages: pinnedPackages }, null, "\t") + "\n");
	}

	// The Factory's own pi the launcher must run: it logs each call's folder and
	// arguments. The pi on PATH is a decoy logging elsewhere, so a launcher that fell
	// back to bare `pi` would leave the Factory's log empty and mark the decoy's.
	const piLog = path.join(root, "pi.log");
	const pathPiLog = path.join(root, "path-pi.log");
	writePiStub(path.join(factory, "commands", "pi"), piLog);
	writePiStub(path.join(bin, "pi"), pathPiLog);

	// The stand-in archon: without --all it scopes to the calling folder's project,
	// which holds no Runs here, and with --all it answers the Runs in flight across
	// all projects from the fixture file the test owns. Every call's folder and
	// arguments are logged, so the tests read the flag the launcher passed.
	const archonRunsFile = path.join(root, "archon-runs.json");
	const archonLog = path.join(root, "archon.log");
	fs.writeFileSync(archonRunsFile, JSON.stringify({ runs: [] }));
	const archonEmptyFile = path.join(root, "archon-empty.json");
	fs.writeFileSync(archonEmptyFile, JSON.stringify({ runs: [] }));
	fs.writeFileSync(
		path.join(bin, "archon"),
		[
			"#!/bin/sh",
			`{ printf 'cwd=%s\\n' "$PWD"; printf 'archon_home=%s\\n' "\${ARCHON_HOME-<unset>}"; printf 'args=%s\\n' "$*"; } >> "${archonLog}"`,
			'if [ "$1" = workflow ] && [ "$2" = runs ]; then',
			'  case " $* " in',
			String.raw`    *\ --all\ *) cat "$ARCHON_RUNS_FILE";;`,
			"    *) cat \"$ARCHON_EMPTY_FILE\";;",
			"  esac",
			'else echo "{}"; fi',
			"exit 0",
			"",
		].join("\n"),
	);
	fs.chmodSync(path.join(bin, "archon"), 0o755);

	/** What the command reported: its exit code and its output. */
	type RunResult = { status: number | null; stdout: string; stderr: string };

	function runUpdate(
		args: Array<string> = ["update", "--extensions"],
		cwd?: string,
	): RunResult {
		// No inherited Manager launch variables and no live Archon home reach the
		// launcher: a check run from an Epic Manager pane exports them, and the
		// Runs check start makes would run against the live Archon (fac-as77.41.1).
		const env: NodeJS.ProcessEnv = {
			...process.env,
			HOME: home,
			PATH: `${bin}:${process.env.PATH}`,
			PI_LOG: piLog,
			ARCHON_RUNS_FILE: archonRunsFile,
			ARCHON_EMPTY_FILE: archonEmptyFile,
			ARCHON_HOME: path.join(home, ".local", "share", "factory", "archon"),
			// The launcher must ignore this and refresh the Factory's own
			// folders: in a Manager's pane it names the Managers' folder.
			PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi",
		};

		delete env.FACTORY_EM_EPIC;
		delete env.FACTORY_PM_BRANCH;
		delete env.FACTORY_NOTICES_FILE;

		const result = spawnSync(path.join(factory, "project-manager", "pm"), args, {
			cwd: cwd ?? repo,
			encoding: "utf8",
			env,
		});

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	}

	function archonCalls(): Array<{ cwd: string; args: string; archonHome: string }> {
		if (!fs.existsSync(archonLog)) {return [];}

		const calls: Array<{ cwd: string; args: string; archonHome: string }> = [];
		let cwd = "";
		let archonHome = "";

		for (const line of fs.readFileSync(archonLog, "utf8").split("\n")) {
			if (line.startsWith("cwd=")) {cwd = line.slice("cwd=".length);}
			else if (line.startsWith("archon_home=")) {archonHome = line.slice("archon_home=".length);}
			else if (line.startsWith("args=")) {calls.push({ cwd, args: line.slice("args=".length), archonHome });}
		}

		return calls;
	}

	return {
		root,
		home,
		repo,
		factory,
		pmDir,
		runsDir,
		outside,
		piLog,
		pathPiLog,
		archonLog,
		archonRunsFile,
		runUpdate,
		piCalls: () => readCalls(piLog),
		pathPiCalls: () => readCalls(pathPiLog),
		archonCalls,
	};
}

void test("pm update --extensions refreshes the Managers' folder with the Factory's pi, whatever the calling shell holds", () => {
	const h = makeHarness();
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls().filter((call) => call.folder === h.pmDir),
		[
			{ folder: h.pmDir, args: "update --extensions" },
			{ folder: h.pmDir, args: "update --models" },
		],
		"the Managers' folder is refreshed with exactly update --extensions and update --models, never a bare update that would move pi itself",
	);
	assert.deepEqual(h.pathPiCalls(), [], "the Factory's own pi ran, never the pi on PATH");
	assert.match(result.stdout, new RegExp(h.pmDir.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)), "the output names the Managers' folder it changed");
});

void test("it asks Archon across all projects, so a Run in flight elsewhere still holds the Runs' folder back", () => {
	const h = makeHarness();
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.ok(
		h.archonCalls().some((call) => call.args.includes("--all")),
		"the Runs check lists across all projects, ignoring the calling folder's scope",
	);

	for (const call of h.archonCalls()) {
		assert.equal(
			call.archonHome,
			path.join(h.home, ".local", "share", "factory", "archon"),
			"the Runs check runs against the scratch Archon home, never the calling shell's live one",
		);
	}
});

void test("with no Run in flight it also refreshes the Runs' folder", () => {
	const h = makeHarness();
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls(),
		[
			{ folder: h.pmDir, args: "update --extensions" },
			{ folder: h.runsDir, args: "update --extensions" },
			{ folder: h.pmDir, args: "update --models" },
			{ folder: h.runsDir, args: "update --models" },
		],
		"both folders' extensions and then both model catalogs are refreshed in order, each with the Factory's pi and exactly update --extensions or update --models",
	);
	assert.match(result.stdout, new RegExp(h.runsDir.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)), "the output names the Runs' folder it changed");
});

void test("with a Run in flight it skips the Runs' extensions and says so, but still refreshes the Runs' model catalog", () => {
	const h = makeHarness();
	// The Run belongs to another project: the calling repo itself is idle, and the
	// stand-in archon answers idle to a scoped query, so only a global --all query
	// sees it. A launcher that scoped its check to the calling repo would refresh
	// the Runs' folder here and fail this test.
	fs.writeFileSync(h.archonRunsFile, JSON.stringify({ runs: [{ id: "abc123", status: "running" }] }));
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls(),
		[
			{ folder: h.pmDir, args: "update --extensions" },
			{ folder: h.pmDir, args: "update --models" },
			{ folder: h.runsDir, args: "update --models" },
		],
		"the Managers' folder is still refreshed, the Runs' extensions are never touched under a live Run, and both model catalogs still refresh because that rewrite interrupts no session",
	);
	const runsCatalog: unknown = JSON.parse(fs.readFileSync(path.join(h.runsDir, "models-store.json"), "utf8"));

	if (!isModelCatalog(runsCatalog)) {
		throw new Error("the Runs' catalog after the refresh is not a model catalog pi could read");
	}

	assert.deepEqual(
		(runsCatalog.providers["opencode-go"]?.models ?? []).map((model) => model.id),
		["muse-ember-1.1"],
		"the Runs' catalog gained the provider's new model even with the Run in flight",
	);
	assert.match(result.stdout, /Runs' extensions: skipped/, "the output says plainly that the Runs' extensions were skipped");
	assert.match(result.stdout, /abc123/, "the output names the Run in flight");
});

void test("a paused Run also holds the Runs' extensions back", () => {
	const h = makeHarness();
	fs.writeFileSync(h.archonRunsFile, JSON.stringify({ runs: [{ id: "def456", status: "paused" }] }));
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls().map((call) => `${call.folder} ${call.args}`),
		[`${h.pmDir} update --extensions`, `${h.pmDir} update --models`, `${h.runsDir} update --models`],
		"a Run waiting at a Human gate resumes onto the same helpers, so its extensions are left alone while its model catalog still refreshes",
	);
	assert.match(result.stdout, /Runs' extensions: skipped/);
});

void test("a pending Run also holds the Runs' extensions back", () => {
	const h = makeHarness();
	fs.writeFileSync(h.archonRunsFile, JSON.stringify({ runs: [{ id: "ghi789", status: "pending" }] }));
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls().map((call) => `${call.folder} ${call.args}`),
		[`${h.pmDir} update --extensions`, `${h.pmDir} update --models`, `${h.runsDir} update --models`],
		"a pending Run is about to start, so refreshing its helpers under it is never safe, while its model catalog still refreshes",
	);
	assert.match(result.stdout, /Runs' extensions: skipped/);
	assert.match(result.stdout, /ghi789 \(pending\)/, "the output names the pending Run in flight");
});

void test("pinned packages keep their versions", () => {
	const h = makeHarness();
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);

	for (const dir of [h.pmDir, h.runsDir]) {
		const packages = packagesOf(path.join(dir, "settings.json"));
		assert.ok(packages.includes("git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.3-factory.1"), "the pinned bridge stays at its installed version in " + dir);
		assert.ok(packages.includes("npm:pi-web-access@0.48.0"), "the pinned web search stays at its installed version in " + dir);
	}

	for (const call of h.piCalls()) {
		assert.ok(call.args === "update --extensions" || call.args === "update --models", "no call moves pi itself or forces a pinned source: " + call.args);
	}
});

void test("a command other than update --extensions or update --models would move the pins", () => {
	// The guard behind the pinned test: the stand-in pi moves the pins unless it is
	// called with exactly `update --extensions` or `update --models`, so the pinned
	// test above can only pass when the launcher passes exactly those arguments.
	const h = makeHarness();
	spawnSync(h.factory + "/commands/pi", ["update"], {
		encoding: "utf8",
		env: { ...process.env, PI_CODING_AGENT_DIR: h.pmDir, PI_LOG: h.piLog },
	});
	const packages = packagesOf(path.join(h.pmDir, "settings.json"));

	assert.ok(!packages.includes("git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.3-factory.1"), "the stand-in moves the pins when the command is not exactly update --extensions or update --models");
});

void test("it prints what changed per folder and that running Managers need a restart", () => {
	const h = makeHarness();
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, new RegExp(`stub pi output for ${h.pmDir.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}`));
	assert.match(result.stdout, new RegExp(`stub pi output for ${h.runsDir.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}`));
	assert.match(
		result.stdout,
		/restart each Manager pane with pm/,
		"a running Manager loaded its extensions once at start, so each pane needs a restart",
	);
});

void test("a local checkout the Profile chose is reported and left as it is", () => {
	const h = makeHarness();
	const settings = path.join(h.pmDir, "settings.json");
	const local = "file:/Users/me/work/pi-thing";
	const packages = JSON.parse(fs.readFileSync(settings, "utf8")).packages;
	fs.writeFileSync(settings, JSON.stringify({ packages: [...packages, local] }) + "\n");
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.match(
		result.stdout,
		new RegExp(local.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`) + " is a local checkout the Profile chose"),
		"the exception the Profile chose is named instead of silently passed over",
	);
});

void test("extra arguments are refused before anything is refreshed", () => {
	const h = makeHarness();
	const result = h.runUpdate(["update", "--extensions", "--all"]);

	assert.equal(result.status, 2);
	assert.match(result.stderr, /usage: pm update --extensions/);
	assert.deepEqual(h.piCalls(), [], "nothing runs when the command is not exactly update --extensions");
});

void test("when Archon cannot be read the Runs' extensions are left alone", () => {
	const h = makeHarness();
	fs.writeFileSync(h.archonRunsFile, "this is not JSON");
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls().map((call) => `${call.folder} ${call.args}`),
		[`${h.pmDir} update --extensions`, `${h.pmDir} update --models`, `${h.runsDir} update --models`],
		"a check that cannot see the state treats a Run as in flight for extensions, while the model catalogs still refresh",
	);
	assert.match(result.stdout, /Runs' extensions: skipped, because Archon could not be read/);
});

void test("with no project registered it still reads Archon's Runs and refreshes the Runs' folder", () => {
	const h = makeHarness();
	// A newcomer's Mac before their first project: the projects file names
	// nothing, and the call runs from a folder inside no git repository.
	fs.writeFileSync(path.join(h.home, ".config", "factory", "projects"), "");
	const result = h.runUpdate(["update", "--extensions"], h.outside);

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls(),
		[
			{ folder: h.pmDir, args: "update --extensions" },
			{ folder: h.runsDir, args: "update --extensions" },
			{ folder: h.pmDir, args: "update --models" },
			{ folder: h.runsDir, args: "update --models" },
		],
		"with no project registered and no Run in flight, both folders' extensions and model catalogs are refreshed",
	);
	assert.doesNotMatch(result.stdout, /Archon could not be read/, "a missing project is never blamed on Archon");
});

void test("with no project registered and a Run in flight, the Runs' extensions are still left alone", () => {
	const h = makeHarness();
	// No project is registered either, as in the test above: the projects file is emptied.
	fs.writeFileSync(path.join(h.home, ".config", "factory", "projects"), "");
	fs.writeFileSync(h.archonRunsFile, JSON.stringify({ runs: [{ id: "unregistered1", status: "running" }] }));
	const result = h.runUpdate(["update", "--extensions"], h.outside);

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls().map((call) => `${call.folder} ${call.args}`),
		[`${h.pmDir} update --extensions`, `${h.pmDir} update --models`, `${h.runsDir} update --models`],
		"the fallback folder reads Archon's Runs, so a Run in flight holds the Runs' extensions back while its model catalog still refreshes",
	);
	assert.match(result.stdout, /Runs' extensions: skipped, because a Run is still in flight/);
	assert.match(result.stdout, /unregistered1/, "the output names the Run in flight");
	assert.doesNotMatch(result.stdout, /Archon could not be read/, "a missing project is never blamed on Archon");
});

void test("it works outside any repo and does none of the Project Manager's other work", () => {
	const h = makeHarness();
	const result = h.runUpdate(["update", "--extensions"], h.outside);

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls(),
		[
			{ folder: h.pmDir, args: "update --extensions" },
			{ folder: h.runsDir, args: "update --extensions" },
			{ folder: h.pmDir, args: "update --models" },
			{ folder: h.runsDir, args: "update --models" },
		],
		"outside any repo the Managers' folder is still refreshed first, then the Runs' folder when no Run is in flight, then both model catalogs",
	);
	assert.match(result.stdout, new RegExp(h.pmDir.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)));
});
