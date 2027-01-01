/**
 * The factory command (fac-3mz.1 to fac-3mz.4). An Ask is one thing waiting on the Human,
 * held on the Bead or Epic it concerns as a comment plus the `waiting-on-human` label,
 * turned into `answered` by `factory answer`, and `factory asks` is the Mac's one list of
 * them. factory ask records the Ask, prints that the question is to be shown in full in
 * its pane once and not again where it already stands there, whatever the Profile holds,
 * and leaves the GM its one-line real-time event. The seam is the command:
 * it runs in a temporary HOME whose projects file names
 * temporary repos, with a stand-in for the Beads CLI on PATH that answers `list`,
 * `export`, `comments` and `label list` from fixtures and writes down every call, and that a test
 * can tell to refuse a verb the way bd refuses a mistyped Bead. A stand-in for Archon on
 * PATH answers `workflow attention` and `workflow get` from fixtures, writes down every
 * call in the folder it ran in, and accepts `workflow approve` and `workflow reject`. A
 * Notice lands in the temporary HOME's notices folder, written by the real bin/tell-pm.
 * A test that needs a worktree makes a real git repo in the temporary folder and adds a
 * linked worktree of it, because only git can say which checkout of a repo is the main one.
 * That stand-in keeps nothing it is told, so a test of what one command leaves for the next
 * runs on the home of fixtures/factory-home.ts, whose bd and Archon do.
 * Nothing here looks inside bin/factory.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { PROFILE_ENDING_DEMOS_LINK, factoryHome, herdrStandIn, promised, recordManager, recordManagers } from "./fixtures/factory-home.ts";
import type { Answer, Home } from "./fixtures/factory-home.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const factoryCommand = join(root, "bin", "factory");

/** The JSON values a parsed Ask can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed Ask, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks parsed bd calls before the test reads them as rows. */
function isStringListList(value: unknown): value is Array<Array<string>> {
	return Array.isArray(value) && value.every((row: unknown): row is Array<string> => Array.isArray(row) && row.every(isString));
}

/** A guard that checks the Ask list before the test reads the Beads it names. */
function isAskList(value: unknown): value is Array<{ bead: string }> {
	if (!Array.isArray(value)) {
		return false;
	}

	return value.every((ask: unknown): ask is { bead: string } => {
		if (typeof ask !== "object" || ask === null || Array.isArray(ask)) {
			return false;
		}

		if (!("bead" in ask)) {
			return false;
		}

		return isString(ask.bead);
	});
}

/** A guard that checks an Ask list with each Ask's kind and status before the test reads them. */
function isAskStatusList(value: unknown): value is Array<{ bead: string; kind: string; status: string }> {
	if (!Array.isArray(value)) {
		return false;
	}

	return value.every((ask: unknown): ask is { bead: string; kind: string; status: string } => {
		if (typeof ask !== "object" || ask === null || Array.isArray(ask)) {
			return false;
		}

		if (!("bead" in ask) || !("kind" in ask) || !("status" in ask)) {
			return false;
		}

		return isString(ask.bead) && isString(ask.kind) && isString(ask.status);
	});
}

/** The Beads the Ask list names, failing with what the command printed instead. */
const askBeads = (stdout: string): Array<string> => {
	const parsed: unknown = JSON.parse(stdout);

	if (!isAskList(parsed)) {
		throw new Error("factory asks printed no Ask list");
	}

	return parsed.map((ask) => ask.bead);
};

/** A guard that checks parsed Archon calls before the test reads their folders. */
function isArchonCallList(value: unknown): value is Array<{ args: Array<string>; cwd: string; path: string }> {
	if (!Array.isArray(value)) {
		return false;
	}

	return value.every((call: unknown): call is { args: Array<string>; cwd: string; path: string } => {
		if (typeof call !== "object" || call === null || Array.isArray(call)) {
			return false;
		}

		if (!("args" in call) || !("cwd" in call) || !("path" in call)) {
			return false;
		}

		return Array.isArray(call.args) && call.args.every(isString) && isString(call.cwd) && isString(call.path);
	});
}

/** What the stand-in bd answers for one project: its Beads, each one's comments in the
 * shape `bd comments --json` prints and each one's labels in the shape `bd label list
 * --json` prints: `export` answers one JSON line per Bead in `list`, carrying that Bead's
 * labels and comments, closed Beads included, as bd does, and every comment carries an id of
 * its own, `<bead id>-comment-<place>` (a fixture naming no `labels`
 * gives every Bead the waiting-on-human label).
 * `list` filters by the `--label` it is given from `labels`, so a labelled
 * Bead answers only the query for its own label, and leaves `closed` Beads out unless
 * `--all` is given, as bd does. A project carrying a warning has bd print that line on
 * stdout instead of its JSON, as a bd with a broken setup does. */
type Project = {
	/** The Beads `list` answers, each with the free-form description `export` carries for it when it names one, as bd writes a Bead's text raw inside its export JSON. */
	list: Array<{ id: string; description?: string; issue_type?: string; status?: string; priority?: number; labels?: Array<string> }>;
	comments: Record<string, Array<{ text: string }>>;
	labels?: Record<string, Array<string>>;
	closed?: Array<string>;
	warning?: string;
	/** Seconds the stand-in bd sleeps before it answers any read for this project, as a bd queued on a busy database does; the pid it sleeps under is written to BD_PID_FILE when that names a file. */
	sleepSeconds?: number;
	/** Seconds a child the stand-in bd spawns as a read starts sleeps holding that read's stdout and stderr, as a bd that left a child behind does; the child outlives the bd process a cut-off kill ends. */
	childSleepSeconds?: number;
	/** What `bd ready` answers: the Beads ready to start. `list --status=in_progress` answers `building` instead of `list`, as bd answers only the claimed Beads to that query (fac-as77.31.6). */
	ready?: Array<{ id: string }>;
	building?: Array<{ id: string }>;
	/** What `bd show --json` answers for a Bead id, as the rows it prints. */
	show?: Record<string, Array<JsonRecord>>;
	/** bd refuses the export read, as when the database is locked. */
	exportRefused?: boolean;
	/** bd prints a line that is not JSON after its export lines. */
	exportBadLine?: boolean;
};

/** The text of one Ask's comment, as `factory ask` writes it and `factory asks` reads it. An Ask a pane put in carries the pane that asked it; one made before panes were recorded, or by a caller naming none, has no such line. Lines named before the question (a round's Parts, a landing's Change) stand ahead of it, as the command writes them. */
const askComment = (kind: string, bead: string, question: string, asked: string, askedBy?: string, beforeQuestion: Array<string> = []): string =>
	[
		`Ask: ${kind}`,
		`Asked: ${asked}`,
		...(askedBy ? [`Asked by: ${askedBy}`] : []),
		`How to answer: factory answer ${bead} "<your answer>"`,
		...beforeQuestion,
		`Question: ${question}`,
	].join("\n");

/** One grilling question as a round's parts carry it, and the round holding Q4 to Q6 that the answer tests use. */
const roundQuestion = (number: number, title: string, recommended: string, text?: string) => ({ number, title, text, recommended });

const roundParts = {
	heading: "Round 2",
	questions: [
		roundQuestion(4, "Which feed ships first?", "Ship the archive first", "The archive has fast set."),
		roundQuestion(5, "What is it called?", "Keep the plain name", "There is room for one name."),
		roundQuestion(6, "When does it arrive?", "From the first day"),
	],
};

/** The comment of the Q4-to-Q6 round Ask the answer tests seed, its parts ahead of its readable question. */
const roundAskComment = (bead: string, askedBy?: string): string =>
	askComment("grilling", bead, "Round 2\n\nWhich feed ships first?", "2026-12-26 09:05", askedBy, [`Parts: ${JSON.stringify(roundParts)}`]);

/** One paused Human gate as the stand-in Archon reports it, and the Run behind it. Since
 * Archon 0.15.0 the Run's fields sit under `run` (`run.id`, `run.workflow`); the stand-in
 * answers that shape, the way the pinned Archon does. */
type Gate = { run: { id: string; workflow?: string }; message: string; pausedAt: string; kind: string; form: string };

/** One paused Human gate as Archon reported it before 0.15.0, with the Run id beside the
 * item (`runId`) instead of under it, which the mid-upgrade test feeds the stand-in. */
type OldGate = { runId: string; message: string; pausedAt: string; kind: string; form: string };

type ArchonRun = { user_message: string };

type ArchonProject = {
	items: Array<Gate | OldGate>;
	runs?: Record<string, ArchonRun>;
	/** Refuse the attention queue read, as an Archon that cannot answer does. */
	queueRefused?: boolean;
	/** Refuse `workflow get` for these Runs, each with the error named for it, as an Archon that cannot answer for a Run does under `--json`. */
	getRefused?: Record<string, string>;
	/** Seconds the stand-in Archon sleeps before it answers the attention queue read, as an Archon queued behind a busy database does. */
	sleepSeconds?: number;
};

type Mac = {
	dir: string;
	project: (name: string) => string;
	projects: (repos: Array<string>) => void;
	/** Writes a project's uncommitted `.archon/.env`, one KEY=value line per entry. */
	projectEnv: (repo: string, lines: Array<string>) => void;
	beads: (fixture: Record<string, Project>) => void;
	/** Writes what the stand-in Archon answers for each project: its paused gates and the
	 * Runs behind them, keyed the way the stand-in resolves the folder it runs in. */
	archon: (fixture: Record<string, ArchonProject>) => void;
	/** Makes the stand-in bd refuse these verbs, as bd refuses a Bead it cannot find. */
	failOn: (verbs: Array<string>) => void;
	/** Writes the Mac's Profile, the file install ships and factory reads. */
	profile: (lines: Array<string>) => void;
	/** Sets an environment variable for every factory command run from now on. */
	setEnv: (values: Record<string, string>) => void;
	run: (
		args: Array<string>,
		cwd?: string,
		options?: { timeout?: number; input?: string },
	) => { status: number | null; stdout: string; stderr: string };
	/** Starts a factory command without waiting, so a test can signal it while a stand-in bd read is still running. */
	/** Records a Manager that ran and has stopped, with the folder, Epic and branch it led. */
	stoppedManager: (label: string, options: { role: string; folder: string; epic?: string; branch?: string; session?: string; pane?: string }) => void;
	start: (
		args: Array<string>,
		cwd?: string,
	) => { child: ChildProcess; done: Promise<{ status: number | null; stdout: string; stderr: string }> };
	calls: () => Array<Array<string>>;
	/** Every call the stand-in Archon answered, with the folder it ran in. */
	archonCalls: () => Array<{ args: Array<string>; cwd: string; path: string }>;
	/** Every call the stand-in herdr answered, one line each. */
	herdrCalls: () => Array<string>;
	notice: (pane: string) => string;
	notices: () => Array<string>;
};

/** The calls that write to Beads, as opposed to the calls that read them. */
const bdWrites = (mac: Mac) =>
	mac.calls().filter((call) => (call[0] === "comments" && call[1] === "add") || (call[0] === "label" && call[1] !== "list"));

/** One refused grilling round: nothing written, and one sentence on standard error showing the JSON shape a round wants. */
const assertGrillingRefused = (mac: Mac, repo: string, args: Array<string>, input?: string): void => {
	const result = mac.run(args, repo, input === undefined ? {} : { input });
	assert.notEqual(result.status, 0, "the round is refused");
	assert.equal(result.stderr.trim().split("\n").length, 1, "the refusal is one sentence");
	assert.match(result.stderr, /--round/, "the refusal names --round");
	assert.match(result.stderr, /"heading": "Round 2"/, "the refusal shows the shape");
	assert.match(result.stderr, /"questions": \[\{"number": 4, "title": "title", "text": "text", "recommended": "recommended"\}\]/, "the refusal shows a question's shape");
	assert.deepEqual(mac.calls(), [], "nothing is written on the Bead");
};

/** Writes a fixture keyed by folder, with each key resolved the way the stand-in resolves
 * the folder it runs in: on a Mac whose /var is a link to /private/var. */
const writeFixture = (file: string, fixture: JsonRecord) => {
	const resolved = Object.entries(fixture).map(([repo, values]) => [realpathSync(repo), values] as const);
	writeFileSync(file, `${JSON.stringify(Object.fromEntries(resolved))}\n`);
};

/** Runs git in a folder, and fails the test with git's own words when it refuses. */
const git = (folder: string, ...args: Array<string>) => {
	const result = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);
};

/** Makes a folder a real git repo with one commit, so a linked worktree can be added of it.
 * The commit carries an identity of its own, so the test never borrows the Mac's. */
const makeGitRepo = (repo: string) => {
	git(repo, "init", "--quiet");
	git(
		repo,
		"-c",
		"user.name=Factory Test",
		"-c",
		"user.email=factory-test@example.com",
		"commit",
		"--quiet",
		"--allow-empty",
		"-m",
		"first commit",
	);
};

/** Adds a linked worktree of the repo at the folder, which git leaves out of the repo's own
 * folder, the way a Run's worktree sits beside its main checkout. */
const addLinkedWorktree = (repo: string, folder: string) => {
	git(repo, "worktree", "add", "--quiet", "--detach", folder);
};

/** A guard that checks a parsed line before the test reads it as a JSON mapping. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed line before the test reads it as JSON. */
function isJsonValue(value: unknown): value is JsonValue {
	if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
		return true;
	}

	if (Array.isArray(value)) {
		return value.every(isJsonValue);
	}

	return isRecord(value) && Object.values(value).every(isJsonValue);
}

/** The JSON lines one stand-in tool wrote, as the values it recorded, failing on a line that is not JSON. */
const readRecords = (file: string): Array<JsonValue> => {
	const text = existsSync(file) ? readFileSync(file, "utf8") : "";

	return text
		.split("\n")
		.filter(Boolean)
		.map((record): JsonValue => {
			const parsed: unknown = JSON.parse(record);

			if (!isJsonValue(parsed)) {
				throw new Error(`a stand-in tool wrote a line that is not JSON: ${record}`);
			}

			return parsed;
		});
};

/** Waits until a sleeping stand-in bd has written its pid to `file`, and reads that pid back. */
async function waitForSleepingBdPid(file: string): Promise<number> {
	const deadline = Date.now() + 15_000;

	while (Date.now() < deadline) {
		if (existsSync(file)) {
			const pid = Number(readFileSync(file, "utf8").trim());

			if (Number.isInteger(pid) && pid > 0) {return pid;}
		}

		await new Promise((resolve) => { setTimeout(resolve, 20); });
	}

	throw new Error(`the stand-in bd never wrote its pid to ${file}`);
}

/** Whether `pid` no longer names a running process. */
function pidGone(pid: number): boolean {
	try {
		process.kill(pid, 0);

		return false;
	} catch (error) {
		return isRecord(error) && error.code === "ESRCH";
	}
}

/** Waits until `pid` is gone, within `withinMs`, and says whether it was. */
async function waitForPidGone(pid: number, withinMs: number): Promise<boolean> {
	const deadline = Date.now() + withinMs;

	while (Date.now() < deadline) {
		if (pidGone(pid)) {return true;}

		await new Promise((resolve) => { setTimeout(resolve, 20); });
	}

	return pidGone(pid);
}

/** Writes the project's .archon/.env, the one place a pane is named. */
const projectEnv = (repo: string, lines: Array<string>) => {
	mkdirSync(join(repo, ".archon"), { recursive: true });
	writeFileSync(join(repo, ".archon", ".env"), lines.join("\n") + "\n");
};

/**
 * One temporary Mac: a HOME holding the projects file, project folders, and a stand-in
 * `bd` that records every call, answers `list`, `export`, `comments` and `label list` from the
 * fixture file, and refuses the verbs a test names in `failOn`.
 */
const makeMac = (): Mac => {
	const dir = scratchDir("factory-asks-");
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const log = join(dir, "bd-log");
	const fixtureFile = join(dir, "beads.json");
	const archonLog = join(dir, "archon-log");
	const archonFixture = join(dir, "archon.json");
	const herdrLog = join(dir, "herdr.log");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(bin, { recursive: true });
	writeFileSync(fixtureFile, "{}\n");
	writeFileSync(archonFixture, "{}\n");
	putProgram(
		join(bin, "bd"),
		String.raw`#!/usr/bin/env -S python3 -E -S
import json, os, subprocess, sys, time

args = sys.argv[1:]
with open(os.environ["BD_LOG"], "a") as log:
    log.write(json.dumps(args) + "\n")
at = args.index("-C") if "-C" in args else None
repo = os.path.realpath(os.getcwd() if at is None else args[at + 1])
rest = args if at is None else args[at + 2:]
verb = rest[0]


def refuse(why):
    sys.stderr.write("bd: " + why + "\n")
    sys.exit(1)


def answer(value):
    print(json.dumps(value))


if verb in os.environ.get("BD_FAIL", "").split(","):
    refuse("error: no Bead matches '" + (rest[2] if len(rest) > 2 else verb) + "'")
if verb == "label" and len(rest) > 3 and rest[1] == "add" and rest[3] == os.environ.get("BD_FAIL_LABEL"):
    refuse("error: database is locked")
if not (verb in ("list", "show", "ready", "export") or (verb == "comments" and rest[1] != "add") or (verb == "label" and rest[1] == "list")):
    sys.exit(0)
project = json.load(open(os.environ["BD_FIXTURE"])).get(repo)
if not project:
    refuse("no Beads database in " + repo)
labels = project.get("labels")
closed = project.get("closed", [])


def comments_on(bead):
    return [{"id": f"{bead}-comment-{place}", **comment} for place, comment in enumerate(project["comments"].get(bead, []), 1)]


if project.get("childSleepSeconds"):
    child = subprocess.Popen(["sleep", str(project["childSleepSeconds"])])
    if os.environ.get("BD_CHILD_PID_FILE"):
        with open(os.environ["BD_CHILD_PID_FILE"], "w") as named:
            named.write(str(child.pid))
if project.get("sleepSeconds"):
    if os.environ.get("BD_PID_FILE"):
        with open(os.environ["BD_PID_FILE"], "w") as named:
            named.write(str(os.getpid()))
    time.sleep(project["sleepSeconds"])
if project.get("warning"):
    print(project["warning"])
elif verb == "show":
    shown = project.get("show", {}).get(rest[1])
    if not shown:
        refuse("no Bead matches '" + rest[1] + "'")
    answer(shown)
elif verb == "ready":
    answer(project.get("ready", []))
elif verb == "list":
    label = rest[rest.index("--label") + 1] if "--label" in rest else None
    listed = project.get("building", []) if "--status=in_progress" in rest else project["list"]
    answer([bead for bead in listed if ("--all" in rest or bead["id"] not in closed) and (not label or not labels or label in labels.get(bead["id"], []))])
elif verb == "export":
    if project.get("exportRefused"):
        refuse("error: database is locked")
    for bead in project["list"]:
        shown = {
            "id": bead["id"],
            "status": "closed" if bead["id"] in closed else "open",
            "labels": labels.get(bead["id"], []) if labels else ["waiting-on-human"],
            "comments": comments_on(bead["id"]),
        }
        print(json.dumps({**shown, "description": bead["description"]} if "description" in bead else shown, ensure_ascii=False))
    if project.get("exportBadLine"):
        print("bd: this line is not JSON")
elif verb == "comments":
    answer(comments_on(rest[1]))
elif verb == "label":
    answer((labels or {}).get(rest[2], []))
`,
	);

	// A herdr stub first on PATH, so no call the command makes reaches the real herdr. It writes
	// down each call and answers `pane list` from HERDR_PANES (its default below: the Managers
	// these tests name are running), or refuses to list as HERDR_LIST_EXIT says, so
	// bin/pm-find-manager exits 2 the way it does when herdr is missing from PATH. It opens a
	// workspace or refuses to as HERDR_CREATE_EXIT says, and on `pane run` writes down the
	// Notice lines then standing, touches HERDR_STATUS_FILE as a started Manager's session
	// taking its Notices would, or refuses as HERDR_RUN_EXIT says.
	putProgram(
		join(bin, "herdr"),
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
"pane list")
	[ "\${HERDR_LIST_EXIT:-0}" = 0 ] || { echo "herdr pane list did not answer" >&2; exit 1; }
	printf '{"result":{"panes":%s}}\\n' "$HERDR_PANES"
	;;
"workspace create")
	[ "\${HERDR_CREATE_EXIT:-0}" = 0 ] || { echo "no room for a workspace" >&2; exit 1; }
	printf '{"result":{"root_pane":{"pane_id":"w9-1"}}}\\n'
	;;
"tab create")
	printf '{"result":{"root_pane":{"pane_id":"w9-1"}}}\n'
	;;
"pane run")
	[ "\${HERDR_RUN_EXIT:-0}" = 0 ] || { echo "no pane to run in" >&2; exit 1; }
	printf 'notice lines when ready: %s\\n' "$(cat "$HERDR_NOTICE_FILE" 2>/dev/null | wc -l | tr -d ' ')" >> "$HERDR_LOG"
	if [ -n "$HERDR_STATUS_FILE" ]; then mkdir -p "$(dirname "$HERDR_STATUS_FILE")"; touch "$HERDR_STATUS_FILE"; fi
	;;
esac
exit 0
`,
	);

	putProgram(
		join(bin, "archon"),
		String.raw`#!/usr/bin/env -S python3 -E -S
import json, os, sys, time

args = sys.argv[1:]
here = os.path.realpath(os.getcwd())
with open(os.environ["ARCHON_LOG"], "a") as log:
    log.write(json.dumps({"args": args, "cwd": here, "path": os.environ.get("PATH", "")}) + "\n")
shown = json.load(open(os.environ["ARCHON_FIXTURE"]))
project = shown.get(here, {})
sub = args[1] if len(args) > 1 else ""
named = args[2] if len(args) > 2 and not args[2].startswith("--") else None
items = project.get("items", [])
runs = project.get("runs", {})


def refuse(why):
    sys.stderr.write("archon: " + why + "\n")
    sys.exit(1)


if sub == "attention" and named:
    item = next((one for one in items if named in (one.get("run", {}).get("id"), one.get("runId"))), None)
    if item is None and named not in runs:
        print(json.dumps({"ok": False, "action": "attention", "runId": named, "error": "not_found"}))
        sys.exit(1)
    print(json.dumps({"ok": True, "action": "attention", "runId": named, "item": item}))
elif sub == "attention":
    time.sleep(project.get("sleepSeconds", 0))
    if project.get("queueRefused"):
        refuse("could not read its attention queue")
    print(json.dumps({"ok": True, "action": "attention", "scope": {"kind": "project"}, "items": items}))
elif sub == "runs":
    print(json.dumps({"runs": [{"id": item.get("run", {}).get("id", item.get("runId")), "status": "paused", "working_path": repo}
                               for repo, one in shown.items() for item in one.get("items", [])]}))
elif sub == "get":
    refused = project.get("getRefused", {}).get(named)
    if refused is not None or named not in runs:
        # As the real Archon answers under --json when it cannot answer for a Run: the
        # refusal envelope on standard output and exit 1, with no text on standard error.
        print(json.dumps({"ok": False, "runId": named, "error": refused or "not_found"}))
        sys.exit(1)
    print(json.dumps(runs[named]))
elif sub in ("approve", "reject"):
    print("accepted")
else:
    refuse("no such command")
`,
	);

	// The login shell a gate answer asks for its PATH (fac-mre8.40), stood in at the edge:
	// it runs the -c question factory asks with the caller's PATH unchanged, so adopting
	// the person's PATH is a no-op unless a test gives the shell a PATH of its own. Without
	// this every answer test would depend on the real login shell of the Mac the tests run
	// on, whose startup files rewrite PATH in their own way.
	putProgram(join(bin, "login-shell"), `#!/bin/sh\nfor last; do :; done\nexec /bin/sh -c "$last"\n`);

	const inherited: NodeJS.ProcessEnv = { ...process.env };

	// No inherited HERDR_ variable reaches bin/factory: a Run inherits its Project
	// Manager's pane id, and factory new calls herdr itself (fac-v8yg). Filtering the
	// spread keeps the stub's own HERDR_LOG below standing.
	for (const key of Object.keys(inherited)) {
		if (key.startsWith("HERDR_")) {delete inherited[key];}
	}

	// A Run environment around the test runner never reaches bin/factory: its Manager
	// start refuses the default herdr server inside a Run (fac-as77.90.1), and a test
	// reads it with stand-ins, not the Run that runs it. The inside-a-Run tests name
	// WORKFLOW_ID themselves through setEnv.
	delete inherited.WORKFLOW_ID;
	delete inherited.ARTIFACTS_DIR;

	const env = {
		...inherited,
		HOME: home,
		PATH: `${bin}:${process.env.PATH ?? ""}`,
		SHELL: join(bin, "login-shell"),
		TZ: "UTC",
		BD_LOG: log,
		BD_FIXTURE: fixtureFile,
		BD_FAIL: "",
		ARCHON_LOG: archonLog,
		ARCHON_FIXTURE: archonFixture,
		HERDR_LOG: herdrLog,
		HERDR_PANES: JSON.stringify([
			{ label: "pm-calc", agent: "pi", pane_id: "w1:p1" },
			{ label: "em-calc-fac-9", agent: "pi", pane_id: "w1:p9" },
			{ label: "pm-news", agent: "pi", pane_id: "w1:p2" },
		]),
		HERDR_CREATE_EXIT: "0",
		HERDR_LIST_EXIT: "0",
		HERDR_RUN_EXIT: "0",
		HERDR_STATUS_FILE: "",
		HERDR_NOTICE_FILE: "",
	};

	// The project's .archon/.env is the one place a pane is named, so a test never inherits
	// the pane of the shell it runs in.
	delete env.FACTORY_PM_AGENT;

	const project = (name: string) => {
		const repo = join(dir, "projects", name);
		mkdirSync(join(repo, ".beads"), { recursive: true });
		// A project has Beads that bd can read, though none is named until the test gives it some.
		const known = promised<Record<string, Project>>(readFileSync(fixtureFile, "utf8"));
		writeFileSync(fixtureFile, JSON.stringify({ [realpathSync(repo)]: { list: [], comments: {}, labels: {} }, ...known }));

		return repo;
	};

	const projects = (repos: Array<string>) => writeFileSync(join(home, ".config", "factory", "projects"), `${repos.join("\n")}\n`);

	// The keys are resolved the way the stand-in bd resolves the folder it is asked about,
	// which is the real path on a Mac whose /var is a link to /private/var.
	const beads = (fixture: Record<string, Project>) => {
		writeFixture(fixtureFile, fixture);
	};

	const archon = (fixture: Record<string, ArchonProject>) => {
		writeFixture(archonFixture, fixture);
	};

	const failOn = (verbs: Array<string>) => {
		env.BD_FAIL = verbs.join(",");
	};

	const profile = (lines: Array<string>) => {
		writeFileSync(join(home, ".config", "factory", "profile"), `${lines.join("\n")}\n`);
	};

	const setEnv = (values: Record<string, string>) => Object.assign(env, values);

	/** Records the Managers HERDR_PANES names, once, as their launchers would have, before the first command asks for one. */
	let recorded = false;

	const recordPanes = () => {
		if (recorded) {return;}

		recorded = true;

		const panes = promised<Array<{ label: string; pane_id: string }>>(env.HERDR_PANES);

		if (panes.length === 0) {return;}

		recordManagers(home, panes.map(({ label, pane_id: pane }) => {
			const [role = "", project = "", ...epic] = label.split("-");

			return { label, role, folder: join(dir, "projects", project), epic: epic.join("-"), pane };
		}));
	};

	/** Records a Manager that ran and has stopped, with the folder, Epic and branch it led. */
	const stoppedManager = (label: string, options: { role: string; folder: string; epic?: string; branch?: string; session?: string; pane?: string }) => {
		const stands = recordManager(home, label, options.session ? { ...options, state: "idle" } : options);
		spawnSync(join(root, "bin", "record"), ["manager-ended", String(stands.pid)], { env });
	};

	const run = (args: Array<string>, cwd = home, options: { timeout?: number } = {}) => {
		recordPanes();

		return spawnSync(factoryCommand, args, { cwd, encoding: "utf8", env, ...options });
	};

	const start = (args: Array<string>, cwd = home) => {
		const child = spawn(factoryCommand, args, { cwd, env });
		let stdout = "";
		let stderr = "";
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => { stdout += chunk; });
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => { stderr += chunk; });

		const done = new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
			child.on("close", (status) => resolve({ status, stdout, stderr }));
			child.on("error", () => resolve({ status: null, stdout, stderr }));
		});

		return { child, done };
	};

	const calls = () => {
		const parsed: unknown = readRecords(log);

		if (!isStringListList(parsed)) {
			throw new Error("bd did not record a call list");
		}

		return parsed;
	};

	const archonCalls = () => {
		const parsed: unknown = readRecords(archonLog);

		if (!isArchonCallList(parsed)) {
			throw new Error("archon did not record a call list");
		}

		return parsed;
	};

	const herdrCalls = () => (existsSync(herdrLog) ? readFileSync(herdrLog, "utf8").split("\n").filter(Boolean) : []);

	const noticesDir = join(home, ".local", "share", "factory", "notices");

	const noticeFile = (name: string) => {
		const file = join(noticesDir, name);

		return existsSync(file) ? readFileSync(file, "utf8") : "";
	};

	const notice = (pane: string) => noticeFile(`${pane}.md`);

	const notices = () => (existsSync(noticesDir) ? readdirSync(noticesDir) : []);

	return {
		dir,
		project,
		projects,
		projectEnv,
		beads,
		archon,
		failOn,
		profile,
		setEnv,
		run,
		stoppedManager,
		start,
		calls,
		archonCalls,
		herdrCalls,
		notice,
		notices,
	};
};

void test("factory ask puts a dated Ask on the Bead and labels it waiting on the Human", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");

		const result = mac.run(["ask", "fac-1", "decision", "Should the total round up?"], repo);
		assert.equal(result.status, 0, result.stderr);

		const calls = bdWrites(mac);
		assert.deepEqual(calls[0].slice(0, 3), ["comments", "add", "fac-1"], "the Ask is one comment on the Bead");
		assert.deepEqual(calls[1], ["label", "add", "fac-1", "waiting-on-human"], "the Bead waits on the Human");
		const lines = calls[0][3].split("\n");
		assert.equal(lines[0], "Ask: decision", "the comment names the kind");
		assert.match(lines[1], /^Asked: \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, "the comment is dated");
		assert.equal(lines[2], 'How to answer: factory answer fac-1 "<your answer>"');
		assert.equal(lines[3], "Question: Should the total round up?");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory out-of-work pointed at a git repo with no Beads prints nothing, ends well and calls no bd (fac-as77.78)", () => {
	// A folder outside any project has no ready or building work, so the per-turn check stays
	// silent there instead of printing bd's no-Beads error after every turn.
	const mac = makeMac();

	try {
		const repo = join(mac.dir, "projects", "plain");
		mkdirSync(repo, { recursive: true });
		makeGitRepo(repo);

		const result = mac.run(["out-of-work", "--project", repo], repo);
		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stdout, "", "nothing is printed");
		assert.equal(result.stderr, "", "bd's error is not printed");
		assert.deepEqual(mac.calls(), [], "no bd call errors for a folder outside any project");
		assert.equal(mac.notice("gm"), "", "no out-of-work line is sent");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a new question is news, and one whose news cannot be kept is recorded all the same", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		const feed = join(mac.dir, "home", ".local", "share", "factory", "news.jsonl");
		assert.equal(mac.run(["ask", "fac-1", "decision", "Which screen?"], repo).status, 0);
		assert.match(readFileSync(feed, "utf8"), /"kind": "question", "project": "calc", "text": ".*Which screen\?/);
		assert.deepEqual(mac.notices(), [], "it wakes nobody");

		rmSync(feed);
		mkdirSync(feed);
		const asked = mac.run(["ask", "fac-1", "gate", "Does it look right?"], repo);
		assert.equal(asked.status, 0);
		assert.match(asked.stderr, /could not be kept for the catch-up/);
		assert.equal(mac.calls().filter((call) => call[0] === "comments" && call[1] === "add").length, 2);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask and answer in an Epic's worktree write news naming the project, not the Epic (fac-as77.179.10)", () => {
	const mac = factoryHome();
	const calc = mac.project("calc", { beads: [{ id: "calc-1" }] });
	const worktree = join(mac.factory, "epics", "calc", "calc-1");
	mkdirSync(join(mac.factory, "epics", "calc"), { recursive: true });
	mac.git(calc, "worktree", "add", "--detach", worktree);
	mac.manager("eo-calc-calc-1", { role: "eo", epic: "calc-1", folder: worktree, branch: "calc-1", state: "idle" });

	const asked = mac.run("factory", ["ask", "calc-1", "decision", "Which total?"], { cwd: worktree, env: { FACTORY_PM_AGENT: "eo-calc-calc-1" } });
	assert.equal(asked.status, 0, asked.stderr + asked.stdout);
	const answered = mac.run("factory", ["answer", "calc-1", "Round up."], { cwd: worktree });
	assert.equal(answered.status, 0, answered.stderr + answered.stdout);

	const events = readFileSync(join(mac.factory, "news.jsonl"), "utf8")
		.trim()
		.split("\n")
		.map((line) => promised<{ kind: string; project: string; text: string }>(line));

	assert.ok(events.every((event) => event.project === "calc"), `every news event names calc: ${JSON.stringify(events)}`);
	assert.ok(events.some((event) => event.kind === "question" && /\bin calc\b/.test(event.text)), "the question's news says calc");
	assert.ok(events.some((event) => event.kind === "answered" && /\bin calc\b/.test(event.text)), "the answer's news says calc");
});

void test("factory ask records the pane that asked it, from the caller's FACTORY_PM_AGENT", () => {
	// An Epic Manager asks about its own Epic from its own pane, so the Ask itself carries
	// that pane: the answer can then go back to it wherever the Human answers (fac-as77.1.1).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.setEnv({ FACTORY_PM_AGENT: "em-calc-fac-9" });

		const result = mac.run(["ask", "fac-9", "decision", "Which total?"], repo);
		assert.equal(result.status, 0, result.stderr);

		const lines = bdWrites(mac)[0][3].split("\n");
		assert.equal(lines[2], "Asked by: em-calc-fac-9", "the comment names the asking pane");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask by a caller naming no pane records no asking pane", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");

		const result = mac.run(["ask", "fac-1", "decision", "Which total?"], repo);
		assert.equal(result.status, 0, result.stderr);
		assert.doesNotMatch(bdWrites(mac)[0][3], /Asked by:/, "no pane is invented for a caller that names none");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("each of the kinds held on Beads is accepted and named in its Ask", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");

		assert.equal(mac.run(["ask", "fac-1", "decision", "Which total?"], repo).status, 0);
		assert.equal(mac.run(["ask", "fac-2", "grilling", "--round"], repo, { input: JSON.stringify(roundParts) }).status, 0);
		assert.equal(mac.run(["ask", "fac-3", "spec-review", "Is the Spec right?"], repo).status, 0);
		assert.equal(mac.run(["ask", "fac-4", "landing", "Land the Epic on develop?"], repo).status, 0);

		const kinds = mac
			.calls()
			.filter((call) => call[0] === "comments")
			.map((call) => call[3].split("\n")[0]);

		assert.deepEqual(kinds, ["Ask: decision", "Ask: grilling", "Ask: spec-review", "Ask: landing"]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an unknown kind is refused, naming the kinds, and the Bead is left alone", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");

		const result = mac.run(["ask", "fac-1", "taste", "Does it look right?"], repo);

		assert.notEqual(result.status, 0, "an unknown kind is refused");
		assert.match(result.stderr, /decision/, "the refusal names decision");
		assert.match(result.stderr, /grilling/, "the refusal names grilling");
		assert.match(result.stderr, /spec-review/, "the refusal names spec-review");
		assert.match(result.stderr, /landing/, "the refusal names landing");
		assert.match(result.stderr, /gate/, "the refusal names gate");
		assert.deepEqual(mac.calls(), [], "nothing is written to the Bead");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask grilling --round writes the parts ahead of the readable question", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		const result = mac.run(["ask", "fac-2", "grilling", "--round"], repo, { input: `${JSON.stringify(roundParts)}\n` });
		assert.equal(result.status, 0, result.stderr);

		const lines = bdWrites(mac)[0][3].split("\n");
		const partsAt = lines.findIndex((line) => line.startsWith("Parts: "));
		assert.notEqual(partsAt, -1, "the parts stand in the comment");
		assert.deepEqual(
			JSON.parse(lines[partsAt].slice("Parts: ".length)),
			{
				heading: "Round 2",
				questions: [
					{ number: 4, title: "Which feed ships first?", text: "The archive has fast set.", recommended: "Ship the archive first" },
					{ number: 5, title: "What is it called?", text: "There is room for one name.", recommended: "Keep the plain name" },
					{ number: 6, title: "When does it arrive?", text: "", recommended: "From the first day" },
				],
			},
			"the parts are the round, a left-out text read as empty",
		);
		assert.match(lines[partsAt + 1], /^Question: /, "the parts stand one line ahead of the question");

		const question = lines.slice(partsAt + 1).join("\n");

		for (const words of ["Round 2", "Which feed ships first?", "The archive has fast set.", "Ship the archive first", "What is it called?", "From the first day"]) {
			assert.ok(question.includes(words), `the readable question carries ${words}`);
		}
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask grilling refuses a round given as plain words, with the shape it wants and nothing written", () => {
	const mac = makeMac();

	try {
		assertGrillingRefused(mac, mac.project("calc"), ["ask", "fac-2", "grilling", "Which feeds?"]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask grilling --round refuses input that is not valid JSON", () => {
	const mac = makeMac();

	try {
		assertGrillingRefused(mac, mac.project("calc"), ["ask", "fac-2", "grilling", "--round"], "{not json");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask grilling --round refuses a round with no questions", () => {
	const mac = makeMac();

	try {
		assertGrillingRefused(mac, mac.project("calc"), ["ask", "fac-2", "grilling", "--round"], JSON.stringify({ heading: "Round 2", questions: [] }));
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask grilling --round refuses a round with a repeated number", () => {
	const mac = makeMac();

	try {
		const repeated = { questions: [roundQuestion(4, "One?", "Yes"), roundQuestion(4, "Two?", "Yes")] };
		assertGrillingRefused(mac, mac.project("calc"), ["ask", "fac-2", "grilling", "--round"], JSON.stringify(repeated));
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask grilling --round refuses a question lacking its title", () => {
	const mac = makeMac();

	try {
		const untitled = { questions: [{ number: 4, recommended: "Ship it" }] };
		assertGrillingRefused(mac, mac.project("calc"), ["ask", "fac-2", "grilling", "--round"], JSON.stringify(untitled));
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask grilling --round refuses a question lacking its recommended answer", () => {
	const mac = makeMac();

	try {
		const unrecommended = { questions: [{ number: 4, title: "Which feed?" }] };
		assertGrillingRefused(mac, mac.project("calc"), ["ask", "fac-2", "grilling", "--round"], JSON.stringify(unrecommended));
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask landing --change writes the change ahead of the question", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		const result = mac.run(["ask", "fac-4", "landing", "--change", "https://example.test/pull/42", "Land it?"], repo);
		assert.equal(result.status, 0, result.stderr);

		const lines = bdWrites(mac)[0][3].split("\n");
		const changeAt = lines.indexOf("Change: https://example.test/pull/42");
		assert.notEqual(changeAt, -1, "the change stands in the comment");
		assert.equal(lines[changeAt + 1], "Question: Land it?", "the change stands one line ahead of the question");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --json gives a round as round and a landing's change as change, beside the readable question", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-2" }, { id: "fac-4" }],
				comments: {
					"fac-2": [{ text: roundAskComment("fac-2") }],
					"fac-4": [{ text: askComment("landing", "fac-4", "Land it?", "2026-12-26 09:06", undefined, ["Change: some-branch"]) }],
				},
			},
		});

		const result = mac.run(["asks", "--json"]);
		assert.equal(result.status, 0, result.stderr);

		const [round, landing] = promised<Array<JsonRecord>>(result.stdout);
		assert.deepEqual(round.round, {
			heading: "Round 2",
			questions: [
				{ number: 4, title: "Which feed ships first?", text: "The archive has fast set.", recommended: "Ship the archive first" },
				{ number: 5, title: "What is it called?", text: "There is room for one name.", recommended: "Keep the plain name" },
				{ number: 6, title: "When does it arrive?", text: "", recommended: "From the first day" },
			],
		});
		assert.equal(round.question, "Round 2\n\nWhich feed ships first?");
		assert.equal(landing.change, "some-branch");
		assert.equal(landing.question, "Land it?");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a question holding lines that start Asked: or Parts: is read back whole, the Ask's own fields unchanged", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		const question = "First line\nAsked: not the asking date\nParts: not the parts\nLast line";
		mac.beads({
			[calc]: {
				list: [{ id: "fac-2" }],
				comments: {
					"fac-2": [{ text: askComment("grilling", "fac-2", question, "2026-12-26 09:05", "em-calc-fac-9", [`Parts: ${JSON.stringify(roundParts)}`]) }],
				},
			},
		});

		const result = mac.run(["asks", "--json"]);
		assert.equal(result.status, 0, result.stderr);

		const [ask] = promised<Array<JsonRecord>>(result.stdout);
		assert.equal(ask.question, question, "the question is read back whole");
		assert.equal(ask.asked, "2026-12-26 09:05", "its own Asked line is unchanged");
		assert.equal(ask.asking_pane, "em-calc-fac-9", "its own asking pane is unchanged");
		assert.ok(isRecord(ask.round), "its own parts stand");
		assert.equal(ask.round.heading, "Round 2", "its own parts are unchanged");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --json lists each open Ask with its nine fields", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }, { id: "fac-2" }],
				comments: {
					"fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }],
					"fac-2": [{ text: askComment("grilling", "fac-2", "Which feeds?", "2026-11-17 16:40") }],
				},
			},
			[news]: {
				list: [{ id: "news-7" }],
				comments: { "news-7": [{ text: askComment("spec-review", "news-7", "Is the Spec right?", "2026-11-18 08:15") }] },
			},
		});

		const result = mac.run(["asks", "--json"]);
		assert.equal(result.status, 0, result.stderr);

		assert.deepEqual(JSON.parse(result.stdout), [
			{
				project: "calc",
				kind: "decision",
				bead: "fac-1",
				id: "fac-1-comment-1",
				status: "open",
				question: "Should the total round up?",
				how_to_answer: 'factory answer fac-1 "<your answer>"',
				asked: "2026-11-18 09:05",
				asking_pane: null,
			},
			{
				project: "calc",
				kind: "grilling",
				bead: "fac-2",
				id: "fac-2-comment-1",
				status: "open",
				question: "Which feeds?",
				how_to_answer: 'factory answer fac-2 "<your answer>"',
				asked: "2026-11-17 16:40",
				asking_pane: null,
			},
			{
				project: "news",
				kind: "spec-review",
				bead: "news-7",
				id: "news-7-comment-1",
				status: "open",
				question: "Is the Spec right?",
				how_to_answer: 'factory answer news-7 "<your answer>"',
				asked: "2026-11-18 08:15",
				asking_pane: null,
			},
		]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks lists an Ask whose Bead is closed as open", () => {
	// A Bead closed while its Ask still waits (bar-kit-ssb.2, 2026-12-13) must not take the
	// question off every screen with it: the Ask is open whatever its Bead's status.
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Which total?", "2026-12-13 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
				closed: ["fac-1"],
			},
		});

		const result = mac.run(["asks", "--json"]);
		assert.equal(result.status, 0, result.stderr);

		const parsedAsks: unknown = JSON.parse(result.stdout);

		if (!isAskStatusList(parsedAsks)) {
			throw new Error("factory asks printed no Ask list");
		}

		const asks = parsedAsks;
		assert.equal(asks.length, 1, "the closed Bead's Ask is still listed");
		assert.equal(asks[0].bead, "fac-1");
		assert.equal(asks[0].kind, "decision");
		assert.equal(asks[0].status, "open", "the Ask on a closed Bead reads as open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks prints each open Ask's project, Bead, kind, status, question, answer and date", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
			},
		});

		const result = mac.run(["asks"]);
		assert.equal(result.status, 0, result.stderr);

		assert.deepEqual(result.stdout.split("\n").filter(Boolean), [
			"calc  fac-1  decision  open  asked 2026-11-18 09:05",
			"  Should the total round up?",
			'  How to answer: factory answer fac-1 "<your answer>"',
		]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks names the asking pane on each Ask, in text and in --json", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-9" }],
				comments: {
					"fac-9": [
						{
							text: askComment("decision", "fac-9", "Which feed_id wins?", "2026-12-09 10:00", "em-calc-fac-9"),
						},
					],
				},
			},
		});

		const text = mac.run(["asks"]);
		assert.equal(text.status, 0, text.stderr);
		assert.match(text.stdout, /asked by em-calc-fac-9/, "the text list names the asking pane");

		const json = mac.run(["asks", "--json"]);
		assert.equal(json.status, 0, json.stderr);
		assert.equal(JSON.parse(json.stdout)[0].asking_pane, "em-calc-fac-9", "the JSON names the asking pane");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project limits the list to one project's Asks", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Which total?", "2026-11-18 09:05") }] },
			},
			[news]: {
				list: [{ id: "news-7" }],
				comments: { "news-7": [{ text: askComment("grilling", "news-7", "Which feeds?", "2026-11-17 16:40") }] },
			},
		});

		const result = mac.run(["asks", "--json", "--project", news]);
		assert.equal(result.status, 0, result.stderr);

		assert.deepEqual(JSON.parse(result.stdout), [
			{
				project: "news",
				kind: "grilling",
				bead: "news-7",
				id: "news-7-comment-1",
				status: "open",
				question: "Which feeds?",
				how_to_answer: 'factory answer news-7 "<your answer>"',
				asked: "2026-11-17 16:40",
				asking_pane: null,
			},
		]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project lists a project's Asks from a linked worktree, as from its main checkout", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		makeGitRepo(calc);
		const worktree = join(mac.dir, "worktrees", "calc-build");
		addLinkedWorktree(calc, worktree);
		// The projects file names the main checkout, as a Mac whose Profile lands Runs in
		// worktrees does, so the worktree itself is not a project on its own.
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Which total?", "2026-11-18 09:05") }] },
			},
		});

		const result = mac.run(["asks", "--json", "--project", worktree]);
		assert.equal(result.status, 0, result.stderr);

		assert.deepEqual(JSON.parse(result.stdout), [
			{
				project: "calc",
				kind: "decision",
				bead: "fac-1",
				id: "fac-1-comment-1",
				status: "open",
				question: "Which total?",
				how_to_answer: 'factory answer fac-1 "<your answer>"',
				asked: "2026-11-18 09:05",
				asking_pane: null,
			},
		]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project lists a project's Asks from an Epic's worktree (fac-as77.179.10)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		makeGitRepo(calc);
		const worktree = join(mac.dir, "home", ".local", "share", "factory", "epics", "calc", "calc-1");
		addLinkedWorktree(calc, worktree);
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Which total?", "2026-11-18 09:05") }] },
			},
		});

		const result = mac.run(["asks", "--json", "--project", worktree]);
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the Epic worktree lists its project's Asks");
		assert.equal(JSON.parse(result.stdout)[0].project, "calc", "the Asks are its project's");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project naming a main checkout lists its Asks when only its linked worktree is listed", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		makeGitRepo(calc);
		const linked = join(mac.dir, "worktrees", "calc-build");
		addLinkedWorktree(calc, linked);
		mac.projects([linked]);
		mac.beads({
			[linked]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Which total?", "2026-11-18 09:05") }] },
			},
		});

		const result = mac.run(["asks", "--json", "--project", calc]);
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "naming the main checkout finds the listed linked checkout of the same repo");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks lists each Ask once when a main checkout and its linked worktree are both projects, under the checkout whose Manager asked", () => {
	// A linked worktree shares its main checkout's Beads database, so reading both
	// checkouts would list every Ask twice. The list reads the database once and names
	// each Ask for the checkout whose Manager pane asked it, falling back to the main
	// checkout where no pane is recorded (fac-uf8d.1).
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		makeGitRepo(calc);
		const linked = join(mac.dir, "worktrees", "calc-build");
		addLinkedWorktree(calc, linked);
		mac.projects([calc, linked]);

		const shared = {
			list: [{ id: "fac-1" }, { id: "fac-2" }],
			comments: {
				"fac-1": [{ text: askComment("decision", "fac-1", "Which total for the mirror?", "2026-11-18 09:05", "pm-calc-build") }],
				"fac-2": [{ text: askComment("grilling", "fac-2", "Which feeds?", "2026-11-17 16:40") }],
			},
		};

		mac.beads({ [calc]: shared, [linked]: shared });

		const result = mac.run(["asks", "--json"]);
		assert.equal(result.status, 0, result.stderr);

		assert.deepEqual(JSON.parse(result.stdout), [
			{
				project: "calc-build",
				kind: "decision",
				bead: "fac-1",
				id: "fac-1-comment-1",
				status: "open",
				question: "Which total for the mirror?",
				how_to_answer: 'factory answer fac-1 "<your answer>"',
				asked: "2026-11-18 09:05",
				asking_pane: "pm-calc-build",
			},
			{
				project: "calc",
				kind: "grilling",
				bead: "fac-2",
				id: "fac-2-comment-1",
				status: "open",
				question: "Which feeds?",
				how_to_answer: 'factory answer fac-2 "<your answer>"',
				asked: "2026-11-17 16:40",
				asking_pane: null,
			},
		]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a project with no open Asks and a project folder that is gone list nothing and do not fail", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc, join(mac.dir, "projects", "deleted")]);
		mac.beads({ [calc]: { list: [], comments: {} } });

		const text = mac.run(["asks"]);
		assert.equal(text.status, 0, text.stderr);
		assert.equal(text.stdout, "", "nothing is printed");

		const json = mac.run(["asks", "--json"]);
		assert.equal(json.status, 0, json.stderr);
		assert.deepEqual(JSON.parse(json.stdout), [], "the JSON list is empty");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask fails with a factory: line naming the Bead when bd refuses the comment", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.failOn(["comments"]);

		const result = mac.run(["ask", "fac-nope", "decision", "Which total?"], repo);

		assert.notEqual(result.status, 0, "the command fails with bd");
		assert.match(result.stderr, /^factory: .*fac-nope/m, "the failure names the Bead");
		assert.doesNotMatch(result.stderr, /Traceback/, "the command reports in its own words");
		assert.deepEqual(
			bdWrites(mac).filter((call) => call[0] !== "comments"),
			[],
			"a Bead with no Ask comment is not labelled",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks skips a project whose bd answer is not JSON and still lists the rest", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Which total?", "2026-11-18 09:05") }] },
			},
			[news]: { list: [], comments: {}, warning: "bd: warning: no database yet" },
		});

		const result = mac.run(["asks", "--json"]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the project bd could not answer for contributes nothing");
		assert.match(result.stderr, /news/, "the skipped project is named");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project takes the repo to run in, so --project . finds that repo", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Which total?", "2026-11-18 09:05") }] },
			},
			[news]: {
				list: [{ id: "news-7" }],
				comments: { "news-7": [{ text: askComment("grilling", "news-7", "Which feeds?", "2026-11-17 16:40") }] },
			},
		});

		const result = mac.run(["asks", "--json", "--project", "."], news);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["news-7"], "the repo the command runs in is the one project listed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project pointed at a listed git repo with no Beads prints nothing, ends well and calls neither bd nor archon (fac-as77.78)", () => {
	// The folder stands on the project list yet holds no Beads: it has no Asks, so both forms
	// of the list are empty output rather than bd's error, and no reader runs for it.
	const mac = makeMac();

	try {
		const repo = join(mac.dir, "projects", "plain");
		mkdirSync(repo, { recursive: true });
		makeGitRepo(repo);
		mac.projects([repo]);

		for (const args of [["asks", "--project", repo], ["asks", "--json", "--project", repo]]) {
			const result = mac.run(args, repo);
			assert.equal(result.status, 0, result.stderr);
			assert.equal(result.stdout, "", `${args.join(" ")} prints nothing`);
			assert.equal(result.stderr, "", `${args.join(" ")} prints no bd error`);
		}

		assert.deepEqual(mac.calls(), [], "no bd call errors for a folder outside any project");
		assert.deepEqual(mac.archonCalls(), [], "no archon call is made for a folder outside any project");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project naming a folder that does not exist exits nonzero and names it, with and without --json (fac-as77.179.10)", () => {
	const mac = makeMac();

	try {
		mac.projects([mac.project("calc")]);
		const missing = join(mac.dir, "projects", "calc-typo");

		for (const args of [["asks", "--project", missing], ["asks", "--json", "--project", missing]]) {
			const result = mac.run(args);
			assert.notEqual(result.status, 0, `${args.join(" ")} exits nonzero`);
			assert.ok(`${result.stdout}${result.stderr}`.includes(missing), `${args.join(" ")} names the folder it does not know: ${result.stdout}${result.stderr}`);
		}
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project naming a repo with Beads that is not on the project list exits nonzero and names it, with and without --json (fac-as77.179.10)", () => {
	const mac = makeMac();

	try {
		mac.projects([mac.project("calc")]);
		const other = join(mac.dir, "projects", "other");
		mkdirSync(join(other, ".beads"), { recursive: true });
		makeGitRepo(other);
		// A clone of the listed project keeps its folder name: same name, different repo.
		const clone = join(mac.dir, "elsewhere", "calc");
		mkdirSync(join(clone, ".beads"), { recursive: true });
		makeGitRepo(clone);

		for (const unlisted of [other, clone]) {
			for (const args of [["asks", "--project", unlisted], ["asks", "--json", "--project", unlisted]]) {
				const result = mac.run(args);
				assert.notEqual(result.status, 0, `${args.join(" ")} exits nonzero`);
				assert.ok(`${result.stdout}${result.stderr}`.includes(unlisted), `${args.join(" ")} names the repo it does not know: ${result.stdout}${result.stderr}`);
			}
		}
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a mistake in ask, asks, acted, floor, roadmap, settings and land prints the same usage as factory <verb> --help (fac-as77.179.10)", () => {
	const mac = makeMac();

	try {
		const mistakes: Array<[string, Array<string>]> = [
			["ask", ["ask"]],
			["asks", ["asks", "--bogus"]],
			["acted", ["acted"]],
			["floor", ["floor", "P1", "P2"]],
			["roadmap", ["roadmap", "--bogus"]],
			["settings", ["settings", "one", "two", "three", "four"]],
			["land", ["land", "--bogus"]],
		];

		for (const [verb, args] of mistakes) {
			const help = mac.run([verb, "--help"]);
			assert.equal(help.status, 0, `factory ${verb} --help: ${help.stderr}`);
			const usage = help.stdout.split("\n")[0] ?? "";
			const result = mac.run(args);
			assert.notEqual(result.status, 0, `${args.join(" ")} exits nonzero`);
			const printed = result.stderr.split("\n").find((line) => line.startsWith("usage:"));
			assert.equal(printed, usage, `factory ${verb} mistake prints its help usage`);
		}
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks names a listed git repo with no Beads in one plain sentence instead of bd's error, and still lists the rest (fac-as77.78)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const plain = join(mac.dir, "projects", "plain");
		mkdirSync(plain, { recursive: true });
		makeGitRepo(plain);
		mac.projects([calc, plain]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Which total?", "2026-11-18 09:05") }] },
			},
		});

		const result = mac.run(["asks", "--json"]);
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the project with Asks still lists");
		assert.ok(
			result.stderr.includes(`${plain} is not a Factory project yet (it has no Beads)`),
			"the folder with no Beads is named in one plain sentence",
		);
		assert.doesNotMatch(result.stderr, /no Beads database/, "bd's error is not printed");
		assert.ok(!mac.calls().some((call) => call.includes(plain)), "no bd call is made for the folder with no Beads");
		assert.ok(!mac.archonCalls().some((call) => call.cwd.endsWith("plain")), "no archon call is made for the folder with no Beads");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer refuses a Bead whose Ask is no longer open, and writes nothing", () => {
	// The Bead carries `answered`, the state after the Human's first answer, so a late relay
	// or a second tap is refused rather than recording the words twice (fac-3mz.2).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["answered"] } } });

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.notEqual(result.status, 0, "the answer is refused");
		assert.match(result.stderr, /fac-1/, "the refusal names the Bead");
		assert.match(result.stderr, /open Ask/, "the refusal says the Ask is not open");
		assert.deepEqual(bdWrites(mac), [], "nothing is written to the Bead");
		assert.deepEqual(mac.notices(), [], "the Project Manager is told nothing");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer records the Human's words on the Bead as one dated comment", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });

		// A shell that does not quote the answer still records all of it.
		const result = mac.run(["answer", "fac-1", "Yes,", "round", "up."], repo);

		assert.equal(result.status, 0, result.stderr);
		const comment = bdWrites(mac).find((call) => call[0] === "comments" && call[1] === "add");
		assert.ok(comment, "the answer is one comment on the Bead");
		assert.deepEqual(comment.slice(0, 3), ["comments", "add", "fac-1"], "the comment goes on that Bead");
		assert.match(comment[3], /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: Yes, round up\.$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer replaces the Ask's waiting-on-human label with answered", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			bdWrites(mac).filter((call) => call[0] === "label"),
			[
				["label", "remove", "fac-1", "waiting-on-human"],
				["label", "add", "fac-1", "answered"],
			],
			"the Bead stops waiting on the Human and shows the Ask answered",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer ends with 3 when bd refuses only the answered label, and still tells the Manager", () => {
	// The comment is written and waiting-on-human taken off before the answered label is
	// added, so an answer whose last write bd refuses is in state: the Manager is still
	// told, and the command ends with 3, not 1 (fac-as77.24.16). Where only the comment was
	// written and waiting-on-human still stands, the question is still open and 1 is right.
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });
		mac.setEnv({ BD_FAIL_LABEL: "answered" });

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 3, "recorded, but its last label was refused");
		assert.match(result.stderr, /could not write to fac-1: bd label add failed/, "the refusal is still named");
		assert.deepEqual(
			bdWrites(mac).filter((call) => call[0] === "label"),
			[
				["label", "remove", "fac-1", "waiting-on-human"],
				["label", "add", "fac-1", "answered"],
			],
			"both label writes were tried, in order",
		);
		assert.match(mac.notice("pm-calc"), /Yes, round up\./, "the Manager was still told");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer leaves one [now] Notice line naming the project, the Bead and the answer, for a running Manager", () => {
	// The run happens in the project folder, as a screen or a Project Manager does, so the
	// pane's Notice file is the one the project's .archon/.env names (fac-3mz.2).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_CHECK=scripts/check", "FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stderr, "", "a plain success warns of nothing");
		const lines = mac.notice("pm-calc").split("\n").filter(Boolean);
		assert.equal(lines.length, 1, "the answer is one Notice, as a Run's ending is");
		assert.match(lines[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-1 in calc: Yes, round up\.$/, "the person's own words go right away, marked [now]");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer in the project's own Project Manager pane records the answer, leaves no Notice and says so in one line", () => {
	// project-manager/start exports FACTORY_PM_AGENT in the Project Manager's shell, so a
	// command run there knows the answer is already in the conversation that recorded it: a
	// Notice would arrive after its turn, describing a thing it has done (fac-oa9). The
	// command says so in its one line of output instead.
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });
		mac.setEnv({ FACTORY_PM_AGENT: "pm-calc" });

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			bdWrites(mac).map((call) => call.slice(0, 2)),
			[
				["comments", "add"],
				["label", "remove"],
				["label", "add"],
			],
			"the answer is still recorded: its comment, then the label swap",
		);
		assert.deepEqual(mac.notices(), [], "the Project Manager that recorded the answer is not told");
		const lines = result.stdout.split("\n").filter(Boolean);
		assert.equal(lines.length, 1, "the command says what it did in one line");
		assert.match(lines[0], /recorded the Human's answer on fac-1/);
		assert.match(lines[0], /no Notice/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer run from another pane still leaves the Notice for the project's Project Manager", () => {
	// A screen, FactoryClaw or a Project Manager of another project answers here, and the
	// project's Project Manager would miss the answer without its Notice (fac-3mz.2, fac-oa9).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });
		mac.setEnv({ FACTORY_PM_AGENT: "pm-news" });

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.match(
			mac.notice("pm-calc").trim(),
			/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-1 in calc: Yes, round up\.$/,
			"the project's Project Manager is told by a caller that is not its own pane",
		);
		assert.deepEqual(mac.notices(), ["pm-calc.md"], "only the project's pane is told");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer from the Project Manager's pane leaves the Notice in the asking Epic Manager's file", () => {
	// The Human answers in the PM's pane, but the EM asked: the Notice goes back to the EM's
	// pane, and the PM is told nothing, so its view stays clean (fac-as77.1.1).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: {
					"fac-9": [
						{ text: askComment("decision", "fac-9", "Which feed_id wins?", "2026-12-09 10:00", "em-calc-fac-9") },
					],
				},
				labels: { "fac-9": ["waiting-on-human"] },
			},
		});
		mac.setEnv({ FACTORY_PM_AGENT: "pm-calc" });

		const result = mac.run(["answer", "fac-9", "feed_id wins."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.match(
			mac.notice("em-calc-fac-9").trim(),
			/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-9 in calc: feed_id wins\.$/,
			"the asking pane is told",
		);
		assert.deepEqual(mac.notices(), ["em-calc-fac-9.md"], "only the asking pane's Notice file is written");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer --answers records Q4 and Q6 by number, his words unchanged and Q5 left open, on the Bead and in the asking Manager's Notice", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: { "fac-2": [{ text: roundAskComment("fac-2", "em-calc-fac-9") }] },
				labels: { "fac-2": ["waiting-on-human"] },
			},
		});
		mac.setEnv({ FACTORY_PM_AGENT: "pm-calc" });

		const result = mac.run(["answer", "fac-2", "--answers"], repo, { input: JSON.stringify([{ number: 4, yes: true }, { number: 6, words: "Call it Archive" }]) });

		assert.equal(result.status, 0, result.stderr);
		const written = bdWrites(mac).filter((call) => call[0] === "comments");
		assert.equal(written.length, 1, "one answer comment is written");
		assert.match(written[0][3], /Q4: yes\. Q5: left open\. Q6: Call it Archive\./, "the Bead's comment says each answer by number");
		assert.doesNotMatch(written[0][3], /no, Call it Archive/, "his words stand as he typed them");
		assert.match(mac.notice("em-calc-fac-9").trim(), /The Human answered Ask fac-2 in calc: Q4: yes\. Q5: left open\. Q6: Call it Archive\.$/, "the asking Manager's Notice says the same");
		assert.deepEqual(mac.notices(), ["em-calc-fac-9.md"], "only the asking pane is told");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer --answers takes the typed words over a tapped yes on the same card", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: { "fac-2": [{ text: roundAskComment("fac-2", "em-calc-fac-9") }] },
				labels: { "fac-2": ["waiting-on-human"] },
			},
		});
		mac.setEnv({ FACTORY_PM_AGENT: "pm-calc" });

		const result = mac.run(["answer", "fac-2", "--answers"], repo, { input: JSON.stringify([{ number: 4, yes: true, words: "Use the live name" }]) });

		assert.equal(result.status, 0, result.stderr);
		const written = bdWrites(mac).filter((call) => call[0] === "comments");
		assert.match(written[0][3], /Q4: Use the live name\. Q5: left open\. Q6: left open\./, "the words are the answer");
		assert.doesNotMatch(mac.notice("em-calc-fac-9"), /Q4: yes/, "the Notice does not say yes for that card");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer --answers refuses a number the round does not hold, with nothing written", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: { "fac-2": [{ text: roundAskComment("fac-2", "em-calc-fac-9") }] },
				labels: { "fac-2": ["waiting-on-human"] },
			},
		});

		const result = mac.run(["answer", "fac-2", "--answers"], repo, { input: JSON.stringify([{ number: 4, yes: true }, { number: 9, words: "Too far" }]) });

		assert.notEqual(result.status, 0, "the answers are refused");
		assert.match(result.stderr, /Q9/, "the refusal names the number the round does not hold");
		assert.deepEqual(bdWrites(mac), [], "nothing is written, not even the answers held");
		assert.deepEqual(mac.notices(), [], "no Notice is left");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer to an Ask with no recorded asker still leaves its Notice for the project's Project Manager", () => {
	// Every Ask made before asking panes were recorded has no Asked by line: it still goes
	// to the project's PM, so nothing in flight is lost (fac-as77.1.1).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: {
					"fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }],
				},
				labels: { "fac-1": ["waiting-on-human"] },
			},
		});

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(mac.notices(), ["pm-calc.md"], "the project's PM pane is told");
		assert.match(mac.notice("pm-calc").trim(), /The Human answered Ask fac-1 in calc: Yes, round up\.$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an answer whose project names no pane still goes to the project's Project Manager", () => {
	// An Ask made before asking panes were recorded, in a project whose .archon/.env names
	// no pane either: the project's Project Manager is the otherwise case (fac-mre8.35),
	// named by bin/pm-pane from the project's folder. Its Manager is running here, so the
	// Notice is left at once and the command ends well.
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.ok(
			bdWrites(mac).some((call) => call[0] === "comments" && call[1] === "add"),
			"the answer is on the Bead",
		);
		assert.deepEqual(mac.notices(), ["pm-calc.md"], "the project's Project Manager pane is told");
		assert.match(mac.notice("pm-calc").trim(), /The Human answered Ask fac-1 in calc: Yes, round up\.$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer for a Project Manager that is not running writes the line first, then starts it in a new herdr space", () => {
	// No Manager runs in pm-calc: factory answer leaves its [now] line in the Notice file
	// first, then tell-pm opens the Project Manager the way bin/report-pm does, so a slow
	// start loses nothing (fac-mre8.35, fac-as77.179.6).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });
		const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
		mac.setEnv({
			HERDR_PANES: "[]",
			HERDR_STATUS_FILE: join(noticesDir, "pm-calc.status"),
			HERDR_NOTICE_FILE: join(noticesDir, "pm-calc.md"),
		});

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		const calls = mac.herdrCalls();
		assert.ok(
			calls.includes(`workspace create --cwd ${realpathSync(repo)} --label calc --no-focus`),
			"a new herdr space opens in the project's folder, without taking focus",
		);
		assert.ok(
			calls.some((call) => call.startsWith("pane run w9-1 ") && call.includes("project-manager/start")),
			"the Project Manager starts in that space's pane",
		);
		assert.equal(calls.some((call) => call.startsWith("pane wait-output")), false, "no footer wait: the session taking its Notices is the readiness proof, whatever role its footer shows");
		assert.equal(calls.filter((call) => call.startsWith("workspace create")).length, 1, "one space is opened");
		assert.ok(calls.includes("notice lines when ready: 1"), "the line was in the file before herdr was asked to start the Project Manager");
		assert.match(result.stdout, /started pm-calc/, "the command prints which Manager it started");
		assert.deepEqual(mac.notices().filter((name) => name.endsWith(".md")), ["pm-calc.md"], "only the Project Manager's Notice file is written");
		assert.match(mac.notice("pm-calc").trim(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-1 in calc: Yes, round up\.$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer for a linked checkout's Project Manager that is not running opens pm in that checkout", () => {
	// The Ask was asked by pm-calc-build, the Project Manager of the linked worktree:
	// with no Manager running there, the answer opens pm in that worktree, not in the
	// main checkout, so no stray Manager for the main checkout starts (fac-uf8d.1).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		makeGitRepo(repo);
		const linked = join(mac.dir, "worktrees", "calc-build");
		addLinkedWorktree(repo, linked);
		mac.projects([repo, linked]);
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.stoppedManager("pm-calc-build", { role: "pm", folder: linked });
		mac.beads({
			[repo]: {
				list: [],
				comments: {
					"fac-1": [{ text: askComment("decision", "fac-1", "Which total for the mirror?", "2026-11-18 09:05", "pm-calc-build") }],
				},
				labels: { "fac-1": ["waiting-on-human"] },
			},
		});
		const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
		mac.setEnv({
			HERDR_PANES: "[]",
			HERDR_STATUS_FILE: join(noticesDir, "pm-calc-build.status"),
			HERDR_NOTICE_FILE: join(noticesDir, "pm-calc-build.md"),
		});

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		const calls = mac.herdrCalls();
		assert.ok(
			calls.includes(`workspace create --cwd ${realpathSync(linked)} --label calc --no-focus`),
			"a new herdr space opens in the linked checkout and is named after the project, without taking focus",
		);
		assert.equal(
			calls.some((call) => call.startsWith(`workspace create --cwd ${realpathSync(repo)} `)),
			false,
			"no space opens in the main checkout",
		);
		assert.match(result.stdout, /started pm-calc-build/, "the command prints which Manager it started");
		assert.deepEqual(mac.notices().filter((name) => name.endsWith(".md")), ["pm-calc-build.md"], "only the linked checkout's Manager is told");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer for an Epic Manager that is not running starts that Epic Manager when its Epic is open", () => {
	// The asking pane is em-calc-fac-epic and fac-9 sits under the open Epic fac-epic: the
	// Epic Manager is told first, then started in its worktree, with its Epic and branch
	// exported (fac-mre8.35, fac-as77.179.6).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: {
					"fac-9": [
						{ text: askComment("decision", "fac-9", "Which feed_id wins?", "2026-12-09 10:00", "em-calc-fac-epic") },
					],
				},
				labels: { "fac-9": ["waiting-on-human"] },
				show: {
					"fac-9": [{ id: "fac-9", issue_type: "task", parent: "fac-epic", status: "in_progress" }],
					"fac-epic": [{ id: "fac-epic", issue_type: "epic", status: "open", labels: ["epic-branch:fac-epic-work"] }],
				},
			},
		});
		makeGitRepo(repo);
		const worktree = join(mac.dir, "home", ".local", "share", "factory", "epics", "calc", "fac-epic");
		addLinkedWorktree(repo, worktree);
		mac.stoppedManager("em-calc-fac-epic", { role: "em", folder: worktree, epic: "fac-epic", branch: "fac-epic-work" });
		const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
		mac.setEnv({
			HERDR_PANES: "[]",
			HERDR_STATUS_FILE: join(noticesDir, "em-calc-fac-epic.status"),
			HERDR_NOTICE_FILE: join(noticesDir, "em-calc-fac-epic.md"),
		});

		const result = mac.run(["answer", "fac-9", "feed_id wins."], repo);

		assert.equal(result.status, 0, result.stderr);
		const calls = mac.herdrCalls();
		assert.ok(calls.includes(`workspace create --cwd ${realpathSync(worktree)} --label calc --no-focus`), "the space opens in the Epic's worktree and is named after the project");
		assert.ok(
			calls.some(
				(call) =>
					call.startsWith("pane run w9-1 FACTORY_EM_EPIC=fac-epic FACTORY_PM_BRANCH=fac-epic-work ") &&
					call.includes("project-manager/start"),
			),
			"the Epic Manager starts as its Epic's Manager, on its branch",
		);
		assert.equal(calls.some((call) => call.startsWith("pane wait-output")), false, "no footer wait: the session taking its Notices is the readiness proof, whatever role its footer shows");
		assert.equal(calls.filter((call) => call.startsWith("workspace create")).length, 1, "one space is opened, by the one function that opens Managers");
		assert.ok(calls.includes("notice lines when ready: 1"), "the line was in the file before herdr was asked to start the Epic Manager");
		assert.match(result.stdout, /started em-calc-fac-epic/, "the command prints which Manager it started");
		assert.deepEqual(mac.notices().filter((name) => name.endsWith(".md")), ["em-calc-fac-epic.md"], "only the Epic Manager is told");
		assert.match(mac.notice("em-calc-fac-epic").trim(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-9 in calc: feed_id wins\.$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer for a stopped Epic Manager beside its running Project Manager writes the line first, then opens it in a tab in their space, on its conversation", () => {
	// The asking Epic Manager has stopped, and the project's Project Manager runs in space
	// w1: the answer's [now] line is in the Epic Manager's Notice file before herdr is
	// asked, and tell-pm's one opening function puts it in a tab in w1, started on its last
	// conversation (--session), not in a new space of its own (fac-as77.179.6).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: {
					"fac-9": [
						{ text: askComment("decision", "fac-9", "Which feed_id wins?", "2026-12-09 10:00", "em-calc-fac-epic") },
					],
				},
				labels: { "fac-9": ["waiting-on-human"] },
				show: {
					"fac-9": [{ id: "fac-9", issue_type: "task", parent: "fac-epic", status: "in_progress" }],
					"fac-epic": [{ id: "fac-epic", issue_type: "epic", status: "open", labels: ["epic-branch:fac-epic-work"] }],
				},
			},
		});
		makeGitRepo(repo);
		const worktree = join(mac.dir, "home", ".local", "share", "factory", "epics", "calc", "fac-epic");
		addLinkedWorktree(repo, worktree);
		const conversation = join(mac.dir, "em-conversation.jsonl");
		writeFileSync(conversation, "{}\n");
		mac.stoppedManager("em-calc-fac-epic", { role: "em", folder: worktree, epic: "fac-epic", branch: "fac-epic-work", session: conversation });
		const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
		mac.setEnv({
			HERDR_PANES: JSON.stringify([{ label: "pm-calc", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "t1" }]),
			HERDR_STATUS_FILE: join(noticesDir, "em-calc-fac-epic.status"),
			HERDR_NOTICE_FILE: join(noticesDir, "em-calc-fac-epic.md"),
		});

		const result = mac.run(["answer", "fac-9", "feed_id wins."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stderr, "", "a plain success warns of nothing");
		const calls = mac.herdrCalls();
		assert.ok(
			calls.includes(`tab create --workspace w1 --cwd ${realpathSync(worktree)} --label fac-epic --no-focus`),
			"the Epic Manager opens in a tab in its project's space, where its Project Manager runs",
		);
		assert.equal(calls.some((call) => call.startsWith("workspace create")), false, "no new space is made beside the project's own");
		assert.ok(
			calls.some(
				(call) =>
					call.startsWith("pane run w9-1 FACTORY_EM_EPIC=fac-epic FACTORY_PM_BRANCH=fac-epic-work ") &&
					call.includes("project-manager/start") &&
					call.includes(`--session ${conversation}`),
			),
			"the Epic Manager starts on its last conversation",
		);
		assert.ok(calls.includes("notice lines when ready: 1"), "the line was in the file before herdr was asked to start the Epic Manager");
		assert.match(result.stdout, /started em-calc-fac-epic/, "the command prints which Manager it started");
		assert.match(mac.notice("em-calc-fac-epic").trim(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-9 in calc: feed_id wins\.$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

for (const { what, root, profileLines } of [
	{ what: "paused", root: { id: "calc-root", issue_type: "epic", status: "deferred", priority: 2, labels: ["project-root"] }, profileLines: [] },
	{ what: "below the priority floor", root: { id: "calc-root", issue_type: "epic", status: "open", priority: 2, labels: ["project-root"] }, profileLines: ["PRIORITY_FLOOR=P1"] },
] satisfies Array<{ what: string; root: Project["list"][number]; profileLines: Array<string> }>) {
	void test(`factory answer for a stopped Project Manager of a project that is ${what} writes the line first, then opens it on its conversation`, () => {
		// The person's own answer is his word about that very project, so it opens the Manager
		// that asked although bin/tell-pm opens stopped Managers of paused or below-floor
		// projects for nobody else (fac-as77.179.12). The line is in its Notice file before
		// herdr is asked, and it starts on its last conversation (--session).
		const mac = makeMac();

		try {
			const repo = mac.project("calc");

			if (profileLines.length) {mac.profile(profileLines);}

			const conversation = join(mac.dir, "pm-conversation.jsonl");
			writeFileSync(conversation, "{}");
			mac.stoppedManager("pm-calc", { role: "pm", folder: repo, session: conversation });
			mac.beads({
				[repo]: {
					list: [root],
					comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Ship it tonight?", "2026-12-28 09:00", "pm-calc") }] },
					labels: { "fac-1": ["waiting-on-human"] },
				},
			});
			const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
			mac.setEnv({
				HERDR_PANES: "[]",
				HERDR_STATUS_FILE: join(noticesDir, "pm-calc.status"),
				HERDR_NOTICE_FILE: join(noticesDir, "pm-calc.md"),
			});

			const result = mac.run(["answer", "fac-1", "Ship it tonight."], repo);

			assert.equal(result.status, 0, result.stderr);
			assert.equal(result.stderr, "", "a plain success warns of nothing");
			const calls = mac.herdrCalls();
			assert.ok(calls.includes(`workspace create --cwd ${realpathSync(repo)} --label calc --no-focus`), "a new herdr space opens in the project's folder");
			assert.ok(
				calls.some((call) => call.startsWith("pane run w9-1 ") && call.includes("project-manager/start") && call.includes(`--session ${conversation}`)),
				"the Project Manager starts on its last conversation",
			);
			assert.ok(calls.includes("notice lines when ready: 1"), "the line was in the file before herdr was asked to start the Project Manager");
			assert.match(result.stdout, /started pm-calc/, "the command prints which Manager it started");
			assert.match(mac.notice("pm-calc").trim(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-1 in calc: Ship it tonight\.$/);
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

void test("factory answer for a stopped GM writes the line first, then starts the GM on its conversation", () => {
	// A question the GM asked is answered to the GM: the person's word starts it on its last
	// conversation with project-manager/gm, although bin/tell-pm opens the GM for nobody else
	// (fac-as77.179.12).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		const conversation = join(mac.dir, "gm-conversation.jsonl");
		writeFileSync(conversation, "{}");
		mac.stoppedManager("gm", { role: "gm", folder: join(mac.dir, "home"), session: conversation });
		mac.beads({
			[repo]: {
				list: [],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Ship it tonight?", "2026-12-28 09:00", "gm") }] },
				labels: { "fac-1": ["waiting-on-human"] },
			},
		});
		const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
		mac.setEnv({
			HERDR_PANES: "[]",
			HERDR_STATUS_FILE: join(noticesDir, "gm.status"),
			HERDR_NOTICE_FILE: join(noticesDir, "gm.md"),
		});

		const result = mac.run(["answer", "fac-1", "Ship it tonight."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stderr, "", "a plain success warns of nothing");
		const calls = mac.herdrCalls();
		assert.ok(calls.includes(`workspace create --cwd ${realpathSync(join(mac.dir, "home"))} --label home --no-focus`), "a new herdr space opens for the GM, named after the folder it opens in");
		assert.ok(
			calls.some((call) => call.startsWith("pane run w9-1 ") && call.includes("project-manager/gm") && call.includes(`--session ${conversation}`)),
			"the GM starts with project-manager/gm on its last conversation",
		);
		assert.ok(calls.includes("notice lines when ready: 1"), "the line was in the file before herdr was asked to start the GM");
		assert.match(result.stdout, /started gm/, "the command prints that the GM started");
		assert.match(mac.notice("gm").trim(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-1 in calc: Ship it tonight\.$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer inside a Run for a stopped Project Manager of a paused project opens nobody, leaves its line and says the answer waits", () => {
	// Even the person's own answer opens nobody from inside a Run, where agents open nothing in
	// the person's herdr: the line waits in the Notice file and standard error says so
	// (fac-as77.179.12).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.stoppedManager("pm-calc", { role: "pm", folder: repo });
		mac.beads({
			[repo]: {
				list: [{ id: "calc-root", issue_type: "epic", status: "deferred", priority: 2, labels: ["project-root"] }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Ship it tonight?", "2026-12-28 09:00", "pm-calc") }] },
				labels: { "fac-1": ["waiting-on-human"] },
			},
		});
		mac.setEnv({ HERDR_PANES: "[]", WORKFLOW_ID: "wf-1" });

		const result = mac.run(["answer", "fac-1", "Ship it tonight."], repo);

		assert.equal(result.status, 3, "inside a Run the recorded answer ends with 3, naming factory answer, as before (fac-as77.24.16)");
		assert.match(result.stderr, /the answer waits for pm-calc/, "standard error says that the answer waits");
		assert.equal(mac.herdrCalls().some((call) => call.startsWith("workspace create") || call.startsWith("pane run")), false, "nobody is opened");
		assert.match(mac.notice("pm-calc").trim(), /\[now\] The Human answered Ask fac-1 in calc: Ship it tonight\.$/, "the line is in the Notice file");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer for a stopped Project Manager whose folder is gone opens nobody, leaves its line and says the answer waits", () => {
	// A Manager whose folder is gone cannot be opened anywhere, the person's word or not: the
	// line waits in its Notice file and standard error says that the answer waits
	// (fac-as77.179.12).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		const gone = join(mac.dir, "gone-folder");
		mac.stoppedManager("pm-calc", { role: "pm", folder: gone });
		mac.beads({
			[repo]: {
				list: [],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Ship it tonight?", "2026-12-28 09:00", "pm-calc") }] },
				labels: { "fac-1": ["waiting-on-human"] },
			},
		});
		mac.setEnv({ HERDR_PANES: "[]" });

		const result = mac.run(["answer", "fac-1", "Ship it tonight."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stderr, /the answer waits for pm-calc/, "standard error says that the answer waits");
		assert.match(result.stderr, /folder that is gone/, "standard error names the gone folder");
		assert.equal(mac.herdrCalls().some((call) => call.startsWith("workspace create") || call.startsWith("pane run")), false, "nobody is opened");
		assert.match(mac.notice("pm-calc").trim(), /\[now\] The Human answered Ask fac-1 in calc: Ship it tonight\.$/, "the line is in the Notice file");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer from the Project Manager's pane leaves the Notice in the asking Epic Owner's file", () => {
	// The Human answers in the PM's pane, but the Epic Owner asked (it grills
	// through Asks): the Notice goes back to that eo- pane, and the PM is told
	// nothing (fac-as77.81.3).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: {
					"fac-9": [
						{ text: askComment("decision", "fac-9", "Which feed_id wins?", "2026-12-09 10:00", "eo-calc-fac-epic") },
					],
				},
				labels: { "fac-9": ["waiting-on-human"] },
			},
		});
		mac.setEnv({
			FACTORY_PM_AGENT: "pm-calc",
			HERDR_PANES: JSON.stringify([
				{ label: "pm-calc", agent: "pi", pane_id: "w1:p1" },
				{ label: "eo-calc-fac-epic", agent: "pi", pane_id: "w1:p2" },
			]),
		});

		const result = mac.run(["answer", "fac-9", "feed_id wins."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.match(
			mac.notice("eo-calc-fac-epic").trim(),
			/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-9 in calc: feed_id wins\.$/,
			"the asking Epic Owner pane is told",
		);
		assert.deepEqual(mac.notices(), ["eo-calc-fac-epic.md"], "only the asking Epic Owner pane's Notice file is written");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer for an Epic Owner that is not running starts that Epic Owner when its Epic is open", () => {
	// The asking pane is eo-calc-fac-epic and fac-9 sits under the open Epic
	// fac-epic: the Epic Owner is started in its worktree, as an Owner with its
	// Epic and branch exported, and told first -- not the Project Manager
	// (fac-as77.81.3, fac-as77.179.6), as an em- pane is handled.
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: {
					"fac-9": [
						{ text: askComment("decision", "fac-9", "Which feed_id wins?", "2026-12-09 10:00", "eo-calc-fac-epic") },
					],
				},
				labels: { "fac-9": ["waiting-on-human"] },
				show: {
					"fac-9": [{ id: "fac-9", issue_type: "task", parent: "fac-epic", status: "in_progress" }],
					"fac-epic": [{ id: "fac-epic", issue_type: "epic", status: "open", labels: ["epic-branch:fac-epic-work"] }],
				},
			},
		});
		makeGitRepo(repo);
		const worktree = join(mac.dir, "home", ".local", "share", "factory", "epics", "calc", "fac-epic");
		addLinkedWorktree(repo, worktree);
		mac.stoppedManager("eo-calc-fac-epic", { role: "eo", folder: worktree, epic: "fac-epic", branch: "fac-epic-work" });
		const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
		mac.setEnv({
			HERDR_PANES: "[]",
			HERDR_STATUS_FILE: join(noticesDir, "eo-calc-fac-epic.status"),
			HERDR_NOTICE_FILE: join(noticesDir, "eo-calc-fac-epic.md"),
		});

		const result = mac.run(["answer", "fac-9", "feed_id wins."], repo);

		assert.equal(result.status, 0, result.stderr);
		const calls = mac.herdrCalls();
		assert.ok(calls.includes(`workspace create --cwd ${realpathSync(worktree)} --label calc --no-focus`), "the space opens in the Epic's worktree and is named after the project");
		assert.ok(
			calls.some(
				(call) =>
					call.startsWith("pane run w9-1 FACTORY_EO_EPIC=fac-epic FACTORY_PM_BRANCH=fac-epic-work ") &&
					call.includes("project-manager/start"),
			),
			"the Epic Owner starts as its Epic's Owner, on its branch",
		);
		assert.equal(calls.filter((call) => call.startsWith("workspace create")).length, 1, "one space is opened, by the one function that opens Managers");
		assert.match(result.stdout, /started eo-calc-fac-epic/, "the command prints which Manager it started");
		assert.deepEqual(mac.notices().filter((name) => name.endsWith(".md")), ["eo-calc-fac-epic.md"], "only the Epic Owner is told");
		assert.match(mac.notice("eo-calc-fac-epic").trim(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-9 in calc: feed_id wins\.$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer for an Epic Owner whose newest record names no conversation starts it on its older conversation", () => {
	// The Owner's launcher ended before pi opened a conversation, so its newest record names
	// none and the older conversation file still stands: the answer starts it on that one.
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: {
					"fac-9": [
						{ text: askComment("decision", "fac-9", "Which feed_id wins?", "2026-12-09 10:00", "eo-calc-fac-epic") },
					],
				},
				labels: { "fac-9": ["waiting-on-human"] },
				show: {
					"fac-9": [{ id: "fac-9", issue_type: "task", parent: "fac-epic", status: "in_progress" }],
					"fac-epic": [{ id: "fac-epic", issue_type: "epic", status: "open", labels: ["epic-branch:fac-epic-work"] }],
				},
			},
		});
		const worktree = join(mac.dir, "home", ".local", "share", "factory", "epics", "calc", "fac-epic");
		mkdirSync(worktree, { recursive: true });
		const conversation = join(mac.dir, "the-owners.jsonl");
		writeFileSync(conversation, "{}\n");
		mac.stoppedManager("eo-calc-fac-epic", { role: "eo", folder: worktree, epic: "fac-epic", branch: "fac-epic-work", pane: "p5", session: conversation });
		mac.stoppedManager("eo-calc-fac-epic", { role: "eo", folder: worktree, epic: "fac-epic", branch: "fac-epic-work", pane: "p5" });
		const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
		mac.setEnv({
			HERDR_PANES: "[]",
			HERDR_STATUS_FILE: join(noticesDir, "eo-calc-fac-epic.status"),
			HERDR_NOTICE_FILE: join(noticesDir, "eo-calc-fac-epic.md"),
		});

		const result = mac.run(["answer", "fac-9", "feed_id wins."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.ok(
			mac.herdrCalls().some((call) => call.startsWith("pane run w9-1 FACTORY_EO_EPIC=fac-epic FACTORY_PM_BRANCH=fac-epic-work ") && call.includes(`--session ${conversation}`)),
			"the Epic Owner was started on its older conversation, not on an empty one",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

// Starting an Epic Manager or Epic Owner for a closed Epic would resume finished work:
// the otherwise case, the project's Project Manager, is started and told instead
// (fac-mre8.35, fac-as77.81.3).
for (const role of ["em", "eo"]) {
	void test(`factory answer for an ${role}- pane whose Epic is closed starts the project's Project Manager instead`, () => {
		const mac = makeMac();

		try {
			const repo = mac.project("calc");
			mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
			mac.stoppedManager(`${role}-calc-fac-epic`, { role, folder: repo, epic: "fac-epic" });
			mac.beads({
				[repo]: {
					list: [],
					comments: {
						"fac-9": [
							{ text: askComment("decision", "fac-9", "Which feed_id wins?", "2026-12-09 10:00", `${role}-calc-fac-epic`) },
						],
					},
					labels: { "fac-9": ["waiting-on-human"] },
					show: {
						"fac-9": [{ id: "fac-9", issue_type: "task", parent: "fac-epic", status: "in_progress" }],
						"fac-epic": [{ id: "fac-epic", issue_type: "epic", status: "closed", labels: ["epic-branch:fac-epic-work"] }],
					},
				},
			});
			const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
			mac.setEnv({
				HERDR_PANES: "[]",
				HERDR_STATUS_FILE: join(noticesDir, "pm-calc.status"),
				HERDR_NOTICE_FILE: join(noticesDir, "pm-calc.md"),
			});

			const result = mac.run(["answer", "fac-9", "feed_id wins."], repo);

			assert.equal(result.status, 0, result.stderr);
			assert.ok(mac.herdrCalls().includes(`workspace create --cwd ${realpathSync(repo)} --label calc --no-focus`), "the Project Manager's space opens");
			assert.match(result.stdout, /started pm-calc/, "the command prints which Manager it started");
			assert.deepEqual(mac.notices().filter((name) => name.endsWith(".md")), ["pm-calc.md"], "the Project Manager is told, not the closed Epic's pane");
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

/** The one [now] Notice line of the answer "Yes, round up." to fac-1 in calc, in pm-calc's Notice file. */
const keptAnswer = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-1 in calc: Yes, round up\.\n$/;

/** A project "calc" with an open Ask on fac-1 and no Manager running. */
const askWithNoManager = (mac: Mac): string => {
	const repo = mac.project("calc");
	mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
	mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });
	mac.setEnv({ HERDR_PANES: "[]" });

	return repo;
};

void test("factory answer whose Manager takes longer to start than tell-pm waits leaves the line in its Notice file, warns and ends well", () => {
	// herdr opens the space and types the start, but no session ever takes the pane's
	// Notices, so the shortened wait runs out (fac-as77.175.3, fac-as77.179.6).
	const mac = makeMac();

	try {
		const repo = askWithNoManager(mac);
		mac.setEnv({ FACTORY_TELL_PM_START_SECONDS: "0.5" });

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			bdWrites(mac).map((call) => call.slice(0, 2)),
			[["comments", "add"], ["label", "remove"], ["label", "add"]],
			"the answer is recorded: its comment, then the label swap",
		);
		assert.match(mac.notice("pm-calc"), keptAnswer, "the line is in the Notice file, written before the Manager was opened");
		assert.match(result.stderr, /pm-calc was started in pane \S+, but its session did not take its Notices/);
		assert.match(result.stderr, /look at that pane/);
		assert.doesNotMatch(result.stderr, /line is in pm-calc's Notice file/, "the warning is the sentence the status page showed before, without tell-pm's tail");
		assert.doesNotMatch(result.stderr, /no Manager runs yet/, "a Manager that was started is not said to not run");
		assert.match(result.stderr, /the answer waits for pm-calc/);
		assert.equal(result.stdout, "factory: recorded the Human's answer on fac-1.\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

for (const [what, refusal, reason] of [["open a space", "HERDR_CREATE_EXIT", /no room for a workspace/], ["type the start in its pane", "HERDR_RUN_EXIT", /no pane to run in/]] as const) {
	void test(`factory answer leaves the line in the Notice file when herdr cannot ${what}, warns and ends well`, () => {
		const mac = makeMac();

		try {
			const repo = askWithNoManager(mac);
			mac.setEnv({ [refusal]: "1" });

			const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

			assert.equal(result.status, 0, result.stderr);
			assert.equal(bdWrites(mac).length, 3, "the answer is recorded: its comment, then the label swap");
			assert.match(mac.notice("pm-calc"), keptAnswer, "the line stays in the Notice file");
			assert.match(result.stderr, /no Manager runs yet.*the answer waits for pm-calc/, "standard error says, in the words the status page showed before, that no Manager runs yet and the answer waits");
			assert.match(result.stderr, reason, "and names herdr's reason");
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

void test("factory answer whose tell-pm refuses is reported as its failure, not as no Manager running", () => {
	// The Project Manager is running and factory answer leaves its Notice through
	// bin/tell-pm: when tell-pm cannot leave it (here the notices folder is a file, so no
	// Notice can be written), the failure is the old non-zero error naming tell-pm, never
	// the plain sentence that is true only when no Manager runs (fac-mre8.35).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });
		const factoryFolder = join(mac.dir, "home", ".local", "share", "factory");
		mkdirSync(factoryFolder, { recursive: true });
		writeFileSync(join(factoryFolder, "notices"), "not a folder\n");

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 3, "a tell-pm failure after the answer was recorded ends with 3: recorded, but not told (fac-as77.24.16)");
		assert.match(result.stderr, /bin\/tell-pm could not tell pm-calc/, "the report names tell-pm's failure");
		assert.doesNotMatch(result.stderr, /no Manager runs yet/, "the report does not say no Manager is running when one was found");
		assert.ok(bdWrites(mac).some((call) => call[0] === "comments" && call[1] === "add"), "the answer is on the Bead");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer whose tell-pm never answers ends within the limit and says no answer came", () => {
	// herdr behind tell-pm sleeps half a minute on every call, so tell-pm never ends.
	// The shortened limit ends the answer's telling within it: the answer stands on the
	// Bead, but nobody is said to have been told, and the trouble names the limit.
	const mac = makeMac();

	try {
		const repo = askWithNoManager(mac);
		putProgram(join(mac.dir, "bin", "herdr"), herdrStandIn);
		writeFileSync(join(mac.dir, "herdr-slow"), "30");
		mac.setEnv({ FACTORY_TELL_TIMEOUT_SECONDS: "2", STAND_INS: mac.dir });

		const at = Date.now();
		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.ok(Date.now() - at < 15_000, "the answer ended within the limit, not for herdr's half minute");
		assert.equal(result.status, 3, "no answer in time is not told, though the answer was recorded: 3 (fac-as77.24.16)");
		assert.match(result.stderr, /bin\/tell-pm did not answer within 2 seconds/, "standard error says no answer came within the limit");
		assert.match(result.stderr, /bin\/tell-pm could not tell pm-calc/, "and that tell-pm could not tell the Manager");
		assert.doesNotMatch(result.stdout, /told pm-calc/, "nobody is said to have been told");
		assert.ok(bdWrites(mac).some((call) => call[0] === "comments" && call[1] === "add"), "the answer is on the Bead");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks lists an answered Ask with its status after the open ones", () => {
	// An answered Ask whose Notice was lost still shows here until its Project Manager acts
	// and removes the label, so no answer waits on a Notice (fac-3mz.2). The export holds the
	// answered Bead first, so the open one leads only because the command orders it so.
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-2" }, { id: "fac-1" }],
				comments: {
					"fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }],
					"fac-2": [{ text: askComment("grilling", "fac-2", "Which feeds?", "2026-11-17 16:40") }],
				},
				labels: { "fac-1": ["waiting-on-human"], "fac-2": ["answered"] },
			},
		});

		const result = mac.run(["asks"]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(result.stdout.split("\n").filter(Boolean), [
			"calc  fac-1  decision  open  asked 2026-11-18 09:05",
			"  Should the total round up?",
			'  How to answer: factory answer fac-1 "<your answer>"',
			"calc  fac-2  grilling  answered  asked 2026-11-17 16:40",
			"  Which feeds?",
			'  How to answer: factory answer fac-2 "<your answer>"',
		]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --open leaves the answered Asks out", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }, { id: "fac-2" }],
				comments: {
					"fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }],
					"fac-2": [{ text: askComment("grilling", "fac-2", "Which feeds?", "2026-11-17 16:40") }],
				},
				labels: { "fac-1": ["waiting-on-human"], "fac-2": ["answered"] },
			},
		});

		const result = mac.run(["asks", "--json", "--open"]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "only the Ask still waiting on the Human is listed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks, --open and --json each start exactly one bd process for a project's Bead Asks, however many questions there are (fac-as77.141.4)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		const list: Array<{ id: string }> = [];
		const comments: Record<string, Array<{ text: string }>> = {};
		const labels: Record<string, Array<string>> = {};

		for (let index = 1; index <= 30; index++) {
			const id = `fac-ans-${index}`;
			list.push({ id });
			comments[id] = [{ text: askComment("decision", id, `Answered question ${index}?`, "2026-12-24 09:00") }];
			labels[id] = ["answered"];
		}

		for (const id of ["fac-open-1", "fac-open-2"]) {
			list.push({ id });
			comments[id] = [{ text: askComment("decision", id, `Open question ${id}?`, "2026-12-24 09:00") }];
			labels[id] = ["waiting-on-human"];
		}

		mac.beads({ [calc]: { list, comments, labels } });

		let before = mac.calls().length;
		const full = mac.run(["asks", "--json", "--project", calc]);
		assert.equal(full.status, 0, full.stderr);
		const listed: Array<unknown> = JSON.parse(full.stdout);
		assert.equal(listed.length, 32, "every open and answered Ask is listed");
		let bdCalls = mac.calls().slice(before);
		assert.equal(bdCalls.length, 1, `factory asks started one bd process: ${JSON.stringify(bdCalls)}`);
		assert.ok(bdCalls[0]?.includes("export"), "the one bd process is the export that carries labels, statuses and comments");

		before = mac.calls().length;
		const open = mac.run(["asks", "--json", "--open", "--project", calc]);
		assert.equal(open.status, 0, open.stderr);
		assert.deepEqual(askBeads(open.stdout), ["fac-open-1", "fac-open-2"], "--open lists only the open Asks");
		bdCalls = mac.calls().slice(before);
		assert.equal(bdCalls.length, 1, `factory asks --open started one bd process: ${JSON.stringify(bdCalls)}`);

		before = mac.calls().length;
		const text = mac.run(["asks", "--project", calc]);
		assert.equal(text.status, 0, text.stderr);
		assert.match(text.stdout, /fac-open-1/, "the text list shows the open Asks");
		bdCalls = mac.calls().slice(before);
		assert.equal(bdCalls.length, 1, `factory asks in text started one bd process: ${JSON.stringify(bdCalls)}`);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks lists a Bead carrying both labels once, as open (fac-as77.141.4)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human", "answered"] },
			},
		});

		const result = mac.run(["asks", "--json", "--project", calc]);

		assert.equal(result.status, 0, result.stderr);
		const listed: Array<{ bead: string; status: string }> = JSON.parse(result.stdout);
		assert.deepEqual(
			listed.map((ask) => [ask.bead, ask.status]),
			[["fac-1", "open"]],
			"a Bead with both labels is listed once, as open",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks shows the latest Ask comment on a Bead asked twice (fac-as77.141.4)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: {
					"fac-1": [
						{ text: askComment("decision", "fac-1", "The first question?", "2026-11-18 09:05") },
						{ text: "The Human's answer, 2026-11-18 10:00: Yes." },
						{ text: askComment("grilling", "fac-1", "The second question?", "2026-11-19 09:05") },
					],
				},
				labels: { "fac-1": ["waiting-on-human"] },
			},
		});

		const result = mac.run(["asks", "--json", "--project", calc]);

		assert.equal(result.status, 0, result.stderr);
		const listed: Array<{ kind: string; question: string; asked: string }> = JSON.parse(result.stdout);
		assert.deepEqual(
			listed.map((ask) => [ask.kind, ask.question, ask.asked]),
			[["grilling", "The second question?", "2026-11-19 09:05"]],
			"the latest Ask comment wins",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks names the project's Project Manager for an Ask recording no asking pane (fac-as77.141.4)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projectEnv(calc, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
			},
		});

		const result = mac.run(["asks", "--json", "--project", calc]);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(JSON.parse(result.stdout)[0].asking_pane, "pm-calc", "the Ask falls back to the project's Project Manager pane");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --gates lists only the Human gates, no Bead Asks (fac-as77.24.14)", () => {
	const mac = makeMac();

	try {
		projectWithPausedGate(mac);
		const calc = mac.project("calc");
		mac.beads({
			[calc]: {
				list: [{ id: "fac-9" }],
				comments: { "fac-9": [{ text: askComment("decision", "fac-9", "Should the total round down?", "2026-11-18 09:07") }] },
				labels: { "fac-9": ["waiting-on-human"] },
			},
		});

		const result = mac.run(["asks", "--json", "--gates", "--project", calc]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(JSON.parse(result.stdout), [
			{
				project: "calc",
				kind: "gate",
				bead: "fac-1",
				id: "f0a1@2026-11-18T18:51:09.649Z",
				run: "f0a1",
				status: "open",
				question: "Taste and fit: does the total widget look right?",
				how_to_answer: 'factory answer f0a1 approve, or factory answer f0a1 reject "<your words>"',
				asked: "2026-11-18 18:51",
				asking_pane: "pm-calc",
				repo: calc,
			},
		], "the gate alone, naming its reader repo: the Bead Ask standing beside it is not listed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project against a bd that never answers ends at its one-read limit, exits nonzero naming the project, and leaves no bd running", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
				sleepSeconds: 30,
			},
		});
		const pidFile = join(mac.dir, "bd.pid");
		mac.setEnv({ FACTORY_ASKS_READ_TIMEOUT_SECONDS: "1", FACTORY_ASKS_PROJECT_TIMEOUT_SECONDS: "30", BD_PID_FILE: pidFile });

		const started = Date.now();
		const result = mac.run(["asks", "--json", "--project", calc], undefined, { timeout: 20_000 });

		assert.ok(Date.now() - started < 10_000, "the command ends at its one-read limit, not when the sleeping bd answers");
		assert.notEqual(result.status, 0, "a read cut off at the limit is a failure, never read as nothing waiting");
		assert.match(result.stderr, /calc/, "the project whose read was cut off is named on standard error");
		assert.equal(mac.calls().length, 1, "the project's remaining reads are not started after one is cut off");
		const pid = Number(readFileSync(pidFile, "utf8").trim());
		assert.ok(pidGone(pid), "no bd process is left running behind the cut-off read");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** A guard that checks a gates list's Run and reader repo before the test reads them. */
function isGateRepoList(value: unknown): value is Array<{ run: string; repo?: string }> {
	if (!Array.isArray(value)) {
		return false;
	}

	return value.every((each: unknown): each is { run: string; repo?: string } => {
		if (typeof each !== "object" || each === null || Array.isArray(each)) {
			return false;
		}

		if (!("run" in each)) {
			return false;
		}

		return isString(each.run) && (!("repo" in each) || each.repo === undefined || isString(each.repo));
	});
}

void test("factory asks --gates --json over every project names the reader each gate came from (fac-as77.24.14)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({ [calc]: { list: [], comments: {} }, [news]: { list: [], comments: {} } });
		mac.archon({
			[calc]: {
				items: [gate("f0a1", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { f0a1: { user_message: "pm-calc · fac-1" } },
			},
			[news]: {
				items: [gate("b2c3", "Taste and fit: does the feed look right?", "2026-11-18T09:05:00.000Z")],
				runs: { b2c3: { user_message: "pm-news · news-7" } },
			},
		});

		const result = mac.run(["asks", "--json", "--gates"]);

		assert.equal(result.status, 0, result.stderr);
		const parsed: unknown = JSON.parse(result.stdout);
		assert.ok(isGateRepoList(parsed), "both projects' gates stand in the one list, each naming its reader repo");
		assert.deepEqual(parsed.map((each) => [each.run, each.repo]), [["f0a1", calc], ["b2c3", news]], "each gate names the repo whose queue held it, in projects-file order");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --gates --json over every project prints the gates it did read and exits nonzero when one project's gates read is cut off (fac-as77.24.14)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({ [calc]: { list: [], comments: {} }, [news]: { list: [], comments: {} } });
		mac.archon({
			[calc]: {
				items: [gate("f0a1", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { f0a1: { user_message: "pm-calc · fac-1" } },
			},
			[news]: {
				items: [gate("b2c3", "Taste and fit: does the feed look right?", "2026-11-18T09:05:00.000Z")],
				runs: { b2c3: { user_message: "pm-news · news-7" } },
				sleepSeconds: 30,
			},
		});
		mac.setEnv({ FACTORY_ASKS_READ_TIMEOUT_SECONDS: "1" });

		const started = Date.now();
		const result = mac.run(["asks", "--json", "--gates", "--open"], undefined, { timeout: 20_000 });

		assert.ok(Date.now() - started < 15_000, "the Mac-wide gates list ends at the cut-off project's read limit");
		assert.notEqual(result.status, 0, "a cut-off gates read exits nonzero, never read as a finished list");
		const parsed: unknown = JSON.parse(result.stdout);
		assert.ok(isGateRepoList(parsed), "the gates that were read are still printed");
		assert.deepEqual(parsed.map((each) => [each.run, each.repo]), [["f0a1", calc]], "the other project's gate stands in the printed list, naming its reader repo");
		assert.match(result.stderr, /news/, "the cut-off project is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --gates --json over every project prints the gates it did read, exits nonzero and names the reader whose queue was refused (fac-as77.24.14)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({ [calc]: { list: [], comments: {} }, [news]: { list: [], comments: {} } });
		mac.archon({
			[calc]: {
				items: [gate("f0a1", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { f0a1: { user_message: "pm-calc \u00b7 fac-1" } },
			},
			[news]: {
				items: [gate("b2c3", "Taste and fit: does the feed look right?", "2026-11-18T09:05:00.000Z")],
				runs: { b2c3: { user_message: "pm-news \u00b7 news-7" } },
				queueRefused: true,
			},
		});

		const result = mac.run(["asks", "--json", "--gates", "--open"]);

		assert.notEqual(result.status, 0, "a refused gates read exits nonzero, never read as a finished list for that project");
		const parsed: unknown = JSON.parse(result.stdout);
		assert.ok(isGateRepoList(parsed), "the gates that were read are still printed");
		assert.deepEqual(parsed.map((each) => [each.run, each.repo]), [["f0a1", calc]], "only the finished project's gate stands in the printed list, naming its reader repo");
		const unfinishedLine = result.stderr.split("\n").find((line) => line.startsWith("factory: unfinished gates: "));
		assert.ok(unfinishedLine, "the unfinished readers are named on standard error");
		assert.deepEqual(JSON.parse(unfinishedLine.slice("factory: unfinished gates: ".length)), [news], "only the refused reader repo is named unfinished, never the finished one");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project against a bd whose child holds its output ends close to its one-read limit, not when the child ends", () => {
	// The stand-in bd spawns a child that inherits its stdout and stderr and sleeps forty
	// seconds, then sleeps itself: killing the bd at the five-second limit leaves the
	// child holding the output pipes, and waiting for those pipes to close would end
	// the command at forty seconds, not at its limit (fac-as77.141.8). The twenty seconds
	// allowed here leave a busy Mac fifteen seconds past the five-second limit — long
	// enough, too, for the stand-in itself to start and write its call down before the
	// limit — and the child ends twenty seconds after that allowance, so a busy Mac
	// cannot blur the two ends (fac-as77.225.2). The stand-in writes the child's pid
	// down, and the finally ends it, so no child outlives the test.
	const mac = makeMac();
	const childPidFile = join(mac.dir, "bd-child.pid");

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
				sleepSeconds: 30,
				childSleepSeconds: 40,
			},
		});
		mac.setEnv({ FACTORY_ASKS_READ_TIMEOUT_SECONDS: "5", FACTORY_ASKS_PROJECT_TIMEOUT_SECONDS: "30", BD_CHILD_PID_FILE: childPidFile });

		const started = Date.now();
		const result = mac.run(["asks", "--json", "--project", calc], undefined, { timeout: 60_000 });
		const elapsed = Date.now() - started;

		assert.ok(elapsed < 20_000, `the command ends close to its one-read limit, not when the child holding bd's output ends (${elapsed}ms)`);
		assert.notEqual(result.status, 0, "a read cut off at the limit is a failure, never read as nothing waiting");
		assert.match(result.stderr, /calc/, "the project whose read was cut off is named on standard error");
		assert.equal(mac.calls().length, 1, "the project's remaining reads are not started after one is cut off");
	} finally {
		if (existsSync(childPidFile)) {
			const childPid = Number(readFileSync(childPidFile, "utf8").trim());

			if (Number.isInteger(childPid) && childPid > 0) {
				try {process.kill(childPid, "SIGTERM");} catch {/*the child has already ended*/}
			}
		}

		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project ends at its whole-command limit even when one read may run longer", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
				sleepSeconds: 30,
			},
		});
		mac.setEnv({ FACTORY_ASKS_READ_TIMEOUT_SECONDS: "30", FACTORY_ASKS_PROJECT_TIMEOUT_SECONDS: "1" });

		const started = Date.now();
		const result = mac.run(["asks", "--json", "--project", calc], undefined, { timeout: 20_000 });

		assert.ok(Date.now() - started < 10_000, "the whole command ends at its own limit");
		assert.notEqual(result.status, 0, "a command cut off at its whole-command limit fails");
		assert.match(result.stderr, /calc/, "the project is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks over every project prints the Asks it did read when one project is cut off, and exits nonzero", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
			},
			[news]: { list: [{ id: "news-1" }], comments: {}, sleepSeconds: 30 },
		});
		mac.setEnv({ FACTORY_ASKS_READ_TIMEOUT_SECONDS: "1" });

		const started = Date.now();
		const result = mac.run(["asks", "--json"], undefined, { timeout: 20_000 });

		assert.ok(Date.now() - started < 15_000, "the Mac-wide list ends at the cut-off project's read limit");
		assert.notEqual(result.status, 0, "a Mac-wide list with a project cut off exits nonzero");
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the other project's Asks are still printed");
		assert.match(result.stderr, /news/, "the cut-off project is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project whose Beads bd cannot read at all exits nonzero naming the project", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({ [calc]: { list: [], comments: {}, warning: "bd: warning: no database yet" } });

		const result = mac.run(["asks", "--json", "--project", calc]);

		assert.notEqual(result.status, 0, "naming one project whose Beads could not be read is a failure");
		assert.match(result.stderr, /calc/, "the project is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project exits nonzero naming the project when bd export fails, and never as a project with no questions (fac-as77.141.4)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
				exportRefused: true,
			},
		});

		const result = mac.run(["asks", "--json", "--project", calc]);

		assert.notEqual(result.status, 0, "naming one project whose export could not be read is a failure, not nothing waiting");
		assert.match(result.stderr, /calc/, "the project is named on standard error");
		assert.match(result.stderr, /could not read its Beads/, "the failed read is named");
		assert.deepEqual(JSON.parse(result.stdout), [], "no Ask is invented for the unread project");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks over every project skips a project whose bd export fails and still lists the rest, exiting 0 (fac-as77.141.4)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
				exportRefused: true,
			},
			[news]: {
				list: [{ id: "news-7" }],
				comments: { "news-7": [{ text: askComment("decision", "news-7", "Is the Spec right?", "2026-11-18 08:15") }] },
				labels: { "news-7": ["waiting-on-human"] },
			},
		});

		const result = mac.run(["asks", "--json"]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["news-7"], "the other project's Asks are still listed");
		assert.match(result.stderr, /calc/, "the skipped project is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project exits nonzero naming the project when an export line is not JSON (fac-as77.141.4)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
				exportBadLine: true,
			},
		});

		const result = mac.run(["asks", "--json", "--project", calc]);

		assert.notEqual(result.status, 0, "an export printing a line that is not JSON is a project that could not be read");
		assert.match(result.stderr, /calc/, "the project is named on standard error");
		assert.deepEqual(JSON.parse(result.stdout), [], "the Asks before the bad line are not read as a partial list");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks still lists an Ask when an unrelated Bead's text carries a raw U+0085 (NEL) in an export line (fac-as77.141.4)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [
					{ id: "fac-1" },
					{ id: "fac-notes", description: "pasted text\u0085with a next-line character" },
				],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"], "fac-notes": [] },
			},
		});

		const result = mac.run(["asks", "--json", "--project", calc]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the Ask is still listed when other Bead text in the export carries a raw U+0085");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("SIGTERM to factory asks during a bd read exits 143 and leaves no bd process running", async () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
				labels: { "fac-1": ["waiting-on-human"] },
				sleepSeconds: 30,
			},
		});
		const pidFile = join(mac.dir, "bd.pid");
		mac.setEnv({ BD_PID_FILE: pidFile });

		const { child, done } = mac.start(["asks", "--json", "--project", calc]);
		const pid = await waitForSleepingBdPid(pidFile);
		child.kill("SIGTERM");
		const result = await done;

		assert.equal(result.status, 143, "factory asks ends with 128 plus SIGTERM's number");
		assert.ok(await waitForPidGone(pid, 2000), "the bd read it had running is gone within two seconds");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("SIGTERM to factory out-of-work during a bd read exits 143 and leaves no bd process running", async () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.beads({
			[calc]: {
				list: [{ id: "fac-1" }],
				comments: {},
				sleepSeconds: 30,
			},
		});
		const pidFile = join(mac.dir, "bd.pid");
		mac.setEnv({ BD_PID_FILE: pidFile });

		const { child, done } = mac.start(["out-of-work", "--project", calc], calc);
		const pid = await waitForSleepingBdPid(pidFile);
		child.kill("SIGTERM");
		const result = await done;

		assert.equal(result.status, 143, "factory out-of-work ends with 128 plus SIGTERM's number");
		assert.ok(await waitForPidGone(pid, 2000), "the bd read it had running is gone within two seconds");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("SIGTERM landing while a read is being spawned still ends that read and exits 143", async () => {
	// The spawn is slowed on purpose (fac-as77.141): the driver wraps subprocess.Popen
	// so starting the read takes a second, and a timer SIGTERMs the driver a third of
	// the way through that second — after the read's stopping check, before the read
	// exists to be registered. The read must still be ended: a stop signal falling
	// inside the spawn leaves no bd queued behind the dead command.
	const dir = scratchDir("factory-spawn-signal-");
	const bin = join(dir, "bin");
	mkdirSync(bin, { recursive: true });
	const pidFile = join(dir, "bd.pid");
	writeFileSync(join(bin, "bd"), `#!/bin/sh\nprintf '%s' "$$" > "$BD_PID_FILE"\nexec sleep 30\n`, { mode: 0o755 });
	const driver = join(dir, "driver.py");
	writeFileSync(
		driver,
		[
			"import os",
			"import signal",
			"import subprocess",
			"import sys",
			"import threading",
			"import time",
			"sys.dont_write_bytecode = True",
			"sys.path.insert(0, os.path.dirname(sys.argv[1]))",
			"from factory_core import reads",
			"reads.stop_reads_when_signalled()",
			"real_popen = subprocess.Popen",
			"",
			"",
			"def slow_popen(*args, **kwargs):",
			"    time.sleep(1)",
			"    process = real_popen(*args, **kwargs)",
			"    # Wait for the spawned bd to write its pid, up to a generous limit, rather than",
			"    # sleeping a fixed half second for it: on a busy Mac the bd could be ended",
			"    # before it has written, and the test would judge a read it never saw.",
			"    pid_file = os.environ.get(\"BD_PID_FILE\", \"\")",
			"    pid_deadline = time.monotonic() + 15",
			"    while pid_file and time.monotonic() < pid_deadline:",
			"        try:",
			"            with open(pid_file) as named:",
			"                if named.read().strip():",
			"                    break",
			"        except OSError:",
			"            pass",
			"        time.sleep(0.02)",
			"    return process",
			"",
			"",
			"subprocess.Popen = slow_popen",
			"threading.Timer(0.4, lambda: os.kill(os.getpid(), signal.SIGTERM)).start()",
			'reads.run_bounded(["bd", "list"])',
			'print("returned normally", flush=True)',
			"",
		].join("\n"),
	);

	try {
		const child = spawn("python3", [driver, factoryCommand], {
			env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, BD_PID_FILE: pidFile },
			stdio: ["ignore", "pipe", "pipe"],
		});

		let stdout = "";
		let stderr = "";

		child.stdout?.on("data", (chunk) => { stdout += String(chunk); });
		child.stderr?.on("data", (chunk) => { stderr += String(chunk); });

		// Twenty-five seconds: the driver's one-second spawn delay and its fifteen-second
		// wait for the pid, plus Python starting and the read being ended, fit inside it
		// on a busy Mac; a driver whose read is never ended is still killed well before
		// the stand-in's thirty-second sleep would end the read by itself.
		const status = await new Promise<number | null>((resolve) => {
			const giveUp = setTimeout(() => { child.kill("SIGKILL"); }, 25_000);

			child.on("close", (code) => { clearTimeout(giveUp); resolve(code); });
			child.on("error", () => { clearTimeout(giveUp); resolve(null); });
		});

		assert.equal(status, 143, `the driver ends with 128 plus SIGTERM's number (stdout: ${stdout} stderr: ${stderr})`);

		// The driver waits for the pid itself before it returns the spawned read to be
		// registered and ended, so the number is written by the time the driver ends;
		// wait for it here too, up to the same generous limit, rather than a short poll.
		const pid = await waitForSleepingBdPid(pidFile);
		assert.ok(await waitForPidGone(pid, 2000), "the bd read spawned into the arriving signal is gone within two seconds");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

/** A paused Human gate as Archon reports it: the approval wait, its question and when it paused. */
const gate = (runId: string, message: string, pausedAt: string): Gate => ({
	kind: "attention",
	form: "approval",
	run: { id: runId },
	message,
	pausedAt,
});

/** One project whose Human gate waits on the Human, on a Mac whose Profile names DEMOS_URL,
 * handing back the project's demo folder: what `factory asks` reads to reach a gate's video.
 * A test that wants a video in the folder writes one there itself. */
const projectWithPausedGate = (mac: Mac): string => {
	const repo = mac.project("calc");
	const demos = join(mac.dir, "demos");
	mkdirSync(demos, { recursive: true });
	mac.projects([repo]);
	mac.projectEnv(repo, [`FACTORY_DEMOS=${demos}`]);
	mac.profile(["DEMOS_URL=https://mac.example-tailnet.ts.net/demos"]);
	mac.beads({ [repo]: { list: [], comments: {} } });
	mac.archon({
		[repo]: {
			items: [gate("f0a1", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
			runs: { f0a1: { user_message: "pm-calc · fac-1" } },
		},
	});

	return demos;
};

/** The one paused Human gate the lookup tests below put in Archon's queue. */
const widgetGate = gate("f0a1", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z");

void test("factory asks --json gives a gate's Where, Now and Judge sentences as its question, word for word (fac-as77.170.1)", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const sentences = "The bottom line of pi, on your Mac. It names the sign-in your next message will use. Is that the right amount of text in that corner?";
		mac.projects([calc]);
		mac.beads({ [calc]: { list: [], comments: {} } });
		mac.archon({
			[calc]: {
				items: [gate("f0a1", sentences, "2026-11-18T18:51:09.649Z")],
				runs: { f0a1: { user_message: "pm-calc · fac-1" } },
			},
		});

		const result = mac.run(["asks", "--json", "--gates", "--project", calc]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(JSON.parse(result.stdout), [
			{
				project: "calc",
				id: "f0a1@2026-11-18T18:51:09.649Z",
				kind: "gate",
				bead: "fac-1",
				run: "f0a1",
				status: "open",
				question: sentences,
				how_to_answer: 'factory answer f0a1 approve, or factory answer f0a1 reject "<your words>"',
				asked: "2026-11-18 18:51",
				asking_pane: "pm-calc",
				repo: calc,
			},
		], "the Archon queue item's sentences stand as the gate's question");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** One project with one open question, on fac-1; a test sets what Archon answers beside it. */
const projectWithOpenAsk = (mac: Mac): string => {
	const repo = mac.project("calc");
	mac.projects([repo]);
	mac.beads({
		[repo]: {
			list: [{ id: "fac-1" }],
			comments: { "fac-1": [{ text: askComment("decision", "fac-1", "Should the total round up?", "2026-11-18 09:05") }] },
			labels: { "fac-1": ["waiting-on-human"] },
		},
	});

	return repo;
};

void test("factory asks --project prints the Ask it did read and exits nonzero when Archon's queue of gates is refused", () => {
	const mac = makeMac();

	try {
		const calc = projectWithOpenAsk(mac);
		mac.archon({
			[calc]: {
				items: [widgetGate],
				runs: { f0a1: { user_message: "pm-calc · fac-1" } },
				queueRefused: true,
			},
		});

		const result = mac.run(["asks", "--json", "--open", "--project", calc]);

		assert.notEqual(result.status, 0, "naming one project whose gates queue could not be read is a failure");
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the Ask that was read is still printed");
		assert.match(result.stderr, /gates/, "the failed gates read is named on standard error");
		assert.match(result.stderr, /attention queue/, "the queue Archon could not read is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks over every project exits 0 when Archon's queue of gates is refused", () => {
	const mac = makeMac();

	try {
		const calc = projectWithOpenAsk(mac);
		mac.archon({
			[calc]: {
				items: [widgetGate],
				runs: { f0a1: { user_message: "pm-calc · fac-1" } },
				queueRefused: true,
			},
		});

		const result = mac.run(["asks", "--json", "--open"]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the Ask that was read is still printed");
		assert.match(result.stderr, /attention queue/, "the queue Archon could not read is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project prints the Ask it did read and exits nonzero when Archon cannot answer for the Run behind a gate", () => {
	const mac = makeMac();

	try {
		const calc = projectWithOpenAsk(mac);
		mac.archon({
			[calc]: { items: [widgetGate] },
		});

		const result = mac.run(["asks", "--json", "--open", "--project", calc]);

		assert.notEqual(result.status, 0, "naming one project whose gate's Run could not be read is a failure");
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the Ask that was read is still printed");
		assert.match(result.stderr, /gate f0a1/, "the gate whose Run could not be read is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project prints the Ask it did read and exits nonzero when Archon cannot answer for the Run behind a gate because its database is locked", () => {
	const mac = makeMac();

	try {
		const calc = projectWithOpenAsk(mac);
		mac.archon({
			[calc]: {
				items: [widgetGate],
				getRefused: { f0a1: "database is locked" },
			},
		});

		const result = mac.run(["asks", "--json", "--open", "--project", calc]);

		assert.notEqual(result.status, 0, "naming one project whose gate's Run could not be read is a failure, whatever Archon's error says");
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the Ask that was read is still printed");
		assert.match(result.stderr, /gate f0a1/, "the gate whose Run could not be read is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks over every project exits 0 when Archon cannot answer for the Run behind a gate", () => {
	const mac = makeMac();

	try {
		const calc = projectWithOpenAsk(mac);
		mac.archon({
			[calc]: { items: [widgetGate] },
		});

		const result = mac.run(["asks", "--json", "--open"]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the Ask that was read is still printed");
		assert.match(result.stderr, /gate f0a1/, "the gate whose Run could not be read is named on standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --project exits 0 for a paused Run whose message names no Bead", () => {
	// Archon answered for the Run, so the read did not fail: its message names no Bead, the
	// gate is skipped with today's line, and failing every lookup while that Run waits
	// would hide every other question behind it.
	const mac = makeMac();

	try {
		const calc = projectWithOpenAsk(mac);
		mac.archon({
			[calc]: {
				items: [widgetGate],
				runs: { f0a1: { user_message: "" } },
			},
		});

		const result = mac.run(["asks", "--json", "--open", "--project", calc]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(askBeads(result.stdout), ["fac-1"], "the Ask that was read is still printed");
		assert.match(result.stderr, /gate f0a1: its Bead could not be read/, "the skipped gate is named on standard error as today");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks --json lists a paused Human gate in every project with its Bead from the Run's message", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		const news = mac.project("news");
		mac.projects([calc, news]);
		mac.beads({ [calc]: { list: [], comments: {} }, [news]: { list: [], comments: {} } });
		mac.archon({
			[calc]: {
				items: [gate("f0a1", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { f0a1: { user_message: "pm-calc · fac-1" } },
			},
			[news]: {
				items: [gate("b2c3", "Taste and fit: does the feed look right?", "2026-11-18T09:05:00.000Z")],
				runs: { b2c3: { user_message: "pm-news · news-7" } },
			},
		});

		const result = mac.run(["asks", "--json"]);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(JSON.parse(result.stdout), [
			{
				project: "calc",
				kind: "gate",
				bead: "fac-1",
				id: "f0a1@2026-11-18T18:51:09.649Z",
				run: "f0a1",
				status: "open",
				question: "Taste and fit: does the total widget look right?",
				how_to_answer: 'factory answer f0a1 approve, or factory answer f0a1 reject "<your words>"',
				asked: "2026-11-18 18:51",
				asking_pane: "pm-calc",
			},
			{
				project: "news",
				kind: "gate",
				bead: "news-7",
				id: "b2c3@2026-11-18T09:05:00.000Z",
				run: "b2c3",
				status: "open",
				question: "Taste and fit: does the feed look right?",
				how_to_answer: 'factory answer b2c3 approve, or factory answer b2c3 reject "<your words>"',
				asked: "2026-11-18 09:05",
				asking_pane: "pm-news",
			},
		]);
		assert.deepEqual(
			mac
				.archonCalls()
				.filter((call) => call.args.slice(0, 3).join(" ") === "workflow attention --json")
				.map((call) => call.cwd),
			[realpathSync(calc), realpathSync(news)],
			"each project's attention queue is read in that project's folder",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks still lists a gate on the pre-0.15 shape, for a Mac mid-upgrade", () => {
	const mac = makeMac();

	try {
		const calc = mac.project("calc");
		mac.projects([calc]);
		mac.beads({ [calc]: { list: [], comments: {} } });
		mac.archon({
			[calc]: {
				items: [
					{
						kind: "attention",
						form: "approval",
						runId: "f0a1",
						message: "Taste and fit: does the total widget look right?",
						pausedAt: "2026-11-18T18:51:09.649Z",
					},
				],
				runs: { f0a1: { user_message: "pm-calc · fac-1" } },
			},
		});

		const result = mac.run(["asks", "--json"]);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(JSON.parse(result.stdout)[0].run, "f0a1");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a gate's Ask in factory asks carries the private link to its video when the Mac names DEMOS_URL and the video is there", () => {
	const mac = makeMac();

	try {
		const demos = projectWithPausedGate(mac);
		writeFileSync(join(demos, "f0a1.mp4"), "the video");

		const result = mac.run(["asks", "--json"]);

		assert.equal(result.status, 0, result.stderr);
		const [ask] = JSON.parse(result.stdout);
		assert.equal(ask.video, "https://mac.example-tailnet.ts.net/demos/f0a1.mp4");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a gate's Ask carries no video link when the video is not in the demo folder", () => {
	const mac = makeMac();

	try {
		projectWithPausedGate(mac);

		const result = mac.run(["asks", "--json"]);

		assert.equal(result.status, 0, result.stderr);
		const [ask] = JSON.parse(result.stdout);
		assert.equal("video" in ask, false, "a link to a missing video would fail the Human's tap");
		assert.equal("slideshow" in ask, false, "a link to a missing slideshow would fail the Human's tap");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks says which gate's demo could not be read, and still lists the gate", () => {
	const mac = makeMac();

	try {
		projectWithPausedGate(mac);
		mac.profile([PROFILE_ENDING_DEMOS_LINK]);

		const result = mac.run(["asks", "--json"]);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(JSON.parse(result.stdout)[0].run, "f0a1");
		assert.match(result.stderr, /slideshow of gate f0a1 could not be read/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a gate's Ask in factory asks carries the private link to its slideshow in its own field when the Mac names DEMOS_URL and the slideshow is there", () => {
	const mac = makeMac();

	try {
		const demos = projectWithPausedGate(mac);
		writeFileSync(join(demos, "f0a1.html"), "<html>the slideshow</html>");

		const result = mac.run(["asks", "--json"]);

		assert.equal(result.status, 0, result.stderr);
		const [ask] = JSON.parse(result.stdout);
		assert.equal(ask.slideshow, "https://mac.example-tailnet.ts.net/demos/f0a1.html");
		assert.equal("video" in ask, false, "a slideshow is not carried as a video");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a gate's Ask carries both links when the demo folder holds a slideshow and a video for its Run", () => {
	const mac = makeMac();

	try {
		const demos = projectWithPausedGate(mac);
		writeFileSync(join(demos, "f0a1.html"), "<html>the slideshow</html>");
		writeFileSync(join(demos, "f0a1.mp4"), "the video");

		const result = mac.run(["asks", "--json"]);

		assert.equal(result.status, 0, result.stderr);
		const [ask] = JSON.parse(result.stdout);
		assert.equal(ask.slideshow, "https://mac.example-tailnet.ts.net/demos/f0a1.html");
		assert.equal(ask.video, "https://mac.example-tailnet.ts.net/demos/f0a1.mp4");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks shows a gate's slideshow link in its text so the Human can tap it", () => {
	const mac = makeMac();

	try {
		const demos = projectWithPausedGate(mac);
		writeFileSync(join(demos, "f0a1.html"), "<html>the slideshow</html>");

		const result = mac.run(["asks"]);

		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /^ {2}Slideshow: https:\/\/mac\.example-tailnet\.ts\.net\/demos\/f0a1\.html$/m);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks shows a gate's video link in its text so the Human can tap it", () => {
	const mac = makeMac();

	try {
		const demos = projectWithPausedGate(mac);
		writeFileSync(join(demos, "f0a1.mp4"), "the video");

		const result = mac.run(["asks"]);

		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /^ {2}Video: https:\/\/mac\.example-tailnet\.ts\.net\/demos\/f0a1\.mp4$/m);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer approves a gate in Archon, comments the answer on its Bead and tells the Project Manager", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {} } });
		mac.archon({
			[repo]: {
				items: [gate("run-a", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { "run-a": { user_message: "pm-calc · fac-1" } },
			},
		});

		const result = mac.run(["answer", "run-a", "approve"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			mac.archonCalls().map((call) => call.args),
			[
				["workflow", "attention", "run-a", "--json"],
				["workflow", "get", "run-a", "--json"],
				["workflow", "approve", "run-a", "--detach"],
			],
			"Archon is asked whether the gate still waits, which Bead it names, and then to approve it",
		);
		const comment = bdWrites(mac).find((call) => call[0] === "comments" && call[1] === "add");
		assert.ok(comment, "the answer is a comment on the Run's Bead");
		assert.deepEqual(comment.slice(0, 3), ["comments", "add", "fac-1"], "the comment goes on the Bead the Run's message names");
		assert.match(comment[3], /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: approved gate Run run-a$/);
		assert.match(
			mac.notice("pm-calc").trim(),
			/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-1 in calc: approved gate Run run-a$/,
			"the Project Manager reads the gate's answer",
		);
		assert.equal(
			bdWrites(mac).filter((call) => call[0] === "label").length,
			0,
			"a gate has no answered label: Archon's queue is its state",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a gate answered from a process whose PATH lacks Homebrew starts Archon with the person's full PATH from their login shell", () => {
	// A screen started by launchd (archon-bar, Heeler) carries only the bare PATH launchd
	// gives, so a gate it answers resumes its Run with none of the person's tools on PATH
	// and the landing dies on `npm: command not found` (fac-mre8.40). The person's full PATH
	// is the one their login shell prints, whose stand-in here names the stub bin first (where
	// the stand-in Archon sits, on no caller PATH), then a Homebrew folder holding no caller
	// entry, then node's folder so the stand-ins running under it are found.
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {} } });
		mac.archon({
			[repo]: {
				items: [gate("run-a", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { "run-a": { user_message: "pm-calc · fac-1" } },
			},
		});
		const stubBin = join(mac.dir, "bin");
		const homebrewBin = join(mac.dir, "homebrew", "bin");
		mkdirSync(homebrewBin, { recursive: true });
		const personPath = `${stubBin}:${homebrewBin}:${dirname(process.execPath)}:/usr/bin:/bin`;
		const loginShell = join(mac.dir, "login-shell");
		// The stand-in is a shell: it carries the person's PATH the way their rc files set it,
		// then runs the -c question factory asks it (its last argument), so the marked
		// FACTORY-PATH line is the path a real login shell takes, not a last-line fallback.
		// It runs that question without login startup, which on a Mac (/etc/profile) would
		// rewrite PATH to the system default and undo the person's.
		writeFileSync(loginShell, `#!/bin/sh\nexport PATH='${personPath}'\nfor last; do :; done\nexec /bin/sh -c "$last"\n`, { mode: 0o755 });
		mac.setEnv({ PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: loginShell });

		const result = mac.run(["answer", "run-a", "approve"], repo);

		assert.equal(result.status, 0, result.stderr);
		const approve = mac.archonCalls().find((call) => call.args[1] === "approve");
		assert.ok(approve, "Archon is asked to approve the gate");
		const startedWith = approve.path.split(":");
		const personFolders = personPath.split(":");
		assert.deepEqual(startedWith.slice(0, personFolders.length), personFolders, "Archon starts with the person's login-shell PATH first, in its own order, so the person's tools win over the bare folders a launchd screen carries");
		assert.ok(startedWith.indexOf("/usr/sbin") > startedWith.indexOf(homebrewBin), "a folder only the caller had follows the login shell's folders, never ahead of them");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a gate answered when the person's rc files print bytes that are not UTF-8 still answers the gate", () => {
	// Interactive rc files can print anything, including bytes no text decoding accepts.
	// Asking the login shell for its PATH must not crash the answer with a decode error
	// before the gate is answered (fac-mre8.40): undecodable bytes are replaced, the
	// marked PATH line is still read, and Archon is asked to approve.
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {} } });
		mac.archon({
			[repo]: {
				items: [gate("run-a", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { "run-a": { user_message: "pm-calc · fac-1" } },
			},
		});
		const stubBin = join(mac.dir, "bin");
		const personPath = `${stubBin}:${dirname(process.execPath)}:/usr/bin:/bin`;
		const loginShell = join(mac.dir, "login-shell");
		writeFileSync(loginShell, `#!/bin/sh\nprintf '\\377\\376\\n'\nexport PATH='${personPath}'\nfor last; do :; done\nexec /bin/sh -c "$last"\n`, { mode: 0o755 });
		mac.setEnv({ PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: loginShell });

		const result = mac.run(["answer", "run-a", "approve"], repo);

		assert.equal(result.status, 0, result.stderr);
		const approve = mac.archonCalls().find((call) => call.args[1] === "approve");
		assert.ok(approve, "Archon is asked to approve the gate, undecodable rc output notwithstanding");
		const startedWith = approve.path.split(":");
		const personFolders = personPath.split(":");
		assert.deepEqual(startedWith.slice(0, personFolders.length), personFolders, "Archon still starts with the person's login-shell PATH, in its own order");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer to a gate leaves its Notice in the pane the Run's message names, not the project's Project Manager", () => {
	// An EM starts the Run, so its pane heads the Run's message and its gate's question reaches
	// it there: the answer's Notice goes back to that pane (fac-as77.1.1).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {} } });
		mac.archon({
			[repo]: {
				items: [gate("run-a", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { "run-a": { user_message: "em-calc-fac-9 · fac-9" } },
			},
		});

		const result = mac.run(["answer", "run-a", "approve"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(mac.notices(), ["em-calc-fac-9.md"], "only the pane that started the Run is told");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a gate approved in the project's own Project Manager pane records the answer and leaves no Notice", () => {
	// The same rule covers a gate: a Project Manager that approves the Run itself has the
	// answer in its conversation already, so a Notice describing it is stale (fac-oa9).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {} } });
		mac.archon({
			[repo]: {
				items: [gate("run-a", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { "run-a": { user_message: "pm-calc · fac-1" } },
			},
		});
		mac.setEnv({ FACTORY_PM_AGENT: "pm-calc" });

		const result = mac.run(["answer", "run-a", "approve"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			mac.archonCalls().map((call) => call.args).filter((args) => args[1] === "approve"),
			[["workflow", "approve", "run-a", "--detach"]],
			"the answer still reaches Archon, whose queue is the gate's state",
		);
		assert.deepEqual(mac.notices(), [], "the Project Manager that approved the gate is not told");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer rejects a gate with the Human's words as Archon's reason, and records them", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {} } });
		mac.archon({
			[repo]: {
				items: [gate("run-a", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
				runs: { "run-a": { user_message: "pm-calc · fac-1" } },
			},
		});

		// A shell that does not quote the reason still sends all of it.
		const result = mac.run(["answer", "run-a", "reject", "The", "title", "is", "too", "big"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			mac.archonCalls().map((call) => call.args).filter((args) => args[1] !== "attention" && args[1] !== "get"),
			[["workflow", "reject", "run-a", "--reason", "The title is too big", "--detach"]],
			"Archon records the Human's own words as the reason the Run goes back",
		);
		const comment = bdWrites(mac).find((call) => call[0] === "comments" && call[1] === "add");
		assert.ok(comment, "the answer is a comment on the Run's Bead");
		assert.match(comment[3], /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: rejected gate Run run-a: The title is too big$/);
		assert.match(
			mac.notice("pm-calc").trim(),
			/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-1 in calc: rejected gate Run run-a: The title is too big$/,
			"the Project Manager reads the rejection and its words",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

for (const { decision, words, said } of [
	{ decision: "approve", words: [], said: "approved gate Run run-a" },
	{ decision: "reject", words: ["The title is too big"], said: "rejected gate Run run-a: The title is too big" },
]) {
	void test(`factory answer tells the Manager of a gate's ${decision} that bd refuses to record, and exits nonzero`, () => {
		// Archon has taken the answer, so a second try would find no gate: this is the one
		// moment anybody can be told (fac-as77.175.3).
		const mac = makeMac();

		try {
			const repo = mac.project("calc");
			mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
			mac.beads({ [repo]: { list: [], comments: {} } });
			mac.archon({
				[repo]: {
					items: [gate("run-a", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
					runs: { "run-a": { user_message: "pm-calc · fac-1" } },
				},
			});
			mac.failOn(["comments"]);

			const result = mac.run(["answer", "run-a", decision, ...words], repo);

			assert.equal(result.status, 3, "a missing record after Archon took the answer ends with 3: given, but not recorded on the Bead (fac-as77.24.16)");
			assert.ok(mac.archonCalls().some((call) => call.args[1] === decision), "Archon took the answer");
			assert.equal(mac.notice("pm-calc").trim().slice("2026-11-18 18:51 [now] ".length), `The Human answered Ask fac-1 in calc: ${said}`);
			assert.match(result.stderr, /fac-1 has no record of the answer/);
			assert.doesNotMatch(result.stdout, /recorded/, "nothing claims a record that is missing");
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

/** A project "calc" whose Bead fac-9.1 sits in the open Epic fac-9, with gate Run run-a started from its Epic Manager's pane. */
function epicGateProject(mac: Mac): string {
	const repo = mac.project("calc");
	mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
	mac.beads({
		[repo]: {
			list: [],
			comments: {},
			show: {
				"fac-9.1": [{ id: "fac-9.1", issue_type: "task", parent: "fac-9" }],
				"fac-9": [{ id: "fac-9", issue_type: "epic", status: "open" }],
			},
		},
	});
	mac.archon({
		[repo]: {
			items: [gate("run-a", "Taste and fit: does the total widget look right?", "2026-11-18T18:51:09.649Z")],
			runs: { "run-a": { user_message: "em-calc-fac-9 \u00b7 fac-9.1" } },
		},
	});

	return repo;
}

void test("factory answer leaves a rejected gate's Notice in its Epic Owner's pane and nothing in its Epic Manager's, when the Owner runs", () => {
	// The Human rejects from a screen or the phone, so factory answer is the first place the
	// rejection is told: with a running Epic Owner it goes there, as the Run's ending Notice
	// from bin/finish does, and the Epic Manager that started the Run hears nothing until its
	// Owner tells it the next step (fac-as77.81.4). The EM started this Run from its own pane.
	const mac = makeMac();

	try {
		const repo = epicGateProject(mac);
		mac.setEnv({
			HERDR_PANES: JSON.stringify([
				{ label: "pm-calc", agent: "pi", pane_id: "w1:p1" },
				{ label: "em-calc-fac-9", agent: "pi", pane_id: "w1:p9" },
				{ label: "eo-calc-fac-9", agent: "pi", pane_id: "w1:p10" },
			]),
		});

		const result = mac.run(["answer", "run-a", "reject", "The", "title", "is", "too", "big"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.match(
			mac.notice("eo-calc-fac-9").trim(),
			/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-9\.1 in calc: rejected gate Run run-a: The title is too big$/,
			"the Epic Owner reads the rejection and its words",
		);
		assert.deepEqual(
			mac.notices().filter((name) => name.endsWith(".md")),
			["eo-calc-fac-9.md"],
			"the Epic Manager's Notice file is untouched",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer leaves an approved gate's Notice in its Epic Manager's pane even when its Epic Owner runs", () => {
	// An approval needs no judgment about rework, so it goes to the Epic Manager that started
	// the Run, as it always has, and the running Owner gets no copy (fac-as77.81.4).
	const mac = makeMac();

	try {
		const repo = epicGateProject(mac);
		mac.setEnv({
			HERDR_PANES: JSON.stringify([
				{ label: "pm-calc", agent: "pi", pane_id: "w1:p1" },
				{ label: "em-calc-fac-9", agent: "pi", pane_id: "w1:p9" },
				{ label: "eo-calc-fac-9", agent: "pi", pane_id: "w1:p10" },
			]),
		});

		const result = mac.run(["answer", "run-a", "approve"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.match(
			mac.notice("em-calc-fac-9").trim(),
			/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-9\.1 in calc: approved gate Run run-a$/,
			"the Epic Manager reads the approval",
		);
		assert.deepEqual(
			mac.notices().filter((name) => name.endsWith(".md")),
			["em-calc-fac-9.md"],
			"the Epic Owner gets no copy of an approved gate's Notice",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer leaves a rejected gate's Notice in its Epic Manager's pane when no Epic Owner runs", () => {
	// An Epic opened before Owners existed has no running Owner, so its rejected gate's Notice
	// keeps the routing it always had: the pane the Run started from, its Epic Manager, which
	// decides the rework as it did before Owners existed (fac-as77.81.4).
	const mac = makeMac();

	try {
		const repo = epicGateProject(mac);
		mac.setEnv({
			HERDR_PANES: JSON.stringify([
				{ label: "pm-calc", agent: "pi", pane_id: "w1:p1" },
				{ label: "em-calc-fac-9", agent: "pi", pane_id: "w1:p9" },
			]),
		});

		const result = mac.run(["answer", "run-a", "reject", "The", "title", "is", "too", "big"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.match(
			mac.notice("em-calc-fac-9").trim(),
			/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-9\.1 in calc: rejected gate Run run-a: The title is too big$/,
			"the Epic Manager reads the rejection and its words",
		);
		assert.deepEqual(
			mac.notices().filter((name) => name.endsWith(".md")),
			["em-calc-fac-9.md"],
			"no Owner runs, so no Owner pane gets the Notice",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer leaves a rejected gate's Notice for its Epic Owner and opens the Owner, when Owner and Epic Manager have both stopped", () => {
	// A rejection goes to the Epic's Owner, who decides the rework, also when that Owner is
	// closed and its Epic is open: it is opened on its conversation, not passed over for the
	// Epic Manager that started the Run.
	const mac = makeMac();

	try {
		const repo = epicGateProject(mac);
		const conversation = join(mac.dir, "the-owners.jsonl");
		writeFileSync(conversation, "{}\n");
		mac.stoppedManager("eo-calc-fac-9", { role: "eo", folder: repo, epic: "fac-9", branch: "fac-9-work", pane: "p10", session: conversation });
		mac.stoppedManager("em-calc-fac-9", { role: "em", folder: repo, epic: "fac-9", branch: "fac-9-work", pane: "p9" });
		const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
		mac.setEnv({
			HERDR_PANES: "[]",
			HERDR_STATUS_FILE: join(noticesDir, "eo-calc-fac-9.status"),
			HERDR_NOTICE_FILE: join(noticesDir, "eo-calc-fac-9.md"),
		});

		const result = mac.run(["answer", "run-a", "reject", "Too big"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.match(
			mac.notice("eo-calc-fac-9").trim(),
			/^\d{4}-\d\d-\d\d \d\d:\d\d \[now\] The Human answered Ask fac-9\.1 in calc: rejected gate Run run-a: Too big$/,
			"the Epic Owner reads the rejection and its words",
		);
		assert.deepEqual(mac.notices().filter((name) => name.endsWith(".md")), ["eo-calc-fac-9.md"], "the Epic Manager is left alone");
		assert.ok(
			mac.herdrCalls().some((call) => call.startsWith("pane run w9-1 FACTORY_EO_EPIC=fac-9 FACTORY_PM_BRANCH=fac-9-work ") && call.includes(`--session ${conversation}`)),
			"the Epic Owner was opened on its conversation",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer refuses a gate Archon no longer lists and runs no approve or reject", () => {
	// A gate is done when Archon no longer lists it, so a late or repeated answer is
	// refused and writes nothing (fac-3mz.3).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {} } });
		mac.archon({ [repo]: { items: [], runs: { "run-a": { user_message: "pm-calc · fac-1" } } } });

		const result = mac.run(["answer", "run-a", "approve"], repo);

		assert.notEqual(result.status, 0, "the answer is refused");
		assert.match(result.stderr, /run-a/, "the refusal names the Run");
		assert.match(result.stderr, /no longer waits/, "the refusal says the gate is gone");
		assert.deepEqual(
			mac.archonCalls().map((call) => call.args).filter((args) => args[1] === "approve" || args[1] === "reject"),
			[],
			"no answer reaches Archon",
		);
		assert.deepEqual(bdWrites(mac), [], "nothing is written to the Bead");
		assert.deepEqual(mac.notices(), [], "the Project Manager is told nothing");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer still answers a Bead whose words begin with approve, because a Bead id names no Run", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });

		const result = mac.run(["answer", "fac-1", "approve", "the", "plan", "as", "written"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			mac.archonCalls().map((call) => call.args),
			[["workflow", "attention", "fac-1", "--json"]],
			"Archon is asked whether the id is a Run, and it is not",
		);
		const comment = bdWrites(mac).find((call) => call[0] === "comments" && call[1] === "add");
		assert.ok(comment, "the answer is recorded on the Bead");
		assert.match(comment[3], /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: approve the plan as written$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask records a gate's question on the Bead without the waiting-on-human label", () => {
	// The gate waits in Archon's queue, so its record on the Bead carries no label that
	// would make factory asks read a second, stale copy of it (fac-3mz.3).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");

		const result = mac.run(["ask", "fac-1", "gate", "Taste and fit: does the total widget look right?"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(
			mac.calls().map((call) => call.slice(0, 2)),
			[["comments", "add"]],
			"the question is recorded as one comment and no label is added",
		);
		const lines = bdWrites(mac)[0][3].split("\n");
		assert.equal(lines[0], "Ask: gate", "the comment names the gate");
		assert.match(lines[1], /^Asked: \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, "the record is dated");
		assert.equal(lines[2], "Question: Taste and fit: does the total widget look right?");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory ask records the Ask and shows it in the pane whatever the Profile holds", () => {
	// The connector hook is gone: factory ask records the Ask with its waiting label and
	// prints that the question is to be shown in full in the pane once and not again where
	// it already stands there, reading no connector list and starting no outside program,
	// even when the Profile still names one
	// (fac-38p.1); the GM's one-line event goes through the Factory's own bin/tell-pm,
	// which writes no Bead and is not among the bd calls below (fac-as77.31.4).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.profile(["OUTER_LAYER=factoryclaw", "CONNECTORS=factoryclaw"]);
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);

		const result = mac.run(["ask", "fac-1", "decision", "Should the total round up?"], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stderr, "", "no connector is told, so nothing is reported as a failure");
		assert.deepEqual(
			bdWrites(mac).map((call) => call.slice(0, 2)),
			[["comments", "add"], ["label", "add"]],
			"the Ask is one comment and one label, and no outside program is started",
		);
		assert.match(result.stdout, /show the question in full in the pane, once: not again where it already stands there\./, "the line says to show the question in full in the pane once and not again where it already stands there");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer records the person's answer to a spec-review Ask and tells the asking pane", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: { "fac-3": [{ text: askComment("spec-review", "fac-3", "Is the Spec right?", "2026-12-14 09:05", "pm-calc") }] },
				labels: { "fac-3": ["waiting-on-human"] },
			},
		});

		const result = mac.run(["answer", "fac-3", "Approved."], repo);
		assert.equal(result.status, 0, result.stderr);

		const comments = bdWrites(mac)
			.filter((call) => call[0] === "comments")
			.map((call) => call[3]);

		assert.equal(comments.length, 1, "one comment is written");
		assert.match(comments[0], /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: Approved\.$/, "the comment gives the answer as the person's");
		assert.match(mac.notice("pm-calc").trim(), /The Human answered Ask fac-3 in calc: Approved\.$/, "the Notice says the Human answered");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("the GM form of factory answer is refused as an unknown form and records nothing", () => {
	// The GM records the person's own answers like any Manager; it answers none in the
	// person's place. Its old form, with or without a reason after it, is refused before
	// any write, so neither the Bead nor the asking pane hears of it.
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({
			[repo]: {
				list: [],
				comments: { "fac-3": [{ text: askComment("spec-review", "fac-3", "Is the Spec right?", "2026-12-14 09:05", "pm-calc") }] },
				labels: { "fac-3": ["waiting-on-human"] },
			},
		});

		for (const args of [["answer", "--gm", "fac-3", "Approved."], ["answer", "--gm", "--reason", "the fresh helper passed", "fac-3", "Approved."]]) {
			const result = mac.run(args, repo);
			assert.notEqual(result.status, 0, "the GM form is refused");
			assert.match(result.stderr, /--gm/, "the refusal names the unknown form");
		}

		assert.deepEqual(bdWrites(mac), [], "nothing is written to the Bead");
		assert.deepEqual(mac.notices(), [], "the asking pane is told nothing");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory asks lists a person's answered spec-review Ask as answered", () => {
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projects([repo]);
		mac.beads({
			[repo]: {
				list: [{ id: "fac-3" }],
				comments: {
					"fac-3": [
						{ text: askComment("spec-review", "fac-3", "Is the Spec right?", "2026-12-14 09:05") },
						{ text: "The Human's answer, 2026-12-14 10:05: Approved." },
					],
				},
				labels: { "fac-3": ["answered"] },
			},
		});

		const json = mac.run(["asks", "--json"]);
		assert.equal(json.status, 0, json.stderr);
		const listed: Array<{ bead: string; status: string }> = JSON.parse(json.stdout);
		assert.deepEqual(listed.map(({ bead, status }) => ({ bead, status })), [{ bead: "fac-3", status: "answered" }]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer inside a Run never starts a Manager in the person's default herdr server, records the answer, leaves its line in the Notice file, and refuses in a sentence naming factory answer", () => {
	// The answer's line goes through bin/tell-pm, whose why_it_waits refuses to open a Manager
	// from inside a Run: a new pane takes its environment from the herdr server, so the Run's
	// WORKFLOW_ID never reaches the start inside the pane (fac-as77.90.1, fac-as77.179.6). The
	// line is written first and stays in the Notice file; factory answer then prints the guard's
	// sentence naming the command typed (factory answer), then that the answer waits for its
	// Manager, and exits nonzero, unlike an answer whose Manager merely could not be started,
	// which ends well. A Manager already running inside a Run is still reached: tell-pm leaves
	// the line and opens nothing.
	for (const runEnv of [{ WORKFLOW_ID: "wf-1" }, { ARTIFACTS_DIR: "/tmp/run-artifacts" }]) {
		const mac = makeMac();

		try {
			const repo = askWithNoManager(mac);
			const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
			mac.setEnv({
				...runEnv,
				HERDR_STATUS_FILE: join(noticesDir, "pm-calc.status"),
				HERDR_NOTICE_FILE: join(noticesDir, "pm-calc.md"),
			});

			const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

			assert.equal(result.status, 3, `factory answer ends with 3 for ${JSON.stringify(runEnv)}: recorded, but its Manager was not opened inside a Run`);
			assert.match(result.stderr, /^factory answer: refused inside a Run/, `the first line names the command typed and the reason for ${JSON.stringify(runEnv)}`);
			assert.match(result.stderr, /use a named server/, `the refusal says a named server works for ${JSON.stringify(runEnv)}`);
			assert.match(result.stdout, /recorded the Human's answer on fac-1/, `the recorded answer is still said for ${JSON.stringify(runEnv)}`);
			assert.ok(
				mac.calls().some((call) => call[0] === "comments" && call[1] === "add" && call[2] === "fac-1"),
				`the answer is still recorded on the Bead for ${JSON.stringify(runEnv)}`,
			);
			assert.equal(mac.herdrCalls().some((call) => call.startsWith("workspace create")), false, `no space opens in the default herdr server for ${JSON.stringify(runEnv)}`);
			assert.match(mac.notice("pm-calc"), keptAnswer, `the line is in the Notice file for the Manager's next session for ${JSON.stringify(runEnv)}`);
			assert.match(result.stderr, /the answer waits for pm-calc/, `the command says the answer waits for ${JSON.stringify(runEnv)}`);
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	}
});

void test("factory answer inside a Run works as before against a named herdr session", () => {
	// HERDR_SOCKET_PATH naming a named session's socket is not the person's default server,
	// so the same Run environment starts the Manager and leaves the Notice as before
	// (fac-as77.90.1).
	const mac = makeMac();

	try {
		const repo = mac.project("calc");
		mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
		mac.beads({ [repo]: { list: [], comments: {}, labels: { "fac-1": ["waiting-on-human"] } } });
		const noticesDir = join(mac.dir, "home", ".local", "share", "factory", "notices");
		mac.setEnv({
			WORKFLOW_ID: "wf-1",
			HERDR_SOCKET_PATH: join(mac.dir, ".config", "herdr", "sessions", "scratch-check", "herdr.sock"),
			HERDR_PANES: "[]",
			HERDR_STATUS_FILE: join(noticesDir, "pm-calc.status"),
			HERDR_NOTICE_FILE: join(noticesDir, "pm-calc.md"),
		});

		const result = mac.run(["answer", "fac-1", "Yes, round up."], repo);

		assert.equal(result.status, 0, result.stderr);
		assert.ok(mac.herdrCalls().includes(`workspace create --cwd ${realpathSync(repo)} --label calc --no-focus`), "the named session opens the Manager's space as before");
		assert.match(result.stdout, /started pm-calc/, "the command prints which Manager it started");
		assert.deepEqual(mac.notices().filter((name) => name.endsWith(".md")), ["pm-calc.md"], "the Notice is left in the file");
		assert.match(mac.notice("pm-calc").trim(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \[now\] The Human answered Ask fac-1 in calc: Yes, round up\.$/);
		assert.ok(mac.herdrCalls().includes("notice lines when ready: 1"), "the line was written before the named session was asked to open the space");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** The id `factory asks --json` gives the one Ask waiting on this Mac, as a screen reads it before an answer. */
const waitingId = (mac: Mac): string => {
	const listed = mac.run(["asks", "--json"]);
	assert.equal(listed.status, 0, listed.stderr);
	const asks = promised<Array<{ id: string }>>(listed.stdout);
	assert.equal(asks.length, 1, "one Ask waits");
	assert.ok(asks[0].id, "it has an id");

	return asks[0].id;
};

/** An answer refused because another question stands where its own stood: nothing written, nobody told, and why. */
const assertQuestionGone = (mac: Mac, result: { status: number | null; stderr: string }): void => {
	assert.notEqual(result.status, 0, "the answer is refused");
	assert.match(result.stderr, /the question has changed or is no longer open/);
	assert.deepEqual(bdWrites(mac), [], "nothing is written on the Bead");
	assert.deepEqual(mac.archonCalls().filter((call) => ["approve", "reject"].includes(call.args[1])), [], "Archon is told nothing");
	assert.deepEqual(mac.notices(), [], "no Manager is told");
};

/** Puts these comments on the one Bead fac-1 of a project "calc", which waits on the Human. */
const waitingBead = (mac: Mac, comments: Array<string>): string => {
	const repo = mac.project("calc");
	mac.projects([repo]);
	mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
	mac.beads({ [repo]: { list: [{ id: "fac-1" }], comments: { "fac-1": comments.map((text) => ({ text })) }, labels: { "fac-1": ["waiting-on-human"] } } });

	return repo;
};

/** Pauses Run run-a of a project "calc" at its Human gate at this moment. */
const waitingGate = (mac: Mac, pausedAt: string): string => {
	const repo = mac.project("calc");
	mac.projects([repo]);
	mac.projectEnv(repo, ["FACTORY_PM_AGENT=pm-calc"]);
	mac.beads({ [repo]: { list: [], comments: {} } });
	mac.archon({ [repo]: { items: [gate("run-a", "Does the total widget look right?", pausedAt)], runs: { "run-a": { user_message: "pm-calc \u00b7 fac-1" } } } });

	return repo;
};

const shipAsk = askComment("decision", "fac-1", "When do we ship?", "2026-12-26 09:05");

void test("a second gate on the same Run has another id than the first", () => {
	const mac = makeMac();

	try {
		waitingGate(mac, "2026-12-26T09:05:00.000Z");
		const first = waitingId(mac);
		waitingGate(mac, "2026-12-26T09:05:30.000Z");
		assert.notEqual(waitingId(mac), first);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer --ask records the words while that question waits", () => {
	const mac = makeMac();

	try {
		const repo = waitingBead(mac, [shipAsk, "A note put on the Bead since."]);
		const result = mac.run(["answer", "--ask", waitingId(mac), "fac-1", "Ship it tonight."], repo);
		assert.equal(result.status, 0, result.stderr);
		const comment = bdWrites(mac).find((call) => call[0] === "comments");
		assert.match(comment?.[3] ?? "", /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: Ship it tonight\.$/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer --ask refuses words for an earlier question on the same Bead, asked in the same minute with the same words", () => {
	const mac = makeMac();

	try {
		waitingBead(mac, [shipAsk]);
		const earlier = waitingId(mac);
		const repo = waitingBead(mac, [shipAsk, "The Human's answer, 2026-12-26 09:05: Tomorrow.", shipAsk]);
		assertQuestionGone(mac, mac.run(["answer", "--ask", earlier, "fac-1", "Ship it tonight."], repo));
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer --ask refuses words for a question answered since", () => {
	const mac = makeMac();

	try {
		const repo = waitingBead(mac, [shipAsk]);
		const answered = waitingId(mac);
		mac.beads({ [repo]: { list: [{ id: "fac-1" }], comments: { "fac-1": [{ text: shipAsk }] }, labels: { "fac-1": ["answered"] } } });
		assertQuestionGone(mac, mac.run(["answer", "--ask", answered, "fac-1", "Ship it tonight."], repo));
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer --ask says a question could not be read, rather than that it changed, when bd refuses its comments", () => {
	const mac = makeMac();

	try {
		const repo = waitingBead(mac, [shipAsk]);
		const id = waitingId(mac);
		mac.failOn(["comments"]);
		const result = mac.run(["answer", "--ask", id, "fac-1", "Ship it tonight."], repo);
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /could not read the question on fac-1/);
		assert.deepEqual(bdWrites(mac), []);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer --ask --answers records a round's answers while it waits, and refuses them for an earlier round with the same numbers", () => {
	const mac = makeMac();
	const input = JSON.stringify([{ number: 4, yes: true }]);

	try {
		waitingBead(mac, [roundAskComment("fac-1")]);
		const earlier = waitingId(mac);
		const repo = waitingBead(mac, [roundAskComment("fac-1"), roundAskComment("fac-1")]);
		assertQuestionGone(mac, mac.run(["answer", "--ask", earlier, "fac-1", "--answers"], repo, { input }));
		const result = mac.run(["answer", "--ask", waitingId(mac), "fac-1", "--answers"], repo, { input });
		assert.equal(result.status, 0, result.stderr);
		assert.match(bdWrites(mac)[0][3], /Q4: yes\./);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory answer --ask approves or rejects the gate that waits, and neither for an earlier gate on the same Run", () => {
	for (const [decision, ...words] of [["approve"], ["reject", "Make it blue"]]) {
		const mac = makeMac();

		try {
			waitingGate(mac, "2026-12-26T09:05:00.000Z");
			const earlier = waitingId(mac);
			const repo = waitingGate(mac, "2026-12-26T09:05:30.000Z");
			assertQuestionGone(mac, mac.run(["answer", "--ask", earlier, "run-a", decision, ...words], repo));
			const result = mac.run(["answer", "--ask", waitingId(mac), "run-a", decision, ...words], repo);
			assert.equal(result.status, 0, result.stderr);
			assert.equal(mac.archonCalls().filter((call) => call.args[1] === decision).length, 1, decision);
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	}
});

void test("factory answer --ask refuses a gate that no longer waits", () => {
	const mac = makeMac();

	try {
		const repo = waitingGate(mac, "2026-12-26T09:05:00.000Z");
		const answered = waitingId(mac);
		mac.archon({ [repo]: { items: [], runs: { "run-a": { user_message: "pm-calc \u00b7 fac-1" } } } });
		assertQuestionGone(mac, mac.run(["answer", "--ask", answered, "run-a", "approve"], repo));
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** A home with a project "calc" whose Beads calc-1 and calc-2 its running Epic Manager asks about. */
const calcHome = () => {
	const mac = factoryHome();
	const folder = mac.project("calc", { beads: [{ id: "calc-1" }, { id: "calc-2" }] });
	mac.manager("em-calc-calc-1", { role: "em", epic: "calc-1", folder, state: "idle" });

	return { mac, folder };
};

/** Runs factory as the pane that asks, handing it standard input where a round is asked. */
const asEpicManager = (mac: Home, folder: string, args: Array<string>, input?: string): Answer =>
	mac.run("factory", args, { cwd: folder, env: { FACTORY_PM_AGENT: "em-calc-calc-1" }, input });

const mustAsk = (mac: Home, folder: string, ...args: Array<string>): void => {
	const asked = asEpicManager(mac, folder, ["ask", ...args]);
	assert.equal(asked.status, 0, asked.stderr);
};

/** The questions `factory asks` lists as waiting. */
const waitingQuestions = (mac: Home): Array<{ bead: string; kind: string; question: string; change?: string }> => {
	const listed = mac.run("factory", ["asks", "--json", "--open"]);
	assert.equal(listed.status, 0, listed.stderr);

	return promised(listed.stdout);
};

const commentsOf = (mac: Home, id: string): Array<string> =>
	(mac.beads("calc").find((bead) => bead.id === id)?.comments ?? []).map((comment) => comment.text);

const answersOn = (mac: Home, id: string): Array<string> => commentsOf(mac, id).filter((text) => text.startsWith("The Human's answer"));

const noticeLines = (mac: Home, label: string): Array<string> => {
	const file = join(mac.factory, "notices", `${label}.md`);

	return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
};

/** Has every call this verb names take this many seconds, so two commands started together overlap. */
const slowBd = (folder: string, calls: Record<string, number>): void => { writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify(calls)); };

/** Starts a factory command without waiting for it. */
const startFactory = (mac: Home, folder: string, args: Array<string>, env: NodeJS.ProcessEnv = {}) => {
	const child = spawn(factoryCommand, args, { cwd: folder, env: { ...mac.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
	child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });

	return { child, done: new Promise<Answer>((resolve) => { child.on("close", (status) => { resolve({ status, stdout, stderr }); }); }) };
};

/** Looks until something is so, and fails naming what never came. */
const eventually = async (what: string, isSo: () => boolean): Promise<void> => {
	for (let looks = 0; looks < 200; looks += 1) {
		if (isSo()) {return;}

		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.fail(`never came: ${what}`);
};

/** Of two answers given together one was taken and the other refused; hands back the refusal. */
const theRefused = (answers: Array<Answer>): Answer => {
	const refused = answers.filter((each) => each.status !== 0);
	assert.equal(refused.length, 1, answers.map((each) => `${each.status}: ${each.stdout}${each.stderr}`).join("\n"));

	return refused[0];
};

void test("factory ask on a Bead where a question waits writes nothing, names that question and its asker, and says how to replace it", () => {
	const { mac, folder } = calcHome();
	mustAsk(mac, folder, "calc-1", "spec-review", "Is the Spec for the total right?");
	const before = mac.beads("calc");
	const second = mac.run("factory", ["ask", "calc-1", "decision", "Should the total round up?"], { cwd: folder, env: { FACTORY_PM_AGENT: "pm-calc" } });
	assert.notEqual(second.status, 0);

	for (const named of ["spec-review", "Is the Spec for the total right?", "em-calc-calc-1", "--replace"]) {
		assert.ok(second.stderr.includes(named), `the refusal names ${named}: ${second.stderr}`);
	}

	assert.deepEqual(mac.beads("calc"), before);
	assert.deepEqual(waitingQuestions(mac).map((each) => each.question), ["Is the Spec for the total right?"]);
});

void test("factory ask writes nothing when it cannot read whether a question waits, or which", () => {
	for (const verb of ["label", "comments"]) {
		const mac = makeMac();

		try {
			const repo = waitingBead(mac, [shipAsk]);
			mac.failOn([verb]);
			const result = mac.run(["ask", "fac-1", "decision", "Should the total round up?"], repo);
			assert.notEqual(result.status, 0);
			assert.match(result.stderr, /could not read .* fac-1, so nothing was recorded/);
			assert.deepEqual(bdWrites(mac), []);
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	}
});

void test("factory ask --replace puts the new question in place of the waiting one, a round and a landing with its change too", () => {
	const { mac, folder } = calcHome();
	mustAsk(mac, folder, "calc-1", "decision", "Should the total round up?");
	mustAsk(mac, folder, "calc-1", "decision", "--replace", "Should the total round down?");
	assert.deepEqual(waitingQuestions(mac).map((each) => each.question), ["Should the total round down?"]);

	const round = asEpicManager(mac, folder, ["ask", "calc-1", "grilling", "--round", "--replace"], JSON.stringify(roundParts));
	assert.equal(round.status, 0, round.stderr);
	const [asked, ...others] = waitingQuestions(mac);
	assert.deepEqual([asked.kind, others.length], ["grilling", 0]);
	assert.match(asked.question, /When does it arrive\?/);

	for (const flags of [["--replace", "--change", "first-branch"], ["--change", "second-branch", "--replace"]]) {
		mustAsk(mac, folder, "calc-1", "landing", ...flags, "Land it?");
		assert.deepEqual(waitingQuestions(mac).map((each) => [each.kind, each.question, each.change]), [["landing", "Land it?", flags.find((flag) => flag.endsWith("branch"))]]);
	}
});

void test("a gate's record is written on a Bead where a question waits, and that question is still the one listed and answered", () => {
	const { mac, folder } = calcHome();
	mustAsk(mac, folder, "calc-1", "decision", "Should the total round up?");
	mustAsk(mac, folder, "calc-1", "gate", "Does the total look right?");
	assert.match(commentsOf(mac, "calc-1").at(-1) ?? "", /^Ask: gate\n[^]*Does the total look right\?$/);
	assert.deepEqual(waitingQuestions(mac).map((each) => each.question), ["Should the total round up?"]);

	const answered = mac.run("factory", ["answer", "calc-1", "Round it up."], { cwd: folder });
	assert.equal(answered.status, 0, answered.stderr);
	assert.equal(answersOn(mac, "calc-1").length, 1);
	assert.match(noticeLines(mac, "em-calc-calc-1").join("\n"), /Round it up\./, "the pane that asked the question is told");
	assert.deepEqual(waitingQuestions(mac), []);
});

void test("of a yes and a no given together to one question, one is recorded and told, and the other writes nothing", async () => {
	const { mac, folder } = calcHome();
	mustAsk(mac, folder, "calc-1", "decision", "Should the total round up?");
	slowBd(folder, { "comments calc-1": 1 });
	const answers = await Promise.all(["--yes", "--no"].map((mark) => startFactory(mac, folder, ["answer", mark, "calc-1"]).done));
	assert.match(theRefused(answers).stderr, /calc-1 carries no open Ask, so nothing was recorded/);
	assert.equal(answersOn(mac, "calc-1").length, 1);
	assert.equal(noticeLines(mac, "em-calc-calc-1").length, 1);
});

/** The reading comments on a Bead, as `factory answer --yes` writes one on an answer already recorded. */
const readingsOn = (mac: Home, id: string): Array<string> => commentsOf(mac, id).filter((text) => /^Read \d{4}-/.test(text));

/** Puts a decision Ask on calc-1 and takes the person's answer to it in his own words, with no mark. */
const answeredInWords = (mac: Home, folder: string, words: string): void => {
	mustAsk(mac, folder, "calc-1", "decision", "Should the total round up?");
	const answered = asEpicManager(mac, folder, ["answer", "calc-1", ...words.split(" ")]);
	assert.equal(answered.status, 0, answered.stderr);
};

/** Reads calc-1's recorded answer as the mark named, from the pane named where one is. */
const readAnswer = (mac: Home, folder: string, mark: "yes" | "no", pane?: string, words?: string) =>
	mac.run("factory", ["answer", `--${mark}`, "calc-1", ...(words ? words.split(" ") : [])], { cwd: folder, env: { FACTORY_PM_AGENT: pane } });

void test("factory answer --yes reads an answer already recorded in the person's words, and refuses other words showing his", () => {
	const { mac, folder } = calcHome();
	answeredInWords(mac, folder, "Yes, round it up.");
	const before = commentsOf(mac, "calc-1");

	const different = readAnswer(mac, folder, "yes", "pm-calc", "Round it down.");

	assert.notEqual(different.status, 0, "other words are refused");
	assert.match(different.stderr, /Yes, round it up\./, "the refusal shows the recorded words");
	assert.deepEqual(commentsOf(mac, "calc-1"), before, "nothing was written for other words");

	const reading = readAnswer(mac, folder, "yes", "pm-calc", "Yes, round it up.");

	assert.equal(reading.status, 0, reading.stderr);
	assert.equal(answersOn(mac, "calc-1").length, 1, "no second answer was written");
	assert.match(answersOn(mac, "calc-1")[0], /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: Yes, round it up\.$/, "his words stand as typed, with no mark beside them");
	assert.equal(readingsOn(mac, "calc-1").length, 1, "one reading was written");
	assert.match(readingsOn(mac, "calc-1")[0], /^Read \d{4}-\d{2}-\d{2} \d{2}:\d{2}'s answer as yes, \d{4}-\d{2}-\d{2} \d{2}:\d{2}, by pm-calc$/, "the dated reading says it means yes and names the pane that read it");
	assert.equal(commentsOf(mac, "calc-1").filter((text) => text.startsWith("Ask: ")).length, 1, "no second question was written");
});

void test("a reading by a caller naming no pane names no pane", () => {
	const { mac, folder } = calcHome();
	answeredInWords(mac, folder, "Yes, round it up.");

	const reading = mac.run("factory", ["answer", "--no", "calc-1"], { cwd: folder });

	assert.equal(reading.status, 0, reading.stderr);
	assert.match(readingsOn(mac, "calc-1")[0], /^Read \d{4}-\d{2}-\d{2} \d{2}:\d{2}'s answer as no, \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, "the dated reading says it means no and names no pane");
});

void test("factory answer --yes writes nothing on an answer already carrying a mark", () => {
	const { mac, folder } = calcHome();
	mustAsk(mac, folder, "calc-1", "decision", "Should the total round up?");
	const answered = asEpicManager(mac, folder, ["answer", "--yes", "calc-1", "Yes, round it up."]);
	assert.equal(answered.status, 0, answered.stderr);
	const before = mac.beads("calc");

	const refused = readAnswer(mac, folder, "no", "pm-calc");

	assert.notEqual(refused.status, 0, "a marked answer is refused");
	assert.match(refused.stderr, /already marked yes/, "the refusal says the answer already carries its mark");
	assert.deepEqual(mac.beads("calc"), before, "nothing was written");
});

void test("factory answer --yes writes nothing on an answer already carrying a reading", () => {
	const { mac, folder } = calcHome();
	answeredInWords(mac, folder, "Yes, round it up.");
	assert.equal(readAnswer(mac, folder, "yes", "pm-calc").status, 0);
	const before = mac.beads("calc");

	const refused = readAnswer(mac, folder, "no", "pm-calc");

	assert.notEqual(refused.status, 0, "a read answer is refused");
	assert.match(refused.stderr, /already read as yes/, "the refusal says the answer already carries its reading");
	assert.deepEqual(mac.beads("calc"), before, "nothing was written");
});

void test("factory answer --yes writes nothing on an answer already marked acted on", () => {
	const { mac, folder } = calcHome();
	answeredInWords(mac, folder, "Yes, round it up.");
	const acted = asEpicManager(mac, folder, ["acted", "calc-1"]);
	assert.equal(acted.status, 0, acted.stderr);
	const before = mac.beads("calc");

	const refused = readAnswer(mac, folder, "yes", "pm-calc");

	assert.notEqual(refused.status, 0, "an acted-on answer is refused");
	assert.match(refused.stderr, /already been marked acted on/, "the refusal says the answer was acted on");
	assert.deepEqual(mac.beads("calc"), before, "nothing was written");
});

void test("factory answer --yes writes nothing on an answer to a grilling round", () => {
	const { mac, folder } = calcHome();
	const asked = asEpicManager(mac, folder, ["ask", "calc-1", "grilling", "--round"], JSON.stringify(roundParts));
	assert.equal(asked.status, 0, asked.stderr);
	const answered = mac.run("factory", ["answer", "calc-1", "--answers"], { cwd: folder, env: { FACTORY_PM_AGENT: "em-calc-calc-1" }, input: JSON.stringify([{ number: 4, yes: true }]) });
	assert.equal(answered.status, 0, answered.stderr);
	const before = mac.beads("calc");

	const refused = readAnswer(mac, folder, "yes", "pm-calc");

	assert.notEqual(refused.status, 0, "a round's answer is refused");
	assert.match(refused.stderr, /grilling/, "the refusal says the round is not read this way");
	assert.deepEqual(mac.beads("calc"), before, "nothing was written");
});

void test("factory answer --ask --yes never writes a reading on an answer already recorded", () => {
	const { mac, folder } = calcHome();
	mustAsk(mac, folder, "calc-1", "decision", "Should the total round up?");
	const listed = mac.run("factory", ["asks", "--json", "--open"], { cwd: folder });
	assert.equal(listed.status, 0, listed.stderr);
	const askId = promised<Array<{ id: string }>>(listed.stdout)[0].id;
	const answered = asEpicManager(mac, folder, ["answer", "calc-1", "Yes,", "round", "it", "up."]);
	assert.equal(answered.status, 0, answered.stderr);
	const before = mac.beads("calc");

	const refused = mac.run("factory", ["answer", "--ask", askId, "--yes", "calc-1"], { cwd: folder, env: { FACTORY_PM_AGENT: "pm-calc" } });

	assert.notEqual(refused.status, 0, "naming the question by its id is refused as today");
	assert.match(refused.stderr, /the question has changed or is no longer open/, "the refusal is today's");
	assert.deepEqual(mac.beads("calc"), before, "nothing was written");
});

void test("a reading leaves no Notice and adds no news, and one acted then marks the one answer acted on", () => {
	const { mac, folder } = calcHome();
	answeredInWords(mac, folder, "Yes, round it up.");
	const noticesBefore = noticeLines(mac, "em-calc-calc-1").length;
	const newsBefore = readFileSync(join(mac.factory, "news.jsonl"), "utf8");

	const reading = readAnswer(mac, folder, "yes", "pm-calc");

	assert.equal(reading.status, 0, reading.stderr);
	assert.equal(noticeLines(mac, "em-calc-calc-1").length, noticesBefore, "the reading left no Notice");
	assert.equal(readFileSync(join(mac.factory, "news.jsonl"), "utf8"), newsBefore, "the reading added no news");

	const acted = asEpicManager(mac, folder, ["acted", "calc-1"]);

	assert.equal(acted.status, 0, acted.stderr);
	assert.equal(commentsOf(mac, "calc-1").filter((text) => text.startsWith("Acted on ")).length, 1, "one acted-on comment names the one answer");
});

void test("of an approval and a rejection given together to one gate, one is recorded and told, and the other writes nothing", async () => {
	const { mac, folder } = calcHome();
	mac.runs([{ id: "run-a", status: "paused", user_message: "em-calc-calc-1 \u00b7 calc-1", working_path: folder, question: "Does the total look right?", started_at: "2026-12-26T09:05:00Z" }]);
	mac.stand("archon-slow", "1");
	const answers = await Promise.all([["approve"], ["reject", "Make it blue"]].map((words) => startFactory(mac, folder, ["answer", "run-a", ...words]).done));
	assert.match(theRefused(answers).stderr, /gate run-a no longer waits/);
	assert.equal(answersOn(mac, "calc-1").length, 1);
	assert.equal(noticeLines(mac, "em-calc-calc-1").length, 1);
	assert.equal(mac.log("archon").split("\n").filter((line) => /"(approve|reject)"/.test(line)).length, 1, "Archon is told once");
});

void test("of two questions put on one Bead together, one waits and the other is refused", async () => {
	const { mac, folder } = calcHome();
	slowBd(folder, { "comments add": 1 });
	const asked = await Promise.all(["Up?", "Down?"].map((question) => startFactory(mac, folder, ["ask", "calc-1", "decision", question]).done));
	assert.match(theRefused(asked).stderr, /--replace/);
	assert.equal(commentsOf(mac, "calc-1").length, 1);
});

void test("an answer killed part way keeps no later answer waiting", async () => {
	const { mac, folder } = calcHome();
	mustAsk(mac, folder, "calc-1", "decision", "Should the total round up?");
	// The read of the question is slow, so the command dies while it holds the Bead and before it writes.
	slowBd(folder, { "comments calc-1": 30 });
	const killed = startFactory(mac, folder, ["answer", "--yes", "calc-1"]);
	await eventually("the read of the question", () => spawnSync("pgrep", ["-P", String(killed.child.pid), "-f", "comments calc-1"]).status === 0);
	killed.child.kill("SIGKILL");
	slowBd(folder, {});
	const answered = spawnSync(factoryCommand, ["answer", "--no", "calc-1"], { cwd: folder, env: mac.env, encoding: "utf8", timeout: 15_000 });
	assert.equal(answered.status, 0, answered.stderr);
	assert.match(answersOn(mac, "calc-1").join("\n"), /\(no\)/);
});

void test("a new question can be put on the Bead while the answer to the last one still brings its Manager back", async () => {
	const { mac, folder } = calcHome();
	// The Epic Manager's pane stands in space w1, where the Project Manager opens beside it.
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "pane-em-calc-calc-1", workspace_id: "w1", tab_id: "t1" }] } }));
	// No Project Manager runs, and the stand-in herdr starts none, so the answer waits its whole time for one.
	const asked = mac.run("factory", ["ask", "calc-2", "decision", "Should the total round up?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	const answering = startFactory(mac, folder, ["answer", "--yes", "calc-2"], { FACTORY_TELL_PM_START_SECONDS: "8" });
	let ended = false;
	void answering.done.then(() => { ended = true; });
	await eventually("a pane opened for the Manager", () => mac.log("herdr").includes("pane run"));
	const next = await startFactory(mac, folder, ["ask", "calc-2", "decision", "And the tax?"]).done;
	assert.equal(next.status, 0, next.stderr);
	assert.equal(ended, false, "the answer still waits for the Manager");
	assert.equal((await answering.done).status, 0);
});

void test("factory answer records nothing and says so when bd gives the Bead's labels but not its question", () => {
	const answers: Array<{ args: Array<string>; input?: string }> = [
		{ args: ["answer", "fac-1", "Ship it tonight."] },
		{ args: ["answer", "fac-1", "--answers"], input: JSON.stringify([{ number: 4, yes: true }]) },
	];

	for (const { args, input } of answers) {
		const mac = makeMac();

		try {
			const repo = waitingBead(mac, [roundAskComment("fac-1", "em-calc-fac-9")]);
			mac.failOn(["comments"]);
			const result = mac.run(args, repo, { input });
			assert.notEqual(result.status, 0);
			assert.match(result.stderr, /could not read the question on fac-1, so nothing was recorded/);
			assert.deepEqual(bdWrites(mac), []);
			assert.deepEqual(mac.notices(), []);
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	}
});
