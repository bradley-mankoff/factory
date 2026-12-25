/**
 * bin/restart-stale-managers (fac-as77.127.1): the one restart implementation a Factory
 * update calls after it installs, and the watchdog backstop calls, restarting
 * every Manager pane whose pi started before the cutoff on its own conversation. The
 * seam is the command, run with stand-ins for herdr, bd and ps on PATH, a scratch HOME,
 * scratch session files and pid records: the tests read the herdr calls and the
 * command's one-line outcomes back, never its internals. A Manager is stale when the
 * pid record its launcher wrote, or the pi process's own start time where no record
 * stands, is before the cutoff: the update's own start for an update, the pi launcher
 * script's last change for the watchdog. The person's own pi panes carry no Manager
 * label, so the helper never names them: they are not candidates at all, and a Mac's
 * shells and plugin panes would only flood an update's output.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { herdrStandIn } from "./fixtures/herdr-stand-in.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = join(import.meta.dirname, "..");
const helper = join(repoRoot, "bin", "restart-stale-managers");

/** One herdr pane as `herdr pane list` prints it. */
type Pane = {
	pane_id: string;
	label: string;
	cwd?: string;
	focused?: boolean;
	agent?: string;
	agent_status?: string;
	agent_session?: { value: string };
	workspace_id?: string;
	tab_id?: string;
};

/** One Bead as bd's JSON lists carry it. */
type Bead = { id: string; title: string; status: string; issue_type: string; parent?: string | null; labels?: Array<string> };

const linesOf = (file: string): Array<string> => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);

/** The session folder pi writes for a working folder: sessions/--<cwd with slashes dashed>--. */
const sessionDirFor = (pmAgentDir: string, cwd: string): string =>
	join(pmAgentDir, "sessions", `--${cwd.replace(/^\//, "").replaceAll(/[/\\:]/g, "-")}--`);

/** The get-to-work first message project-manager/em writes for the role that leads an Epic. */
const firstMessage = (role: "em" | "eo", epic: string): string =>
	role === "em"
		? `*Epic ${epic}: get to work. Read the Epic with bd show ${epic}, then build its Beads in this worktree.`
		: `*Epic ${epic}: get to work. Read the Epic with bd show ${epic}, then plan it in this worktree: grill, write the Spec and Beads, and start the Epic Manager when they are ready.`;

/** What pi draws for an extension selector: a bordered box, a → row, and the navigate/select/cancel hint line. */
const selectorDialog = `${"─".repeat(40)}\n\n Which voice?\n\n → Warm and plain\n   Bright and quick\n\n ↑↓ navigate  enter select  escape/ctrl+c cancel\n\n${"─".repeat(40)}\n`;

/** Pi's main editor holding a person's half-typed draft between two rules. */
const draftInEditor = `${"─".repeat(40)}\na half-typed draft\n${"─".repeat(40)}\n`;

/** Pi's main editor empty between two rules, with pi's footer usage line below it: the percent sign sits inside the last line ("13% resets Sun"), not at a shell prompt. */
const emptyEditorWithUsageFooter = `${"─".repeat(40)}\n\n${"─".repeat(40)}\n13% resets Sun\n`;

/** A draft typed at a shell prompt: the prompt symbol leads the last nonempty line, with the draft after it. */
const draftAtShellPrompt = `$ a half-typed command\n`;

/** Stand-ins for the system's other edges: bd answers show and list from a scratch Beads state;
 * ps answers a process start time from a fixture, as macOS `ps -o lstart=` prints it. The herdr
 * stand-in is the shared tests/fixtures/herdr-stand-in.ts (fac-as77.127.4). */
const bdStub = `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
if args[:1] == ["-C"]:
    args = args[2:]
beads = json.load(open(os.environ["BD_BEADS_FILE"]))
if args[:1] == ["show"] and len(args) > 1:
    found = [b for b in beads if b["id"] == args[1]]
    if not found:
        print("bd: no such Bead", file=sys.stderr)
        sys.exit(1)
    print(json.dumps(found))
elif args[:1] == ["list"]:
    print(json.dumps(beads))
else:
    print("[]")
`;

const psStub = `#!/usr/bin/env python3
import datetime, json, os, sys
args = sys.argv[1:]
pid = args[args.index("-p") + 1] if "-p" in args else ""
path = os.environ.get("PS_FIXTURE_FILE", "")
fixture = json.load(open(path)) if path and os.path.exists(path) else {}
if pid not in fixture:
    sys.exit(1)
print(datetime.datetime.fromtimestamp(fixture[pid]).strftime("%a %b %d %H:%M:%S %Y"))
`;

/** One Manager pane, idle and unfocused with pi in its foreground and its named session standing, stale or fresh as its pid record says. */
const managerPane = (overrides: Partial<Pane> & { pane_id: string; label: string; cwd: string }): Pane => ({
	focused: false,
	agent: "pi",
	agent_status: "idle",
	workspace_id: "w1",
	tab_id: "w1:t1",
	...overrides,
});

function makeMachine() {
	const root = scratchDir("factory-restart-stale-");
	const home = join(root, "home");
	const stubBin = join(root, "stub-bin");
	const projectsDir = join(root, "Projects");
	const project = join(projectsDir, "repo");
	const epicsRoot = join(home, ".local", "share", "factory", "epics", "repo");
	const epicWorktree = join(epicsRoot, "fac-99");
	const epic98Worktree = join(epicsRoot, "fac-98");
	const pmAgentDir = join(root, "pm-agent");
	const panesFile = join(root, "panes.json");
	const readsDir = join(root, "reads");
	const beadsFile = join(root, "beads.json");
	const foregroundFile = join(root, "foreground.json");
	const psFixtureFile = join(root, "ps.json");
	const herdrLog = join(root, "herdr.log");
	const listFailFile = join(root, "herdr-list-fails");
	const failRunFile = join(root, "herdr-fail-run.txt");

	mkdirSync(stubBin, { recursive: true });
	mkdirSync(readsDir, { recursive: true });
	mkdirSync(project, { recursive: true });
	mkdirSync(join(project, ".beads"), { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", project]);

	for (const [name, body] of [["herdr", `#!/usr/bin/env python3\n${herdrStandIn}`], ["bd", bdStub], ["ps", psStub]] as const) {
		const file = join(stubBin, name);
		writeFileSync(file, body);
		chmodSync(file, 0o755);
	}

	writeFileSync(join(project, "README.md"), "the repo\n");
	execFileSync("git", ["-C", project, "config", "user.name", "Test"]);
	execFileSync("git", ["-C", project, "config", "user.email", "test@example.com"]);
	execFileSync("git", ["-C", project, "add", "README.md"]);
	execFileSync("git", ["-C", project, "commit", "-q", "-m", "first"]);
	execFileSync("git", ["-C", project, "worktree", "add", "-q", "-b", "fac-99-build", epicWorktree]);
	execFileSync("git", ["-C", project, "worktree", "add", "-q", "-b", "fac-98-build", epic98Worktree]);

	const realProject = realpathSync(project);
	const realEpicWorktree = realpathSync(epicWorktree);
	const realEpic98Worktree = realpathSync(epic98Worktree);
	const realProjectsDir = realpathSync(projectsDir);

	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "projects"), `${realProject}\n`);
	writeFileSync(
		beadsFile,
		JSON.stringify([
			{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"] },
			{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [] },
			{ id: "fac-98", title: "another epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [] },
		] satisfies Array<Bead>),
	);
	writeFileSync(foregroundFile, "{}");
	writeFileSync(psFixtureFile, "{}");
	writeFileSync(herdrLog, "");

	/** The moment an update began: the cutoff every fixture in this machine is aged against. */
	const cutoff = Date.now() / 1000;

	const setPanes = (panes: Array<Pane>): void => {
		writeFileSync(panesFile, JSON.stringify(panes));
	};

	const setRead = (paneId: string, text: string): void => {
		writeFileSync(join(readsDir, `${paneId.replace(":", "_")}.txt`), text);
	};

	const foreground: Record<string, { argv0: string; pid: number } | string | Array<{ argv0: string; pid: number }>> = {};

	/** The foreground process herdr names for a pane. */
	const setForeground = (paneId: string, argv0: string, pid: number): void => {
		foreground[paneId] = { argv0, pid };
		writeFileSync(foregroundFile, JSON.stringify(foreground));
	};

	/** Every foreground process herdr names for a pane, in the order it lists them: a Manager's own Scout child pi processes can stand beside the Manager's pi in one foreground group, listed before it. */
	const setForegroundProcesses = (paneId: string, processes: Array<{ argv0: string; pid: number }>): void => {
		foreground[paneId] = processes;
		writeFileSync(foregroundFile, JSON.stringify(foreground));
	};

	/** Adds one session file under the folder pi writes for cwd, with the given first message. */
	const addSession = (cwd: string, name: string, message: string, mtime: number): string => {
		const dir = sessionDirFor(pmAgentDir, cwd);
		mkdirSync(dir, { recursive: true });
		const file = join(dir, name);
		const header = JSON.stringify({ type: "session", version: 3, id: name.replace(".jsonl", ""), timestamp: "2026-12-20T00:00:00.000Z", cwd });
		const user = JSON.stringify({ type: "message", timestamp: "2026-12-20T00:00:01.000Z", message: { role: "user", content: [{ type: "text", text: message }] } });
		writeFileSync(file, `${header}\n${user}\n`);
		utimesSync(file, mtime, mtime);

		return file;
	};

	/** The pid record a Manager launcher wrote for pid at the given moment, in the Managers' folder's pids/. */
	const addPidRecord = (pid: number, when: number): void => {
		const dir = join(pmAgentDir, "pids");
		mkdirSync(dir, { recursive: true });
		const file = join(dir, String(pid));
		writeFileSync(file, `${pid}\n`);
		utimesSync(file, when, when);
	};

	/** The start time ps names for a pid with no pid record, in epoch seconds. */
	const setProcessStart = (pid: number, when: number): void => {
		const fixture: Record<string, number> = JSON.parse(readFileSync(psFixtureFile, "utf8"));
		fixture[String(pid)] = when;
		writeFileSync(psFixtureFile, JSON.stringify(fixture));
	};

	const childEnv = (): NodeJS.ProcessEnv => ({
		...process.env,
		HOME: home,
		PATH: `${stubBin}:${process.env.PATH ?? ""}`,
		HERDR_LOG: herdrLog,
		HERDR_PANES_FILE: panesFile,
		HERDR_READS_DIR: readsDir,
		HERDR_FOREGROUND_FILE: foregroundFile,
		HERDR_LIST_FAIL_FILE: listFailFile,
		HERDR_FAIL_RUN_FILE: failRunFile,
		BD_BEADS_FILE: beadsFile,
		PS_FIXTURE_FILE: psFixtureFile,
		FACTORY_WATCHDOG_PM_AGENT_DIR: pmAgentDir,
	});

	const run = (args: Array<string> = ["--cutoff", String(Math.trunc(cutoff))]) => {
		const result = spawnSync(helper, args, { cwd: home, encoding: "utf8", env: childEnv() });

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	};

	const herdrCalls = (): Array<string> => linesOf(herdrLog);
	const paneRuns = (): Array<string> => herdrCalls().filter((call) => call.startsWith("pane run "));


	return {
		root, home, cutoff, project: realProject, projectsDir: realProjectsDir, epicWorktree: realEpicWorktree, epic98Worktree: realEpic98Worktree,
		setPanes, setRead, setForeground, setForegroundProcesses, addSession, addPidRecord, setProcessStart, run, herdrCalls, paneRuns,
		failPaneList: (): void => { writeFileSync(listFailFile, "fail\n"); },
		failPaneRun: (paneId: string): void => { writeFileSync(failRunFile, `${paneId}\n`); },
	};
}

void test("a stale idle GM, Project Manager, Epic Manager and Epic Owner each restart on their own conversation, quit first, with Epic Managers under their epic and branch", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const gmSession = m.addSession(m.projectsDir, "2026-12-20T01-00-00-000Z_gm-session.jsonl", "talk to the GM", stale);
	const pmSession = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", stale);
	const emSession = m.addSession(m.epicWorktree, "2026-12-20T01-00-00-000Z_em-session.jsonl", firstMessage("em", "fac-99"), stale);
	const eoSession = m.addSession(m.epicWorktree, "2026-12-20T02-00-00-000Z_eo-session.jsonl", firstMessage("eo", "fac-99"), stale);

	for (const pid of [7101, 7102, 7103, 7104]) {
		m.addPidRecord(pid, stale);
	}

	m.setPanes([
		managerPane({ pane_id: "w1:p1", label: "gm", cwd: m.projectsDir, agent_session: { value: gmSession } }),
		managerPane({ pane_id: "w1:p2", label: "pm-repo", cwd: m.project, agent_session: { value: pmSession } }),
		managerPane({ pane_id: "w1:p3", label: "em-repo-fac-99", cwd: m.epicWorktree, agent_session: { value: emSession } }),
		managerPane({ pane_id: "w1:p4", label: "eo-repo-fac-99", cwd: m.epicWorktree, agent_session: { value: eoSession } }),
	]);
	m.setForeground("w1:p1", "pi", 7101);
	m.setForeground("w1:p2", "pi", 7102);
	m.setForeground("w1:p3", "pi", 7103);
	m.setForeground("w1:p4", "pi", 7104);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.paneRuns();
	assert.equal(runs.length, 8, `each pane is quit and then started: ${runs.join("; ")}`);

	for (const [paneId, session, launcher] of [
		["w1:p1", gmSession, "project-manager/gm"],
		["w1:p2", pmSession, "project-manager/pm"],
		["w1:p3", emSession, "project-manager/start"],
		["w1:p4", eoSession, "project-manager/start"],
	] as const) {
		const mine = runs.filter((call) => call.includes(`pane run ${paneId} `));
		assert.equal(mine.length, 2, `${paneId} is quit and started`);
		assert.match(mine[0], /\/quit$/, "the quit is typed first");
		assert.ok(mine[1].includes(launcher), `the start runs through ${launcher}: ${mine[1]}`);
		assert.ok(mine[1].includes(`--session ${session}`), `the start names the full session file path: ${mine[1]}`);
	}

	const emStart = runs.find((call) => call.includes("pane run w1:p3 ") && !call.endsWith("/quit"));
	assert.ok(emStart?.includes("FACTORY_EM_EPIC=fac-99"), `the Epic Manager relaunches under its epic: ${emStart}`);
	assert.ok(emStart?.includes("FACTORY_PM_BRANCH=fac-99-build"), `the Epic Manager relaunches under its branch: ${emStart}`);
	const eoStart = runs.find((call) => call.includes("pane run w1:p4 ") && !call.endsWith("/quit"));
	assert.ok(eoStart?.includes("FACTORY_EO_EPIC=fac-99"), `the Epic Owner relaunches under its epic: ${eoStart}`);
	assert.ok(eoStart?.includes("FACTORY_PM_BRANCH=fac-99-build"), `the Epic Owner relaunches under its branch: ${eoStart}`);

	for (const line of ["restarted\tgm\tgm", "restarted\tpm-repo\tpm", "restarted\tem-repo-fac-99\tem", "restarted\teo-repo-fac-99\teo"]) {
		assert.ok(result.stdout.includes(line), `the output names the restart: ${result.stdout}`);
	}
});

void test("a Manager started after the cutoff is left untouched and unnamed", () => {
	const m = makeMachine();
	const freshSession = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", m.cutoff - 7200);
	m.addPidRecord(7102, m.cutoff + 3600);
	m.setPanes([managerPane({ pane_id: "w1:p2", label: "pm-repo", cwd: m.project, agent_session: { value: freshSession } })]);
	m.setForeground("w1:p2", "pi", 7102);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches a fresh Manager");
	assert.equal(result.stdout, "", "a fresh Manager is not named at all");
});

void test("a Manager started after the cutoff is left untouched and unnamed in every status: focused, working and blocked", () => {
	const m = makeMachine();
	const fresh = m.cutoff + 3600;
	const pmSession = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", m.cutoff - 7200);
	const emSession = m.addSession(m.epicWorktree, "2026-12-20T01-00-00-000Z_em-session.jsonl", firstMessage("em", "fac-99"), m.cutoff - 7200);
	const eoSession = m.addSession(m.epicWorktree, "2026-12-20T02-00-00-000Z_eo-session.jsonl", firstMessage("eo", "fac-99"), m.cutoff - 7200);

	for (const pid of [7111, 7112, 7113]) {
		m.addPidRecord(pid, fresh);
	}

	m.setPanes([
		managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, focused: true, agent_session: { value: pmSession } }),
		managerPane({ pane_id: "w1:p2", label: "em-repo-fac-99", cwd: m.epicWorktree, agent_status: "working", agent_session: { value: emSession } }),
		managerPane({ pane_id: "w1:p3", label: "eo-repo-fac-99", cwd: m.epicWorktree, focused: true, agent_status: "blocked", agent_session: { value: eoSession } }),
	]);
	m.setForeground("w1:p1", "pi", 7111);
	m.setForeground("w1:p2", "pi", 7112);
	m.setForeground("w1:p3", "pi", 7113);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches a fresh Manager in any status");
	assert.equal(result.stdout, "", "a fresh Manager is not named at all, focused, working or blocked, because it already runs the new code");
});

void test("a focused stale pane is left alone, naming its focus as the reason", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const session = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", stale);
	m.addPidRecord(7201, stale);
	m.setForeground("w1:p1", "pi", 7201);
	m.setPanes([managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, focused: true, agent_session: { value: session } })]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches a focused pane");
	assert.match(result.stdout, /^left-alone\tpm-repo\t.*focused/m, `the output names the pane left alone for its focus: ${result.stdout}`);
});

void test("a stale pane with typed text in its editor is left alone, naming the typed text as the reason", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const session = m.addSession(m.epicWorktree, "2026-12-20T01-00-00-000Z_em-session.jsonl", "work", stale);
	m.addPidRecord(7202, stale);
	m.setForeground("w1:p2", "pi", 7202);
	m.setRead("w1:p2", draftInEditor);
	m.setPanes([managerPane({ pane_id: "w1:p2", label: "em-repo-fac-99", cwd: m.epicWorktree, agent_session: { value: session } })]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches a pane holding a draft");
	assert.match(result.stdout, /^left-alone\tem-repo-fac-99\t.*typed text/m, `the output names the typed text: ${result.stdout}`);
});

void test("a stale pane whose pi editor is empty and whose footer shows a usage percentage restarts on its own conversation, not left alone for typed text", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const session = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", stale);
	m.addPidRecord(7206, stale);
	m.setForeground("w1:p1", "pi", 7206);
	m.setRead("w1:p1", emptyEditorWithUsageFooter);
	m.setPanes([managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: session } })]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.paneRuns();
	assert.equal(runs.length, 2, `the pane is quit and then started: ${runs.join("; ")}`);
	assert.ok(runs[0]?.endsWith("/quit"), `the quit is typed first: ${runs[0]}`);
	assert.ok(runs[1]?.includes(session), `the start carries the pane's own conversation: ${runs[1]}`);
	assert.match(result.stdout, /^restarted\tpm-repo\tpm/m, `the output names the restart, not typed text: ${result.stdout}`);
});

void test("a stale pane with a draft typed at a shell prompt is left alone, naming the typed text as the reason", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const session = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", stale);
	m.addPidRecord(7207, stale);
	m.setForeground("w1:p1", "pi", 7207);
	m.setRead("w1:p1", draftAtShellPrompt);
	m.setPanes([managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: session } })]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches a pane holding a shell draft");
	assert.match(result.stdout, /^left-alone\tpm-repo\t.*typed text/m, `the output names the typed text: ${result.stdout}`);
});

void test("a blocked stale pane is left alone, naming its blocked status as the reason", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const session = m.addSession(m.epicWorktree, "2026-12-20T01-00-00-000Z_eo-session.jsonl", "work", stale);
	m.addPidRecord(7203, stale);
	m.setForeground("w1:p3", "pi", 7203);
	m.setPanes([managerPane({ pane_id: "w1:p3", label: "eo-repo-fac-99", cwd: m.epicWorktree, agent_status: "blocked", agent_session: { value: session } })]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches a blocked pane");
	assert.match(result.stdout, /^left-alone\teo-repo-fac-99\t.*blocked/m, `the output names the blocked status: ${result.stdout}`);
});

void test("a stale pane showing a pi dialog is left alone, naming the dialog as the reason", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const session = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work", stale);
	m.addPidRecord(7204, stale);
	m.setForeground("w1:p4", "pi", 7204);
	m.setRead("w1:p4", selectorDialog);
	m.setPanes([managerPane({ pane_id: "w1:p4", label: "pm-other", cwd: m.project, agent_session: { value: session } })]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches a pane showing a dialog");
	assert.match(result.stdout, /^left-alone\tpm-other\t.*dialog/m, `the output names the dialog: ${result.stdout}`);
});

void test("a stale pane whose foreground process is not pi is left alone, naming the foreground as the reason", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const session = m.addSession(m.epic98Worktree, "2026-12-20T01-00-00-000Z_em-session.jsonl", "work", stale);
	m.addPidRecord(7205, stale);
	m.setForeground("w1:p5", "vim", 7205);
	m.setPanes([managerPane({ pane_id: "w1:p5", label: "em-repo-fac-98", cwd: m.epic98Worktree, agent_session: { value: session } })]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches a pane whose foreground is not pi");
	assert.match(result.stdout, /^left-alone\tem-repo-fac-98\t.*foreground process is not pi/m, `the output names the foreground: ${result.stdout}`);
});

void test("a label a running Manager already carries in another pane leaves both panes alone, naming the other pane as the reason", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const pmSession = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", stale);
	m.addPidRecord(7301, stale);
	m.addPidRecord(7302, stale);
	m.setPanes([
		managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: pmSession } }),
		managerPane({ pane_id: "w1:p2", label: "pm-repo", cwd: m.project, agent_session: { value: pmSession } }),
	]);
	m.setForeground("w1:p1", "pi", 7301);
	m.setForeground("w1:p2", "pi", 7302);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "neither duplicate pane is quit or started");
	const leftAlone = result.stdout.split("\n").filter((line) => line.startsWith("left-alone\tpm-repo\t"));
	assert.equal(leftAlone.length, 2, "both panes carrying the duplicated label are named");

	for (const line of leftAlone) {
		assert.match(line, /runs in another pane/, "the reason is the label another Manager runs under");
	}
});

void test("the person's own unlabeled pi pane is never touched or named", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const pmSession = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", stale);
	m.addPidRecord(7303, stale);
	m.setPanes([managerPane({ pane_id: "w1:p3", label: "my-own-pi", cwd: m.project, agent_session: { value: pmSession } })]);
	m.setForeground("w1:p3", "pi", 7303);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "the person's pane is not quit or started");
	assert.equal(result.stdout, "", "the person's own pane is not named at all");
});

void test("when herdr's named session file does not stand the restart uses the latest session for the pane's kind and folder, and with none standing it starts fresh with no session", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	// The Project Manager's folder holds two of its own sessions: the newer is its latest.
	const olderPm = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-old.jsonl", "work on the project", stale);
	const latestPm = m.addSession(m.project, "2026-12-20T02-00-00-000Z_pm-new.jsonl", "work on the project", stale + 3600);
	// The fac-98 folder holds only its Owner's newer session, never its Manager's: no session stands for the Manager.
	m.addSession(m.epic98Worktree, "2026-12-20T02-00-00-000Z_eo98-session.jsonl", firstMessage("eo", "fac-98"), stale + 3600);
	m.addPidRecord(7401, stale);
	m.addPidRecord(7402, stale);
	m.setPanes([
		managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: join(m.root, "no-such-session.jsonl") } }),
		managerPane({ pane_id: "w1:p2", label: "em-repo-fac-98", cwd: m.epic98Worktree, agent_session: { value: join(m.root, "also-missing.jsonl") } }),
	]);
	m.setForeground("w1:p1", "pi", 7401);
	m.setForeground("w1:p2", "pi", 7402);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const pmStart = m.paneRuns().find((call) => call.includes("pane run w1:p1 ") && !call.endsWith("/quit"));
	assert.ok(pmStart?.includes(`--session ${latestPm}`), `the fallback is the latest session by its full path: ${pmStart}`);
	assert.ok(!pmStart?.includes(olderPm), "the older session is not the fallback");
	const emStart = m.paneRuns().find((call) => call.includes("pane run w1:p2 ") && !call.endsWith("/quit"));
	assert.ok(emStart?.includes("FACTORY_EM_EPIC=fac-98"), `the fresh start still relaunches under its epic: ${emStart}`);
	assert.ok(emStart?.includes("FACTORY_PM_BRANCH=fac-98-build"), `the fresh start still relaunches under its branch: ${emStart}`);
	assert.ok(emStart && !emStart.includes("--session"), `the fresh start names no session: ${emStart}`);
	assert.match(result.stdout, /restarted\tpm-repo\tpm/, "the fallback pane restarted");
	assert.match(result.stdout, /restarted\tem-repo-fac-98\tem/, "the fresh pane restarted");
});

void test("without a pid record the pi process start time decides: before the cutoff is stale, after it is fresh", () => {
	const m = makeMachine();
	const pmSession = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", m.cutoff - 7200);
	const emSession = m.addSession(m.epicWorktree, "2026-12-20T01-00-00-000Z_em-session.jsonl", firstMessage("em", "fac-99"), m.cutoff - 7200);
	m.setProcessStart(7501, m.cutoff - 7200);
	m.setProcessStart(7502, m.cutoff + 3600);
	m.setPanes([
		managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: pmSession } }),
		managerPane({ pane_id: "w1:p2", label: "em-repo-fac-99", cwd: m.epicWorktree, agent_session: { value: emSession } }),
	]);
	m.setForeground("w1:p1", "pi", 7501);
	m.setForeground("w1:p2", "pi", 7502);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /restarted\tpm-repo\tpm/, "the pane whose pi started before the cutoff by ps restarted");
	assert.ok(!result.stdout.includes("em-repo-fac-99"), "the pane whose pi started after the cutoff by ps is unnamed");
	assert.equal(m.paneRuns().filter((call) => call.includes("pane run w1:p2 ")).length, 0, "the fresh pane got no call");
});

void test("a Manager pane running plain pi restarts even though its pi started after the cutoff: no launcher pid record stands for it and herdr names its session in the Managers' folder", () => {
	const m = makeMachine();
	const session = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", m.cutoff - 7200);
	// A readable pid-records folder holding another Manager's record: this pane's pi wrote none, and ps names its start after the cutoff.
	m.addPidRecord(7101, m.cutoff - 7200);
	m.setProcessStart(7102, m.cutoff + 3600);
	m.setPanes([managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: session } })]);
	m.setForeground("w1:p1", "pi", 7102);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /restarted\tpm-repo\tpm/, `the plain pi pane restarted as the update's own restart command runs it: ${result.stdout}`);
	const start = m.paneRuns().find((call) => call.includes("pane run w1:p1 ") && !call.endsWith("/quit"));
	assert.ok(start?.includes("project-manager/pm"), `the start runs through the Project Manager's launcher: ${start}`);
	assert.ok(start?.includes(`--session ${session}`), `the restart resumes its own conversation by the full session path: ${start}`);
});

void test("a fresh Manager whose unrecorded Scout child pi is listed before it among the foreground pi processes is not restarted", () => {
	const m = makeMachine();
	const session = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", m.cutoff - 7200);
	// The Manager's own pi pid 7102 has a launcher pid record written after the cutoff: fresh. Its Scout child pi 7101, listed first and holding no record, started before the cutoff: a child pi is not the Manager, so its missing record makes the pane no plain pi.
	m.addPidRecord(7102, m.cutoff + 3600);
	m.setProcessStart(7101, m.cutoff - 7200);
	m.setPanes([managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: session } })]);
	m.setForegroundProcesses("w1:p1", [{ argv0: "pi", pid: 7101 }, { argv0: "pi", pid: 7102 }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, "", `the fresh Manager pane is neither restarted nor named: ${result.stdout}`);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches a fresh Manager because its Scout child pi has no record");
});

void test("a Manager-labelled pane whose pi session lies outside the Managers' folder is not restarted, though its pi has no launcher pid record and started before the cutoff", () => {
	const m = makeMachine();
	const personDir = join(m.root, "person-sessions");
	mkdirSync(personDir, { recursive: true });
	const personSession = join(personDir, "2026-12-20T01-00-00-000Z_person-session.jsonl");
	writeFileSync(personSession, "{\"type\":\"session\"}\n");
	m.addPidRecord(7101, m.cutoff - 7200);
	// The person's own pi started before the cutoff: stale by its start time alone, so only the session outside the Managers' folder keeps it from the stale reading.
	m.setProcessStart(7102, m.cutoff - 7200);
	m.setPanes([managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: personSession } })]);
	m.setForeground("w1:p1", "pi", 7102);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, "", `the pane is neither restarted nor named: ${result.stdout}`);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches the person's own plain pi pane");
});

void test("a Manager-labelled pane whose pi herdr names a session outside the Managers' folder that pi has not written yet is not restarted, though its pi has no launcher pid record and started before the cutoff", () => {
	const m = makeMachine();
	const personSession = join(m.root, "person-sessions", "2026-12-20T01-00-00-000Z_person-session.jsonl");
	m.addPidRecord(7101, m.cutoff - 7200);
	// pi writes its session file only once the session has a conversation, so no file stands at the path herdr names in the person's own folder. The person's own pi started before the cutoff: stale by its start time alone, so only where that named path lies keeps it from the stale reading.
	m.setProcessStart(7102, m.cutoff - 7200);
	m.setPanes([managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: personSession } })]);
	m.setForeground("w1:p1", "pi", 7102);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, "", `the pane is neither restarted nor named: ${result.stdout}`);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches the person's own plain pi pane, though herdr names no session file for it yet");
});

void test("a gm-labelled pane whose pi session lies outside the Managers' folder is not restarted by the shared restart command, though its pi has no launcher pid record and started before the cutoff, its session file written", () => {
	const m = makeMachine();
	const personDir = join(m.root, "person-sessions");
	mkdirSync(personDir, { recursive: true });
	const personSession = join(personDir, "2026-12-20T01-00-00-000Z_person-session.jsonl");
	writeFileSync(personSession, "{\"type\":\"session\"}\n");
	m.addPidRecord(7101, m.cutoff - 7200);
	// The person's own pi started before the cutoff: stale by its start time alone, so only the session outside the Managers' folder keeps it from the stale reading, gm label or no.
	m.setProcessStart(7102, m.cutoff - 7200);
	m.setPanes([managerPane({ pane_id: "w1:p1", label: "gm", cwd: m.projectsDir, agent_session: { value: personSession } })]);
	m.setForeground("w1:p1", "pi", 7102);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, "", `the pane is neither restarted nor named: ${result.stdout}`);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches the person's own plain pi pane labelled gm");
});

void test("a gm-labelled pane whose pi herdr names a session outside the Managers' folder that pi has not written yet is not restarted by the shared restart command, though its pi has no launcher pid record and started before the cutoff", () => {
	const m = makeMachine();
	const personSession = join(m.root, "person-sessions", "2026-12-20T01-00-00-000Z_person-session.jsonl");
	m.addPidRecord(7101, m.cutoff - 7200);
	// pi writes its session file only once the session has a conversation, so no file stands at the path herdr names in the person's own folder. The person's own pi started before the cutoff: stale by its start time alone, so only where that named path lies keeps it from the stale reading, gm label or no.
	m.setProcessStart(7102, m.cutoff - 7200);
	m.setPanes([managerPane({ pane_id: "w1:p1", label: "gm", cwd: m.projectsDir, agent_session: { value: personSession } })]);
	m.setForeground("w1:p1", "pi", 7102);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, "", `the pane is neither restarted nor named: ${result.stdout}`);
	assert.deepEqual(m.paneRuns(), [], "no quit and no start reaches the person's own plain pi pane labelled gm, though herdr names no session file for it yet");
});

void test("one pane whose restart herdr refuses is named first, fails no other pane, and the command still ends well", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const pmSession = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", stale);
	const emSession = m.addSession(m.epicWorktree, "2026-12-20T01-00-00-000Z_em-session.jsonl", firstMessage("em", "fac-99"), stale);
	m.addPidRecord(7601, stale);
	m.addPidRecord(7602, stale);
	// The refused pane stands first, so the Project Manager restarting after it proves the walk goes on past a failure.
	m.setPanes([
		managerPane({ pane_id: "w1:p2", label: "em-repo-fac-99", cwd: m.epicWorktree, agent_session: { value: emSession } }),
		managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: pmSession } }),
	]);
	m.setForeground("w1:p2", "pi", 7602);
	m.setForeground("w1:p1", "pi", 7601);
	m.failPaneRun("w1:p2");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /restarted\tpm-repo\tpm/, "the other pane still restarted");
	const failed = result.stdout.split("\n").find((line) => line.startsWith("failed\tem-repo-fac-99\t"));
	assert.ok(failed, `the refused pane is named as failed: ${result.stdout}`);
});

void test("with herdr unreadable the helper prints one line saying so and exits well, restarting nothing", () => {
	const m = makeMachine();
	m.setPanes([]);
	m.failPaneList();

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, "herdr-unreadable\n", "one line reports herdr unreadable");
	assert.deepEqual(m.paneRuns(), [], "nothing was restarted");
});

void test("with no cutoff the helper refuses with its usage line and calls no herdr", () => {
	const m = makeMachine();
	m.setPanes([]);

	const result = m.run([]);

	assert.equal(result.status, 2, `${result.stdout}${result.stderr}`);
	assert.match(`${result.stdout}${result.stderr}`, /usage: restart-stale-managers --cutoff <epoch seconds>/, "the refusal is the usage line");
	assert.deepEqual(m.herdrCalls(), [], "no herdr call ran");
});
