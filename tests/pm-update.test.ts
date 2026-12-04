import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The seam is the pm launcher given `update --extensions`, with stand-ins for pi and
// archon on PATH and temporary folders. The stand-in pi writes down the folder each
// call ran for and its arguments; the tests read that instead of looking inside the
// launcher. The stand-in archon answers `workflow runs --all --json` from a fixture
// file the test writes, so each test names the Runs in flight.
const repoRoot = path.resolve(import.meta.dirname, "..");

const managerPackages = [
	"npm:pi-claude-bridge@0.13.2",
	"git:github.com/bradley-mankoff/pi-chains",
	"npm:pi-web-access@0.48.0",
];

const runPackages = [
	"npm:pi-claude-bridge@0.13.2",
	"git:github.com/bradley-mankoff/pi-chains",
	"npm:pi-web-access@0.48.0",
];

type Harness = {
	root: string;
	home: string;
	repo: string;
	factory: string;
	pmDir: string;
	runDir: string;
	piLog: string;
	archonRunsFile: string;
	runUpdate: (args?: Array<string>) => { status: number | null; stdout: string; stderr: string };
	piCalls: () => Array<{ folder: string; args: string }>;
};

function makeHarness(): Harness {
	// The launcher resolves its own folder with pwd, so the harness uses the physical
	// path: /var is a link to /private/var, and a string compare would miss it.
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "factory-pm-update-")));
	const home = path.join(root, "home");
	const repo = path.join(root, "repo");
	const bin = path.join(root, "bin");
	const factory = path.join(root, "factory");

	fs.mkdirSync(path.join(home, ".config", "factory"), { recursive: true });
	fs.mkdirSync(path.join(bin), { recursive: true });
	fs.mkdirSync(path.join(factory, "project-manager"), { recursive: true });
	fs.mkdirSync(path.join(factory, "bin"), { recursive: true });
	fs.mkdirSync(repo, { recursive: true });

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

	// The installed layout, in a temporary folder: the launcher, the pane rule it
	// calls, and both pi folders it refreshes.
	for (const file of ["start", "pm"]) {
		fs.copyFileSync(path.join(repoRoot, "project-manager", file), path.join(factory, "project-manager", file));
	}
	fs.copyFileSync(path.join(repoRoot, "bin", "pm-pane"), path.join(factory, "bin", "pm-pane"));

	const pmDir = path.join(factory, "pm-agent");
	const runDir = path.join(factory, "pi-agent");
	for (const [dir, packages] of [[pmDir, managerPackages], [runDir, runPackages]] as const) {
		fs.mkdirSync(path.join(dir, "extensions"), { recursive: true });
		fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ packages }, null, "\t") + "\n");
	}

	// The stand-in pi: it writes down the folder each call ran for and its arguments,
	// prints one line naming the folder, and changes nothing, the way `update
	// --extensions` leaves a pinned package alone.
	const piLog = path.join(root, "pi.log");
	fs.writeFileSync(
		path.join(bin, "pi"),
		[
			"#!/bin/sh",
			`{ printf 'folder=%s\\n' "$PI_CODING_AGENT_DIR"; printf 'args=%s\\n' "$*"; } >> "$PI_LOG"`,
			'echo "stub pi output for $PI_CODING_AGENT_DIR"',
			"exit 0",
			"",
		].join("\n"),
	);
	fs.chmodSync(path.join(bin, "pi"), 0o755);

	// The stand-in archon: it answers the Runs list from the fixture file the test owns.
	const archonRunsFile = path.join(root, "archon-runs.json");
	fs.writeFileSync(archonRunsFile, JSON.stringify({ runs: [] }));
	fs.writeFileSync(
		path.join(bin, "archon"),
		[
			"#!/bin/sh",
			'if [ "$1" = workflow ] && [ "$2" = runs ]; then cat "$ARCHON_RUNS_FILE"; else echo "{}"; fi',
			"exit 0",
			"",
		].join("\n"),
	);
	fs.chmodSync(path.join(bin, "archon"), 0o755);

	function runUpdate(args: Array<string> = ["update", "--extensions"]): {
		status: number | null;
		stdout: string;
		stderr: string;
	} {
		const result = spawnSync(path.join(factory, "project-manager", "pm"), args, {
			cwd: repo,
			encoding: "utf8",
			env: {
				...process.env,
				HOME: home,
				PATH: `${bin}:${process.env.PATH}`,
				PI_LOG: piLog,
				ARCHON_RUNS_FILE: archonRunsFile,
				// The launcher must ignore this and refresh the Factory's own
				// folders: in a Manager's pane it names the Managers' folder.
				PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi",
			},
		});

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	}

	function piCalls(): Array<{ folder: string; args: string }> {
		if (!fs.existsSync(piLog)) {return [];}
		const calls: Array<{ folder: string; args: string }> = [];
		let folder = "";

		for (const line of fs.readFileSync(piLog, "utf8").split("\n")) {
			if (line.startsWith("folder=")) {folder = line.slice("folder=".length);}
			else if (line.startsWith("args=")) {calls.push({ folder, args: line.slice("args=".length) });}
		}

		return calls;
	}

	return { root, home, repo, factory, pmDir, runDir, piLog, archonRunsFile, runUpdate, piCalls };
}

void test("pm update --extensions refreshes the Managers' folder with the Factory's pi, whatever the calling shell holds", () => {
	const h = makeHarness();
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls().filter((call) => call.folder === h.pmDir),
		[{ folder: h.pmDir, args: "update --extensions" }],
		"the Managers' folder is refreshed with exactly update --extensions, never a bare update that would move pi itself",
	);
	assert.match(result.stdout, new RegExp(h.pmDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the output names the Managers' folder it changed");
});

void test("with no Run in flight it also refreshes the Runs' folder", () => {
	const h = makeHarness();
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls(),
		[
			{ folder: h.pmDir, args: "update --extensions" },
			{ folder: h.runDir, args: "update --extensions" },
		],
		"both folders are refreshed in order, each with the Factory's pi and exactly update --extensions",
	);
	assert.match(result.stdout, new RegExp(h.runDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the output names the Runs' folder it changed");
});

void test("with a Run in flight it skips the Runs' folder and says so", () => {
	const h = makeHarness();
	fs.writeFileSync(h.archonRunsFile, JSON.stringify({ runs: [{ id: "abc123", status: "running" }] }));
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls(),
		[{ folder: h.pmDir, args: "update --extensions" }],
		"the Managers' folder is still refreshed, but the Runs' folder is never touched",
	);
	assert.match(result.stdout, /Runs' extensions: skipped/, "the output says plainly that the Runs were skipped");
	assert.match(result.stdout, /abc123/, "the output names the Run in flight");
});

void test("a paused Run also holds the Runs' folder back", () => {
	const h = makeHarness();
	fs.writeFileSync(h.archonRunsFile, JSON.stringify({ runs: [{ id: "def456", status: "paused" }] }));
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls().map((call) => call.folder),
		[h.pmDir],
		"a Run waiting at a Human gate resumes onto the same helpers, so the Runs' folder is left alone",
	);
	assert.match(result.stdout, /Runs' extensions: skipped/);
});

void test("pinned packages keep their versions", () => {
	const h = makeHarness();
	const before = [h.pmDir, h.runDir].map((dir) => fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	for (const [index, dir] of [h.pmDir, h.runDir].entries()) {
		assert.equal(
			fs.readFileSync(path.join(dir, "settings.json"), "utf8"),
			before[index],
			"the pinned bridge and web search stay at their installed versions in " + dir,
		);
	}
	for (const call of h.piCalls()) {
		assert.equal(call.args, "update --extensions", "no call moves pi itself or forces a pinned source");
	}
});

void test("it prints what changed per folder and that running Managers need a restart", () => {
	const h = makeHarness();
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, new RegExp(`stub pi output for ${h.pmDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
	assert.match(result.stdout, new RegExp(`stub pi output for ${h.runDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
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
		new RegExp(local.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " is a local checkout the Profile chose"),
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

void test("when Archon cannot be read the Runs' folder is left alone", () => {
	const h = makeHarness();
	fs.writeFileSync(h.archonRunsFile, "this is not JSON");
	const result = h.runUpdate();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.piCalls().map((call) => call.folder),
		[h.pmDir],
		"a check that cannot see the state treats a Run as in flight",
	);
	assert.match(result.stdout, /Runs' extensions: skipped, because Archon could not be read/);
});

