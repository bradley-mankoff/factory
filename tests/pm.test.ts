import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The seam is the pm command, run with stand-ins for pi and herdr on PATH. The stand-ins
// write down what the launcher asked them to do; the tests read that instead of looking
// inside the launcher.
const repoRoot = path.resolve(import.meta.dirname, "..");

type Launch = {
	cwd: string;
	args: Array<string>;
	env: Record<string, string>;
};

type Result = {
	status: number | null;
	stdout: string;
	stderr: string;
	capture: string;
};

function readLaunch(capture: string): Launch {
	const launch: Launch = { cwd: "", args: [], env: {} };

	for (const line of fs.readFileSync(capture, "utf8").split("\n")) {
		if (line.startsWith("cwd=")) {launch.cwd = line.slice("cwd=".length);}
		else if (line.startsWith("arg=")) {launch.args.push(line.slice("arg=".length));}
		else if (line.startsWith("env.")) {
			const [key, ...rest] = line.slice("env.".length).split("=");
			launch.env[key] = rest.join("=");
		}
	}

	return launch;
}

function makeHarness(options: { shippedSettings?: boolean; profile?: string; worktree?: boolean } = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "factory-pm-"));
	const home = path.join(root, "home");
	const repo = path.join(root, "repo");
	const bin = path.join(root, "bin");
	const herdrLog = path.join(root, "herdr.log");
	const archonLog = path.join(root, "archon.log");
	fs.mkdirSync(path.join(home, ".config", "factory"), { recursive: true });
	fs.mkdirSync(path.join(home, ".pi", "agent"), { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	// A branch for a Project Manager to lead, cut from the repo's main checkout the way
	// Archon cuts a Run's worktree. The main checkout stays on main.
	const worktree = path.join(root, "worktrees", "build-1");

	if (options.worktree) {
		fs.writeFileSync(path.join(repo, "README.md"), "the repo\n");
		execFileSync("git", ["-C", repo, "add", "README.md"]);
		execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "first"]);
		fs.mkdirSync(path.dirname(worktree), { recursive: true });
		execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", "build-1", worktree]);
	}

	fs.writeFileSync(
		path.join(home, ".config", "factory", "profile"),
		options.profile ??
			(options.shippedSettings
				? fs.readFileSync(path.join(repoRoot, "config", "profile"), "utf8")
				: [
					"# Settings the test chose, not the Factory's defaults.",
					"PM_MODEL=test-provider/chosen-model",
					"LIBRARY=$HOME/.local/share/factory/archon/workflows",
					"ARCHON_HOME=$HOME/.local/share/factory/archon",
					...(options.worktree ? ["WORKSPACE=worktree"] : []),
				].join("\n") + "\n"),
	);
	// Archon's own binary, at the Archon home the Profile names: a stand-in that writes down
	// the folder each call ran in and its arguments.
	const archon = path.join(home, ".local", "share", "factory", "archon", "bin", "archon");
	fs.mkdirSync(path.dirname(archon), { recursive: true });
	fs.writeFileSync(archon, `#!/bin/sh\nprintf '%s|%s\\n' "$PWD" "$*" >> "$ARCHON_LOG"\nexit 0\n`);
	fs.chmodSync(archon, 0o755);

	const pi = path.join(bin, "pi");
	fs.writeFileSync(
		pi,
		`#!/bin/sh
{
	printf 'cwd=%s\\n' "$PWD"
	printf 'env.PI_CODING_AGENT_DIR=%s\\n' "\${PI_CODING_AGENT_DIR-<unset>}"
	printf 'env.PI_CODING_AGENT_SESSION_DIR=%s\\n' "\${PI_CODING_AGENT_SESSION_DIR-<unset>}"
	printf 'env.PI_CHAINS_FILE=%s\\n' "\${PI_CHAINS_FILE-<unset>}"
	printf 'env.PI_SKIP_VERSION_CHECK=%s\\n' "\${PI_SKIP_VERSION_CHECK-<unset>}"
	printf 'env.LIBRARY=%s\\n' "\${LIBRARY-<unset>}"
	printf 'env.FACTORY_PM_AGENT=%s\\n' "\${FACTORY_PM_AGENT-<unset>}"
	printf 'env.WORKSPACE=%s\\n' "\${WORKSPACE-<unset>}"
	printf 'env.FACTORY_PM_BRANCH=%s\\n' "\${FACTORY_PM_BRANCH-<unset>}"
	printf 'env.FACTORY_DEMOS=%s\\n' "\${FACTORY_DEMOS-<unset>}"
	printf 'env.FACTORY_CHECK=%s\\n' "\${FACTORY_CHECK-<unset>}"
	printf 'env.FACTORY_NOTICES_FILE=%s\\n' "\${FACTORY_NOTICES_FILE-<unset>}"
	printf 'env.BEADS_BOARD_PORT=%s\\n' "\${BEADS_BOARD_PORT-<unset>}"
	for arg in "$@"; do printf 'arg=%s\\n' "$arg"; done
} > "$CAPTURE"
exit 0
`,
	);
	const herdr = path.join(bin, "herdr");
	fs.writeFileSync(
		herdr,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
	"pane list")
		[ "\${HERDR_LIST_EXIT:-0}" = 0 ] || exit "\${HERDR_LIST_EXIT:-1}"
		printf '{"result":{"panes":%s}}\n' "\${HERDR_PANES:-[]}"
		;;
esac
exit 0
`,
	);
	fs.chmodSync(pi, 0o755);
	fs.chmodSync(herdr, 0o755);

	const baseEnv: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(baseEnv)) {
		if (key.startsWith("HERDR_")) {delete baseEnv[key];}
	}

	// A Run of this repo carries FACTORY_CHECK in its own environment; a test that reads
	// a .env must see the file's value, never one inherited from the Run.
	delete baseEnv.FACTORY_CHECK;
	// A Project Manager's shell under the worktree shape names its workspace shape and the
	// branch it leads, and a Run's shell inherits them; start names both itself, so a test
	// reads what start named and never one inherited from the Run that runs it (fac-02k).
	delete baseEnv.WORKSPACE;
	delete baseEnv.FACTORY_PM_BRANCH;
	let count = 0;

	function childEnv(extraEnv: Record<string, string> = {}): NodeJS.ProcessEnv {
		return {
			...baseEnv,
			HOME: home,
			PATH: `${bin}:${process.env.PATH}`,
			HERDR_LOG: herdrLog,
			ARCHON_LOG: archonLog,
			// The launcher must replace this, not pass an inherited one through: a Project
			// Manager runs in the Factory's own pi folder (fac-0r6.1).
			PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi",
			FACTORY_DEMOS: "/inherited/demos",
			...extraEnv,
		};
	}

	// The three things a test ever varies: the extra environment, the folder and the
	// arguments, named at the call so a test never passes an empty placeholder to reach
	// the one after it.
	type RunOptions = {
		env?: Record<string, string>;
		cwd?: string;
		args?: Array<string>;
	};

	function run(file: string, { env = {}, cwd = repo, args = [] }: RunOptions = {}): Result {
		const capture = path.join(root, `capture-${++count}`);

		const result = spawnSync(file, args, {
			cwd,
			encoding: "utf8",
			env: childEnv({ CAPTURE: capture, ...env }),
		});

		return {
			status: result.status,
			stdout: result.stdout,
			stderr: result.stderr,
			capture,
		};
	}

	return { root, home, repo, worktree, herdrLog, archonLog, childEnv, run, readLaunch };
}

/** The Archon calls a launcher made: the folder each ran in, then its arguments. */
const archonCalls = (log: string): Array<string> => {
	const text = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim() : "";

	return text === "" ? [] : text.split("\n");
};

/** The check's text: one file, read by the launcher for --status-check and by the
 * extension for the two commands (fac-k10). */
const statusCheckText = (): string =>
	fs.readFileSync(path.join(repoRoot, "project-manager", "status-check.md"), "utf8").trim();

/** The arguments pi is started with under the test's Profile, before any message. The four
 * Manager extensions are not named here: they are linked into the Manager pi folder that
 * PI_CODING_AGENT_DIR names, so pi discovers them there (fac-0r6.1). */
const launcherArgs = [
	"--model",
	"test-provider/chosen-model",
	"--append-system-prompt",
	path.join(repoRoot, "project-manager", "instructions.md"),
	"--append-system-prompt",
	path.join(repoRoot, "GLOSSARY.md"),
];

void test("pm starts the Manager in the Factory's own pi folder, with the role and glossary appended", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, "");
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.repo));
	assert.deepEqual(launch.args, launcherArgs);
	assert.equal(
		launch.env.PI_CODING_AGENT_DIR,
		path.join(repoRoot, "pm-agent"),
		"a Manager loads the Factory's own folder, never the person's ~/.pi/agent",
	);
	assert.equal(launch.env.PI_SKIP_VERSION_CHECK, "1");
	assert.equal(
		launch.env.LIBRARY,
		path.join(h.home, ".local", "share", "factory", "archon", "workflows"),
	);
});

void test("project-manager/start with no arguments starts pi with no first message", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(h.readLaunch(result.capture).args, launcherArgs, "pi opens idle at its prompt");
});

void test("the check's file asks for the review the Bead describes", () => {
	assert.match(
		statusCheckText(),
		/review the claimed Beads and the Runs that ended, list the project's answered Asks you have not acted on yet/,
		"the words /status-check and --status-check send are the Bead's review",
	);
});

void test("pm --status-check starts pi with the check's text as its first message", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), { args: ["--status-check"] });

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.readLaunch(result.capture).args,
		[...launcherArgs, statusCheckText()],
		"the check's text is pi's last argument and the launcher's own flag is gone",
	);
});

void test("project-manager/start --status-check starts pi with the check's text too", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "start"), { args: ["--status-check"] });

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(h.readLaunch(result.capture).args, [...launcherArgs, statusCheckText()]);
});

void test("a first message given on the command line reaches pi unchanged", () => {
	const h = makeHarness();
	const first = "FactoryClaw: The Human asks you to get to work.";
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), { args: [first] });

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.readLaunch(result.capture).args,
		[...launcherArgs, first],
		"pi sends the Human's own message, and not a second one",
	);
});

void test("the Factory's settings start a Project Manager on the PM Chain, and the Chain sets its thinking level", () => {
	const h = makeHarness({ shippedSettings: true });
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "chain/pm"]);
	assert.ok(!launch.args.includes("--thinking"), "a thinking flag would override the Chain's level");
});

void test("a Project Manager takes its model and Workflow library from the Profile", () => {
	const h = makeHarness({ profile: "PM_MODEL=test-provider/from-the-profile\nLIBRARY=/elsewhere/workflows\n" });
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "test-provider/from-the-profile"]);
	assert.equal(launch.env.LIBRARY, "/elsewhere/workflows", "the Profile names the library, not a fixed path");
});

void test("start says how to make a Profile when the Mac has none", () => {
	const h = makeHarness();
	fs.rmSync(path.join(h.home, ".config", "factory", "profile"));

	const result = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(result.status, 2);
	assert.match(result.stderr, /no Profile at .*run scripts\/install\.sh/);
});

void test("pm run from a subfolder starts pi in the repo's top folder", () => {
	const h = makeHarness();
	const subfolder = path.join(h.repo, "src", "deep");
	fs.mkdirSync(subfolder, { recursive: true });

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), { cwd: subfolder });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).cwd, fs.realpathSync(h.repo));
});

void test("start points the Notices extension at the pane's Notice file and pi-links at the Profile's board port", () => {
	// The extension and the package read their own settings from the environment (fac-qpv.2.1,
	// fac-qpv.8.1): the Notice file is the one bin/tell-pm writes, and the board's port is the
	// Profile's.
	const h = makeHarness({ profile: "PM_MODEL=test-provider/chosen-model\nBOARD_PORT=3999\n" });

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" },
	});

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(
		launch.env.FACTORY_NOTICES_FILE,
		path.join(h.home, ".local", "share", "factory", "notices", "pm-repo.md"),
	);
	assert.equal(launch.env.BEADS_BOARD_PORT, "3999");
});

void test("in a herdr pane, pm renames the pane pm-<folder> and names the Project Manager with it", () => {
	const h = makeHarness();

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" },
	});

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.FACTORY_PM_AGENT, "pm-repo");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list", "pane rename w1:p1 pm-repo"]);
});

void test("an inherited live pane id never reaches herdr", () => {
	// A Run started from a Project Manager's pane inherits that pane's HERDR_PANE_ID. The
	// child's environment must carry none of it: start renames the pane it is given, so an
	// inherited id with a real herdr on PATH would rename the live Manager's pane (fac-v8yg).
	// The neighbouring test covers an explicit pane id reaching the stand-in.
	const savedPane = process.env.HERDR_PANE_ID;
	const savedEnv = process.env.HERDR_ENV;
	process.env.HERDR_PANE_ID = "w9:p9-live-canary";
	process.env.HERDR_ENV = "1";

	try {
		const h = makeHarness();
		const stub = path.join(h.root, "bin", "herdr");
		const which = spawnSync("sh", ["-c", "command -v herdr"], { encoding: "utf8", env: h.childEnv({}) });
		assert.equal(which.stdout.trim(), stub, "the child's herdr is the stand-in, never one outside it");
		const implicit = h.run(path.join(repoRoot, "project-manager", "start"));
		assert.equal(implicit.status, 0, implicit.stderr);
		const calls = fs.existsSync(h.herdrLog) ? fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean) : [];
		assert.ok(!calls.some((call) => call.includes("w9:p9-live-canary")), "no inherited pane id reaches herdr");
		assert.ok(!calls.some((call) => call.startsWith("pane rename")), "no inherited pane id is renamed");
	} finally {
		if (savedPane === undefined) {delete process.env.HERDR_PANE_ID;}
		else {process.env.HERDR_PANE_ID = savedPane;}
		if (savedEnv === undefined) {delete process.env.HERDR_ENV;}
		else {process.env.HERDR_ENV = savedEnv;}
	}
});

void test("with the worktree shape, start leads the worktree, names its pane pm-<worktree folder>, and registers the repo with Archon from its main checkout", () => {
	// The other Mac's Profile gives every Project Manager one worktree to lead (fac-qpv.6.5).
	// Archon finds a worktree's project only through the repo's main checkout, so start
	// registers that checkout before a Run starts: the stand-in Archon writes down where
	// the registration call ran.
	const h = makeHarness({ worktree: true });

	const result = h.run(path.join(repoRoot, "project-manager", "start"), {
		cwd: h.worktree,
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, `archon-register: registered ${fs.realpathSync(h.repo)} with Archon\n`);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.worktree), "the Project Manager leads the worktree, not the main checkout");
	assert.equal(launch.env.FACTORY_PM_AGENT, "pm-build-1");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list", "pane rename w1:p1 pm-build-1"]);
	assert.deepEqual(archonCalls(h.archonLog), [
		`${fs.realpathSync(h.repo)}|workflow run factory-register --no-worktree --base-branch main register`,
	]);
});

void test("with the worktree shape, start names the branch the Project Manager leads, so the wrapper starts its Runs from it", () => {
	// The archon wrapper adds --base to a fresh Run under the worktree shape (fac-02k);
	// the branch is the pane's own worktree branch, captured at start so a later cd in the
	// pane cannot change it.
	const h = makeHarness({ worktree: true });
	const result = h.run(path.join(repoRoot, "project-manager", "start"), { cwd: h.worktree });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_PM_BRANCH, "build-1");
});

void test("with the project shape, start names no Project Manager branch, so the wrapper leaves a Run on the repo's default", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_PM_BRANCH, "<unset>");
});

void test("with the worktree shape, start links the main checkout's .archon/.env into a worktree that has none, and reads it", () => {
	// A linked worktree holds only what is committed, so the project's uncommitted
	// .archon/.env is missing there and a Run started from the worktree would read an
	// empty FACTORY_CHECK. start links the main checkout's file in, one file behind a
	// symlink, so every Project Manager worktree gets the project's settings (fac-u2c).
	const h = makeHarness({ worktree: true });
	fs.mkdirSync(path.join(h.repo, ".archon"));
	fs.writeFileSync(path.join(h.repo, ".archon", ".env"), "FACTORY_CHECK=make-check\n");

	const result = h.run(path.join(repoRoot, "project-manager", "start"), { cwd: h.worktree });

	assert.equal(result.status, 0, result.stderr);
	const link = path.join(h.worktree, ".archon", ".env");
	assert.ok(fs.lstatSync(link).isSymbolicLink(), "one file: the worktree's .env is a symlink, not a copy");
	assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(h.repo, ".archon", ".env")));
	assert.equal(
		h.readLaunch(result.capture).env.FACTORY_CHECK,
		"make-check",
		"the linked settings reach the Project Manager's pi",
	);
});

void test("with the worktree shape, start leaves a worktree's own .archon/.env as it is", () => {
	const h = makeHarness({ worktree: true });
	fs.mkdirSync(path.join(h.repo, ".archon"));
	fs.writeFileSync(path.join(h.repo, ".archon", ".env"), "FACTORY_CHECK=the-main-checkouts-check\n");
	fs.mkdirSync(path.join(h.worktree, ".archon"));
	fs.writeFileSync(path.join(h.worktree, ".archon", ".env"), "FACTORY_CHECK=the-worktrees-own-check\n");

	const result = h.run(path.join(repoRoot, "project-manager", "start"), { cwd: h.worktree });

	assert.equal(result.status, 0, result.stderr);
	const own = path.join(h.worktree, ".archon", ".env");
	assert.ok(!fs.lstatSync(own).isSymbolicLink(), "the worktree's own file stays a file");
	assert.equal(fs.readFileSync(own, "utf8"), "FACTORY_CHECK=the-worktrees-own-check\n");
	assert.equal(h.readLaunch(result.capture).env.FACTORY_CHECK, "the-worktrees-own-check");
});

void test("the Profile's settings win when a project's .env names the same keys", () => {
	// A .env is read for the project's values, but PM_MODEL and WORKSPACE belong to the
	// Mac, so a project file that names them changes neither.
	const h = makeHarness({ profile: "PM_MODEL=test-provider/from-the-profile\nLIBRARY=/from/the/profile\n" });
	fs.mkdirSync(path.join(h.repo, ".archon"));
	fs.writeFileSync(path.join(h.repo, ".archon", ".env"), "PM_MODEL=test-provider/from-the-env\nWORKSPACE=worktree\n");

	const result = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.WORKSPACE, "project", "the shape stays the Mac's");
	assert.equal(launch.args[1], "test-provider/from-the-profile", "the model stays the Mac's");
});

void test("pm-pane prints a pane name herdr accepts whatever the folder is called", () => {
	// herdr agent names match [a-z][a-z0-9_-]{0,31}, so the folder is lowercased, any
	// other character becomes a dash, and the name stops at 32 characters.
	const cases: Array<[string, string]> = [
		["/Users/me/Developer/projects/factory", "pm-factory"],
		["/Users/me/Developer/My.Project_Name", "pm-my-project_name"],
		["/Users/me/Developer/My Project", "pm-my-project"],
		[`/Users/me/Developer/${"a".repeat(40)}`, `pm-${"a".repeat(29)}`],
	];

	for (const [folder, pane] of cases) {
		const printed = execFileSync(path.join(repoRoot, "bin", "pm-pane"), [folder], {
			encoding: "utf8",
		});

		assert.equal(printed, `${pane}\n`, folder);
	}
});

void test("project-manager/start starts the same Project Manager as pm", () => {
	const h = makeHarness();
	const viaPm = h.run(path.join(repoRoot, "project-manager", "pm"));
	const viaStart = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(viaPm.status, 0, viaPm.stderr);
	assert.equal(viaStart.status, 0, viaStart.stderr);
	assert.deepEqual(h.readLaunch(viaStart.capture), h.readLaunch(viaPm.capture));
});

void test("pm leaves the person's pi settings alone, so plain pi stays plain", () => {
	const h = makeHarness();
	const settings = path.join(h.home, ".pi", "agent", "settings.json");
	fs.writeFileSync(settings, '{"theme":"plain-test"}\n');
	const before = fs.readdirSync(path.join(h.home, ".pi", "agent")).sort();

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(fs.readFileSync(settings, "utf8"), '{"theme":"plain-test"}\n');
	assert.deepEqual(fs.readdirSync(path.join(h.home, ".pi", "agent")).sort(), before);
});

void test("pm keeps the project's settings but runs the Manager in the Factory's pi folder, not the Run folder", () => {
	const h = makeHarness();
	fs.mkdirSync(path.join(h.repo, ".archon"));
	fs.writeFileSync(
		path.join(h.repo, ".archon", ".env"),
		"PI_CODING_AGENT_DIR=/factory/pi-agent\nFACTORY_DEMOS=/factory/demos\n",
	);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.PI_CODING_AGENT_DIR, path.join(repoRoot, "pm-agent"));
	assert.equal(launch.env.FACTORY_DEMOS, "/factory/demos");
});

void test("start sets no session folder override, so Manager sessions stay in the Managers' sessions folder under pi 1.8.0", () => {
	// pi 1.8.0 resolves a session opened by path to getDefaultSessionDirPath, which is
	// $PI_CODING_AGENT_DIR/sessions/--<cwd>--: the subfolders every existing Manager
	// session lives in. Naming the flat sessions/ as PI_CODING_AGENT_SESSION_DIR would
	// instead make list and resume read only that flat folder, hiding every existing
	// session behind "No session found", so start leaves the override unset (fac-ntg).
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.PI_CODING_AGENT_SESSION_DIR, "<unset>");
	assert.equal(
		launch.env.PI_CODING_AGENT_DIR,
		path.join(repoRoot, "pm-agent"),
		"pi's default sessions folder is the Manager folder's own sessions/",
	);
});

void test("start names the pane's own chains file, so a scoped edit reaches only that pane", () => {
	// True per-pane scoping (fac-tue.2, Human decision option (a)): each pane carries its
	// own routing. start names the file as PI_CHAINS_FILE, which pi-chains reads with a
	// fall-through to the Mac-wide file when it is missing.
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(
		launch.env.PI_CHAINS_FILE,
		path.join(repoRoot, "pm-agent", "chains", "pm-repo.json"),
		"the pane's file lives under the Manager folder in a per-pane path start names",
	);
});

void test("pm in a second pane jumps to the running Manager instead of starting another, closing its own pane last", () => {
	// One Project Manager per project (fac-mfes.1): when another pane already carries the
	// project's pane name with an agent in it, the launcher starts no pi, focuses that
	// pane's workspace and tab, and closes its own pane last. It renames nothing, so the
	// live Manager's pane keeps its name, and it touches no registration.
	const h = makeHarness();
	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no pi starts when the Manager is already running");
	const calls = fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean);
	assert.deepEqual(calls, [
		"pane list",
		"workspace focus w9",
		"tab focus w9:t2",
		"pane close w1:p1",
	]);
	assert.equal(result.stdout, "");
	assert.ok(!result.stdout.includes("pm-repo") && !result.stderr.includes("pm-repo"), "it says nothing about which pane holds the Manager");
	assert.deepEqual(archonCalls(h.archonLog), [], "a refused start registers nothing with Archon");
	assert.ok(!fs.existsSync(path.join(h.home, ".local", "share", "factory", "notices", "pm-repo.md")), "a refused start leaves the Notice file untouched");
});

void test("pm --session jumps to the running Manager too, instead of resuming beside it", () => {
	// The same rule holds for pm --session <id> (fac-mfes.1 user story 4): resuming an old
	// session never puts a second Manager beside the live one.
	const h = makeHarness();
	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		args: ["--session", "old-session-id"],
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no pi starts for --session when the Manager is already running");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"workspace focus w9",
		"tab focus w9:t2",
		"pane close w1:p1",
	]);
	assert.deepEqual(archonCalls(h.archonLog), [], "a refused resume registers nothing");
});

void test("a launcher started with a first message jumps to the running Manager too", () => {
	// FactoryClaw's "get to work" reaches the launcher as a first message; it jumps like a
	// bare start rather than opening a second Manager beside the live one.
	const h = makeHarness();
	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		args: ["FactoryClaw: The Human asks you to get to work."],
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no pi starts for a first message when the Manager is already running");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"workspace focus w9",
		"tab focus w9:t2",
		"pane close w1:p1",
	]);
	assert.deepEqual(archonCalls(h.archonLog), [], "a refused message start registers nothing");
});

void test("pm restarts in its own pane as today when the name is on its own pane", () => {
	// Restarting a Manager in its own pane works as today (fac-mfes.1 user story 5): the
	// pane the command runs in never counts as another pane.
	const h = makeHarness();
	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
	]);
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.FACTORY_PM_AGENT, "pm-repo", "pi starts in the restarted pane");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 pm-repo",
	]);
});

void test("pm starts as today when the name is on a pane with no agent in it", () => {
	// A Manager that has exited frees the project at once: a pane with the name but no
	// agent in it is not a running Manager.
	const h = makeHarness();
	const panes = JSON.stringify([
		{ label: "pm-repo", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(result.capture), "pi starts when the named pane holds no agent");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 pm-repo",
	]);
});

void test("pm starts as today when no pane carries the project's name", () => {
	const h = makeHarness();
	const panes = JSON.stringify([
		{ label: "pm-other", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(result.capture), "pi starts when no pane carries the name");
});

void test("pm starts as today when herdr's pane list fails", () => {
	// The guard never blocks a start because herdr failed (fac-mfes.1).
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_LIST_EXIT: "1" },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(result.capture), "pi starts when herdr does not answer");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 pm-repo",
	]);
});

void test("pm starts as today when herdr is missing", () => {
	// A Mac without herdr starts as it does today: the guard asks nothing of a setup with
	// no panes. The PATH here names only the stub pi and the system folders, so neither
	// the stub herdr nor the live herdr is reached.
	const h = makeHarness();
	const onlyPi = path.join(h.root, "only-pi");
	fs.mkdirSync(onlyPi, { recursive: true });
	fs.copyFileSync(path.join(h.root, "bin", "pi"), path.join(onlyPi, "pi"));
	const capture = path.join(h.root, "capture-missing");
	const result = spawnSync(path.join(repoRoot, "project-manager", "pm"), [], {
		cwd: h.repo,
		encoding: "utf8",
		env: {
			...process.env,
			HOME: h.home,
			PATH: `${onlyPi}:/usr/bin:/bin`,
			CAPTURE: capture,
			PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi",
			FACTORY_DEMOS: "/inherited/demos",
		},
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(capture), "pi starts when herdr is not installed");
});

void test("pm outside herdr prints one line and exits nonzero while the Manager runs in herdr", () => {
	// Outside herdr there is no pane to focus or close (fac-mfes.1 user story 11).
	const h = makeHarness();
	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_PANES: panes },
	});

	assert.notEqual(result.status, 0);
	assert.ok(!fs.existsSync(result.capture), "no pi starts outside herdr when the Manager runs");
	assert.equal(result.stderr.trim().split("\n").length, 1, "it prints one line");
	assert.match(result.stderr, /Manager.*already running in herdr/, "one line says the Manager is already running in herdr");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list"], "no pane is focused or closed from outside herdr");
	assert.deepEqual(archonCalls(h.archonLog), [], "a refused outside start registers nothing");
});

void test("starting a Manager in a repo with Beads the projects list does not name adds its real path to the list once", () => {
	const h = makeHarness();
	fs.mkdirSync(path.join(h.repo, ".beads"));
	const projects = path.join(h.home, ".config", "factory", "projects");

	const first = h.run(path.join(repoRoot, "project-manager", "pm"));
	assert.equal(first.status, 0, first.stderr);
	assert.equal(
		fs.readFileSync(projects, "utf8"),
		`${fs.realpathSync(h.repo)}\n`,
		"the repo's real path is added to the one list of projects",
	);

	const second = h.run(path.join(repoRoot, "project-manager", "pm"));
	assert.equal(second.status, 0, second.stderr);
	assert.equal(
		fs.readFileSync(projects, "utf8"),
		`${fs.realpathSync(h.repo)}\n`,
		"a second start adds nothing",
	);
});

void test("under the worktree shape, starting a Manager in a linked worktree adds the main checkout, not the worktree", () => {
	const h = makeHarness({ worktree: true });
	fs.mkdirSync(path.join(h.worktree, ".beads"));
	const projects = path.join(h.home, ".config", "factory", "projects");

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), { cwd: h.worktree });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		fs.readFileSync(projects, "utf8"),
		`${fs.realpathSync(h.repo)}\n`,
		"the main checkout is added, the folder factory asks --project resolves a worktree to",
	);
});

void test("a projects file that cannot be written leaves the Manager starting as before", () => {
	const h = makeHarness();
	fs.mkdirSync(path.join(h.repo, ".beads"));
	// A folder where the projects file belongs: appending to it fails, so the list keeps
	// nothing and the start must go on as today.
	fs.mkdirSync(path.join(h.home, ".config", "factory", "projects"));

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));
	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).cwd, fs.realpathSync(h.repo), "pi still starts in the repo's top folder");
});

void test("an Ask put on the new repo's Beads reaches factory asks from the Manager's first question", () => {
	const h = makeHarness();
	fs.mkdirSync(path.join(h.repo, ".beads"));
	const bin = path.join(h.root, "bin");
	// A stand-in bd that carries one open Ask on the repo, answered the way the
	// factory tests' stand-in answers its fixtures.
	fs.writeFileSync(
		path.join(bin, "bd"),
		[
			"#!/bin/sh",
			"label=\"\"",
			"prev=\"\"",
			"for a in \"$@\"; do",
			"  if [ \"$prev\" = \"--label\" ]; then label=$a; fi",
			"  prev=$a",
			"done",
			"if [ \"$3\" = list ]; then",
			"  if [ \"$label\" = \"waiting-on-human\" ]; then printf \'%s\\n\' \'[{\"id\": \"t-1\"}]\'; else printf \'%s\\n\' \'[]\'; fi",
			"elif [ \"$3\" = comments ]; then",
			"  printf \'%s\\n\' \'[{\"text\": \"Ask: decision\\nAsked: 2026-12-07\\nHow to answer: factory answer t-1 \\\"ship it\\\"\\nQuestion: Shall we?\"}]\'",
			"else",
			"  printf \'%s\\n\' \'[]\'",
			"fi",
			"exit 0",
		].join("\n") + "\n",
	);
	fs.chmodSync(path.join(bin, "bd"), 0o755);
	// A stand-in archon whose attention queue holds no gate.
	fs.writeFileSync(path.join(bin, "archon"), `#!/bin/sh\nprintf '{"items": []}\\n'\nexit 0\n`);
	fs.chmodSync(path.join(bin, "archon"), 0o755);

	const started = h.run(path.join(repoRoot, "project-manager", "pm"));
	assert.equal(started.status, 0, started.stderr);

	const asked = h.run(path.join(repoRoot, "bin", "factory"), { args: ["asks", "--json"] });
	assert.equal(asked.status, 0, asked.stderr);
	const found = JSON.parse(asked.stdout);
	assert.equal(found.length, 1, "the new repo's Ask is listed");
	assert.equal(found[0].bead, "t-1");
	assert.equal(found[0].project, "repo");
});

void test("with the worktree shape, pm starts as today when only a different worktree's Manager runs", () => {
	// Each worktree has its own pane name, so the rule holds per worktree with no extra
	// code: a Manager in build-1 does not block a start in build-2.
	const h = makeHarness({ worktree: true });
	const second = path.join(path.dirname(h.worktree), "build-2");
	execFileSync("git", ["-C", h.repo, "worktree", "add", "-q", "-b", "build-2", second]);
	const panes = JSON.stringify([
		{ label: "pm-build-1", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);
	const result = h.run(path.join(repoRoot, "project-manager", "start"), {
		cwd: second,
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.FACTORY_PM_AGENT, "pm-build-2", "the worktree's own Manager starts");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list", "pane rename w1:p1 pm-build-2"]);
});
