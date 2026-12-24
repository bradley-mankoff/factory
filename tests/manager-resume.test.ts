/**
 * bin/manager-resume (fac-as77.143.1): the command herdr runs to bring a Manager pane back
 * after the herdr server restarts, replacing plain pi with that role's Factory launcher on
 * the session herdr names for the pane. The seam is the command run as a process against a
 * stand-in herdr on PATH and stand-in launchers in a scratch Factory root: a test reads
 * back the launcher the command replaced itself with, never its internals. The scratch
 * root holds copies of the real bin/manager-resume, bin/restart-stale-managers (the shared
 * restart implementation whose session choice and start command the resume command reuses)
 * and bin/pm-pane, beside stand-in project-manager launchers that log how they were
 * started, so the command a test runs is the command install puts in place.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = join(import.meta.dirname, "..");

/** One herdr pane as `herdr pane get` prints it. */
type Pane = {
	pane_id: string;
	label: string;
	cwd?: string;
	agent_session?: { value: string }
};

const linesOf = (file: string): Array<string> => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);

/** The session folder pi writes for a working folder: sessions/--<cwd with slashes dashed>--. */
const sessionDirFor = (pmAgentDir: string, cwd: string): string =>
	join(pmAgentDir, "sessions", `--${cwd.replace(/^\//, "").replaceAll(/[/\\:]/g, "-")}--`);

function makeMachine() {
	const root = scratchDir("factory-manager-resume-");
	const home = join(root, "home");
	const stubBin = join(root, "stub-bin");
	const factoryRoot = join(root, "factory");
	const factoryBin = join(factoryRoot, "bin");
	const pmAgentDir = join(root, "pm-agent");
	const paneFile = join(root, "pane.json");
	const herdrLog = join(root, "herdr.log");
	const launcherLog = join(root, "launcher.log");
	const projectsDir = join(root, "Projects");
	const project = join(projectsDir, "repo");
	const epicWorktree = join(home, ".local", "share", "factory", "epics", "repo", "fac-99");
	const sessionFile = join(root, "sessions", "2026-12-23T01-00-00-000Z_conversation.jsonl");

	mkdirSync(stubBin, { recursive: true });
	mkdirSync(factoryBin, { recursive: true });
	mkdirSync(join(factoryRoot, "project-manager"), { recursive: true });
	mkdirSync(join(root, "sessions"), { recursive: true });
	mkdirSync(project, { recursive: true });
	mkdirSync(epicWorktree, { recursive: true });
	writeFileSync(sessionFile, "{\"type\":\"session\"}\n");

	for (const name of ["manager-resume", "restart-stale-managers", "pm-pane"]) {
		const target = join(factoryBin, name);
		copyFileSync(join(repoRoot, "bin", name), target);
		chmodSync(target, 0o755);
	}

	// Stand-in launchers: each logs the command it was started with, start also logging the
	// Epic and branch variables an Epic Manager or Owner is started under.
	const launcher = "#!/bin/sh\nprintf '%s %s\\n' \"$0\" \"$*\" >> \"$LAUNCHER_LOG\"\n";

	for (const name of ["pm", "gm"]) {
		const target = join(factoryRoot, "project-manager", name);
		writeFileSync(target, launcher);
		chmodSync(target, 0o755);
	}

	const startTarget = join(factoryRoot, "project-manager", "start");
	writeFileSync(
		startTarget,
		"#!/bin/sh\nprintf 'start em-epic=%s eo-epic=%s branch=%s %s\\n' \"${FACTORY_EM_EPIC:-}\" \"${FACTORY_EO_EPIC:-}\" \"${FACTORY_PM_BRANCH:-}\" \"$*\" >> \"$LAUNCHER_LOG\"\n",
	);
	chmodSync(startTarget, 0o755);

	// The stand-in herdr answers `pane get` from the fixture file and logs every call.
	writeFileSync(
		join(stubBin, "herdr"),
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
if [ "$1" = pane ] && [ "$2" = get ]; then
  cat "$HERDR_PANE_FILE"
  exit 0
fi
exit 1
`,
	);
	chmodSync(join(stubBin, "herdr"), 0o755);

	execFileSync("git", ["init", "-q", "-b", "main", project]);
	execFileSync("git", ["-C", project, "config", "user.email", "test@example.invalid"]);
	execFileSync("git", ["-C", project, "config", "user.name", "Test"]);
	writeFileSync(join(project, "README.md"), "repo\n");
	execFileSync("git", ["-C", project, "add", "README.md"]);
	execFileSync("git", ["-C", project, "commit", "-qm", "start"]);

	execFileSync("git", ["init", "-q", "-b", "fac-99-build", epicWorktree]);
	execFileSync("git", ["-C", epicWorktree, "config", "user.email", "test@example.invalid"]);
	execFileSync("git", ["-C", epicWorktree, "config", "user.name", "Test"]);
	writeFileSync(join(epicWorktree, "README.md"), "epic\n");
	execFileSync("git", ["-C", epicWorktree, "add", "README.md"]);
	execFileSync("git", ["-C", epicWorktree, "commit", "-qm", "start"]);

	const realProject = realpathSync(project);
	const realEpicWorktree = realpathSync(epicWorktree);

	const run = (pane: Pane, paneId: string | null = pane.pane_id) => {
		writeFileSync(paneFile, JSON.stringify({ result: { pane } }));

		const env = {
			PATH: `${stubBin}:/usr/bin:/bin`,
			HOME: home,
			HERDR_PANE_FILE: paneFile,
			HERDR_LOG: herdrLog,
			LAUNCHER_LOG: launcherLog,
			FACTORY_WATCHDOG_PM_AGENT_DIR: pmAgentDir,
		};

		if (paneId !== null) {Object.assign(env, { HERDR_PANE_ID: paneId });}

		const result = spawnSync(join(factoryBin, "manager-resume"), [], { encoding: "utf8", env });

		return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", launched: linesOf(launcherLog) };
	};

	return { run, sessionFile, factoryRoot: realpathSync(factoryRoot), project: realProject, epicWorktree: realEpicWorktree, pmAgentDir, root };
}

void test("the resume command brings a Project Manager back through pm on the session herdr names", () => {
	const m = makeMachine();
	const result = m.run({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: m.sessionFile } });
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(result.launched, [`${join(m.factoryRoot, "project-manager", "pm")} --session ${m.sessionFile}`]);
});

void test("the resume command brings the GM back through gm on the session herdr names", () => {
	const m = makeMachine();
	const result = m.run({ pane_id: "w1:p1", label: "gm", cwd: m.project, agent_session: { value: m.sessionFile } });
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(result.launched, [`${join(m.factoryRoot, "project-manager", "gm")} --session ${m.sessionFile}`]);
});

void test("the resume command brings an Epic Manager back through start under its Epic and branch on the session herdr names", () => {
	const m = makeMachine();
	const result = m.run({ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, agent_session: { value: m.sessionFile } });
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(result.launched, [`start em-epic=fac-99 eo-epic= branch=fac-99-build --session ${m.sessionFile}`]);
});

void test("the resume command brings an Epic Owner back through start under its Epic and branch on the session herdr names", () => {
	const m = makeMachine();
	const result = m.run({ pane_id: "w1:p1", label: "eo-repo-fac-99", cwd: m.epicWorktree, agent_session: { value: m.sessionFile } });
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(result.launched, [`start em-epic= eo-epic=fac-99 branch=fac-99-build --session ${m.sessionFile}`]);
});

void test("the resume command starts a Project Manager on its newest session when herdr names none", () => {
	const m = makeMachine();
	const folder = sessionDirFor(m.pmAgentDir, m.project);
	mkdirSync(folder, { recursive: true });
	const older = join(folder, "2026-12-22T01-00-00-000Z_older.jsonl");
	const newest = join(folder, "2026-12-23T01-00-00-000Z_newest.jsonl");
	writeFileSync(older, "{}\n");
	writeFileSync(newest, "{}\n");
	const past = new Date(Date.now() - 60_000);
	utimesSync(older, past, past);
	const result = m.run({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project });
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(result.launched, [`${join(m.factoryRoot, "project-manager", "pm")} --session ${newest}`]);
});

void test("the resume command prints one plain sentence and starts nothing for a pane whose label is no Manager's", () => {
	const m = makeMachine();
	const result = m.run({ pane_id: "w1:p1", label: "a-persons-terminal", cwd: m.project, agent_session: { value: m.sessionFile } });
	assert.notEqual(result.status, 0);
	assert.deepEqual(result.launched, []);
	assert.equal(result.stderr.trim().split("\n").length, 1);
	assert.match(result.stderr, /no Manager/);
});

void test("the resume command prints one plain sentence and starts nothing when an Epic Manager's Epic cannot be worked out", () => {
	const m = makeMachine();
	const result = m.run({ pane_id: "w1:p1", label: "em-repo-fac-99" });
	assert.notEqual(result.status, 0);
	assert.deepEqual(result.launched, []);
	assert.equal(result.stderr.trim().split("\n").length, 1);
	assert.match(result.stderr, /Epic/);
});

void test("the resume command prints one plain sentence and starts nothing when an Epic Owner's branch cannot be worked out", () => {
	const m = makeMachine();
	// A folder named for the Epic that is no git worktree, so no branch stands for it.
	const folder = join(m.root, "elsewhere", "fac-99");
	mkdirSync(folder, { recursive: true });
	const result = m.run({ pane_id: "w1:p1", label: "eo-repo-fac-99", cwd: realpathSync(folder), agent_session: { value: m.sessionFile } });
	assert.notEqual(result.status, 0);
	assert.deepEqual(result.launched, []);
	assert.equal(result.stderr.trim().split("\n").length, 1);
	assert.match(result.stderr, /branch/);
});

void test("the resume command prints one plain sentence and starts nothing outside a herdr pane", () => {
	const m = makeMachine();
	const result = m.run({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: m.sessionFile } }, null);
	assert.notEqual(result.status, 0);
	assert.deepEqual(result.launched, []);
	assert.equal(result.stderr.trim().split("\n").length, 1);
});
