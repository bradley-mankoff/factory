/**
 * bin/restart-stale-managers (fac-as77.127.1): the one restart implementation a Factory
 * update calls after it installs, and the watchdog backstop will call later, restarting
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

/** Stand-ins for the system's edges: herdr answers pane reads, listings and runs from fixture files (a
 * `/quit` takes pi out of the foreground, a start command puts it back); bd answers show and list from
 * a scratch Beads state; ps answers a process start time from a fixture, as macOS `ps -o lstart=` prints it. */
const herdrStub = `#!/usr/bin/env python3
import json, os, sys
with open(os.environ["HERDR_LOG"], "a") as log:
    log.write(" ".join(sys.argv[1:]) + "\\n")
args = sys.argv[1:]
def fixture_map(name):
    path = os.environ.get(name, "")
    if path and os.path.exists(path):
        return json.load(open(path))
    return {}
if args[:2] == ["pane", "list"]:
    fail = os.environ.get("HERDR_LIST_FAIL_FILE", "")
    if fail and os.path.exists(fail):
        print("herdr: pane list could not be read", file=sys.stderr)
        sys.exit(1)
    panes = json.load(open(os.environ["HERDR_PANES_FILE"]))
    print(json.dumps({"result": {"panes": panes}}))
elif args[:2] == ["pane", "read"]:
    path = os.path.join(os.environ["HERDR_READS_DIR"], args[2].replace(":", "_") + ".txt")
    sys.stdout.write(open(path).read() if os.path.exists(path) else ("\\u2500" * 40 + "\\n\\n" + "\\u2500" * 40 + "\\n"))
elif args[:2] == ["pane", "process-info"]:
    foreground = fixture_map("HERDR_FOREGROUND_FILE")
    pane = args[args.index("--pane") + 1] if "--pane" in args else ""
    entry = foreground.get(pane, {"argv0": "pi", "pid": 4242})
    if entry == "unreadable":
        print("herdr: process-info could not be read", file=sys.stderr)
        sys.exit(1)
    if isinstance(entry, str):
        entry = {"argv0": entry, "pid": 4242}
    print(json.dumps({"result": {"process_info": {"foreground_processes": [entry]}}}))
elif args[:2] == ["pane", "run"]:
    pane_id = args[2] if len(args) > 2 else ""
    command = args[3] if len(args) > 3 else ""
    fail_file = os.environ.get("HERDR_FAIL_RUN_FILE", "")
    failing = []
    if fail_file and os.path.exists(fail_file):
        failing = [line.strip() for line in open(fail_file) if line.strip()]
    if command != "/quit" and pane_id in failing:
        print("herdr: pane run refused", file=sys.stderr)
        sys.exit(1)
    foreground = fixture_map("HERDR_FOREGROUND_FILE")
    path = os.environ.get("HERDR_FOREGROUND_FILE", "")
    if command == "/quit":
        foreground[pane_id] = {"argv0": "zsh", "pid": 4242}
    elif "project-manager" in command:
        foreground[pane_id] = {"argv0": "pi", "pid": 4242}
    if path:
        json.dump(foreground, open(path, "w"))
    print('{"result":{}}')
else:
    print('{"result":{}}')
`;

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

	for (const [name, body] of [["herdr", herdrStub], ["bd", bdStub], ["ps", psStub]] as const) {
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

	const foreground: Record<string, { argv0: string; pid: number } | string> = {};

	/** The foreground process herdr names for a pane. */
	const setForeground = (paneId: string, argv0: string, pid: number): void => {
		foreground[paneId] = { argv0, pid };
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
		setPanes, setRead, setForeground, addSession, addPidRecord, setProcessStart, run, herdrCalls, paneRuns,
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

void test("each guard leaves its stale pane alone and names the reason: focused, typed text, blocked, a pi dialog, and a foreground that is not pi", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;

	const cases: Array<{ paneId: string; label: string; cwd: string; pid: number; foreground: string; read?: string; reason: RegExp; pane: Partial<Pane> }> = [
		{ paneId: "w1:p1", label: "pm-repo", cwd: m.project, pid: 7201, foreground: "pi", reason: /focused/, pane: { focused: true } },
		{ paneId: "w1:p2", label: "em-repo-fac-99", cwd: m.epicWorktree, pid: 7202, foreground: "pi", read: draftInEditor, reason: /typed text/, pane: {} },
		{ paneId: "w1:p3", label: "eo-repo-fac-99", cwd: m.epicWorktree, pid: 7203, foreground: "pi", reason: /blocked/, pane: { agent_status: "blocked" } },
		{ paneId: "w1:p4", label: "pm-other", cwd: m.project, pid: 7204, foreground: "pi", read: selectorDialog, reason: /dialog/, pane: {} },
		{ paneId: "w1:p5", label: "em-repo-fac-98", cwd: m.epic98Worktree, pid: 7205, foreground: "vim", reason: /foreground process is not pi/, pane: {} },
	];

	const sessions: Record<string, string> = {};

	for (const guardCase of cases) {
		sessions[guardCase.paneId] = m.addSession(guardCase.cwd, `2026-12-20T01-00-00-000Z_${guardCase.paneId.replace(":", "-")}-session.jsonl`, "work", stale);
		m.addPidRecord(guardCase.pid, stale);
		m.setForeground(guardCase.paneId, guardCase.foreground, guardCase.pid);

		if (guardCase.read) {
			m.setRead(guardCase.paneId, guardCase.read);
		}
	}

	m.setPanes(cases.map((guardCase) => managerPane({
		pane_id: guardCase.paneId,
		label: guardCase.label,
		cwd: guardCase.cwd,
		agent_session: { value: sessions[guardCase.paneId] },
		...guardCase.pane,
	})));

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], `no guard pane is quit or started: ${m.paneRuns().join("; ")}`);

	for (const guardCase of cases) {
		const line = result.stdout.split("\n").find((each) => each.startsWith(`left-alone\t${guardCase.label}\t`));
		assert.ok(line, `the output names ${guardCase.label} as left alone: ${result.stdout}`);
		assert.match(line, guardCase.reason, `the reason for ${guardCase.label} is its own guard`);
	}
});

void test("a label a running Manager already carries in another pane leaves both panes alone, and the person's own unlabeled pi pane is never touched or named", () => {
	const m = makeMachine();
	const stale = m.cutoff - 7200;
	const pmSession = m.addSession(m.project, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", stale);
	m.addPidRecord(7301, stale);
	m.addPidRecord(7302, stale);
	m.addPidRecord(7303, stale);
	m.setPanes([
		managerPane({ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, agent_session: { value: pmSession } }),
		managerPane({ pane_id: "w1:p2", label: "pm-repo", cwd: m.project, agent_session: { value: pmSession } }),
		managerPane({ pane_id: "w1:p3", label: "my-own-pi", cwd: m.project, agent_session: { value: pmSession } }),
	]);
	m.setForeground("w1:p1", "pi", 7301);
	m.setForeground("w1:p2", "pi", 7302);
	m.setForeground("w1:p3", "pi", 7303);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.paneRuns(), [], "neither duplicate pane nor the person's pane is quit or started");
	const leftAlone = result.stdout.split("\n").filter((line) => line.startsWith("left-alone\tpm-repo\t"));
	assert.equal(leftAlone.length, 2, "both panes carrying the duplicated label are named");

	for (const line of leftAlone) {
		assert.match(line, /runs in another pane/, "the reason is the label another Manager runs under");
	}

	assert.ok(!result.stdout.includes("my-own-pi"), "the person's own pane is not named");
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
