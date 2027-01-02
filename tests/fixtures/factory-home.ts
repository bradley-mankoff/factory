/**
 * A person's home with projects on it, for tests that ask the Factory a question: real `bin/`
 * programs, a real record and feed, and stand-ins only for bd, Archon, herdr, sysctl, pmset, caffeinate, ioreg,
 * system_profiler and the call to macOS that holds the closed lid. Each stand-in
 * answers as the real program does and lives in one file here.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after } from "node:test";
import { DatabaseSync } from 'node:sqlite';
import type { SQLOutputValue } from 'node:sqlite';
import { putProgram, putStandInBd } from "./copy-template.ts";
import { scratchDir } from "./scratch.ts";

export const root = join(import.meta.dirname, "..", "..");

/** A Bead as bd exports it. `waits_for` is the stand-in's own: the Beads that must close before this one is ready. */
export type Bead = {
	id: string;
	title?: string;
	issue_type?: string;
	status?: string;
	priority?: number;
	labels?: Array<string>;
	parent?: string;
	description?: string;
	acceptance_criteria?: string;
	design?: string;
	close_reason?: string;
	due_at?: string;
	defer_until?: string;
	created_at?: string;
	waits_for?: Array<string>;
	metadata?: Record<string, string>;
	comments?: Array<{ text: string; created_at: string }>;
};

/** A Run as `archon workflow runs --json` prints it, as far as the Factory reads one. */
export type ArchonRun = {
	id: string;
	status: string;
	workflow_name?: string;
	user_message?: string;
	codebase_name?: string;
	working_path?: string;
	started_at?: string;
	adopted_from_run_id?: string;
	completed_at?: string;
	last_activity_at?: string;
	/** What `workflow status --all --json` names this Run's owner as, reachable or unreachable. */
	owner?: string;
	/** What a paused Run waits on the person for, at a Human gate. */
	question?: string;
	active_nodes?: Array<string>;
	/** What Archon keeps with the Run: the Workflow's graph, where a loop group stands for the steps
	 * inside it; the folder it captured the Workflow's source into; and the dispatch, which names the
	 * source, pack and Workflow inside that folder. */
	metadata?: { terminal_graph?: { node_ids: Array<string> }; workflow_source?: { root: string }; dispatch?: { source?: string; pack?: string; pack_workflow?: string } };
	/** Each node's state, as `workflow runs --verbose` adds it: inside a loop, a step is `<group>.<step>` with its round in its loop path and its start on its invocation. */
	nodes?: Array<{ nodeId: string; state?: string; execution?: { path?: string; invocation?: { loopPath?: Array<{ groupId: string; iteration: number }>; startedAt?: string } } }>;
};

export type Answer = { status: number | null; stdout: string; stderr: string };

export type Home = {
	home: string;
	factory: string;
	env: NodeJS.ProcessEnv;
	/** Makes a project on this Mac's list, with a root Bead of the priority named, unless it is to have none, and the Beads given. */
	project: (name: string, options?: { priority?: number; state?: string; beads?: Array<Bead>; due?: string; rootless?: boolean }) => string;
	/** Makes these folders the Mac's project list. */
	listed: (folders: Array<string>) => void;
	/** The Beads a project holds now. */
	beads: (name: string) => Array<Bead>;
	runs: (runs: Array<ArchonRun>) => void;
	/** Captures this repo's build Workflow as Archon does for a Run, and returns the root a Run's metadata names. */
	capturedWorkflow: () => string;
	/** Gives a project an origin of its own beside it, holding the branches named, each with a file of its own. */
	origin: (name: string, branches: Array<string>) => string;
	/** What git answers in a folder. */
	git: (folder: string, ...args: Array<string>) => string;
	/** Lets starts go again after `factory pause`. `factory resume` does so too, and starts a `factory wake` that outlives the
	 * call: it asks Archon while a test counts the questions, and reaches the real herdr once the test's folder is gone. */
	unpause: () => void;
	/** Has herdr run what is typed into a pane, and pi stand in for itself: it records its Manager as idle, writes its arguments, environment and folder to pi-<label>.json, takes its pane's Notices as a session does, writing how many there were to its status file, and stays. */
	panesRun: () => void;
	/** What pi was started with under a label. */
	started: (label: string) => { args: Array<string>; env: Record<string, string>; folder: string };
	/** Lines of a stand-in's log, or none. */
	log: (name: string) => string;
	stand: (name: string, text: string) => void;
	profile: (text: string) => void;
	/** Runs one program of `bin/`, or one named by its path in this repo, in a folder of the home. */
	run: (program: string, args?: Array<string>, options?: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string }) => Answer;
	/** Starts a process that stands for a Manager and records it, as its launcher does. */
	manager: (label: string, options: Recorded) => ChildProcess;
	/** The rows of one table of the Factory's record. */
	record: (statement: string) => Array<Record<string, SQLOutputValue>>;
};

/** A step inside a loop as `workflow runs --verbose` lists it, in the round its loop path names. */
export const loopStep = (id: string, iteration: number, state = "completed", startedAt?: string) => ({ nodeId: `rounds.${id}`, state, execution: { path: `rounds.${id}`, invocation: { loopPath: [{ groupId: "rounds", iteration }], startedAt } } });

/** What a program prints as JSON, or is sent as it. */
export type Json = string | number | boolean | null | ReadonlyArray<Json> | { readonly [name: string]: Json };

/** Takes a value for what its command promises: each test names what its own command or stand-in writes, and asserts on the fields it reads. */
function asPromised<Promised>(value: unknown): value is Promised {
	return value !== undefined && value !== null;
}

/** What a command or a stand-in printed as JSON. */
export function promised<Promised>(text: string): Promised {
	const read: unknown = JSON.parse(text);

	if (!asPromised<Promised>(read)) {throw new Error(`nothing was printed: ${text}`);}

	return read;
}

/** What a Manager's launcher and the Manager itself would have recorded. */
export type Recorded = { role: string; folder: string; epic?: string; branch?: string; pane?: string; state?: string; session?: string };

/** The Factory's own recorder, called once for each record of a list: the herdr pane, then the fields. */
const recorder = `import json, os, sys
sys.path.insert(0, ${JSON.stringify(join(root, "bin"))})
from factory_core.record import main
for pane, *fields in json.loads(sys.argv[1]):
    os.environ["HERDR_PANE_ID"] = pane
    main(fields)`;

/** Starts a process for each Manager named that stands for it, and records them all in a home's Factory as their launchers do. */
export const recordManagers = (home: string, managers: Array<Recorded & { label: string }>): Array<ChildProcess> => {
	const records: Array<Array<string>> = [];

	const started = managers.map(({ label, role, epic, branch, folder, pane = `pane-${label}`, state, session }) => {
		const stands = spawn("sleep", ["600"], { stdio: "ignore" });
		after(() => {stands.kill("SIGKILL");});
		const pid = String(stands.pid);
		records.push([pane, "manager-started", label, role, epic ?? "", branch ?? "", folder, pid]);

		if (state !== undefined) {records.push([pane, "manager-state", pid, state, "a-session", session ?? ""]);}

		return stands;
	});

	const wrote = spawnSync("python3", ["-E", "-S", "-c", recorder, JSON.stringify(records)], { env: { ...process.env, HOME: home }, encoding: "utf8" });

	if (wrote.status !== 0) {throw new Error(wrote.stderr);}

	return started;
};

/** Starts a process that stands for a Manager, and records it in a home's Factory as its launcher does. */
export const recordManager = (home: string, label: string, options: Recorded): ChildProcess => recordManagers(home, [{ label, ...options }])[0];

/** Kills a process that stands for a Manager, and waits until it is gone. */
export const stopManager = async (manager: ChildProcess): Promise<void> => {
	const gone = new Promise((resolve) => {manager.once("exit", resolve);});
	manager.kill("SIGKILL");
	await gone;
};

/** The stand-in herdr every pretend Mac uses: it logs each call, takes the seconds `herdr-slow` names over each, refuses while `herdr-broken` stands, and runs a pane's typed command where `panes-run` stands. */
export const herdrStandIn = `#!/bin/sh
echo "$*" >> "$STAND_INS/herdr.log"
[ ! -e "$STAND_INS/herdr-slow" ] || sleep "$(cat "$STAND_INS/herdr-slow")"
[ ! -e "$STAND_INS/herdr-broken" ] || { echo "no server is running" >&2; exit 1; }
opened() {
	pane=$1; shift
	while [ $# -gt 1 ]; do [ "$1" != --cwd ] || echo "$2" > "$STAND_INS/cwd-$pane"; shift; done
}
case "$1 $2" in
	"pane list") cat "$STAND_INS/panes.json" 2>/dev/null || echo '{"result":{"panes":[]}}' ;;
	"workspace list") cat "$STAND_INS/workspaces.json" 2>/dev/null || echo '{"result":{"workspaces":[]}}' ;;
	"pane process-info") if [ -e "$STAND_INS/typed" ] && [ -e "$STAND_INS/process-info-after-run.json" ]; then cat "$STAND_INS/process-info-after-run.json"; elif [ -e "$STAND_INS/process-info.json" ]; then cat "$STAND_INS/process-info.json"; else exit 1; fi ;;
	"workspace create"|"tab create") opened new-pane "$@"; echo '{"result":{"root_pane":{"pane_id":"new-pane"},"tab":{"tab_id":"new-tab"}}}' ;;
	"pane split") opened split-pane "$@"; echo '{"result":{"pane":{"pane_id":"split-pane"}}}' ;;
	"pane swap") [ ! -e "$STAND_INS/swap-broken" ] || { echo "swap refused" >&2; exit 1; }; echo '{"result":{"swap":{"changed":true}}}' ;;
	"pane run")
		touch "$STAND_INS/typed"
		# The redirections stand on the subshell, or it would keep the caller's pipe open as long as the pane runs.
		if [ -e "$STAND_INS/panes-run" ]; then
			(cd "$(cat "$STAND_INS/cwd-$3")" && HERDR_ENV=1 HERDR_PANE_ID=$3 exec nohup sh -c "$4") </dev/null >"$STAND_INS/pane-$3.out" 2>&1 &
		fi ;;
esac
`;

/** The stand-in sysctl every pretend Mac uses: it answers when the Mac last started with the moment a test stands in `boot-time`, and 1700000000 until one does — so a test can start the Mac again between two looks by standing in a later moment — its core count as four, and every other question as the real sysctl does. */
export const sysctlStandIn = `#!/bin/sh
case "$*" in
	*kern.boottime*)
		sec=1700000000
		[ ! -e "$STAND_INS/boot-time" ] || sec=$(cat "$STAND_INS/boot-time")
		echo "{ sec = $sec, usec = 0 }"
		;;
	*hw.nlogicalcpu*|*hw.ncpu*) echo 4 ;;
	*) [ ! -x /usr/sbin/sysctl ] || exec /usr/sbin/sysctl "$@" ;;
esac
`;

/** What `pmset -g batt` prints on a Mac running off `source`, with its battery's line, or none for a Mac without a battery. */
export const pmsetSays = (source: "AC Power" | "Battery Power", battery = ""): string =>
	`Now drawing from '${source}'\n${battery ? ` -InternalBattery-0 (id=24051811)\t${battery} present: true\n` : ""}`;

/** The stand-in pmset every pretend Mac uses: to `-g batt` it prints what a test stands in `pmset-batt`, and until one does, a Mac on power. */
export const pmsetStandIn = `#!/bin/sh
[ -z "$STAND_INS" ] || echo "$*" >> "$STAND_INS/pmset.log"
[ "$*" != "sleepnow" ] || exit 0
[ "$*" = "-g batt" ] || { echo "Usage: pmset <options>" >&2; exit 64; }
cat "$STAND_INS/pmset-batt" 2>/dev/null || echo "Now drawing from 'AC Power'"
`;

/** The stand-in caffeinate: it stays for the seconds after `-t`, as the real one does. One process, so `ps` counts holds. */
export const caffeinateStandIn = `#!/usr/bin/env python3
import os, sys, time
with open(os.path.join(os.environ["STAND_INS"], "caffeinate.log"), "a") as log:
    log.write(" ".join(sys.argv[1:]) + "\\n")
time.sleep(float(sys.argv[sys.argv.index("-t") + 1]))
`;

/** The stand-in ioreg: the lid, closed while a test stands `lid-closed`. Every other question the real ioreg answers. */
export const ioregStandIn = `#!/bin/sh
[ "$*" = "-r -k AppleClamshellState -d 1" ] || { [ ! -x /usr/sbin/ioreg ] || exec /usr/sbin/ioreg "$@"; exit 64; }
state=No; [ ! -e "$STAND_INS/lid-closed" ] || state=Yes
printf '+-o IOPMrootDomain  <class IOPMrootDomain>\\n    {\\n      "AppleClamshellState" = %s\\n    }\\n' "$state"
`;

/** The stand-in system_profiler: the built-in screen, and an outside one while a test stands `outside-screen`. */
export const systemProfilerStandIn = `#!/bin/sh
[ "$*" = "SPDisplaysDataType -json" ] || { echo "system_profiler: not a question the stand-in knows: $*" >&2; exit 64; }
outside=; [ ! -e "$STAND_INS/outside-screen" ] || outside=',{"_name":"DELL U2720Q","spdisplays_online":"spdisplays_yes"}'
echo '{"SPDisplaysDataType":[{"spdisplays_ndrvs":[{"_name":"Color LCD","spdisplays_connection_type":"spdisplays_internal"}'"$outside"']}]}'
`;

/** The stand-in for the call to macOS that holds the closed lid, which no test may make for real: Python
 * loads this at its start, and IOKit then writes each request to lid.log as its selector and value. */
export const iokitStandIn = `import ctypes, os

class Call:
    def __init__(self, answer):
        self.answer = answer

    def __call__(self, *args):
        return self.answer(*args)

class IOKit:
    def __init__(self):
        self.IOPMFindPowerManagement = Call(lambda port: 7)
        self.IOConnectCallScalarMethod = Call(self.ask)
        self.IOServiceClose = Call(lambda connection: 0)

    def ask(self, connection, selector, values, count, output, output_count):
        with open(os.path.join(os.environ["STAND_INS"], "lid.log"), "a") as log:
            log.write(f"{selector} {values._obj.value}\\n")
        # A test stands \`lid-kills\` to have the program die the moment it has asked.
        if os.path.exists(os.path.join(os.environ["STAND_INS"], "lid-kills")):
            os.kill(os.getpid(), 9)
        return 0

real = ctypes.CDLL
ctypes.CDLL = lambda name, *args, **kwargs: IOKit() if name and "IOKit" in name else real(name, *args, **kwargs)
`;

export const factoryHome = (): Home => {
	const dir = realpathSync(scratchDir("factory-home-"));
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const factory = join(home, ".local", "share", "factory");
	const standIns = join(dir, "stand-ins");
	const config = join(home, ".config", "factory");
	const python = join(dir, "python");

	for (const folder of [bin, factory, standIns, config, python]) {mkdirSync(folder, { recursive: true });}

	putStandInBd(bin);
	putProgram(join(bin, "archon"), readFileSync(join(import.meta.dirname, "stand-in-archon.py"), "utf8"));
	putProgram(join(bin, "herdr"), herdrStandIn);
	putProgram(join(bin, "sysctl"), sysctlStandIn);
	putProgram(join(bin, "pmset"), pmsetStandIn);
	putProgram(join(bin, "caffeinate"), caffeinateStandIn);
	putProgram(join(bin, "ioreg"), ioregStandIn);
	putProgram(join(bin, "system_profiler"), systemProfilerStandIn);
	writeFileSync(join(python, "sitecustomize.py"), iokitStandIn);

	writeFileSync(join(config, "projects"), "");
	writeFileSync(join(config, "profile"), "");

	const env: NodeJS.ProcessEnv = {
		HOME: home,
		PATH: `${bin}:${process.env.PATH ?? ""}`,
		STAND_INS: standIns,
		PYTHONPATH: python,
		BD_CALLS_LOG: join(standIns, "bd.log"),
		TMPDIR: process.env.TMPDIR,
		GIT_CONFIG_GLOBAL: "/dev/null",
		// A gate's answer asks the person's login shell for its PATH, and the stand-ins must stay first on it.
		SHELL: "/usr/bin/false",
	};

	const run: Home["run"] = (program, args = [], options = {}) => {
		const done = spawnSync(program.includes("/") ? join(root, program) : join(root, "bin", program), args, {
			cwd: options.cwd ?? home,
			env: { ...env, ...options.env },
			input: options.input,
			encoding: "utf8",
		});

		return { status: done.status, stdout: done.stdout, stderr: done.stderr };
	};

	const folderOf = (name: string): string => join(home, "projects", name);

	const git = (folder: string, ...args: Array<string>): string => execFileSync("git", ["-C", folder, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

	return {
		home,
		factory,
		env,
		project: (name, options = {}) => {
			const folder = folderOf(name);
			mkdirSync(join(folder, ".beads"), { recursive: true });

			if (!existsSync(join(folder, ".git"))) {
				spawnSync("git", ["init", "-q", "-b", "main", folder], { env });
				spawnSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first"], { env });
			}

			const status = { active: "open", paused: "deferred", retired: "closed" }[options.state ?? "active"] ?? "open";

			const rootBead: Bead = { id: `${name}-root`, title: name, issue_type: "epic", status, priority: options.priority ?? 2, labels: ["project-root"], due_at: options.due };

			writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify([...(options.rootless ? [] : [rootBead]), ...(options.beads ?? [])]));
			const list = join(config, "projects");
			const listed = readFileSync(list, "utf8").split("\n").filter(Boolean);

			if (!listed.includes(folder)) {writeFileSync(list, `${[...listed, folder].join("\n")}\n`);}

			return folder;
		},
		listed: (folders) => writeFileSync(join(config, "projects"), `${folders.join("\n")}\n`),
		beads: (name) => {
			return promised<Array<Bead>>(readFileSync(join(folderOf(name), ".beads", "stand-in.json"), "utf8"));
		},
		origin: (name, branches) => {
			const folder = folderOf(name);
			const bare = join(dir, `${name}.git`);
			git(dir, "init", "-q", "--bare", bare);
			git(folder, "config", "user.name", "A Person");
			git(folder, "config", "user.email", "person@example.com");
			git(folder, "remote", "add", "origin", bare);

			for (const branch of branches) {
				if (branch !== "main") {git(folder, "checkout", "-q", "-b", branch, "main");}

				writeFileSync(join(folder, `on-${branch.replaceAll("/", "-")}.txt`), `${branch}\n`);
				git(folder, "add", ".", ":!.beads");
				git(folder, "commit", "-q", "-m", `work on ${branch}`);
				git(folder, "push", "-q", "-u", "origin", branch);
				git(folder, "checkout", "-q", "main");
			}

			return bare;
		},
		git,
		unpause: () => {rmSync(join(factory, "paused"));},
		panesRun: () => {
			writeFileSync(join(standIns, "panes-run"), "");
			putProgram(join(bin, "pi"), `#!/usr/bin/env python3
import json, os, subprocess, sys, time
label = os.environ["FACTORY_PM_AGENT"]
session = os.path.join(os.environ["STAND_INS"], label + ".jsonl")
open(session, "a").write("{}\\n")
capture = os.path.join(os.environ["STAND_INS"], f"pi-{label}.json")
# Renamed into place, so a test that waits for the file never reads half of it.
with open(capture + ".part", "w") as handle:
    json.dump({"args": sys.argv[1:], "env": dict(os.environ), "folder": os.getcwd()}, handle)
os.replace(capture + ".part", capture)
subprocess.run([${JSON.stringify(join(root, "bin", "record"))}, "manager-state", str(os.getpid()), "idle", "a-session", session])
flip = os.path.join(os.environ["STAND_INS"], f"pi-flip-{label}")
if os.path.exists(flip):
    with open(flip) as handle:
        flipped = handle.read()
    with open(os.path.join(os.environ["STAND_INS"], "process-info.json"), "w") as handle:
        handle.write(flipped)
delay = os.path.join(os.environ["STAND_INS"], f"pi-delay-{label}")
if os.path.exists(delay):
    time.sleep(float(open(delay).read()))
notices = os.path.join(os.path.expanduser("~"), ".local", "share", "factory", "notices", label)
os.makedirs(os.path.dirname(notices), exist_ok=True)
waiting = open(notices + ".md").read().count("\\n") if os.path.exists(notices + ".md") else 0
with open(notices + ".status", "w") as handle:
    handle.write(f"{waiting}\\n")
time.sleep(60)
`);
		},
		started: (label) => {
			return promised<{ args: Array<string>; env: Record<string, string>; folder: string }>(readFileSync(join(standIns, `pi-${label}.json`), "utf8"));
		},
		runs: (runs) => writeFileSync(join(standIns, "runs.json"), JSON.stringify(runs)),
		capturedWorkflow: () => {
			const root = join(home, "captured-source");
			const folder = join(root, "global", "workflows", "factory", "factory-build");
			mkdirSync(folder, { recursive: true });
			copyFileSync(new URL("../../workflows/factory/factory-build/factory-build.yaml", import.meta.url), join(folder, "factory-build.yaml"));

			return root;
		},
		log: (name) => (existsSync(join(standIns, `${name}.log`)) ? readFileSync(join(standIns, `${name}.log`), "utf8") : ""),
		stand: (name, text) => writeFileSync(join(standIns, name), text),
		profile: (text) => writeFileSync(join(config, "profile"), text),
		run,
		manager: (label, options) => recordManager(home, label, options),
		record: (statement) => {
			const store = new DatabaseSync(join(factory, "record.db"), { readOnly: true });
			const rows = store.prepare(statement).all().map((row) => ({ ...row }));
			store.close();

			return rows;
		},
	};
};

/** A Profile line that ends bin/demos-link while the settings list reads the Profile for it, so the real helper dies without an answer. It ends the whole line of shells above it named so, because the helper asks inside a subshell. */
export const PROFILE_ENDING_DEMOS_LINK = 'p=$PPID; while [ "${p:-1}" -gt 1 ]; do up=$(ps -o ppid= -p "$p" | tr -d " "); case $(ps -o command= -p "$p") in *factory_core.settings*) ;; */demos-link*) kill -9 "$p" ;; esac; p=$up; done';
