/**
 * `factory spaces` (fac-mre8.32): each herdr space is CLOSE when nothing in it still
 * needs its Manager, and KEEP with a plain reason otherwise, so the GM can tidy the
 * person's spaces without ending a Manager that still has work waiting on it. The
 * seam is the subcommand, run against a temporary HOME naming one scratch project,
 * with stand-ins at the system's edges only: a stand-in herdr first on PATH answering
 * `workspace list`, `pane list` and `pane process-info` from a fixture and writing
 * down every call (never the real herdr, which finds its socket outside HOME), a
 * stand-in `bd` answering
 * from scratch Beads state, a stand-in `archon` answering from scratch Archon
 * state, and a stand-in `pi` that resolves `--session` the way real pi does:
 * a value with a slash is a session file path that must stand, and a bare value
 * must be a session file's header id, the uuid alone its first line names. The
 * panes' session files are real scratch files whose header id is that uuid, so a
 * filename stem — neither a path nor a header id — is refused, as real pi refuses
 * it. A printed bring-back command runs this repo's own `pm` and launcher down to
 * that stand-in. The project is a real git repo with a real linked Epic worktree, because
 * only git can say which checkout an EM pane's folder belongs to. A test reads only
 * what the command printed and what it asked herdr to do.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const factoryCommand = join(root, "bin", "factory");

/** One herdr space as `herdr workspace list` prints it. */
type Workspace = { workspace_id: string; label: string; focused?: boolean };

/** One herdr pane as `herdr pane list` prints it: a Manager pane carries its pi agent,
 * its status and its session file; the sidebar plugin pane carries none. */
type Pane = {
	pane_id: string;
	workspace_id: string;
	tab_id: string;
	label: string;
	agent?: string;
	agent_status?: string;
	cwd?: string;
	agent_session?: { value: string };
};

/** Scratch Beads state for the one project: its labelled Asks and its Beads by id. */
type BeadsState = {
	openAsks?: Array<{ id: string }>;
	answeredAsks?: Array<{ id: string }>;
	beads?: Record<string, { id: string; status: string }>;
	/** The Beads read fails, as bd refuses a folder with no database it can read. */
	fail?: boolean;
};

/** Scratch Archon state for the one project: the Runs it lists in each state. */
type ArchonState = {
	running?: Array<{ id: string }>;
	paused?: Array<{ id: string }>;
	/** Every Archon read fails, so no Run state can be read at all. */
	fail?: boolean;
};

type Machine = {
	repo: string;
	/** The PM pane's session file, a real scratch file whose header id is its uuid. */
	pmSession: string;
	/** The EM pane's session file, as pmSession. */
	emSession: string;
	/** The EO pane's session file, as pmSession. */
	eoSession: string;
	/** A linked worktree of the project at the folder an EM for this Epic stands in. */
	epicWorktree: (epic: string) => string;
	/** A person's own linked worktree of the project, at the folder named, as pm in it would lead. */
	linkedWorktree: (name: string) => string;
	/** Adds a folder to the Mac's projects list, as a Manager's start adds the checkout it leads. */
	listRepo: (repoPath: string) => void;
	beads: (state: BeadsState) => void;
	archon: (state: ArchonState) => void;
	herdr: (state: { workspaces: Array<Workspace>; panes: Array<Pane>; foreground?: Record<string, string> }) => void;
	run: (args?: Array<string>) => { status: number | null; stdout: string; stderr: string };
	/** Runs a printed command in a shell with the stand-ins first on PATH. */
	runCommand: (command: string) => { status: number | null; stdout: string; stderr: string };
	herdrCalls: () => Array<string>;
	/** Every session file the stand-in pi resumed, in the order it resumed them. */
	piResumedSessions: () => Array<string>;
};

/** The stand-in `bd`: answers `list` by the label it is asked for, `show` by id, and
 * `--all` with every Bead, from the scratch Beads state files; fails when that state
 * says so. Shell, not node: a shell stand-in starts in milliseconds. */
const bdStub = `#!/bin/sh
[ -e "$SPACES_BEADS_DIR/fail" ] && { echo "bd: could not read Beads" >&2; exit 1; }
prev=""
for arg in "$@"; do
	if [ "$prev" = "--label" ]; then
		case "$arg" in
			waiting-on-human) cat "$SPACES_BEADS_DIR/open.json"; exit 0 ;;
			answered) cat "$SPACES_BEADS_DIR/answered.json"; exit 0 ;;
		esac
	fi
	if [ "$prev" = "show" ] && [ -f "$SPACES_BEADS_DIR/shows/$arg.json" ]; then
		cat "$SPACES_BEADS_DIR/shows/$arg.json"; exit 0
	fi
	prev="$arg"
done
case "$*" in
	*" show "*) echo "bd: no such Bead" >&2; exit 1 ;;
	*"--all"*) cat "$SPACES_BEADS_DIR/all.json" ;;
	*) printf '[]\\n' ;;
esac
`;

/** The stand-in `archon`: answers `workflow runs` by the `--status` it is asked for,
 * from the scratch Archon state files; fails when that state says so. */
const archonStub = `#!/bin/sh
[ -e "$SPACES_ARCHON_DIR/fail" ] && { echo "archon: could not read Runs" >&2; exit 1; }
case "$*" in
	*"--status paused"*) cat "$SPACES_ARCHON_DIR/paused.json" ;;
	*) cat "$SPACES_ARCHON_DIR/running.json" ;;
esac
`;

/** The stand-in herdr: answers the two lists and `pane process-info` from its fixture
 * files, refusing process-info for a pane given none, and writes down every call, `workspace close` included, so a test reads what the command asked it to do. */
const herdrStub = `#!/bin/sh
printf '%s\\n' "$*" >> "$SPACES_HERDR_LOG"
case "$1 $2" in
	"workspace list") cat "$SPACES_HERDR_DIR/workspaces.json" ;;
	"pane list") cat "$SPACES_HERDR_DIR/panes.json" ;;
	"pane process-info")
		pane=""
		prev=""
		for arg in "$@"; do
			if [ "$prev" = "--pane" ]; then pane="$arg"; fi
			prev="$arg"
		done
		file=$(printf '%s' "$pane" | tr ':' '_')
		if [ -f "$SPACES_HERDR_DIR/process-info/$file.json" ]; then cat "$SPACES_HERDR_DIR/process-info/$file.json"; exit 0; fi
		echo "herdr: process-info could not be read" >&2; exit 1 ;;
	"workspace close") printf '{\\"result\\":{}}\\n' ;;
	*) echo "herdr: unexpected call" >&2; exit 1 ;;
esac
`;

/** The stand-in `pi`: resolves `--session` as real pi does and writes down the
 * session file it resumed. A value with a slash is a path, resumed only when that
 * file stands; a bare value is a header id, resumed only when a scratch session
 * file's first line names it as its `"id"`. Anything else — a filename stem
 * without `.jsonl`, whose header id is the uuid alone — finds no session and pi
 * exits before running, so a bring-back command naming one cannot resume. */
const piStub = `#!/bin/sh
session=""
prev=""
for arg in "$@"; do
	if [ "$prev" = "--session" ]; then session="$arg"; fi
	prev="$arg"
done
if [ -z "$session" ]; then printf '%s\\n' "(fresh)" >> "$SPACES_PI_LOG"; exit 0; fi
case "$session" in
*/*)
	if [ -f "$session" ]; then printf '%s\\n' "$session" >> "$SPACES_PI_LOG"; exit 0; fi
	echo "pi: no session found for $session" >&2; exit 1 ;;
*)
	for file in "$SPACES_PI_SESSIONS_DIR"/*.jsonl; do
		[ -f "$file" ] || continue
		if head -n 1 "$file" | grep -Fq '"id":"'"$session"'"'; then
			printf '%s\\n' "$file" >> "$SPACES_PI_LOG"; exit 0
		fi
	done
	echo "pi: no session found for $session" >&2; exit 1 ;;
esac
`;

const makeMachine = (): Machine => {
	const dir = scratchDir("factory-spaces-");
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const repo = join(dir, "repo");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(bin, { recursive: true });
	mkdirSync(repo, { recursive: true });
	writeFileSync(join(home, ".config", "factory", "projects"), `${repo}\n`);
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", ["-C", repo, "config", "user.name", "Factory Test"]);
	execFileSync("git", ["-C", repo, "config", "user.email", "factory-test@example.com"]);
	writeFileSync(join(repo, "README.md"), "the repo\n");
	execFileSync("git", ["-C", repo, "add", "README.md"]);
	execFileSync("git", ["-C", repo, "commit", "-q", "-m", "first"]);

	const beadsDir = join(dir, "beads");
	const archonDir = join(dir, "archon-state");
	const herdrDir = join(dir, "herdr-state");
	const herdrLog = join(dir, "herdr.log");
	const piSessionsDir = join(dir, "pi-sessions");
	const piLog = join(dir, "pi.log");

	// The panes' session files, real files under pi-sessions whose first line is a
	// pi session header: its id is the uuid alone, and the filename is
	// `<timestamp>_<uuid>.jsonl`, so the stem matches no header id — exactly the
	// files herdr names for a real Manager pane.
	mkdirSync(piSessionsDir, { recursive: true });

	const sessionFile = (timestamp: string, uuid: string): string => {
		const file = join(piSessionsDir, `${timestamp}_${uuid}.jsonl`);
		writeFileSync(file, `${JSON.stringify({ type: "session", id: uuid, cwd: repo })}\n`);

		return file;
	};

	const pmSession = sessionFile("2026-12-11T00-00-00-000Z", "11111111-2222-3333-4444-555555555555");
	const emSession = sessionFile("2026-12-11T01-00-00-000Z", "22222222-3333-4444-5555-666666666666");
	const eoSession = sessionFile("2026-12-11T02-00-00-000Z", "33333333-4444-5555-6666-777777777777");

	for (const stateDir of [beadsDir, archonDir, herdrDir]) {
		mkdirSync(join(stateDir, "shows"), { recursive: true });
	}

	writeFileSync(join(beadsDir, "open.json"), "[]\n");
	writeFileSync(join(beadsDir, "answered.json"), "[]\n");
	writeFileSync(join(beadsDir, "all.json"), "[]\n");
	writeFileSync(join(archonDir, "running.json"), `${JSON.stringify({ runs: [] })}\n`);
	writeFileSync(join(archonDir, "paused.json"), `${JSON.stringify({ runs: [] })}\n`);
	writeFileSync(join(herdrDir, "workspaces.json"), `${JSON.stringify({ result: { workspaces: [] } })}\n`);
	writeFileSync(join(herdrDir, "panes.json"), `${JSON.stringify({ result: { panes: [] } })}\n`);
	writeFileSync(join(bin, "bd"), bdStub, { mode: 0o755 });
	writeFileSync(join(bin, "archon"), archonStub, { mode: 0o755 });
	writeFileSync(join(bin, "herdr"), herdrStub, { mode: 0o755 });
	writeFileSync(join(bin, "pi"), piStub, { mode: 0o755 });
	symlinkSync(join(root, "project-manager", "pm"), join(bin, "pm"));
	// The launcher reads this Mac's Profile; naming the models spares it asking the
	// Workflow library for them.
	writeFileSync(join(home, ".config", "factory", "profile"), "PM_MODEL=stand-in\nEM_MODEL=stand-in\nEO_MODEL=stand-in\n");

	// No inherited HERDR_ variable reaches bin/factory: a Run inherits its Manager's
	// pane id, and the stand-in herdr above must be the only herdr answered.
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}` };

	for (const key of Object.keys(env)) {
		if (key.startsWith("HERDR_")) {delete env[key];}
	}

	delete env.BEADS_DIR;
	delete env.FACTORY_PM_AGENT;
	// Nor the Manager role a Run inherits, which would start the bring-back command's
	// launcher as an Epic Manager instead of the Project Manager it names.
	delete env.FACTORY_EM_EPIC;
	delete env.FACTORY_EO_EPIC;
	delete env.FACTORY_PM_BRANCH;
	// The launcher refuses to start inside a Run; these name one.
	delete env.ARTIFACTS_DIR;
	delete env.WORKFLOW_ID;
	env.SPACES_BEADS_DIR = beadsDir;
	env.SPACES_ARCHON_DIR = archonDir;
	env.SPACES_HERDR_DIR = herdrDir;
	env.SPACES_HERDR_LOG = herdrLog;
	env.SPACES_PI_SESSIONS_DIR = piSessionsDir;
	env.SPACES_PI_LOG = piLog;

	return {
		repo,
		pmSession,
		emSession,
		eoSession,
		epicWorktree: (epic: string): string => {
			const worktree = join(dir, "epics", "repo", epic);

			if (!existsSync(worktree)) {
				execFileSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", worktree]);
			}

			return worktree;
		},
		linkedWorktree: (name: string): string => {
			const worktree = join(dir, "worktrees", name);
			execFileSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", worktree]);

			return worktree;
		},
		listRepo: (repoPath: string) => {
			const projectsFile = join(home, ".config", "factory", "projects");
			writeFileSync(projectsFile, `${readFileSync(projectsFile, "utf8")}${repoPath}\n`);
		},
		beads: (state: BeadsState) => {
			writeFileSync(join(beadsDir, "open.json"), `${JSON.stringify(state.openAsks ?? [])}\n`);
			writeFileSync(join(beadsDir, "answered.json"), `${JSON.stringify(state.answeredAsks ?? [])}\n`);
			writeFileSync(join(beadsDir, "all.json"), `${JSON.stringify(Object.values(state.beads ?? {}))}\n`);

			for (const bead of Object.values(state.beads ?? {})) {
				writeFileSync(join(beadsDir, "shows", `${bead.id}.json`), `${JSON.stringify([bead])}\n`);
			}

			if (state.fail) {writeFileSync(join(beadsDir, "fail"), "fail\n");}
			else {rmSync(join(beadsDir, "fail"), { force: true });}
		},
		archon: (state: ArchonState) => {
			writeFileSync(join(archonDir, "running.json"), `${JSON.stringify({ runs: state.running ?? [] })}\n`);
			writeFileSync(join(archonDir, "paused.json"), `${JSON.stringify({ runs: state.paused ?? [] })}\n`);

			if (state.fail) {writeFileSync(join(archonDir, "fail"), "fail\n");}
			else {rmSync(join(archonDir, "fail"), { force: true });}
		},
		herdr: (state: { workspaces: Array<Workspace>; panes: Array<Pane>; foreground?: Record<string, string> }) => {
			writeFileSync(join(herdrDir, "workspaces.json"), `${JSON.stringify({ result: { workspaces: state.workspaces } })}\n`);
			writeFileSync(join(herdrDir, "panes.json"), `${JSON.stringify({ result: { panes: state.panes } })}\n`);

			const processInfoDir = join(herdrDir, "process-info");
			rmSync(processInfoDir, { recursive: true, force: true });
			mkdirSync(processInfoDir, { recursive: true });

			for (const [paneId, foreground] of Object.entries(state.foreground ?? {})) {
				const file = paneId.split(":").join("_");
				writeFileSync(join(processInfoDir, `${file}.json`), `${JSON.stringify({ result: { process_info: { foreground_processes: [{ argv0: foreground, pid: 4242 }] } } })}\n`);
			}
		},
		run: (args: Array<string> = ["spaces"]) =>
			spawnSync(factoryCommand, args, { cwd: home, encoding: "utf8", env }),
		runCommand: (command: string) =>
			spawnSync("sh", ["-c", command], { cwd: home, encoding: "utf8", env }),
		herdrCalls: () =>
			(existsSync(herdrLog) ? readFileSync(herdrLog, "utf8") : "").split("\n").filter(Boolean),
		piResumedSessions: () =>
			(existsSync(piLog) ? readFileSync(piLog, "utf8") : "").split("\n").filter(Boolean),
	};
};

/** A Project Manager pane for the scratch project, idle at its prompt. */
const pmPane = (machine: Machine, overrides: Partial<Pane> = {}): Pane => ({
	pane_id: "w1:p1",
	workspace_id: "w1",
	tab_id: "w1:t1",
	label: "pm-repo",
	agent: "pi",
	agent_status: "idle",
	cwd: machine.repo,
	agent_session: { value: machine.pmSession },
	...overrides,
});

/** An Epic Manager pane for the scratch project's one Epic, done standing in its
 * real linked worktree, as bin/em leaves it. */
const emPane = (machine: Machine, overrides: Partial<Pane> = {}): Pane =>
	pmPane(machine, {
		pane_id: "w1:p3",
		tab_id: "w1:t3",
		label: "em-repo-fac-123",
		agent_status: "done",
		cwd: machine.epicWorktree("fac-123"),
		agent_session: { value: machine.emSession },
		...overrides,
	});

/** An Epic Owner pane for the scratch project's one Epic, in the top pane of the same
 * tab as its Epic Manager and standing in the same Epic worktree, as project-manager/em
 * leaves it when an Owner starts the Epic Manager below it (fac-as77.81.6). */
const eoPane = (machine: Machine, overrides: Partial<Pane> = {}): Pane =>
	pmPane(machine, {
		pane_id: "w1:p2",
		tab_id: "w1:t3",
		label: "eo-repo-fac-123",
		cwd: machine.epicWorktree("fac-123"),
		agent_session: { value: machine.eoSession },
		...overrides,
	});

/** Herdr's sidebar plugin pane: no agent, no label a Manager would carry. */
const sidebarPane = (machine: Machine, overrides: Partial<Pane> = {}): Pane => ({
	pane_id: "w1:p9",
	workspace_id: "w1",
	tab_id: "w1:t1",
	label: "Sidebar",
	agent_status: "unknown",
	cwd: machine.repo,
	...overrides,
});

/** A dead copy of a Project Manager (fac-as77.139.4): herdr names no agent in it, its
 * agent status is unknown and it holds no session, as the shell-only pm-archon-bar pane
 * in w4G stood while the live Manager ran pi in w52. */
const deadPmPane = (machine: Machine, overrides: Partial<Pane> = {}): Pane =>
	pmPane(machine, {
		pane_id: "w4G:p1",
		workspace_id: "w4G",
		tab_id: "w4G:t1",
		label: "pm-archon-bar",
		agent: undefined,
		agent_status: "unknown",
		agent_session: undefined,
		...overrides,
	});

/** The live Project Manager with the same label in the other space, running pi. */
const livePmPane = (machine: Machine, overrides: Partial<Pane> = {}): Pane =>
	pmPane(machine, {
		pane_id: "w52:p1",
		workspace_id: "w52",
		tab_id: "w52:t1",
		label: "pm-archon-bar",
		...overrides,
	});

/** The two archon-bar spaces, w4G holding the dead copy and w52 the live Manager. */
const archonBarSpaces = (deadFocused = false): Array<Workspace> => [
	{ workspace_id: "w4G", label: "archon-bar", focused: deadFocused },
	{ workspace_id: "w52", label: "archon-bar", focused: false },
];

/** The one unfocused space of the scratch project, holding the panes it is given. */
const oneSpace = (panes: Array<Pane>) => ({
	workspaces: [{ workspace_id: "w1", label: "repo", focused: false }],
	panes,
});

void test("an idle Project Manager space with only a sidebar pane beside it is CLOSE, and listing closes nothing", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr(oneSpace([pmPane(machine), sidebarPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}repo \(w1\)/, "the space is named CLOSE");
	assert.doesNotMatch(result.stdout, /KEEP/, "no KEEP line is printed for it");
	assert.equal(
		machine.herdrCalls().some((call) => call.startsWith("workspace close")),
		false,
		"listing spaces closes nothing",
	);
});

void test("the focused space is KEEP even when its Manager is idle", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: [{ workspace_id: "w1", label: "repo", focused: true }],
		panes: [pmPane(machine)],
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*focused/i, "the reason is that the space is focused");
});

void test("a space holding the gm pane is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr(
		oneSpace([
			pmPane(machine, {
				pane_id: "w1:p7",
				label: "gm",
				agent_session: { value: "/sessions/gm.jsonl" },
			}),
		]),
	);

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*\bgm\b/i, "the reason names the gm pane");
});

void test("a space with a pane that is not a Factory Manager is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr(
		oneSpace([
			pmPane(machine),
			{
				pane_id: "w1:p5",
				workspace_id: "w1",
				tab_id: "w1:t1",
				label: "shell",
				cwd: machine.repo,
			},
		]),
	);

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*not a Factory Manager/i, "the reason names the non-Manager pane");
});

void test("a Manager still working is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr(oneSpace([pmPane(machine, { agent_status: "working" })]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*working/i, "the reason says the Manager is working");
});

void test("a project with an open Ask is KEEP", () => {
	const machine = makeMachine();
	machine.beads({ openAsks: [{ id: "fac-1" }] });
	machine.archon({});
	machine.herdr(oneSpace([pmPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*open Ask/i, "the reason names the open Ask");
});

void test("a project with an answered Ask not yet acted on is KEEP", () => {
	const machine = makeMachine();
	machine.beads({ answeredAsks: [{ id: "fac-1" }] });
	machine.archon({});
	machine.herdr(oneSpace([pmPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*answered Ask/i, "the reason names the answered Ask");
});

void test("a project with a running Run is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({ running: [{ id: "run-1" }] });
	machine.herdr(oneSpace([pmPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*running/i, "the reason names the running Run");
});

void test("a project with a paused Run is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({ paused: [{ id: "run-1" }] });
	machine.herdr(oneSpace([pmPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*paused/i, "the reason names the paused Run");
});

void test("an Epic Manager whose Epic is still open is KEEP", () => {
	const machine = makeMachine();
	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "open" } } });
	machine.archon({});
	machine.herdr(
		oneSpace([
			pmPane(machine),
			emPane(machine),
		]),
	);

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*fac-123.*still open|still open.*fac-123/i, "the reason names the open Epic");
});

void test("an Epic Manager whose Epic is closed does not keep the space", () => {
	const machine = makeMachine();
	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "closed" } } });
	machine.archon({});
	machine.herdr(
		oneSpace([
			pmPane(machine),
			emPane(machine),
			sidebarPane(machine),
		]),
	);

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}repo \(w1\)/, "the space is CLOSE once the Epic is closed");
});

void test("an Epic Owner and an Epic Manager whose Epic is closed do not keep the space", () => {
	// An Epic opened with an Owner holds the Owner above its Epic Manager in one tab:
	// both are Factory Manager panes, so once their Epic is closed the space is tidied
	// as any other, not kept for a pane spaces did not count as a Manager (fac-as77.81.6).
	const machine = makeMachine();
	const em = emPane(machine);

	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "closed" } } });
	machine.archon({});
	machine.herdr(oneSpace([eoPane(machine), em, sidebarPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}repo \(w1\)/, "the space is CLOSE once the Epic its Owner and Epic Manager lead is closed");
	assert.doesNotMatch(result.stdout, /KEEP/, "no KEEP line is printed for it");
});

void test("an Epic Owner whose Epic is still open keeps the space", () => {
	const machine = makeMachine();

	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "open" } } });
	machine.archon({});
	machine.herdr(oneSpace([eoPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*fac-123.*still open|still open.*fac-123/i, "the reason names the open Epic the Owner leads");
});

void test("an Epic Owner pane whose folder herdr names cannot be read is read by its label, and its closed Epic does not keep the space", () => {
	const machine = makeMachine();

	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "closed" } } });
	machine.archon({});
	machine.herdr(oneSpace([eoPane(machine, { cwd: "/no-such-folder/epic-worktree" })]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}repo \(w1\)/, "the space is CLOSE once the Epic the label names is closed");
});

void test("a space whose checks cannot be read is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({ fail: true });
	machine.herdr(oneSpace([pmPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*could not read/i, "the reason says a check could not be read");
});

void test("factory spaces --close closes exactly the CLOSE spaces and prints how to bring each Manager back", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: [
			{ workspace_id: "w1", label: "repo", focused: false },
			{ workspace_id: "w2", label: "repo", focused: true },
			{ workspace_id: "w3", label: "repo", focused: false },
		],
		panes: [
			pmPane(machine),
			pmPane(machine, { pane_id: "w2:p1", workspace_id: "w2", tab_id: "w2:t1" }),
			pmPane(machine, { pane_id: "w3:p1", workspace_id: "w3", tab_id: "w3:t1", agent_status: "working" }),
		],
	});

	const result = machine.run(["spaces", "--close"]);

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		machine.herdrCalls().filter((call) => call.startsWith("workspace close")),
		["workspace close w1"],
		"only the CLOSE space is closed, with herdr workspace close",
	);
	assert.match(result.stdout, /CLOSED {2}repo \(w1\)/, "the closed space is printed");
	assert.match(
		result.stdout,
		new RegExp(`cd ${realpathSync(machine.repo)} && pm --session ${machine.pmSession}`),
		"the line names the command that brings its Manager back, in the project with its session file's full path",
	);
	assert.match(result.stdout, /KEEP {2}repo \(w2\)/, "the focused kept space is still printed as KEEP");
	assert.match(result.stdout, /KEEP {2}repo \(w3\).*working/i, "a second kind of KEEP space -- its Manager still working -- is kept, not closed");
});

void test("the bring-back command factory spaces prints resumes the closed Manager's session under a pi that takes a path or a header id", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr(oneSpace([pmPane(machine)]));

	const result = machine.run(["spaces", "--close"]);

	assert.equal(result.status, 0, result.stderr);
	const bringBackLine = result.stdout.split("\n").find((line) => line.includes("back with:"));
	assert.ok(bringBackLine, "the closed space prints how its Manager comes back");
	const bringBack = bringBackLine.slice(bringBackLine.indexOf("back with: ") + "back with: ".length);
	// Herdr lists a closed space no more; the launcher would otherwise jump to it.
	machine.herdr({ workspaces: [], panes: [] });
	const resumed = machine.runCommand(bringBack);

	assert.equal(resumed.status, 0, resumed.stderr);
	assert.deepEqual(machine.piResumedSessions(), [machine.pmSession], "pi resumes the closed Manager's own session file");
});

void test("a space whose Beads cannot be read is KEEP", () => {
	const machine = makeMachine();
	machine.beads({ fail: true });
	machine.archon({});
	machine.herdr(oneSpace([pmPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*could not read/i, "the reason says a check could not be read");
});

void test("factory spaces --close prints plain pm in the project for a Manager herdr named no session", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr(oneSpace([pmPane(machine, { agent_session: undefined })]));

	const result = machine.run(["spaces", "--close"]);

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		machine.herdrCalls().filter((call) => call.startsWith("workspace close")),
		["workspace close w1"],
		"the space is closed",
	);
	assert.match(result.stdout, new RegExp(`cd ${realpathSync(machine.repo)} && pm$`, "m"), "the line names plain pm in the project");
	assert.doesNotMatch(result.stdout, /pm --session/, "no session is named where herdr named none");
});

void test("factory spaces --close prints pm --session <session file's full path> in the project for a closed Epic Manager space", () => {
	const machine = makeMachine();
	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "closed" } } });
	machine.archon({});
	machine.herdr(
		oneSpace([
			emPane(machine),
		]),
	);

	const result = machine.run(["spaces", "--close"]);

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		machine.herdrCalls().filter((call) => call.startsWith("workspace close")),
		["workspace close w1"],
		"the space with only the closed Epic's EM is closed",
	);
	assert.match(result.stdout, new RegExp(`cd ${realpathSync(machine.repo)} && pm --session ${machine.emSession}`), "the line names how its EM comes back: its own session file's full path resumed in the project, not a fresh em on the closed Epic");
	assert.doesNotMatch(result.stdout, /&& em\b/, "no fresh em is started on the closed Epic");
});

void test("factory spaces --close prints plain pm in the project for a closed Epic Manager herdr named no session", () => {
	const machine = makeMachine();
	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "closed" } } });
	machine.archon({});
	machine.herdr(
		oneSpace([
			emPane(machine, { agent_session: undefined }),
		]),
	);

	const result = machine.run(["spaces", "--close"]);

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, new RegExp(`cd ${realpathSync(machine.repo)} && pm$`, "m"), "the line names plain pm in the project");
	assert.doesNotMatch(result.stdout, /pm --session/, "no session is named where herdr named none");
	assert.doesNotMatch(result.stdout, /&& em\b/, "no fresh em is started on the closed Epic");
});

void test("a space herdr does not say whether it is focused is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: [{ workspace_id: "w1", label: "repo" }],
		panes: [pmPane(machine)],
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*could not read.*focused/i, "the reason says whether the space is focused could not be read");
});

void test("an Epic Manager pane whose folder herdr names cannot be read is read by its label, and its closed Epic does not keep the space", () => {
	const machine = makeMachine();
	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "closed" } } });
	machine.archon({});
	machine.herdr(oneSpace([emPane(machine, { cwd: "/no-such-folder/epic-worktree" })]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}repo \(w1\)/, "the space is CLOSE once the Epic the label names is closed");
});

// pm-<linked folder> stands in the linked worktree, whether or not the projects list
// names it — a Manager's start put it there beside the main checkout when the worktree
// holds Beads, and a worktree with no .beads/ of its own is never added. Either way its
// project is that checkout: the one its pane names, else the folder it stands in (where
// its session lives), never that folder's main checkout, so the way back cds there
// (fac-uf8d.1).
for (const listed of [true, false]) {
	void test(`a linked checkout's Project Manager belongs to that checkout, so its space brings it back there, ${listed ? "listed" : "not on the project list"}`, () => {
		const machine = makeMachine();
		const linked = machine.linkedWorktree("repo-build");

		if (listed) {machine.listRepo(linked);}

		machine.beads({});
		machine.archon({});
		machine.herdr(oneSpace([pmPane(machine, { label: "pm-repo-build", cwd: linked })]));

		const result = machine.run(["spaces", "--close"]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			machine.herdrCalls().filter((call) => call.startsWith("workspace close")),
			["workspace close w1"],
			"the space is closed",
		);
		assert.match(
			result.stdout,
			new RegExp(`cd ${realpathSync(linked)} && pm --session ${machine.pmSession}`),
			"the line brings the Manager back in the linked checkout it leads",
		);
		assert.doesNotMatch(
			result.stdout,
			new RegExp(`cd ${realpathSync(machine.repo)} && pm --session`),
			"the way back does not cd to the main checkout",
		);
	});
}

void test("a space holding only a sidebar pane is KEEP, with no Manager to close or keep for", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr(oneSpace([sidebarPane(machine)]));

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}repo \(w1\).*no Factory Manager pane/i, "the reason says no Factory Manager pane is in this space");
});

// A dead copy (fac-as77.139.4): herdr names no agent in the pane, process-info shows
// only a shell in its foreground, and the same label runs live in another space. It
// does not keep its space, because the live Manager holds its work.

void test("a space holding only a dead copy of a Manager running live in another space is CLOSE naming the live Manager's space, and the live space is judged as before", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [
			deadPmPane(machine),
			sidebarPane(machine, { pane_id: "w4G:p9", workspace_id: "w4G", tab_id: "w4G:t1" }),
			livePmPane(machine),
		],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}archon-bar \(w4G\).*\(w52\)/, "the shell-only space is CLOSE and its reason names the live Manager's space");
	assert.match(result.stdout, /CLOSE {2}archon-bar \(w52\)/, "the live idle space is judged as before");
	assert.equal(machine.herdrCalls().some((call) => call.startsWith("workspace close")), false, "listing spaces closes nothing");
});

void test("a dead copy's space is CLOSE even when its project has an open Ask and an answered Ask, while the live space is still kept for them", () => {
	const machine = makeMachine();
	machine.beads({ openAsks: [{ id: "ask-1" }], answeredAsks: [{ id: "ask-2" }] });
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [deadPmPane(machine), livePmPane(machine)],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}archon-bar \(w4G\).*\(w52\)/, "the dead copy's open and answered Asks do not keep its space");
	assert.match(result.stdout, /KEEP {2}archon-bar \(w52\).*open Ask/i, "the live Manager's space is still kept for the open Ask");
});

void test("a dead copy's space is CLOSE even when its project has a running Run, while the live space is still kept for it", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({ running: [{ id: "run-1" }] });
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [deadPmPane(machine), livePmPane(machine)],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}archon-bar \(w4G\).*\(w52\)/, "the dead copy's running Run does not keep its space");
	assert.match(result.stdout, /KEEP {2}archon-bar \(w52\).*running/i, "the live Manager's space is still kept for the running Run");
});

void test("a dead copy of an Epic Manager is CLOSE even while its Epic is still open, while the live Epic Manager's space is still kept for the open Epic", () => {
	const machine = makeMachine();
	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "open" } } });
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [
			emPane(machine, { pane_id: "w4G:p1", workspace_id: "w4G", tab_id: "w4G:t1", agent: undefined, agent_status: "unknown", agent_session: undefined }),
			emPane(machine, { pane_id: "w52:p1", workspace_id: "w52", tab_id: "w52:t1" }),
		],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}archon-bar \(w4G\).*\(w52\)/, "the dead Epic Manager's open Epic does not keep its space");
	assert.match(result.stdout, /KEEP {2}archon-bar \(w52\).*still open/i, "the live Epic Manager's space is still kept for the open Epic");
});

void test("a dead copy of an Epic Owner is CLOSE even while its Epic is still open", () => {
	const machine = makeMachine();
	machine.beads({ beads: { "fac-123": { id: "fac-123", status: "open" } } });
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [
			eoPane(machine, { pane_id: "w4G:p1", workspace_id: "w4G", tab_id: "w4G:t1", agent: undefined, agent_status: "unknown", agent_session: undefined }),
			eoPane(machine, { pane_id: "w52:p1", workspace_id: "w52", tab_id: "w52:t1" }),
		],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /CLOSE {2}archon-bar \(w4G\).*\(w52\)/, "the dead Epic Owner's open Epic does not keep its space");
});

void test("a Manager pane at a shell prompt with no live pane carrying its label anywhere is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: [{ workspace_id: "w4G", label: "archon-bar", focused: false }],
		panes: [deadPmPane(machine)],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}archon-bar \(w4G\)/, "with no live Manager elsewhere the shell prompt may be a crashed Manager, so its space stays");
});

void test("two dead panes with one label keep both their spaces", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [
			deadPmPane(machine),
			deadPmPane(machine, { pane_id: "w52:p1", workspace_id: "w52", tab_id: "w52:t1" }),
		],
		foreground: { "w4G:p1": "zsh", "w52:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}archon-bar \(w4G\)/, "the first dead copy's space stays");
	assert.match(result.stdout, /KEEP {2}archon-bar \(w52\)/, "the second dead copy's space stays");
	assert.doesNotMatch(result.stdout, /CLOSE/, "neither space is CLOSE when no pane with the label is live");
});

void test("a pane with no agent whose foreground is not a shell is KEEP even with a live pane carrying its label elsewhere", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [deadPmPane(machine), livePmPane(machine)],
		foreground: { "w4G:p1": "vim" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}archon-bar \(w4G\)/, "a foreground that is not a shell is no dead copy, so its space stays");
});

void test("a pane with no agent whose foreground cannot be read is KEEP even with a live pane carrying its label elsewhere", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [deadPmPane(machine), livePmPane(machine)],
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}archon-bar \(w4G\)/, "a foreground that cannot be read stays KEEP");
});

void test("the focused space is KEEP even when it holds only a dead copy", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(true),
		panes: [deadPmPane(machine), livePmPane(machine)],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}archon-bar \(w4G\).*focused/i, "the reason is that the space is focused");
});

void test("a space holding a dead copy beside another Manager still working is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [
			deadPmPane(machine),
			pmPane(machine, { pane_id: "w4G:p2", workspace_id: "w4G", tab_id: "w4G:t1", label: "pm-repo", agent_status: "working" }),
			livePmPane(machine),
		],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}archon-bar \(w4G\).*working/i, "the working Manager still keeps the space");
});

void test("factory spaces --close closes a dead copy's space only, leaves the live Manager's space open, and prints where the live Manager runs with no bring-back command for the dead copy", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [deadPmPane(machine), livePmPane(machine, { agent_status: "working" })],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run(["spaces", "--close"]);

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(machine.herdrCalls().filter((call) => call.startsWith("workspace close")), ["workspace close w4G"], "only the dead copy's space is closed");
	const closedLine = result.stdout.split("\n").find((line) => line.includes("(w4G)"));
	assert.ok(closedLine, "the closed space is printed");
	assert.match(closedLine, /CLOSED {2}archon-bar \(w4G\).*\(w52\)/, "the closed line names the space where the live Manager runs");
	assert.doesNotMatch(closedLine, /back with:/, "no bring-back command is printed for the dead copy");
	assert.doesNotMatch(closedLine, /pm --session/, "no session resume is printed for the dead copy");
	assert.doesNotMatch(result.stdout, /back with:/, "no bring-back command is printed at all, since only the dead copy's space closed");
	assert.match(result.stdout, /KEEP {2}archon-bar \(w52\).*working/i, "the live Manager's space stays open, kept by its working Manager");
});

void test("a space holding the gm pane beside a dead copy is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [
			deadPmPane(machine),
			pmPane(machine, { pane_id: "w4G:p7", workspace_id: "w4G", tab_id: "w4G:t1", label: "gm", agent_session: undefined }),
			livePmPane(machine),
		],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}archon-bar \(w4G\).*\bgm\b/i, "the gm pane still keeps the space");
});

void test("a space holding a pane that is not a Factory Manager beside a dead copy is KEEP", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [
			deadPmPane(machine),
			{ pane_id: "w4G:p5", workspace_id: "w4G", tab_id: "w4G:t1", label: "shell", cwd: machine.repo },
			livePmPane(machine),
		],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /KEEP {2}archon-bar \(w4G\).*not a Factory Manager/i, "the non-Manager pane still keeps the space");
});

void test("factory spaces --close on a space holding a dead copy beside an idle Manager brings back only that Manager and names where the live Manager runs", () => {
	const machine = makeMachine();
	machine.beads({});
	machine.archon({});
	machine.herdr({
		workspaces: archonBarSpaces(),
		panes: [
			deadPmPane(machine),
			pmPane(machine, { pane_id: "w4G:p2", workspace_id: "w4G", tab_id: "w4G:t1", label: "pm-repo" }),
			livePmPane(machine, { agent_status: "working" }),
		],
		foreground: { "w4G:p1": "zsh" },
	});

	const result = machine.run(["spaces", "--close"]);

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(machine.herdrCalls().filter((call) => call.startsWith("workspace close")), ["workspace close w4G"], "only the space holding the dead copy closes");
	const lines = result.stdout.split("\n");
	const deadLine = lines.find((line) => line.includes("pm-archon-bar"));
	assert.ok(deadLine, "the dead copy is named");
	assert.match(deadLine, /CLOSED {2}archon-bar \(w4G\).*\(w52\)/, "its line names the space where the live Manager runs");
	assert.doesNotMatch(deadLine, /back with:/, "no bring-back command is printed for the dead copy");
	assert.match(result.stdout, new RegExp(`cd ${realpathSync(machine.repo)} && pm --session ${machine.pmSession}`), "the idle Manager beside it still comes back on its own session");
});
