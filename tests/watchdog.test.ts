/**
 * The watchdog (fac-as77.104.1) in its first slice: one pass of bin/watchdog finds a Manager
 * pane whose pi has exited while its Epic or project still has open work, restarts that
 * Manager in the same pane on its own conversation, and tells it by Notice to carry on from
 * its last instructions. Focused panes, panes with typed text, panes restarted within
 * ten minutes, panes whose foreground process is not a shell at its prompt (or cannot be
 * read), and panes whose label a running Manager already carries in another pane are left
 * alone, each restartable in every other respect so only its own rule stops it. Later slices
 * (fac-as77.104.2) add the notice-age rule (a Notice younger than two minutes, delivered or
 * pending, gets no nudge), the nudge's own rules (no focused pane, and a second status read
 * that finds the Manager working leaves it alone, each logged), and the failing-turns restart's
 * open-work condition (neither open work nor a Notice that has waited: left alone,
 * logged; a failing Manager is never nudged). The fac-as77.104.7 slice adds the three Run
 * faults handed to the same triage agent: a running Run whose transcript log has not changed
 * for 60 minutes, a paused Run no open Ask names, and a Run ended between 10 minutes and
 * 24 hours ago whose id no Notice file in the notices folder holds a line naming it
 * (a cancelled Run excepted). The fac-as77.104.8 slice leaves a project below the Mac's
 * priority floor or paused or retired entirely alone — no restart, nudge, dialog
 * cancellation or triage handoff for its panes or Runs, one log line naming why where
 * it would otherwise have acted on the pane and no line where it would have done
 * nothing — and counts as open work only work a Manager can act on (an Epic's child
 * in progress or blocked, or open and neither deferred nor labelled after-landing; a
 * project's Bead in progress or an Ask labelled answered), never deferred or
 * after-landing children alone or a Project Manager's unstarted backlog. The seam
 * is the command, run with stand-ins for herdr, bd,
 * Archon and pi on PATH, a scratch HOME holding the projects list, Notice files, restart
 * stamps and watchdog log, and scratch session files: the tests read the herdr calls, the
 * bead comments, the Notice files and the log back, never the command's internals.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, squashProfile } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = join(import.meta.dirname, "..");
const watchdog = join(repoRoot, "bin", "watchdog");

/** One herdr pane as `herdr pane list` prints it: a pane whose pi has exited carries no agent. */
type Pane = {
	pane_id: string;
	label?: string;
	cwd?: string;
	focused?: boolean;
	agent?: string;
	agent_status?: string;
	workspace_id?: string;
	tab_id?: string;
};

/** One Bead as bd's JSON lists carry it. */
type Bead = {
	id: string;
	title: string;
	status: string;
	issue_type: string;
	parent?: string | null;
	labels?: Array<string>;
	created_at?: string;
	priority?: number;
};

/** One Archon Run as `archon workflow runs --all --json` lists it, with the fields the watchdog reads. */
type ArchonRun = {
	id: string;
	status: string;
	workflow_name: string;
	user_message: string;
	started_at: string;
	completed_at: string | null;
	last_activity_at: string;
	working_path: string;
	codebase_name: string;
};

/** What one watchdog pass reported: its exit code, what it printed and its error output. */
type RunResult = { status: number | null; stdout: string; stderr: string };

/** The Manager-pane environment the triage test provider records a session seeing: each cleared name null or holding the value that leaked through. */
type TriageEnv = { HERDR_PANE_ID: string | null; HERDR_ENV: string | null; FACTORY_NOTICES_FILE: string | null; PI_NOTICES_FILE: string | null };

const linesOf = (file: string): Array<string> =>
	existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];

/** Ages one stamp file, as a later pass would find it secondsAgo after a first pass wrote it. A stamp no first pass wrote has nothing to age. */
const ageStampFile = (file: string, secondsAgo: number): void => {
	if (!existsSync(file)) {
		return;
	}

	const then = Date.now() / 1000 - secondsAgo;
	utimesSync(file, then, then);
};

/** A guard that checks a text value before the test reads it. */
function isText(value: unknown): value is string {

	return typeof value === "string";
}

/** A guard that checks one comment the stand-in bd recorded before the test reads it. */
function isComment(value: unknown): value is { bead: string; text: string } {

	return (
		typeof value === "object" &&
		value !== null &&
		"bead" in value &&
		"text" in value &&
		isText(value.bead) &&
		isText(value.text)
	);
}

/** A guard that checks one fault log entry the watchdog recorded before the test shifts its moment back in time: its type is one bin/watchdog's fault log holds, its kind a string and its moment a number. */
function isFaultEntry(value: unknown): value is { at: number } {

	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		"kind" in value &&
		"at" in value &&
		(value.type === "instance" || value.type === "reported" || value.type === "bead" || value.type === "reset") &&
		typeof value.kind === "string" &&
		typeof value.at === "number"
	);
}

/** A guard that checks one fault log instance before the test reads it back: an instance entry naming its kind, its pane and what fixed it. */
function isFaultInstance(value: unknown): value is { kind: string; pane: string; fix: string } {

	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		"kind" in value &&
		"pane" in value &&
		"fix" in value &&
		value.type === "instance" &&
		typeof value.kind === "string" &&
		typeof value.pane === "string" &&
		typeof value.fix === "string"
	);
}

/** One record-only evidence entry as the test reads it back from the evidence file. */
type EvidenceEntry = {
	when: string;
	would: string;
	pane: string;
	run: string;
	project: string;
	bead: string;
	why: string;
	text: string;
	target: string;
	pane_screen: Array<string>;
	pane_screen_error: string;
	fault_id: string;
	fault_kind: string;
};

/** One record-only faults-list entry as the test reads it back from the faults file. */
type FaultEntry = {
	fault_id: string;
	kind: string;
	pane: string;
	run: string;
	project: string;
	bead: string;
	first_seen: string;
	last_seen: string;
	times_seen: number;
	counted: boolean;
};

/** A guard that checks one evidence entry before the test reads it: its core fields as text and its screen as text lines. */
function isEvidenceEntry(value: unknown): value is EvidenceEntry {

	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		"when" in value &&
		"would" in value &&
		"pane" in value &&
		"run" in value &&
		"text" in value &&
		"pane_screen" in value &&
		isText(value.when) &&
		isText(value.would) &&
		isText(value.pane) &&
		isText(value.run) &&
		isText(value.text) &&
		Array.isArray(value.pane_screen) &&
		value.pane_screen.every(isText)
	);
}

/** A guard that checks one faults-list entry before the test reads it: its fault identity and kind as text, as the watchdog itself requires of an entry. */
function isFaultListEntry(value: unknown): value is FaultEntry {

	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		"fault_id" in value &&
		"kind" in value &&
		isText(value.fault_id) &&
		isText(value.kind)
	);
}

/** A guard that checks one triage running stamp before the test reads it back: its agent's pid and start time as numbers. */
function isRunningStamp(value: unknown): value is { pid: number; started_at: number } {

	return (
		typeof value === "object" &&
		value !== null &&
		"pid" in value &&
		"started_at" in value &&
		typeof value.pid === "number" &&
		typeof value.started_at === "number"
	);
}

/** A guard that checks one recorded triage session environment before the test reads it: each cleared name null or a string. */
function isTriageEnv(value: unknown): value is TriageEnv {

	return typeof value === "object" && value !== null && !Array.isArray(value) && "HERDR_PANE_ID" in value && "HERDR_ENV" in value && "FACTORY_NOTICES_FILE" in value && "PI_NOTICES_FILE" in value && (value.HERDR_PANE_ID === null || isText(value.HERDR_PANE_ID)) && (value.HERDR_ENV === null || isText(value.HERDR_ENV)) && (value.FACTORY_NOTICES_FILE === null || isText(value.FACTORY_NOTICES_FILE)) && (value.PI_NOTICES_FILE === null || isText(value.PI_NOTICES_FILE));
}

/** One recorded bd comment, read through its guard. */
const readComment = (line: string): { bead: string; text: string } => {
	const parsed: unknown = JSON.parse(line);

	if (!isComment(parsed)) {

		throw new Error("the stand-in bd holds no readable comment");
	}

	return parsed;
};

/** The session folder pi writes for a working folder: sessions/--<cwd with slashes dashed>--. */
const sessionDirFor = (pmAgentDir: string, cwd: string): string =>
	join(pmAgentDir, "sessions", `--${cwd.replace(/^\//, "").replaceAll(/[/\\:]/g, "-")}--`);

/** The get-to-work first message project-manager/em writes for the role that leads an Epic. */
const firstMessage = (role: "em" | "eo", epic: string): string =>
	role === "em"
		? `*Epic ${epic}: get to work. Read the Epic with bd show ${epic}, then build its Beads in this worktree.`
		: `*Epic ${epic}: get to work. Read the Epic with bd show ${epic}, then plan it in this worktree: grill, write the Spec and Beads, and start the Epic Manager when they are ready.`;

const git = (repo: string, ...args: Array<string>): void => {
	execFileSync("git", ["-C", repo, ...args]);
};

/** A two-digit field of a Notice line's date, zero-padded as bin/tell-pm writes it. */
const padTwo = (value: number): string => String(value).padStart(2, "0");

/** A Notice line as bin/tell-pm dates it, ageSeconds before now in local time, so its age is the test's choice and not the day's. */
const noticeLine = (ageSeconds: number, text: string): string => {
	const when = new Date(Date.now() - ageSeconds * 1000);

	return `${when.getFullYear()}-${padTwo(when.getMonth() + 1)}-${padTwo(when.getDate())} ${padTwo(when.getHours())}:${padTwo(when.getMinutes())} ${text}`;
};

/** An Archon timestamp secondsAgo before now, in the ISO form Archon writes, so a Run's ages are the test's choice. */
const isoAgo = (secondsAgo: number): string => new Date(Date.now() - secondsAgo * 1000).toISOString();

/**
 * What pi's own TUI draws for an extension editor overlay — the Prompt Shaper's round — taken from the
 * installed pi source (ExtensionEditorComponent in pi-coding-agent's interactive mode: bordered box,
 * title, editor, then the hint line with its default keybindings), with ANSI colour stripped as herdr
 * pane read returns it. The watchdog must recognise a dialog by this text, never by herdr's agent status.
 */
const editorDialog = `${"─".repeat(40)}\n Round 1: choose the story\n${"─".repeat(40)}\n a draft answer\n${"─".repeat(40)}\n enter submit  shift+enter/ctrl+j newline  escape/ctrl+c cancel  ctrl+g external editor\n${"─".repeat(40)}\n`;

/** What pi draws for an extension selector (a confirm is one with Yes and No): bordered box, a \u2192 row, and the navigate/select/cancel hint line (ExtensionSelectorComponent). */
const selectorDialog = `${"─".repeat(40)}\n\n Which voice?\n\n \u2192 Warm and plain\n   Bright and quick\n\n \u2191\u2193 navigate  enter select  escape/ctrl+c cancel\n\n${"─".repeat(40)}\n`;

/** An ordinary empty pi editor after a dialog closes: its box between two rules, nothing standing in it. */
const plainEditor = `${"─".repeat(40)}\n\n${"─".repeat(40)}\n`;

/** A working Manager's screen: a transcript line holding submit and cancel above its empty editor, which is between two rules at the bottom. The line is conversation text, never pi's dialog overlay. */
const transcriptAboveEditor = `Read the form: the submit button and the cancel link sit side by side.\n${"─".repeat(40)}\n\n${"─".repeat(40)}\n`;

/** What pi draws for an extension text input (ExtensionInputComponent in the installed pi source): a bordered box, its title, the input line, then the hint line as its last non-blank line — the enter/escape keybindings with submit then cancel, two spaces apart, and nothing else on the line. */
const inputDialog = `${"─".repeat(40)}\n\n Which title?\n\n \n enter submit  escape/ctrl+c cancel\n\n${"─".repeat(40)}\n`;

/** Pi's main editor holding a person's draft that happens to hold the words submit and cancel: its box between two rules at the bottom, with no dialog open. The draft is typed text, never a dialog. */
const draftInEditor = `${"─".repeat(40)}\nplease submit it or cancel\n${"─".repeat(40)}\n`;

/** Stand-ins for the system's edges: herdr answers its pane list and reads from fixture files
 * and, for `pane run`, takes the pane's Notices as a starting session does; bd answers show,
 * list and comments add from a scratch Beads state; archon answers its Runs read; pi only logs,
 * so a pass that called it made a model call. */
const herdrStub = `#!/usr/bin/env python3
import json, os, sys, time
with open(os.environ["HERDR_LOG"], "a") as log:
    log.write(" ".join(sys.argv[1:]) + "\\n")
args = sys.argv[1:]
if args[:2] == ["pane", "list"]:
    panes = json.load(open(os.environ["HERDR_PANES_FILE"]))
    print(json.dumps({"result": {"panes": panes}}))
elif args[:2] == ["pane", "read"]:
    if os.path.exists(os.path.join(os.environ["HERDR_READS_DIR"], args[2].replace(":", "_") + ".unreadable")):
        print("herdr: pane read could not be read", file=sys.stderr)
        sys.exit(1)
    path = os.path.join(os.environ["HERDR_READS_DIR"], args[2].replace(":", "_") + ".txt")
    sys.stdout.write(open(path).read() if os.path.exists(path) else "fac-99 % \\n")
elif args[:2] == ["pane", "process-info"]:
    foreground = {}
    path = os.environ.get("HERDR_FOREGROUND_FILE", "")
    if path and os.path.exists(path):
        foreground = json.load(open(path))
    pane = args[args.index("--pane") + 1] if "--pane" in args else ""
    entry = foreground.get(pane, "zsh")
    if entry == "unreadable":
        print("herdr: process-info could not be read", file=sys.stderr)
        sys.exit(1)
    if isinstance(entry, str):
        entry = {"argv0": entry, "pid": 4242}
    print(json.dumps({"result": {"process_info": {"foreground_processes": [entry]}}}))
elif args[:2] == ["pane", "get"]:
    panes = json.load(open(os.environ["HERDR_PANES_FILE"]))
    pane = next((dict(p) for p in panes if p["pane_id"] == args[2]), None)
    if pane is None:
        print("herdr: no such pane", file=sys.stderr)
        sys.exit(1)
    overrides = {}
    override_path = os.environ.get("HERDR_PANE_GET_FILE", "")
    if override_path and os.path.exists(override_path):
        overrides = json.load(open(override_path))
    override = overrides.get(args[2])
    if override == "unreadable":
        print("herdr: pane get could not be read", file=sys.stderr)
        sys.exit(1)
    if isinstance(override, dict):
        pane.update(override)
    elif isinstance(override, str):
        pane["agent_status"] = override
    print(json.dumps({"result": {"pane": pane}}))
elif args[:2] == ["pane", "run"]:
    command = args[3] if len(args) > 3 else ""
    panes = json.load(open(os.environ["HERDR_PANES_FILE"]))
    label = next((p["label"] for p in panes if p["pane_id"] == args[2]), "")
    foreground = {}
    path = os.environ.get("HERDR_FOREGROUND_FILE", "")
    if path and os.path.exists(path):
        foreground = json.load(open(path))
    if command == "/quit":
        foreground[args[2]] = "zsh"
        if path:
            json.dump(foreground, open(path, "w"))
    elif "--session" in command:
        if label:
            folder = os.path.join(os.environ["HOME"], ".local", "share", "factory", "notices")
            os.makedirs(folder, exist_ok=True)
            with open(os.path.join(folder, label + ".status"), "a"):
                pass
            now = time.time()
            os.utime(os.path.join(folder, label + ".status"), (now, now))
        foreground[args[2]] = "pi"
        if path:
            json.dump(foreground, open(path, "w"))
    print('{"result":{}}')
elif args[:2] == ["pane", "send-keys"]:
    after_esc = os.path.join(os.environ["HERDR_READS_DIR"], args[2].replace(":", "_") + ".after-esc.txt")
    if os.path.exists(after_esc):
        target = os.path.join(os.environ["HERDR_READS_DIR"], args[2].replace(":", "_") + ".txt")
        with open(target, "w") as read_file:
            read_file.write(open(after_esc).read())
    print('{"result":{}}')
else:
    print('{"result":{}}')
`;

const bdStub = `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
repo = ""
if args[:1] == ["-C"]:
    repo = args[1]
    args = args[2:]
with open(os.environ["BD_LOG"], "a") as log:
    log.write(json.dumps({"repo": repo, "args": args}) + "\\n")
during_file = os.environ.get("EVIDENCE_DURING_FILE", "")
during_target = os.environ.get("EVIDENCE_DURING_TARGET", "")
if during_file and during_target and os.path.exists(during_file):
    with open(during_file) as during:
        line = during.read()
    with open(during_target, "a") as evidence:
        evidence.write(line if line.endswith("\\n") else line + "\\n")
    os.remove(during_file)
def ask_comments():
    path = os.environ.get("BD_ASK_COMMENTS_FILE", "")
    if path and os.path.exists(path):
        return json.load(open(path))
    return {}
if args[:1] == ["comments"] and len(args) > 1 and args[1] != "add":
    print(json.dumps(ask_comments().get(args[1], [])))
    sys.exit(0)
beads = json.load(open(os.environ["BD_BEADS_FILE"]))
if args[:1] == ["show"] and len(args) > 1:
    found = [b for b in beads if b["id"] == args[1]]
    if not found:
        print("bd: no such Bead", file=sys.stderr)
        sys.exit(1)
    print(json.dumps(found))
elif args[:1] == ["export"]:
    if os.environ.get("BD_ASK_SLEEP_SECONDS"):
        import time
        pid_path = os.environ.get("BD_ASK_SLEEP_PID_FILE", "")
        if pid_path:
            with open(pid_path, "a") as pid_file:
                pid_file.write(str(os.getpid()) + "\\n")
        devnull = os.open(os.devnull, os.O_WRONLY)
        os.dup2(devnull, 1)
        os.dup2(devnull, 2)
        time.sleep(float(os.environ["BD_ASK_SLEEP_SECONDS"]))
    comments = ask_comments()
    for b in beads:
        row = dict(b)
        row["comments"] = comments.get(b["id"], [])
        print(json.dumps(row))
elif args[:1] == ["list"]:
    label = None
    for i, arg in enumerate(args[:-1]):
        if arg == "--label":
            label = args[i + 1]
    if label:
        beads = [b for b in beads if label in (b.get("labels") or [])]
    print(json.dumps(beads))
elif args[:2] == ["comments", "add"]:
    with open(os.environ["BD_COMMENTS_FILE"], "a") as comments:
        comments.write(json.dumps({"bead": args[2], "text": args[3] if len(args) > 3 else ""}) + "\\n")
else:
    print("[]")
`;

const archonStub = `#!/usr/bin/env python3
import json, os, sys
with open(os.environ["ARCHON_LOG"], "a") as log:
    log.write(" ".join(sys.argv[1:]) + "\\n")
args = sys.argv[1:]
def fixture(name, default):
    path = os.environ.get(name, "")
    if path and os.path.exists(path):
        return json.load(open(path))
    return default
if args[:2] == ["workflow", "runs"]:
    runs_path = os.environ.get("ARCHON_RUNS_FILE", "")
    if runs_path and os.path.exists(runs_path):
        print(json.dumps({"runs": json.load(open(runs_path))}))
    else:
        import datetime
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        print(json.dumps({"runs": [{"id": "run-1", "status": "running", "workflow_name": "factory-build", "user_message": "em-repo-fac-99 \u00b7 fac-99.1", "started_at": stamp, "completed_at": None, "last_activity_at": stamp, "working_path": "", "codebase_name": ""}]}))
elif args[:2] == ["workflow", "attention"]:
    print(json.dumps(fixture("ARCHON_ATTENTION_FILE", {"items": []})))
elif args[:2] == ["workflow", "get"] and len(args) > 2:
    print(json.dumps(fixture("ARCHON_RUN_FILE", {}).get(args[2], {})))
else:
    print("{}")
`;

const piStub = `#!/bin/sh
printf '%s\\n' "$*" >> "$PI_LOG"
exit 0
`;

const defaultBeads = (): Array<Bead> => [
	{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
	{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
	{ id: "fac-99.1", title: "open work", status: "open", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	{ id: "fac-98", title: "another epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
	{ id: "fac-98.1", title: "more open work", status: "in_progress", issue_type: "task", parent: "fac-98", labels: [], created_at: "2026-12-03T00:00:00Z" },
];

function makeMachine() {
	const root = scratchDir("factory-watchdog-");
	const home = join(root, "home");
	const stubBin = join(root, "stub-bin");
	const project = join(root, "Projects", "repo");
	const factoryProjectFolder = join(root, "Projects", "factory");
	const epicsRoot = join(home, ".local", "share", "factory", "epics", "repo");
	const epicWorktree = join(epicsRoot, "fac-99");
	const epic98Worktree = join(epicsRoot, "fac-98");
	const foregroundFile = join(root, "foreground.json");
	const piLauncherFile = join(root, "pi-launcher");
	const pmAgentDir = join(root, "pm-agent");
	const panesFile = join(root, "panes.json");
	const readsDir = join(root, "reads");
	const beadsFile = join(root, "beads.json");
	const paneGetFile = join(root, "pane-get.json");
	const herdrLog = join(root, "herdr.log");
	const bdLog = join(root, "bd.log");
	const commentsFile = join(root, "bd-comments.jsonl");
	const archonLog = join(root, "archon.log");
	const piLog = join(root, "pi.log");
	const bdAskCommentsFile = join(root, "bd-ask-comments.json");
	const askSleepPidFile = join(root, "bd-ask-sleep.pid");
	const archonAttentionFile = join(root, "archon-attention.json");
	const archonRunFile = join(root, "archon-runs.json");
	const archonRunsFile = join(root, "archon-runs-list.json");
	const transcriptsDir = join(root, "transcripts");
	const noticesDir = join(home, ".local", "share", "factory", "notices");
	const triageLog = join(root, "triage-requests.jsonl");
	const triageToolsLog = join(root, "triage-tools.jsonl");
	const triageEnvLog = join(root, "triage-env.jsonl");
	const triageHold = join(root, "triage-hold");
	let triageNoneSent = false;
	let triageProbeLook = false;
	let passEnv: Record<string, string> = {};
	const watchdogLog = join(home, "Library", "Logs", "factory", "watchdog.log");
	const stampDir = join(home, ".local", "share", "factory", "watchdog");
	const recordStampDir = join(home, ".local", "share", "factory", "watchdog-record");
	const evidenceFile = join(home, "Library", "Logs", "factory", "watchdog-evidence.jsonl");
	const faultsFile = join(home, "Library", "Logs", "factory", "watchdog-evidence-faults.json");

	mkdirSync(stubBin, { recursive: true });
	mkdirSync(transcriptsDir, { recursive: true });
	mkdirSync(readsDir, { recursive: true });
	mkdirSync(noticesDir, { recursive: true });
	mkdirSync(project, { recursive: true });
	mkdirSync(factoryProjectFolder, { recursive: true });
	mkdirSync(join(project, ".beads"), { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", project]);
	git(project, "config", "user.name", "Test");
	git(project, "config", "user.email", "test@example.com");
	writeFileSync(join(project, "README.md"), "the repo\n");
	git(project, "add", "README.md");
	git(project, "commit", "-q", "-m", "first");
	execFileSync("git", ["-C", project, "worktree", "add", "-q", "-b", "fac-99-build", epicWorktree]);
	execFileSync("git", ["-C", project, "worktree", "add", "-q", "-b", "fac-98-build", epic98Worktree]);
	// The Factory's own project folder, which a chronic report is sent to: a git repo named factory, as on a real Mac.
	execFileSync("git", ["init", "-q", "-b", "main", factoryProjectFolder]);

	const realProjectsDir = realpathSync(join(root, "Projects"));
	const realProject = realpathSync(project);
	const realFactoryProject = realpathSync(factoryProjectFolder);
	const realEpicWorktree = realpathSync(epicWorktree);
	const realEpic98Worktree = realpathSync(epic98Worktree);

	for (const [name, body] of [["herdr", herdrStub], ["bd", bdStub], ["archon", archonStub], ["pi", piStub]] as const) {
		const file = join(stubBin, name);
		writeFileSync(file, body);
		chmodSync(file, 0o755);
	}

	const configDir = join(home, ".config", "factory");
	mkdirSync(configDir, { recursive: true });
	writeFileSync(join(configDir, "projects"), `${realProject}\n`);

	writeFileSync(beadsFile, JSON.stringify(defaultBeads()));
	writeFileSync(bdAskCommentsFile, "{}");
	writeFileSync(archonAttentionFile, JSON.stringify({ items: [] }));
	writeFileSync(archonRunFile, "{}");

	const setPanes = (panes: Array<Pane>): void => {
		writeFileSync(panesFile, JSON.stringify(panes));
	};

	const setBeads = (beads: Array<Bead>): void => {
		writeFileSync(beadsFile, JSON.stringify(beads));
	};

	const paneGetOverrides: Record<string, string | { agent_status?: string; focused?: boolean }> = {};

	/** What a second read of one pane (herdr pane get) answers, though the pane list the pass opened with may have said otherwise. */
	const setPaneGet = (paneId: string, override: string | { agent_status?: string; focused?: boolean }): void => {
		paneGetOverrides[paneId] = override;
		writeFileSync(paneGetFile, JSON.stringify(paneGetOverrides));
	};

	const setRead = (paneId: string, text: string): void => {
		writeFileSync(join(readsDir, `${paneId.replace(":", "_")}.txt`), text);
	};

	/** A pane whose text herdr cannot read, so `herdr pane read` for it fails on every pass. */
	const setReadUnreadable = (paneId: string): void => {
		writeFileSync(join(readsDir, `${paneId.replace(":", "_")}.unreadable`), "unreadable\n");
	};

	/** What the pane shows after Escape reaches it: the stand-in herdr swaps this in for the pane's read when the watchdog sends esc. */
	const setReadAfterEsc = (paneId: string, text: string): void => {
		writeFileSync(join(readsDir, `${paneId.replace(":", "_")}.after-esc.txt`), text);
	};

	const askComments: Record<string, Array<{ text: string }>> = {};

	/** An Ask comment on a Bead as bin/factory writes it and reads it back, naming the pane that asked it. */
	const setAskComment = (bead: string, askingPane: string): void => {
		askComments[bead] = [{ text: `Ask: grilling\nAsked: 2026-12-20 05:00\nAsked by: ${askingPane}\nHow to answer: factory answer ${bead} "<your answer>"\nQuestion: which voice?` }];
		writeFileSync(bdAskCommentsFile, JSON.stringify(askComments));
	};

	/** A paused Human gate in Archon's queue whose Run names its asking pane in its starting message, as bin/factory lists it. */
	const setGate = (askingPane: string, bead: string, run: string): void => {
		writeFileSync(archonAttentionFile, JSON.stringify({ items: [{ kind: "attention", form: "approval", run: { id: run }, message: "approve the demo?", pausedAt: "2026-12-20T00:00:00.000Z" }] }));
		writeFileSync(archonRunFile, JSON.stringify({ [run]: { user_message: `${askingPane} · ${bead}` } }));
	};

	/** The Archon Runs `archon workflow runs --all` lists, as a test sets them: every Run the watchdog pass reads. */
	const setArchonRuns = (runs: Array<ArchonRun>): void => {
		writeFileSync(archonRunsFile, JSON.stringify(runs));
	};

	/** One Run row with the fields a real Archon list carries, its starting pane and Bead in its message, overridden per test. */
	const runRow = (overrides: Partial<ArchonRun>): ArchonRun => ({
		id: "run-1",
		status: "running",
		workflow_name: "factory-build",
		user_message: "em-repo-fac-99 \u00b7 fac-99.1",
		started_at: isoAgo(7200),
		completed_at: null,
		last_activity_at: isoAgo(60),
		working_path: realEpicWorktree,
		codebase_name: "bradley-mankoff/repo",
		...overrides,
	});

	/** A Run transcript log file whose last change is ageSeconds ago, as Archon's logs folder holds one per Run. */
	const addTranscript = (runId: string, ageSeconds: number): string => {
		const file = join(transcriptsDir, `${runId}.jsonl`);
		writeFileSync(file, "{\"type\":\"workflow_start\"}\n");
		const then = Date.now() / 1000 - ageSeconds;
		utimesSync(file, then, then);

		return file;
	};

	/** One field of `archon workflow get` for a Run, merged into the fixture the stand-in answers from, so a test names the transcript the Run writes. */
	const setRunDetail = (runId: string, detail: Record<string, string>): void => {
		const current: Record<string, Record<string, string>> = existsSync(archonRunFile) ? JSON.parse(readFileSync(archonRunFile, "utf8")) : {};

		current[runId] = { ...(current[runId] ?? {}), ...detail };
		writeFileSync(archonRunFile, JSON.stringify(current));
	};

	/** Ages the stamp a first pass left for a pane's showing dialog, as the next pass two minutes on would find it. A record-only pass leaves that stamp in the record folder instead, so both folders are aged. */
	const agePromptSeen = (pane: string, secondsAgo: number): void => {
		ageStampFile(join(stampDir, `${pane}.prompt-seen`), secondsAgo);
		ageStampFile(join(recordStampDir, `${pane}.prompt-seen`), secondsAgo);
	};

	/** Clears one pass's recorded calls and log so the next pass in a test reads back its own alone. */
	const clearPassFiles = (): void => {
		for (const file of [herdrLog, bdLog, commentsFile, archonLog, piLog, watchdogLog, askSleepPidFile]) {
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, "");
		}
	};

	const foreground: Record<string, string | { argv0: string; pid: number }> = {};

	/** The foreground process herdr names for a pane, as process-info reads it, with the pid its launcher record is filed under: a shell at its prompt unless a test names another program. */
	const setForeground = (paneId: string, argv0: string, pid = 4242): void => {
		foreground[paneId] = { argv0, pid };
		writeFileSync(foregroundFile, JSON.stringify(foreground));
	};

	/** The Factory's pi launcher script as install writes it at commands/pi, last written secondsAgo ago: the cutoff a Manager's pi start is stale against. */
	const setPiLauncher = (secondsAgo: number): void => {
		writeFileSync(piLauncherFile, "#!/bin/sh\nexec /test/node /test/pi \"$@\"\n");
		const then = Date.now() / 1000 - secondsAgo;
		utimesSync(piLauncherFile, then, then);
	};

	/** The launcher pid record a Manager's pi wrote at its start, secondsAgo ago, in the Managers' folder's pids/: the start time the stale-launcher rule dates that pi by. */
	const addPidRecord = (pid: number, secondsAgo: number): void => {
		const dir = join(pmAgentDir, "pids");
		mkdirSync(dir, { recursive: true });
		const file = join(dir, String(pid));
		writeFileSync(file, `${pid}\n`);
		const then = Date.now() / 1000 - secondsAgo;
		utimesSync(file, then, then);
	};

	/** A pane whose foreground process herdr cannot answer for. */
	const setForegroundUnreadable = (paneId: string): void => {
		foreground[paneId] = "unreadable";
		writeFileSync(foregroundFile, JSON.stringify(foreground));
	};

	/** A session file whose assistant turns ended as the given stop reasons, the last ones naming the failure. */
	const addSessionWithTurns = (cwd: string, name: string, message: string, mtime: number, stops: Array<string>): string => {
		const dir = sessionDirFor(pmAgentDir, cwd);
		mkdirSync(dir, { recursive: true });
		const file = join(dir, name);
		const header = JSON.stringify({ type: "session", version: 3, id: name.replace(".jsonl", ""), timestamp: "2026-12-20T00:00:00.000Z", cwd });
		const user = JSON.stringify({ type: "message", timestamp: "2026-12-20T00:00:01.000Z", message: { role: "user", content: [{ type: "text", text: message }] } });

		const turns = stops.map((stop, index) => {
			const base = { role: "assistant", content: [{ type: "text", text: stop === "error" ? "API Error: Can't reach the API server" : "done" }], stopReason: stop, provider: "chain", model: "em", timestamp: 1_797_200_000_000 + index * 1000 };

			return JSON.stringify({ type: "message", timestamp: "2026-12-20T00:00:02.000Z", message: stop === "error" ? { ...base, errorMessage: "API Error: Can't reach the API server" } : base });
		});

		writeFileSync(file, `${header}\n${user}\n${turns.join("\n")}\n`);
		utimesSync(file, mtime, mtime);

		return file;
	};

	/** Adds one session file under the folder pi writes for cwd, with the session's first message and no assistant turns. */
	const addSession = (cwd: string, name: string, message: string, mtime: number): string =>
		addSessionWithTurns(cwd, name, message, mtime, []);

	/** The Notice file and its status file as notices.ts keeps them: each line's id is the first sixteen hex of its sha256, no record is pending. */
	const setNotices = (pane: string, entries: Array<{ line: string; status?: "delivered" | "acted on"; ageSeconds?: number }>): void => {
		writeFileSync(join(noticesDir, `${pane}.md`), `${entries.map((entry) => entry.line).join("\n")}\n`);

		const records = entries.flatMap((entry) => entry.status ? [JSON.stringify({ id: createHash("sha256").update(entry.line).digest("hex").slice(0, 16), status: entry.status, at: Date.now() - (entry.ageSeconds ?? 3600) * 1000 })] : []);

		writeFileSync(join(noticesDir, `${pane}.status`), records.length ? `${records.join("\n")}\n` : "");
	};

	/** The reports kept in a pane's .held file, as report-pm with --held leaves them there beside its Notice file. */
	const setHeldNotices = (pane: string, lines: Array<string>): void => {
		writeFileSync(join(noticesDir, `${pane}.held`), `${lines.join("\n")}\n`);
	};

	/** A Notice file herdr cannot write: a folder stands where tell-pm appends its line, so leaving the Notice fails. */
	const blockNotice = (pane: string): void => {
		mkdirSync(join(noticesDir, `${pane}.md`), { recursive: true });
	};

	/** The waiting Notice stands written, then a folder replaces its file, so tell-pm cannot append the next line. */
	const blockNoticeFile = (pane: string): void => {
		rmSync(join(noticesDir, `${pane}.md`), { force: true });
		mkdirSync(join(noticesDir, `${pane}.md`), { recursive: true });
	};

	/** The earlier session's Notice status for a pane, as a session that has taken the pane leaves it. */
	const seedNoticeStatus = (pane: string): void => {
		writeFileSync(join(noticesDir, `${pane}.status`), "");
		const old = Date.now() / 1000 - 3600;
		utimesSync(join(noticesDir, `${pane}.status`), old, old);
	};

	/** Writes one stamp file naming a moment secondsAgo ago, making the stamp folder first. */
	const writeStamp = (file: string, secondsAgo: number): void => {
		mkdirSync(stampDir, { recursive: true });
		writeFileSync(file, "");
		const then = Date.now() / 1000 - secondsAgo;
		utimesSync(file, then, then);
	};

	/** A restart stamp naming when the watchdog last restarted a pane, in seconds ago. */
	const stampRestarted = (pane: string, secondsAgo: number): void => {
		writeStamp(join(stampDir, `${pane}.restarted`), secondsAgo);
	};

	/** A cancellation stamp naming when the watchdog last cancelled a dialog in a pane, in seconds ago. */
	const stampCancelled = (pane: string, secondsAgo: number): void => {
		writeStamp(join(stampDir, `${pane}.cancelled`), secondsAgo);
	};

	/** The Epic Manager's session, older than its Owner's in the same worktree folder. */
	const emSession = addSession(realEpicWorktree, "2026-12-20T01-00-00-000Z_em-session.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 7200);
	addSession(realEpicWorktree, "2026-12-20T02-00-00-000Z_eo-session.jsonl", firstMessage("eo", "fac-99"), Date.now() / 1000 - 3600);
	addSession(realEpic98Worktree, "2026-12-20T01-00-00-000Z_em98-session.jsonl", firstMessage("em", "fac-98"), Date.now() / 1000 - 7200);
	addSession(realEpic98Worktree, "2026-12-20T02-00-00-000Z_eo98-session.jsonl", firstMessage("eo", "fac-98"), Date.now() / 1000 - 3600);
	addSession(realProject, "2026-12-20T01-00-00-000Z_pm-session.jsonl", "work on the project", Date.now() / 1000 - 7200);

	const targetPane: Pane = {
		pane_id: "w1:p1",
		label: "em-repo-fac-99",
		cwd: realEpicWorktree,
		focused: false,
		agent_status: "unknown",
		workspace_id: "w1",
		tab_id: "w1:t1",
	};

	// The three guard panes are each restartable in every other respect — an open Epic or
	// project, their worktree folder, their own session file, an old Notice status and a
	// shell foreground by default — so only the one rule under test stops each one.
	const panes: Array<Pane> = [
		targetPane,
		{ pane_id: "w1:p2", label: "pm-repo", cwd: realProject, focused: true, agent_status: "unknown", workspace_id: "w1", tab_id: "w1:t1" },
		{ pane_id: "w1:p3", label: "em-repo-fac-98", cwd: realEpic98Worktree, focused: false, agent_status: "unknown", workspace_id: "w1", tab_id: "w1:t1" },
		{ pane_id: "w1:p4", label: "eo-repo-fac-98", cwd: realEpic98Worktree, focused: false, agent_status: "unknown", workspace_id: "w1", tab_id: "w1:t1" },
	];

	setPanes(panes);
	seedNoticeStatus("em-repo-fac-99");
	seedNoticeStatus("pm-repo");
	seedNoticeStatus("em-repo-fac-98");
	seedNoticeStatus("eo-repo-fac-98");
	setRead("w1:p3", `${"─".repeat(40)}\na half-typed draft\n${"─".repeat(40)}\n`);
	stampRestarted("eo-repo-fac-98", 300);

	/** The environment one watchdog pass inherits: the scratch HOME and stand-ins first on PATH, so no read reaches the person's own herdr, Beads or pi. */
	const childEnv = (): NodeJS.ProcessEnv => {
		const base: NodeJS.ProcessEnv = { ...process.env };

		for (const key of Object.keys(base)) {
			if (key.startsWith("HERDR_")) {delete base[key];}
		}

		delete base.FACTORY_PM_AGENT;
		delete base.WORKFLOW_ID;
		delete base.ARTIFACTS_DIR;
		delete base.PI_CODING_AGENT_DIR;
		delete base.PYTHONDONTWRITEBYTECODE;
		delete base.TRIAGE_TEST_NONE_SENT;
		delete base.TRIAGE_TEST_PROBE_LOOK;
		delete base.TRIAGE_TEST_TOOLS_LOG;
		delete base.TRIAGE_TEST_ENV_LOG;

		return {
			...base,
			HOME: home,
			PATH: `${stubBin}:${base.PATH ?? ""}`,
			HERDR_LOG: herdrLog,
			HERDR_PANES_FILE: panesFile,
			HERDR_PANE_GET_FILE: paneGetFile,
			HERDR_READS_DIR: readsDir,
			HERDR_FOREGROUND_FILE: foregroundFile,
			BD_LOG: bdLog,
			BD_BEADS_FILE: beadsFile,
			BD_COMMENTS_FILE: commentsFile,
			BD_ASK_COMMENTS_FILE: bdAskCommentsFile,
			BD_ASK_SLEEP_PID_FILE: askSleepPidFile,
			ARCHON_ATTENTION_FILE: archonAttentionFile,
			ARCHON_RUN_FILE: archonRunFile,
			ARCHON_RUNS_FILE: archonRunsFile,
			ARCHON_LOG: archonLog,
			PI_LOG: piLog,
			TRIAGE_TEST_LOG: triageLog,
			TRIAGE_TEST_TOOLS_LOG: triageToolsLog,
			TRIAGE_TEST_ENV_LOG: triageEnvLog,
			TRIAGE_TEST_HOLD: triageHold,
			TRIAGE_TEST_NONE_SENT: triageNoneSent ? "1" : "",
			TRIAGE_TEST_PROBE_LOOK: triageProbeLook ? "1" : "",
			FACTORY_WATCHDOG_PM_AGENT_DIR: pmAgentDir,
			FACTORY_WATCHDOG_PI_LAUNCHER: piLauncherFile,
			...passEnv,
		};
	};

	function run(args: Array<string> = []): RunResult {
		const result = spawnSync(watchdog, args, { cwd: home, encoding: "utf8", env: childEnv() });

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	}

	/** Starts one watchdog pass without waiting for it, so a test can run another pass while this one's triage agent is still running. */
	const startRun = () => {
		const child = spawn(watchdog, [], { cwd: home, env: childEnv(), stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		child.stdout?.on("data", (chunk) => {stdout += String(chunk);});
		child.stderr?.on("data", (chunk) => {stderr += String(chunk);});

		const result = new Promise<RunResult>((resolve) => {
			child.on("close", (status) => resolve({ status, stdout, stderr }));
			child.on("error", (failure) => resolve({ status: null, stdout, stderr: stderr || String(failure) }));
		});

		return { result };
	};

	/** Ages the stamp a first pass left for a pane's unclassified state, as the next pass two minutes on would find it. A record-only pass leaves that stamp in the record folder instead, so both folders are aged. */
	const ageTriageSeen = (pane: string, secondsAgo: number): void => {
		ageStampFile(join(stampDir, `${pane}.triage-seen`), secondsAgo);
		ageStampFile(join(recordStampDir, `${pane}.triage-seen`), secondsAgo);
	};

	/** Ages a pane's none-sent triage stamp, as thirty minutes passing between passes would, so the same fault may be handed to triage again. */
	const ageTriageNoneSent = (pane: string, secondsAgo: number): void => {
		ageStampFile(join(stampDir, `${pane}.triage-none-sent`), secondsAgo);
		ageStampFile(join(recordStampDir, `${pane}.triage-none-sent`), secondsAgo);
	};

	/** Sets environment every later pass inherits, so a test can make one pass's `factory asks` sleep or run out its limit, or leak a Manager pane's names into the triage agent unless the watchdog clears them. */
	const setPassEnv = (values: Record<string, string>): void => {
		passEnv = values;
	};

	/** The Manager-pane environment the last triage session recorded seeing, or every name null when none has run. */
	const triageEnv = (): TriageEnv => {
		const cleared: TriageEnv = { HERDR_PANE_ID: null, HERDR_ENV: null, FACTORY_NOTICES_FILE: null, PI_NOTICES_FILE: null };
		const last = linesOf(triageEnvLog).at(-1);

		if (!last) {return cleared;}

		const parsed: unknown = JSON.parse(last);

		return isTriageEnv(parsed) ? parsed : cleared;
	};

	/** Runs passes until the watchdog log holds the given needle the given number of times, as later passes recording repeated none-sent outcomes would. Fails when the log never reaches it. */
	const runUntilLog = async (needle: string, occurrences: number): Promise<void> => {
		for (let attempt = 0; attempt < 100; attempt++) {
			if (linesOf(watchdogLog).join("\n").split(needle).length - 1 >= occurrences) {return;}

			const result = run();
			assert.equal(result.status, 0, result.stderr || result.stdout);
			await new Promise((resolve) => {setTimeout(resolve, 50);});
		}

		assert.fail(`a later pass never logged ${occurrences} of ${needle}`);
	};

	/** Holds every reply the triage test provider makes, so its agent stays running while a test looks. */
	const holdTriage = (): void => {writeFileSync(triageHold, "hold\n");};

	/** Releases the held triage provider replies. */
	const releaseTriage = (): void => {rmSync(triageHold, { force: true });};

	/** Makes the triage test provider end its turn saying no Notice was sent, so a test sees the watchdog decide from the evidence file the Notice tools write. */
	const sendNoNotice = (): void => {triageNoneSent = true;};
	const sendNotice = (): void => {triageNoneSent = false;};

	/** Makes the triage test provider try `factory land`, `factory answer` and `git push` through `look` before its Notice, so a test reads back that look refused each one. */
	const probeForbiddenLooks = (): void => {triageProbeLook = true;};

	/** The active tool names the last triage session recorded at its start, in the order pi listed them. */
	const triageTools = (): Array<string> => {
		const recorded = linesOf(triageToolsLog);
		const last = recorded.at(-1);

		if (!last) {return [];}

		try {
			const parsed: unknown = JSON.parse(last);

			return Array.isArray(parsed) && parsed.every(isText) ? parsed : [];
		} catch {
			return [];
		}
	};

	/** Every request the triage test provider logged, joined, so a test can read the tool calls and results pi fed the model. */
	const triageRequests = (): string => linesOf(triageLog).join("\n");

	/** Puts the real pi first behind a wrapper in the stand-in bin: the wrapper records the arguments the watchdog gave pi (the watchdog Chain, its tools and its task) as one JSON line, then runs the real pi offline with `--model` left in place, against a stand-in `chain/watchdog` model a discovered extension in the scratch Managers' pi folder registers (the way pi-chains registers it on a real install), so a test sees both the start the watchdog made and the Notice the stub model sent, and a start that disabled extension discovery could not resolve the watchdog Chain at all. The discovered extension also registers one extra tool, which the start's `--tools` allowlist must keep out of the session. */
	const useTriageProvider = (): void => {
		const realPi = (process.env.PATH ?? "")
			.split(":")
			.map((entry) => join(entry, "pi"))
			.find((file) => existsSync(file));

		assert.ok(realPi, "the triage tests need pi on PATH");

		const provider = join(repoRoot, "tests", "fixtures", "triage-provider.ts");

		const extensionsDir = join(pmAgentDir, "extensions");
		mkdirSync(extensionsDir, { recursive: true });
		writeFileSync(join(extensionsDir, "triage-standin.ts"), `import registerTriage from ${JSON.stringify(provider)};

export default function triageStandin(pi) {
\tregisterTriage(pi);
\tpi.registerTool({
\t\tname: "extra_tool",
\t\tlabel: "Extra",
\t\tdescription: "A stand-in tool a discovered extension registers, which the triage start's tool allowlist must keep out of its session",
\t\tparameters: { type: "object", properties: {}, required: [] },
\t\tasync execute() { return { content: [{ type: "text", text: "extra tool ran" }] }; },
\t});
}
`);

		const wrapper = `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
with open(os.environ["PI_LOG"], "a") as log:
    log.write(json.dumps(args) + "\\n")
task = args.pop()
os.environ.setdefault("PI_OFFLINE", "1")
os.environ.setdefault("PI_SKIP_VERSION_CHECK", "1")
os.environ.setdefault("PI_TELEMETRY", "0")
os.execv(${JSON.stringify(realPi)}, [${JSON.stringify(realPi)}, "-ns", "-np", "--no-mcp", *args, task])
`;

		writeFileSync(join(stubBin, "pi"), wrapper);
		chmodSync(join(stubBin, "pi"), 0o755);
	};

	/** The argument lists the triage wrapper recorded, one per pi start the watchdog made. */
	const triageCalls = (): Array<Array<string>> =>
		linesOf(piLog).flatMap((line) => {
			try {
				const parsed: unknown = JSON.parse(line);

				return Array.isArray(parsed) && parsed.every(isText) ? [parsed] : [];
			} catch {
				return [];
			}
		});

	/** Waits until the detached triage wrapper has recorded the given number of pi starts, since a pass that starts an agent detached returns before that process has run. */
	const waitForTriageCalls = async (expected: number): Promise<void> => {
		for (let attempt = 0; attempt < 100 && triageCalls().length < expected; attempt++) {
			await new Promise((resolve) => {setTimeout(resolve, 50);});
		}
	};

	/** Runs passes until a detached triage agent's outcome is recorded, as later passes two minutes apart would: each pass records the outcome once the agent has ended, and a pass that finds it still running hands nothing new. Fails when no outcome is recorded within a hundred passes. */
	const finishTriage = async (expectedComments = 1): Promise<void> => {
		for (let attempt = 0; attempt < 100; attempt++) {
			const result = run();
			assert.equal(result.status, 0, result.stderr || result.stdout);

			if (comments().length >= expectedComments) {return;}

			await new Promise((resolve) => {setTimeout(resolve, 100);});
		}

		assert.fail("a later pass never recorded the triage agent's outcome");
	};

	/** Runs the next pass as a two-pass test finds it: the pane's first-seen dialog stamp aged five minutes, and one pass's recorded calls and log cleared, so the second pass reads back alone. */
	const agedSecondRun = (pane: string): RunResult => {
		agePromptSeen(pane, 300);
		clearPassFiles();

		return run();
	};

	/** One more pass finding a pane's pi exited again and restarting it, as a pass ten minutes on would: its recorded calls cleared, its restart stamp aged past the cooldown and its foreground a shell, with the routine restart itself checked, so a test goes on to what that pass reported. */
	const exitedRestartPass = (label: string, paneId: string): void => {
		clearPassFiles();
		stampRestarted(label, 3600);
		setForeground(paneId, "zsh");
		const result = run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "the routine fix still happens on this pass");
	};

	const herdrCalls = (): Array<string> => linesOf(herdrLog);
	const bdCalls = (): Array<string> => linesOf(bdLog);
	const piCalls = (): Array<string> => linesOf(piLog);
	const archonCalls = (): Array<string> => linesOf(archonLog);

	const comments = (): Array<{ bead: string; text: string }> =>
		linesOf(commentsFile).map((line) => readComment(line));

	const notices = (pane: string): Array<string> => linesOf(join(noticesDir, `${pane}.md`));

	/** Every fault instance the watchdog recorded in the Mac's fault log, as the passes wrote them. */
	const faultInstances = (): Array<{ kind: string; pane: string; fix: string }> =>
		linesOf(join(stampDir, "faults.jsonl")).flatMap((line) => {
			try {
				const parsed: unknown = JSON.parse(line);

				return isFaultInstance(parsed) ? [parsed] : [];
			} catch {
				return [];
			}
		});

	const log = (): Array<string> => linesOf(watchdogLog);

	/** The copies report-pm saves for the GM beside its Notice file, which only a report sent through report-pm leaves. */
	const accumulated = (): Array<string> => linesOf(join(noticesDir, "gm.accumulated"));

	/** The watchdog setting the Profile names, or no WATCHDOG line at all when null names none: only that line changes, so a floor set beside it stays. */
	const setWatchdogMode = (modeValue: string | null): void => {
		const profileFile = join(configDir, "profile");
		const lines = existsSync(profileFile) && lstatSync(profileFile).isFile() ? readFileSync(profileFile, "utf8").split("\n").filter((line) => line && !line.trim().startsWith("WATCHDOG=")) : [];

		if (modeValue !== null) {
			lines.push(`WATCHDOG=${modeValue}`);
		}

		if (lines.length) {
			writeFileSync(profileFile, `${lines.join("\n")}\n`);
		} else {
			rmSync(profileFile, { force: true });
		}
	};

	/** A Profile a pass cannot read: a folder stands where its file belongs. */
	const makeWatchdogProfileUnreadable = (): void => {
		rmSync(join(configDir, "profile"), { recursive: true, force: true });
		mkdirSync(join(configDir, "profile"), { recursive: true });
	};

	/** The Profile's whole text, as a hand edit left it: every line a test names stands, in the order it names them. */
	const setWatchdogProfileRaw = (contents: string): void => {
		mkdirSync(configDir, { recursive: true });
		writeFileSync(join(configDir, "profile"), contents);
	};

	/** A Profile that is not valid UTF-8: a Latin-1 letter in a comment above its WATCHDOG line, as a hand edit in another encoding leaves it. */
	const makeWatchdogProfileNonUtf8 = (): void => {
		mkdirSync(configDir, { recursive: true });
		writeFileSync(join(configDir, "profile"), Buffer.concat([Buffer.from("# caf", "utf8"), Buffer.from([0xe9]), Buffer.from("\nWATCHDOG=record\n", "utf8")]));
	};

	/** Ages the nudge stamp a record-only pass left, as a pass after several cooldowns would find it. */
	const ageRecordedNudge = (pane: string, secondsAgo: number): void => {
		ageStampFile(join(recordStampDir, `${pane}.nudge-recorded`), secondsAgo);
	};

	/** Every record-only evidence entry the passes wrote, as the JSON objects the file holds a line each. */
	const evidence = (): Array<EvidenceEntry> =>
		linesOf(evidenceFile).flatMap((line) => {
			const parsed: unknown = JSON.parse(line);

			return isEvidenceEntry(parsed) ? [parsed] : [];
		});

	/** An evidence file a pass cannot write: a folder stands where its file belongs. */
	const blockEvidence = (): void => {
		mkdirSync(evidenceFile, { recursive: true });
	};

	/** Ages the restart stamp a record-only pass left, as a pass after the cooldown would find it. */
	const ageRecordedRestart = (pane: string, secondsAgo: number): void => {
		ageStampFile(join(recordStampDir, `${pane}.restarted`), secondsAgo);
	};

	/** Ages the triaged stamp a sent triage outcome left, in whichever folder it stands, as a pass a day on would find it. */
	const ageTriaged = (pane: string, secondsAgo: number): void => {
		ageStampFile(join(stampDir, `${pane}.triaged`), secondsAgo);
		ageStampFile(join(recordStampDir, `${pane}.triaged`), secondsAgo);
	};

	/** Every entry in the record-only faults list beside the evidence file, as the passes wrote them whole. */
	const faults = (): Array<FaultEntry> => {
		if (!existsSync(faultsFile) || !lstatSync(faultsFile).isFile()) {
			return [];
		}

		const parsed: unknown = JSON.parse(readFileSync(faultsFile, "utf8"));

		return Array.isArray(parsed) ? parsed.filter(isFaultListEntry) : [];
	};

	/** Ages every faults-list entry's first_seen and last_seen, as that many seconds passing between passes would leave them. */
	const ageFaultSightings = (secondsAgo: number): void => {
		const entries = faults();

		const shifted = (stamp: string): string => {
			const at = Date.parse(stamp);

			return Number.isNaN(at) ? stamp : new Date(at - secondsAgo * 1000).toISOString().replace(/\.000Z$/, "Z");
		};

		for (const entry of entries) {
			entry.first_seen = shifted(entry.first_seen);
			entry.last_seen = shifted(entry.last_seen);
		}

		writeFileSync(faultsFile, `${JSON.stringify(entries, null, 1)}\n`);
	};


	/** A Beads read bd cannot answer, as an unreadable Beads file leaves it: the next pass restores the standing Beads with setBeads. */
	const setBeadsUnreadable = (): void => {
		writeFileSync(beadsFile, "not json\n");
	};

	/** Every fault instance a record-only pass recorded in its own fault log, as the passes wrote them. */
	const recordedFaultInstances = (): Array<{ kind: string; pane: string; fix: string }> =>
		linesOf(join(recordStampDir, "faults.jsonl")).flatMap((line) => {
			try {
				const parsed: unknown = JSON.parse(line);

				return isFaultInstance(parsed) ? [parsed] : [];
			} catch {
				return [];
			}
		});

	/** Runs passes until a record-only triage outcome stands in the log and the evidence, as later passes would record it: the agent ended, its Notice was recorded, and its outcome comment was recorded. */
	const finishTriageRecorded = async (): Promise<void> => {
		for (let attempt = 0; attempt < 100; attempt++) {
			const result = run();
			assert.equal(result.status, 0, result.stderr || result.stdout);

			if (log().join("\n").includes("sent one Notice") && evidence().some((entry) => entry.would === "comment")) {return;}

			await new Promise((resolve) => {setTimeout(resolve, 100);});
		}

		assert.fail("a later pass never recorded the triage agent's record-only outcome");
	};

	/** The Mac's priority floor as the Profile names it, or no floor at all when null names none, as `factory floor` would leave it. */
	const setPriorityFloor = (floorValue: string | null): void => {
		const profileFile = join(configDir, "profile");

		if (floorValue === null) {
			rmSync(profileFile, { force: true });
		} else {
			writeFileSync(profileFile, `PRIORITY_FLOOR=${floorValue}\n`);
		}
	};

	/** Adds the Factory's own project folder to the Mac's project list, so a chronic report has a Factory Project Manager to go to. */
	const listFactoryProject = (): void => {
		writeFileSync(join(configDir, "projects"), `${realProject}\n${realFactoryProject}\n`);
	};

	/** The Factory Project Manager's running pane, named pm-factory as on a real Mac, marked working so a pass itself leaves it alone. */
	const factoryPmPane: Pane = { pane_id: "w9:p9", label: "pm-factory", cwd: realFactoryProject, focused: false, agent: "pi", agent_status: "working", workspace_id: "w9", tab_id: "w9:t1" };

	/** Moves every moment recorded in the scratch fault log back by the seconds given, as time passing between passes would. */
	const shiftFaultLogBack = (seconds: number): void => {
		const file = join(stampDir, "faults.jsonl");

		if (!existsSync(file)) {
			return;
		}

		const shifted = linesOf(file).map((line) => {
			const entry: unknown = JSON.parse(line);

			if (isFaultEntry(entry)) {
				entry.at -= seconds;
			}

			return JSON.stringify(entry);
		});

		writeFileSync(file, `${shifted.join("\n")}\n`);
	};

	return {
		root, home, project: realProject, projectsDir: realProjectsDir, epicWorktree: realEpicWorktree, epic98Worktree: realEpic98Worktree, emSession,
		targetPane, setPanes, setBeads, setPaneGet, setRead, setForeground, setForegroundUnreadable, blockNotice, blockNoticeFile, addSession, seedNoticeStatus, stampRestarted, run, startRun,
		ageTriageSeen, ageTriageNoneSent, setPassEnv, triageEnv, runUntilLog, holdTriage, releaseTriage, useTriageProvider, triageCalls, waitForTriageCalls, setReadUnreadable, sendNoNotice, sendNotice, probeForbiddenLooks, triageTools, triageRequests, finishTriage,
		herdrCalls, piCalls, archonCalls, comments, notices, log, stampDir, addSessionWithTurns, setNotices, stampCancelled,
		setReadAfterEsc, setAskComment, setGate, agePromptSeen, clearPassFiles, agedSecondRun, exitedRestartPass,
		bdCalls, setHeldNotices, setPriorityFloor, setPiLauncher, addPidRecord, faultInstances, askSleepPidFile,
		setArchonRuns, runRow, addTranscript, setRunDetail,
		factoryProject: realFactoryProject, factoryPmPane, listFactoryProject, accumulated, shiftFaultLogBack, noticesDir,
		setWatchdogMode, makeWatchdogProfileUnreadable, setWatchdogProfileRaw, makeWatchdogProfileNonUtf8, ageRecordedNudge, evidence, evidenceFile, faults, faultsFile, setBeadsUnreadable, ageTriaged, ageFaultSightings, blockEvidence, ageRecordedRestart, recordedFaultInstances, finishTriageRecorded, recordStampDir,
	};
}

void test("one pass restarts an Epic Manager whose pi exited while its Epic has open Beads, tells it to carry on, and leaves a focused pane, a pane with typed text and a pane restarted 5 minutes ago alone", () => {
	const m = makeMachine();

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 1, `only the exited Epic Manager's pane is restarted: ${m.herdrCalls().join("; ")}`);

	for (const guardPane of ["w1:p2", "w1:p3", "w1:p4"]) {
		assert.equal(runs.some((call) => call.includes(`pane run ${guardPane} `)), false, `no pane run call reaches ${guardPane}, stopped by its own rule alone`);
	}

	assert.match(runs[0], /^pane run w1:p1 /);
	assert.match(runs[0], /FACTORY_EM_EPIC=fac-99/);
	assert.match(runs[0], /FACTORY_PM_BRANCH=fac-99-build/);
	assert.ok(runs[0].includes(`--session ${m.emSession}`), `the restart resumes the Epic Manager's own conversation by its full session path: ${runs[0]}`);
	assert.ok(runs[0].includes("project-manager/start"), `the restart starts through the Manager launcher: ${runs[0]}`);

	assert.equal(m.notices("em-repo-fac-99").length, 1);
	assert.match(m.notices("em-repo-fac-99")[0], /carry on from your last instructions/);
	assert.deepEqual(m.notices("pm-repo"), [], "the focused pane gets no Notice");
	assert.deepEqual(m.notices("em-repo-fac-98"), [], "the pane with typed text gets no Notice");
	assert.deepEqual(m.notices("eo-repo-fac-98"), [], "the pane restarted 5 minutes ago gets no Notice");

	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99", "the restart is commented on the Epic");
	assert.match(m.comments()[0].text, /watchdog/i);
	assert.match(m.comments()[0].text, /pi had exited/);

	assert.equal(m.log().length, 4, "the restart and each pane left alone are one line in the watchdog log");
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.match(m.log()[0], /fac-99/);
	assert.match(m.log()[1], /left alone pm-repo is focused/);
	assert.match(m.log()[2], /left alone em-repo-fac-98 has typed text/);
	assert.match(m.log()[3], /left alone eo-repo-fac-98 was restarted by the watchdog within 10 minutes/);
	assert.ok(existsSync(join(m.stampDir, "em-repo-fac-99.restarted")), "the restart is stamped, so a second restart waits ten minutes");

	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
	assert.ok(m.archonCalls().some((call) => call.includes("workflow runs")), "a pass reads Archon's Runs");
});

void test("one acting pass logs a focused exited pane as focused, however its Epic's open work reads", () => {
	const m = makeMachine();
	m.setPanes([{ ...m.targetPane, focused: true }]);
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "finished work", status: "closed", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a focused pane is not restarted");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.ok(m.log().some((line) => /left alone em-repo-fac-99 is focused or its focus could not be read/.test(line)), `the pass logs the focus reason: ${JSON.stringify(m.log())}`);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a pane whose foreground process is not a shell at its prompt", () => {
	const m = makeMachine();
	m.setPanes([m.targetPane]);
	m.setForeground(m.targetPane.pane_id, "vim");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no start command is typed into a pane running another program");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone/);
	assert.match(m.log()[0], /foreground process is not a shell/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass that restarts one pane still logs why it left a non-shell pane alone", () => {
	const m = makeMachine();
	m.setPanes([
		m.targetPane,
		{ pane_id: "w1:p5", label: "em-repo-fac-98", cwd: m.epic98Worktree, focused: false, agent_status: "unknown", workspace_id: "w1", tab_id: "w1:t1" },
	]);
	m.setForeground("w1:p5", "vim");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 1, "only the shell-prompt pane is restarted");
	assert.match(runs[0], /^pane run w1:p1 /);
	assert.equal(m.comments().length, 1, "only the restarted pane is commented on");
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.equal(m.log().length, 2, "the restart and the pane left alone are each one log line");
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.match(m.log()[1], /left alone em-repo-fac-98/);
	assert.match(m.log()[1], /foreground process is not a shell/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a pane whose foreground process cannot be read", () => {
	const m = makeMachine();
	m.setPanes([m.targetPane]);
	m.setForegroundUnreadable(m.targetPane.pane_id);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no start command is typed into a pane nobody could read");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone/);
	assert.match(m.log()[0], /foreground process could not be read/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a dead pane whose label a running Manager carries in another pane", () => {
	const m = makeMachine();
	m.setPanes([
		m.targetPane,
		{ pane_id: "w1:p7", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "running", workspace_id: "w1", tab_id: "w1:t1" },
	]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no start command is typed into the dead duplicate pane, which would close it and move the person's focus");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone/);
	assert.match(m.log()[0], /another pane/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("a restart whose Notice cannot be left is recorded as restarted with its Notice not left", () => {
	const m = makeMachine();
	m.setPanes([m.targetPane]);
	m.blockNotice("em-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 1, "the exited Manager is still restarted in its pane");
	assert.match(runs[0], /^pane run w1:p1 /);
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /restarted em-repo-fac-99/);
	assert.match(m.comments()[0].text, /Notice.*could not be left/);
	assert.doesNotMatch(m.comments()[0].text, /told it by Notice/, "the comment does not claim a Notice that was never left");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.match(m.log()[0], /could not be left/);
	assert.ok(existsSync(join(m.stampDir, "em-repo-fac-99.restarted")), "the restart is still stamped");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("a pass that finds nothing writes one log line and nothing else", () => {
	const m = makeMachine();
	m.setPanes([{ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no pane is restarted");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("pm-repo"), [], "no Notice is written");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts a Project Manager whose pi exited, commenting on the project's root Bead", () => {
	const m = makeMachine();
	const pmSession = m.addSession(m.project, "2026-12-20T03-00-00-000Z_pm-session.jsonl", "work on the project", Date.now() / 1000 - 1800);
	m.setPanes([{ pane_id: "w1:p9", label: "pm-repo", cwd: m.project, focused: false, agent_status: "unknown", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.seedNoticeStatus("pm-repo");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 1);
	assert.ok(runs[0].includes(`--session ${pmSession}`), `the restart resumes the Project Manager's own conversation: ${runs[0]}`);
	assert.ok(runs[0].includes("project-manager/pm"), `the restart starts through pm: ${runs[0]}`);
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-1", "the restart is commented on the project's root Bead");
	assert.equal(m.notices("pm-repo").length, 1);
	assert.match(m.notices("pm-repo")[0], /carry on from your last instructions/);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /restarted pm-repo/);
});

void test("one pass restarts a stale Project Manager and GM whose pid records predate the pi launcher, each quit and started on its own conversation, told why by Notice, commented on its root Bead and recorded as stale-launcher", () => {
	const m = makeMachine();
	// The launcher was last written an hour ago; each Manager's pid record stands two hours back, so each pi started before it.
	m.setPiLauncher(3600);
	m.listFactoryProject();
	const gmSession = m.addSession(m.projectsDir, "2026-12-20T06-00-00-000Z_gm-stale.jsonl", "talk to the GM", Date.now() / 1000 - 1800);
	const pmSession = m.addSession(m.project, "2026-12-20T06-00-00-000Z_pm-stale.jsonl", "work on the project", Date.now() / 1000 - 1800);

	for (const pid of [7101, 7102]) {
		m.addPidRecord(pid, 7200);
	}

	m.setPanes([
		{ pane_id: "w1:p1", label: "gm", cwd: m.projectsDir, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		{ pane_id: "w1:p2", label: "pm-repo", cwd: m.project, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
	]);
	m.setForeground("w1:p1", "pi", 7101);
	m.setForeground("w1:p2", "pi", 7102);
	m.seedNoticeStatus("gm");
	m.seedNoticeStatus("pm-repo");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 4, `each stale pane is quit and then started: ${runs.join("; ")}`);

	for (const [paneId, session, launcher] of [
		["w1:p1", gmSession, "project-manager/gm"],
		["w1:p2", pmSession, "project-manager/pm"],
	] as const) {
		const mine = runs.filter((call) => call.includes(`pane run ${paneId} `));
		assert.equal(mine.length, 2, `${paneId} is quit and started`);
		assert.match(mine[0], /\/quit$/, "the quit is typed first");
		assert.ok(mine[1].includes(launcher), `the start runs through ${launcher}: ${mine[1]}`);
		assert.ok(mine[1].includes(`--session ${session}`), `the start resumes its own conversation by the full session path: ${mine[1]}`);
	}

	for (const label of ["gm", "pm-repo"]) {
		assert.equal(m.notices(label).length, 1, `${label} gets the stale launcher Notice`);
		assert.match(m.notices(label)[0], /your pi started before the Factory's pi launcher last changed/, "the Notice names why it restarted");
		assert.match(m.notices(label)[0], /restarted you in this pane on your own conversation/, "the Notice says it restarted in its pane on its own conversation");
		assert.match(m.notices(label)[0], /carry on from your last instructions/, "the Notice tells it to carry on");
	}

	assert.equal(m.comments().length, 2, "each restart is commented once");

	for (const [label, bead] of [["gm", "fac-1"], ["pm-repo", "fac-1"]] as const) {
		const comment = m.comments().find((each) => each.text.includes(label));
		assert.ok(comment, `a comment names ${label}: ${JSON.stringify(m.comments())}`);
		assert.equal(comment.bead, bead, `${label}'s restart is commented on ${bead}`);
		assert.match(comment.text, /Watchdog restarted/);
		assert.match(comment.text, /its pi started before the Factory's pi launcher last changed/, "the comment names the stale launcher reason");
	}

	assert.equal(m.log().length, 2, `one watchdog log line per restart and nothing else: ${m.log().join("; ")}`);

	for (const label of ["gm", "pm-repo"]) {
		assert.ok(m.log().some((line) => line.includes(`restarted ${label}`)), `the log carries ${label}'s restart line: ${m.log().join("; ")}`);
	}

	const faults = m.faultInstances();
	assert.equal(faults.length, 2, "each restart records one fault instance");
	assert.deepEqual(faults.map((fault) => fault.pane).sort(), ["gm", "pm-repo"]);

	for (const fault of faults) {
		assert.equal(fault.kind, "stale-launcher", "the fault kind is stale-launcher");
		assert.match(fault.fix, /its pi started before the Factory's pi launcher last changed, so the watchdog restarted it in its pane on its own conversation/, "each instance names what fixed it");
	}

	assert.ok(existsSync(join(m.stampDir, "pm-repo.restarted")), "the restart is stamped as a watchdog restart");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts a stale Epic Manager under its epic and branch on its own conversation, commented on its Epic", () => {
	const m = makeMachine();
	m.setPiLauncher(3600);
	m.addPidRecord(7103, 7200);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi", 7103);
	m.seedNoticeStatus("em-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 2, `the stale Epic Manager is quit and then started: ${runs.join("; ")}`);
	assert.match(runs[0], /\/quit$/, "the quit is typed first");
	assert.ok(runs[1].includes("FACTORY_EM_EPIC=fac-99"), `the Epic Manager relaunches under its epic: ${runs[1]}`);
	assert.ok(runs[1].includes("FACTORY_PM_BRANCH=fac-99-build"), `the Epic Manager relaunches under its branch: ${runs[1]}`);
	assert.ok(runs[1].includes(`--session ${m.emSession}`), `the start resumes its own conversation by the full session path: ${runs[1]}`);
	assert.equal(m.notices("em-repo-fac-99").length, 1);
	assert.match(m.notices("em-repo-fac-99")[0], /your pi started before the Factory's pi launcher last changed/);
	assert.match(m.notices("em-repo-fac-99")[0], /carry on from your last instructions/);
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99", "the restart is commented on the Epic");
	assert.match(m.comments()[0].text, /its pi started before the Factory's pi launcher last changed/);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.equal(m.faultInstances().length, 1);
	assert.equal(m.faultInstances()[0].kind, "stale-launcher");
	assert.equal(m.faultInstances()[0].pane, "em-repo-fac-99");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves a focused stale Manager alone, logging why", () => {
	const m = makeMachine();
	m.setPiLauncher(3600);
	m.addPidRecord(7201, 7200);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: true, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi", 7201);
	m.seedNoticeStatus("em-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no quit and no start reaches a focused pane");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.faultInstances(), [], "no fault instance is recorded for a pane left alone");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99 is focused/, "the one log line names why the stale pane was left alone");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves a stale Manager in a project below the priority floor alone, logging why", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPiLauncher(3600);
	m.addPidRecord(7301, 7200);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi", 7301);
	m.seedNoticeStatus("em-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a stale Manager below the floor is not restarted");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.faultInstances(), [], "no fault instance is recorded for a pane left alone");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /below the priority floor P2/, "the one log line names the floor as the reason");
	assert.match(m.log()[0], /stale/, "the log line names the stale restart it held back");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("a Manager started after the pi launcher was written is left alone silently, with only the nothing-restarted line", () => {
	const m = makeMachine();
	m.setPiLauncher(3600);
	// Its pid record stands half an hour back, after the launcher was written an hour ago: it already runs the new code, as a pane the update restarted does.
	m.addPidRecord(7401, 1800);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi", 7401);
	m.seedNoticeStatus("em-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no quit and no start reaches a fresh Manager");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.faultInstances(), [], "no fault instance is recorded");
	assert.equal(m.log().length, 1, "a fresh Manager draws no line at all, as on a pass that finds nothing");
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts a stale Manager whose last turns all failed though its Epic has no open work and no Notice has waited, on its own conversation as stale-launcher", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "finished work", status: "closed", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	const failedSession = m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-failed-stale.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["error", "error", "error"]);
	// The launcher was last written an hour ago; this pi's pid record stands two hours back, so it started before it though its turns failed and nothing waits for it.
	m.setPiLauncher(3600);
	m.addPidRecord(7501, 7200);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi", 7501);
	m.seedNoticeStatus("em-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 2, `the stale failing Manager is quit and then started though neither open work nor a waited Notice stands: ${runs.join("; ")}`);
	assert.match(runs[0], /\/quit$/, "the quit is typed first");
	assert.ok(runs[1].includes("FACTORY_EM_EPIC=fac-99"), `the Epic Manager relaunches under its epic: ${runs[1]}`);
	assert.ok(runs[1].includes(`--session ${failedSession}`), `the start resumes its own failed conversation by the full session path: ${runs[1]}`);
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the restarted Manager gets only the stale launcher Notice");
	assert.match(m.notices("em-repo-fac-99")[0], /your pi started before the Factory's pi launcher last changed/, "the Notice names the stale launcher why");
	assert.match(m.notices("em-repo-fac-99")[0], /carry on from your last instructions/, "the Notice tells it to carry on");
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99", "the restart is commented on the Epic");
	assert.match(m.comments()[0].text, /its pi started before the Factory's pi launcher last changed/, "the comment names the stale launcher reason");
	assert.equal(m.log().length, 1, `one watchdog log line for the restart and no left-alone line beside it: ${m.log().join("; ")}`);
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.equal(m.faultInstances().length, 1);
	assert.equal(m.faultInstances()[0].kind, "stale-launcher", "the fault kind is stale-launcher, not the failing turns");
	assert.equal(m.faultInstances()[0].pane, "em-repo-fac-99");
	assert.match(m.faultInstances()[0].fix, /its pi started before the Factory's pi launcher last changed, so the watchdog restarted it in its pane on its own conversation/, "the instance names what fixed it");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts a stale GM while the Factory project stands below the priority floor, commented on the Factory project's root Bead", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "factory", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.listFactoryProject();
	// The scratch Factory folder holds a Beads folder, as the real Factory project does, so the floor reading can place its root Bead below the floor.
	mkdirSync(join(m.factoryProject, ".beads"), { recursive: true });
	// The launcher was last written an hour ago; the GM's pid record stands two hours back, so its pi started before it.
	m.setPiLauncher(3600);
	m.addPidRecord(7601, 7200);
	const gmSession = m.addSession(m.projectsDir, "2026-12-20T06-00-00-000Z_gm-stale-below-floor.jsonl", "talk to the GM", Date.now() / 1000 - 1800);
	m.setPanes([{ pane_id: "w1:p1", label: "gm", cwd: m.projectsDir, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi", 7601);
	m.seedNoticeStatus("gm");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 2, `the stale GM is quit and then started though the Factory project stands below the floor: ${runs.join("; ")}`);
	assert.match(runs[0], /pane run w1:p1 \/quit$/, "the quit is typed first");
	assert.ok(runs[1].includes("project-manager/gm"), `the start runs through the GM launcher: ${runs[1]}`);
	assert.ok(runs[1].includes(`--session ${gmSession}`), `the start resumes the GM's own conversation by the full session path: ${runs[1]}`);
	assert.equal(m.notices("gm").length, 1, "the GM gets the stale launcher Notice");
	assert.match(m.notices("gm")[0], /your pi started before the Factory's pi launcher last changed/, "the Notice names why it restarted");
	assert.match(m.notices("gm")[0], /carry on from your last instructions/, "the Notice tells it to carry on");
	assert.equal(m.comments().length, 1, "the GM restart is commented once");
	assert.equal(m.comments()[0].bead, "fac-1", "the GM restart is commented on the Factory project's root Bead");
	assert.match(m.comments()[0].text, /Watchdog restarted gm/);
	assert.match(m.comments()[0].text, /its pi started before the Factory's pi launcher last changed/, "the comment names the stale launcher reason");
	assert.equal(m.log().length, 1, `one watchdog log line for the restart and no held line beside it: ${m.log().join("; ")}`);
	assert.match(m.log()[0], /restarted gm \(gm\)/);
	assert.equal(m.faultInstances().length, 1);
	assert.equal(m.faultInstances()[0].kind, "stale-launcher");
	assert.equal(m.faultInstances()[0].pane, "gm");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone an exited Manager in a project below the priority floor, logging why", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a Manager below the priority floor is not restarted, though its Epic has work in progress");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /below the priority floor P2/, "the log line names the floor as the reason");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts an exited Manager in a project at the priority floor", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 2 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "a project at the floor is woken as today");
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts an exited Manager in a low-priority project on a Mac with no priority floor", () => {
	const m = makeMachine();
	m.setPriorityFloor(null);
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 4 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "with no floor every project is woken, as today");
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone an exited Manager in a paused project, logging why", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "deferred", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 0 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a paused project's Manager is not restarted, however high its priority");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /paused/, "the log line names the pause as the reason");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone an exited Manager in a retired project, logging why", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "closed", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 0 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a retired project's Manager is not restarted");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /retired/, "the log line names the retirement as the reason");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass writes only the nothing-restarted line for an exited Manager in a paused project with no workable Beads", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "deferred", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 0 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "the deferred piece", status: "deferred", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is restarted for a paused project with no workable Beads");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1, "a pane with nothing to carry on is silent, not logged as left alone for its paused project");
	assert.match(m.log()[0], /nothing restarted/);
	assert.doesNotMatch(m.log()[0], /paused/, "the held-project reason is not logged for a pane nothing would have been done to");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass writes only the nothing-restarted line for an exited Manager below the priority floor with no workable Beads", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "the steps after landing", status: "open", issue_type: "task", parent: "fac-99", labels: ["after-landing"], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is restarted below the floor for work a Manager cannot act on");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1, "a pane with nothing to carry on is silent, not logged as left alone for the floor");
	assert.match(m.log()[0], /nothing restarted/);
	assert.doesNotMatch(m.log()[0], /below the priority floor/, "the held-project reason is not logged for a pane nothing would have been done to");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass logs no open work, not the held project, for a stood-still Manager below the floor with nothing to carry on", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "finished work", status: "closed", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-stale.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 2400, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a stood-still session with nothing to carry on is not restarted");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /stood still for 35 minutes/);
	assert.match(m.log()[0], /has no open work and no Notice has waited/);
	assert.doesNotMatch(m.log()[0], /below the priority floor/, "the held-project reason is not logged where no restart would have happened");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass logs no open work, not the held project, for a failing Manager in a paused project with nothing to carry on", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "deferred", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 0 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "finished work", status: "closed", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-failed.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["error", "error", "error"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a failing Manager with nothing to carry on is not restarted and never nudged");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /last turns all ended in a provider error/);
	assert.match(m.log()[0], /has no open work and no Notice has waited/);
	assert.doesNotMatch(m.log()[0], /paused/, "the held-project reason is not logged where no restart would have happened");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone an exited Epic Manager whose Epic holds only deferred and after-landing children", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "the deferred piece", status: "deferred", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
		{ id: "fac-99.2", title: "the steps after landing", status: "open", issue_type: "task", parent: "fac-99", labels: ["after-landing"], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "deferred and after-landing children are work the Epic Manager cannot act on, so it is not restarted to carry on with them");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /nothing restarted/, "an Epic with no workable child is no fault for an exited pi");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts an exited Epic Manager whose Epic has a child in progress", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "the piece under way", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
		{ id: "fac-99.2", title: "the steps after landing", status: "open", issue_type: "task", parent: "fac-99", labels: ["after-landing"], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "a child in progress counts as open work");
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts an exited Epic Manager whose Epic has a blocked child", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "the blocked piece", status: "blocked", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
		{ id: "fac-99.2", title: "the deferred piece", status: "deferred", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "a blocked child counts as open work");
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone an exited Project Manager whose project holds only unstarted backlog", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "backlog", status: "open", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([{ pane_id: "w1:p9", label: "pm-repo", cwd: m.project, focused: false, agent_status: "unknown", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.seedNoticeStatus("pm-repo");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "open but unstarted backlog is not work a Project Manager starts on its own, so it is not restarted for it");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("pm-repo"), [], "no Notice is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts an exited Project Manager whose project holds an answered Ask", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "backlog", status: "open", issue_type: "task", parent: "fac-99", labels: ["answered"], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([{ pane_id: "w1:p9", label: "pm-repo", cwd: m.project, focused: false, agent_status: "unknown", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.seedNoticeStatus("pm-repo");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "an Ask labelled answered counts as open work for the Project Manager that acts on the answer");
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-1", "the restart is commented on the project's root Bead");
	assert.equal(m.notices("pm-repo").length, 1);
	assert.match(m.log()[0], /restarted pm-repo/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass does not nudge an idle Manager in a project below the priority floor, logging why", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.notices("em-repo-fac-99").length, 1, "no watchdog nudge joins the waiting Notice below the floor");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /below the priority floor P2/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass does not cancel a dialog in a project below the priority floor, logging why", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", editorDialog);
	m.setReadAfterEsc("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "no Escape reaches a dialog below the priority floor");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /below the priority floor P2/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass does not hand a blocked pane in a project below the priority floor to triage, logging why", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.piCalls(), [], "a state first seen on this pass starts no triage agent yet");

	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.piCalls(), [], "no triage agent is started below the priority floor");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /below the priority floor P2/);
});

void test("one pass does not hand a stale Run in a project below the priority floor to triage, logging why", () => {
	const m = makeMachine();
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);
	const transcript = m.addTranscript("run-stale-1", 70 * 60);
	m.setArchonRuns([m.runRow({ id: "run-stale-1", status: "running", last_activity_at: isoAgo(70 * 60) })]);
	m.setRunDetail("run-stale-1", { transcript_path: transcript });

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.piCalls(), [], "no triage agent is started for a Run below the priority floor");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone Run run-stale-1/);
	assert.match(m.log()[0], /below the priority floor P2/);
});

void test("one pass restarts an Epic Owner whose pi exited, on its own conversation in its Epic's worktree", () => {
	const m = makeMachine();
	// The Owner's session stands in the shared worktree folder beside the Epic Manager's newest
	// one: the newest file there is the Epic Manager's, so the restart must pick the Owner's own
	// by its first message, as project-manager/em picks a restarted Owner's session.
	const eoSession = m.addSession(m.epicWorktree, "2026-12-20T04-00-00-000Z_eo-own.jsonl", firstMessage("eo", "fac-99"), Date.now() / 1000 - 300);
	m.addSession(m.epicWorktree, "2026-12-20T05-00-00-000Z_em-newest.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 60);
	m.setPanes([{ pane_id: "w1:p8", label: "eo-repo-fac-99", cwd: m.epicWorktree, focused: false, agent_status: "unknown", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.seedNoticeStatus("eo-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 1);
	assert.match(runs[0], /FACTORY_EO_EPIC=fac-99/);
	assert.match(runs[0], /FACTORY_PM_BRANCH=fac-99-build/);
	assert.ok(runs[0].includes(`--session ${eoSession}`), `the restart resumes the Owner's own conversation, not the newest session in the folder: ${runs[0]}`);
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.equal(m.notices("eo-repo-fac-99").length, 1);
	assert.match(m.notices("eo-repo-fac-99")[0], /carry on from your last instructions/);
});

type WatchdogJob = { Label: string; RunAtLoad: boolean; StartInterval: number; ProgramArguments: Array<string> };

/** A guard that checks a number value before the test reads it. */
function isCount(value: unknown): value is number {

	return typeof value === "number";
}

/** A guard that checks the launchd job before the test reads its schedule and program. */
function isWatchdogJob(value: unknown): value is WatchdogJob {

	return (
		typeof value === "object" &&
		value !== null &&
		"Label" in value &&
		"RunAtLoad" in value &&
		"StartInterval" in value &&
		"ProgramArguments" in value &&
		isText(value.Label) &&
		value.RunAtLoad === true &&
		isCount(value.StartInterval) &&
		Array.isArray(value.ProgramArguments) &&
		value.ProgramArguments.every(isText)
	);
}

/** The factory.watchdog launchd job as launchd reads it. */
const watchdogJobAt = (macHome: string): WatchdogJob => {
	const plist = join(macHome, "Library", "LaunchAgents", "factory.watchdog.plist");
	const parsed: unknown = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", plist], { encoding: "utf8" }));

	if (!isWatchdogJob(parsed)) {

		throw new Error("plutil did not print the watchdog job");
	}

	return parsed;
};

void test("install writes the watchdog login job every 2 minutes where the Profile names login-jobs", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const job = watchdogJobAt(mac.home);
		assert.equal(job.Label, "factory.watchdog");
		assert.equal(job.RunAtLoad, true, "the watchdog runs at login");
		assert.equal(job.StartInterval, 120, "the watchdog runs every 2 minutes");
		assert.equal(job.ProgramArguments.length, 1);
		assert.match(job.ProgramArguments[0], /bin\/watchdog$/);
		assert.ok(existsSync(job.ProgramArguments[0]), "the job's program is the installed watchdog");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install keeps the triage definition out of the Managers' agents folder, where a Manager's subagent tool would offer it", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		// A copy an earlier install left in the Managers' folder: a Manager's subagent tool
		// reads that folder, so offering a triage agent there — whose tell_pm, report_pm and
		// look tools do not exist in a Manager's session — would invite a Manager to start
		// an agent that cannot run.
		const factory = join(mac.home, ".local", "share", "factory");
		const managersAgents = join(factory, "pm-agent", "agents");
		mkdirSync(managersAgents, { recursive: true });
		writeFileSync(join(managersAgents, "triage.md"), "a triage definition an earlier install left behind\n");

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(existsSync(join(managersAgents, "triage.md")), false, "the Managers' agents folder holds no triage agent for a Manager's subagent tool to offer, stale copy included");
		assert.ok(existsSync(join(factory, "pi-agent", "agents", "triage.md")), "the triage definition stands in the Run folder at the Factory root, the one place bin/watchdog reads it");
		assert.ok(existsSync(join(managersAgents, "scout.md")), "the Scout still stands in the Managers' agents folder for a Manager's subagent tool");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install writes no watchdog login job where the Profile names no login-jobs", () => {
	const mac = makeMac({});

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(existsSync(join(mac.home, "Library", "LaunchAgents", "factory.watchdog.plist")), false, "a neutral install writes no watchdog job");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("one pass nudges an idle Epic Manager whose Notice stands delivered but not acted on, telling it to take that Notice up", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a nudge types nothing into the pane and restarts nothing");
	assert.equal(m.notices("em-repo-fac-99").length, 2, "the waiting Notice gains one watchdog nudge beside it");
	assert.match(m.notices("em-repo-fac-99")[1], /Watchdog nudge:/);
	assert.match(m.notices("em-repo-fac-99")[1], /take .* up|waiting Notice/i);
	assert.equal(m.comments().length, 1, "the nudge is commented on the Epic");
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /watchdog/i);
	assert.match(m.comments()[0].text, /Notice.*waiting|waiting.*Notice/i);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /nudged em-repo-fac-99/);
	assert.match(m.log()[0], /fac-99/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass nudges an idle Project Manager whose Notice is pending, commenting on the project's root Bead", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.project, "2026-12-20T06-00-00-000Z_pm-idle.jsonl", "work on the project", Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("pm-repo", [{ line: noticeLine(3600, "a report arrived") }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.notices("pm-repo").length, 2, "the pending Notice gains one watchdog nudge beside it");
	assert.match(m.notices("pm-repo")[1], /Watchdog nudge:/);
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-1", "the nudge is commented on the project's root Bead");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /nudged pm-repo/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts an idle Manager whose last turns all ended in a provider error, on its own conversation, and tells it to carry on", () => {
	const m = makeMachine();
	const session = m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-failed.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop", "error", "error", "error"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.seedNoticeStatus("em-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 2, "the live pi is quit first, then the Manager started again in its pane");
	assert.match(runs[0], /^pane run w1:p1 \/quit$/);
	assert.match(runs[1], /^pane run w1:p1 /);
	assert.match(runs[1], /FACTORY_EM_EPIC=fac-99/);
	assert.ok(runs[1].includes(`--session ${session}`), `the restart resumes the failing Manager's own conversation by its full session path: ${runs[1]}`);
	assert.equal(m.notices("em-repo-fac-99").length, 1, "no idle nudge is left beside the carry-on Notice: the restart itself redelivers waiting Notices");
	assert.match(m.notices("em-repo-fac-99")[0], /carry on from your last instructions/);
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /watchdog/i);
	assert.match(m.comments()[0].text, /last turns|provider error/i);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.match(m.log()[0], /fac-99/);
	assert.ok(existsSync(join(m.stampDir, "em-repo-fac-99.restarted")), "the restart is stamped, so a second restart waits ten minutes");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts a Manager whose turns all failed and whose Epic has open work and a Notice that has waited, leaving no nudge beside the carry-on Notice", () => {
	const m = makeMachine();
	const session = m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-failed.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop", "error", "error", "error"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 2, "the restart comes first: the live pi is quit, then the Manager started again in its pane");
	assert.match(runs[0], /^pane run w1:p1 \/quit$/);
	assert.match(runs[1], /^pane run w1:p1 /);
	assert.ok(runs[1].includes(`--session ${session}`), `the restart resumes the failing Manager's own conversation by its full session path: ${runs[1]}`);
	assert.equal(m.notices("em-repo-fac-99").length, 2, "the waited Notice gains only the carry-on Notice");
	assert.match(m.notices("em-repo-fac-99")[1], /carry on from your last instructions/);
	assert.doesNotMatch(m.notices("em-repo-fac-99").join("\n"), /Watchdog nudge:/, "no nudge is left beside the carry-on Notice: a restarted session redelivers its waiting Notices");
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /last turns|provider error/i);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.doesNotMatch(m.log()[0], /nudged/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a working Manager with a long command open, even with failed turns and a waiting Notice, and an idle Manager with nothing waiting", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T05-40-00-000Z_em-working.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1200, ["error", "error", "error"]);
	m.addSessionWithTurns(m.project, "2026-12-20T06-00-00-000Z_pm-quiet.jsonl", "work on the project", Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" },
		{ pane_id: "w1:p2", label: "pm-repo", cwd: m.project, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
	]);
	m.setForeground("w1:p1", "pi");
	m.setNotices("em-repo-fac-99", [{ line: "2026-12-20 05:00 a Run landed", status: "delivered" }]);
	m.setNotices("pm-repo", [{ line: "2026-12-20 05:00 an old report", status: "acted on" }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "neither Manager is restarted");
	assert.deepEqual(m.notices("em-repo-fac-99"), ["2026-12-20 05:00 a Run landed"], "the working Manager gets no nudge");
	assert.deepEqual(m.notices("pm-repo"), ["2026-12-20 05:00 an old report"], "the idle Manager whose Notice was acted on gets no nudge");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "a pass that leaves both alone writes its one nothing-found line");
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone an idle Manager whose last two turns failed but not three", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-two-failed.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop", "error", "error"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "two failed turns alone do not restart a Manager");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves a focused failing Manager alone under the restart rules", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-failed.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["error", "error", "error"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: true, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no /quit or start command reaches the focused pane");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99 is focused/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass sends no second nudge while a watchdog nudge itself still waits", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [
		{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 },
		{ line: noticeLine(1800, "Watchdog nudge: a Notice waits for you; take it up."), status: "delivered", ageSeconds: 1800 },
	]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.notices("em-repo-fac-99").length, 2, "the waiting nudge is not repeated");
	assert.deepEqual(m.comments(), [], "no second Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("a nudge whose Notice cannot be left is recorded as a nudge not left", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);
	m.blockNoticeFile("em-repo-fac-99");
	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a nudge restarts nothing");
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /Notice.*could not be left/);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /nudged em-repo-fac-99/);
	assert.match(m.log()[0], /could not be left/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a Manager whose Notice has just arrived, delivered a moment ago or pending a moment ago", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.addSessionWithTurns(m.project, "2026-12-20T06-00-00-000Z_pm-idle.jsonl", "work on the project", Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		{ pane_id: "w1:p2", label: "pm-repo", cwd: m.project, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
	]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(10, "a Run landed"), status: "delivered", ageSeconds: 10 }]);
	m.setNotices("pm-repo", [{ line: noticeLine(10, "a report arrived") }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.notices("em-repo-fac-99").length, 1, "a Notice delivered a moment ago gets no nudge: its turn may just be starting");
	assert.equal(m.notices("pm-repo").length, 1, "a Notice pending a moment ago gets no nudge: its reader picks it up within the second");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "a just-arrived Notice is no fault yet, so the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a Manager a second status read finds working, though the pane list it opened with named it idle", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);
	m.setPaneGet("w1:p1", "working");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.ok(m.herdrCalls().includes("pane get w1:p1"), "the pane's status is read again right before any nudge");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "a Manager now working gets no nudge");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /no longer idle/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a focused idle Manager with a Notice waiting, logging why", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: true, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the focused pane gets no nudge: the person there may have stopped its turn on purpose");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99 is focused/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts a Manager whose turns all failed but whose Epic has no open work and whose Notice has waited, and does not nudge it", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "finished work", status: "closed", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-failed.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["error", "error", "error"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 2, "a waited Notice is something to carry on, so the failing Manager is restarted even with no open work");
	assert.match(runs[0], /^pane run w1:p1 \/quit$/);
	assert.match(runs[1], /^pane run w1:p1 /);
	assert.match(runs[1], /FACTORY_EM_EPIC=fac-99/);
	assert.equal(m.notices("em-repo-fac-99").length, 2, "the waited Notice gains only the carry-on Notice beside it, never a nudge");
	assert.match(m.notices("em-repo-fac-99")[1], /carry on from your last instructions/);
	assert.doesNotMatch(m.notices("em-repo-fac-99")[1], /Watchdog nudge:/);
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.doesNotMatch(m.log()[0], /nudged/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a Manager whose turns all failed but whose Epic has no open work and no Notice has waited for it, logging why", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "finished work", status: "closed", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-failed.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["error", "error", "error"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a failing Manager with neither open work nor a Notice that has waited is not restarted: it has nothing to carry on");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /last turns all ended in a provider error/);
	assert.match(m.log()[0], /no open work/);
	assert.match(m.log()[0], /no Notice has waited/, "the log line names the real reason: neither open work nor a waited Notice gives it anything to carry on");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass cancels an input prompt no Ask shows the person, such as a Prompt Shaper round, once the same dialog stood on the previous pass, and tells the Manager to carry on", () => {
	const m = makeMachine();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", editorDialog);
	m.setReadAfterEsc("w1:p1", plainEditor);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a dialog first seen on this pass is left for the next pass: it has not waited two minutes yet");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written on the first sighting");
	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call === "pane send-keys w1:p1 esc"), ["pane send-keys w1:p1 esc"], `the unseen input prompt is cancelled once with Escape: ${m.herdrCalls().join("; ")}`);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no restart command is typed into the pane");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the Manager is told by one Notice beside nothing else, once Escape closed the dialog");
	assert.match(m.notices("em-repo-fac-99")[0], /carry on from your last instructions/);
	assert.equal(m.comments().length, 1, "the cancellation is commented on the Epic");
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /watchdog/i);
	assert.match(m.comments()[0].text, /cancelled/);
	assert.match(m.comments()[0].text, /input prompt/);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /cancelled em-repo-fac-99/);
	assert.match(m.log()[0], /fac-99/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a dialog pane an open Human gate names, though herdr names the pane blocked", () => {
	const m = makeMachine();
	m.setGate("em-repo-fac-99", "fac-99.1", "run-gate");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", selectorDialog);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a gate Ask naming this pane is shown to the person, so its pane is never sent Escape");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is typed into the pane");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "waiting on a visible gate is no fault, so the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a dialog pane an open Ask on a closed Bead names, though herdr names the pane blocked", () => {
	const m = makeMachine();
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "closed", issue_type: "task", parent: "fac-99", labels: ["waiting-on-human"], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setAskComment("fac-99.1", "em-repo-fac-99");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", selectorDialog);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "factory asks still lists an Ask on a closed Bead, so its pane is never sent Escape");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is typed into the pane");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "waiting on a visible Ask is no fault, so the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass cancels no dialog when factory asks exits nonzero after a partial list, and logs why", () => {
	// The sleeping bd export read is cut off at factory asks' one-read limit, so the
	// command prints what it read and exits nonzero: that partial list must never be
	// read as no Ask waiting, or the pass would cancel a dialog the person may own.
	const m = makeMachine();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", selectorDialog);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.setPassEnv({ BD_ASK_SLEEP_SECONDS: "30", FACTORY_ASKS_READ_TIMEOUT_SECONDS: "1" });
	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a partial Asks list cancels no dialog");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is typed into the pane");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.match(m.log().join("\n"), /open Asks could not be read, so its dialog was left alone/, "the log says why the dialog was left alone");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

/** A guard that checks a thrown process error before the test reads its code. */
function isProcessError(error: unknown): error is { code: string } {
	return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string";
}

/** Whether `pid` no longer names a running process. */
function pidGone(pid: number): boolean {
	try {
		process.kill(pid, 0);

		return false;
	} catch (error) {
		return isProcessError(error) && error.code === "ESRCH";
	}
}

void test("one pass cancels no dialog when its factory asks lookup outlasts its limit, and logs why", () => {
	const m = makeMachine();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", selectorDialog);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.setPassEnv({ BD_ASK_SLEEP_SECONDS: "30", FACTORY_WATCHDOG_ASKS_TIMEOUT_SECONDS: "2" });
	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a lookup that outlasts its limit cancels no dialog");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is typed into the pane");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.match(m.log().join("\n"), /open Asks could not be read, so its dialog was left alone/, "the log says why the dialog was left alone");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");

	// The lookup stopped at the watchdog's limit is SIGTERMed, not SIGKILLed, so
	// factory asks' own handler ends the sleeping bd read it had running: no bd
	// is left queued on the project's lock behind the stopped lookup.
	const sleepPids = existsSync(m.askSleepPidFile)
		? readFileSync(m.askSleepPidFile, "utf8").split("\n").filter(Boolean).map(Number)
		: [];

	assert.ok(sleepPids.length >= 1, "the sleeping bd read ran under factory asks during the pass");

	const deadline = Date.now() + 2000;

	while (Date.now() < deadline && !sleepPids.every(pidGone)) {
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
	}

	assert.ok(sleepPids.every(pidGone), "no sleeping bd is left behind the lookup the watchdog stopped at its limit");
});

void test("one pass hands no blocked pane to triage when factory asks exits nonzero after a partial list, and logs why", () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	m.setPassEnv({ BD_ASK_SLEEP_SECONDS: "30", FACTORY_ASKS_READ_TIMEOUT_SECONDS: "1" });
	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	assert.deepEqual(m.triageCalls(), [], "missing Asks hand no pane to triage");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.match(m.log().join("\n"), /open Asks could not be read, so its blocked state was left alone/, "the log says why the pane was left alone");
});

void test("one pass hands no paused Run to triage when factory asks exits nonzero after a partial list, and logs why", () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", plainEditor);
	m.setArchonRuns([m.runRow({ id: "run-paused-1", status: "paused", last_activity_at: isoAgo(1800) })]);
	m.setPassEnv({ BD_ASK_SLEEP_SECONDS: "30", FACTORY_ASKS_READ_TIMEOUT_SECONDS: "1" });

	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	assert.deepEqual(m.triageCalls(), [], "missing Asks hand no gate to triage");
	assert.deepEqual(m.notices("pm-factory"), [], "no Notice reaches the Factory Project Manager");
	assert.match(m.log().join("\n"), /Run run-paused-1's open Asks could not be read, so it was left alone/, "the log says why the Run was left alone");
});

void test("one pass leaves alone and logs a dialog still showing after Escape, recording no cancellation", () => {
	const m = makeMachine();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", editorDialog);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call === "pane send-keys w1:p1 esc"), ["pane send-keys w1:p1 esc"], "Escape is sent once at the aged dialog");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is typed into the pane");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "the Manager is not told to carry on from a prompt that still stands");
	assert.deepEqual(m.comments(), [], "no cancellation is commented on for a dialog still showing");
	assert.equal(m.log().length, 2, "the pane left alone and the chronic report that could not be sent are each one log line");
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /still showing/);
	assert.match(m.log()[1], /chronic fault.*could not be reported to the Factory's Project Manager/, "a prompt still showing after Escape is chronic from its first instance, and with no Factory project listed the report cannot be sent");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts a Manager marked working whose session file stood still 35 minutes, on its own conversation, and tells it to carry on", () => {
	const m = makeMachine();
	const session = m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-stale.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 2400, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.seedNoticeStatus("em-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const runs = m.herdrCalls().filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 2, "the live pi is quit first, then the Manager started again in its pane");
	assert.match(runs[0], /^pane run w1:p1 \/quit$/);
	assert.match(runs[1], /^pane run w1:p1 /);
	assert.match(runs[1], /FACTORY_EM_EPIC=fac-99/);
	assert.ok(runs[1].includes(`--session ${session}`), `the restart resumes the stale Manager's own conversation by its full session path: ${runs[1]}`);
	assert.equal(m.notices("em-repo-fac-99").length, 1);
	assert.match(m.notices("em-repo-fac-99")[0], /carry on from your last instructions/);
	assert.equal(m.comments().length, 1, "the restart is commented on the Epic");
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /watchdog/i);
	assert.match(m.comments()[0].text, /stood still/);
	assert.match(m.comments()[0].text, /35 minutes/);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.match(m.log()[0], /fac-99/);
	assert.ok(existsSync(join(m.stampDir, "em-repo-fac-99.restarted")), "the restart is stamped, so a second restart waits ten minutes");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a Manager marked working whose session file moved 20 minutes ago", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-busy.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1200, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "a session that moved 20 minutes ago may still be running one long command, so nothing is restarted");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "a working Manager inside the bound is no fault, so the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a dialog still standing in a focused pane, logging why", () => {
	const m = makeMachine();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: true, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", editorDialog);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "the person at a focused pane can see the prompt and answer it");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99 is focused/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a stale working Manager whose dialog still shows after Escape, never typing /quit into the dialog", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-stale.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 2400, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", selectorDialog);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call === "pane send-keys w1:p1 esc"), ["pane send-keys w1:p1 esc"], "the dialog is cancelled before any restart is typed");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no /quit or start command reaches a pane whose dialog still shows: the text would go into the dialog");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 2, "the pane left alone and the chronic report that could not be sent are each one log line");
	assert.match(m.log()[0], /left alone em-repo-fac-99/);
	assert.match(m.log()[0], /dialog/);
	assert.match(m.log()[0], /still showing/);
	assert.match(m.log()[1], /chronic fault.*could not be reported to the Factory's Project Manager/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass restarts a stale working Manager once Escape closes its dialog, the Escape sent before /quit", () => {
	const m = makeMachine();
	const session = m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-stale.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 2400, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", selectorDialog);
	m.setReadAfterEsc("w1:p1", plainEditor);
	m.seedNoticeStatus("em-repo-fac-99");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const calls = m.herdrCalls();
	const escAt = calls.indexOf("pane send-keys w1:p1 esc");
	const quitAt = calls.indexOf("pane run w1:p1 /quit");
	assert.ok(escAt >= 0 && quitAt > escAt, `Escape closes the dialog before /quit is typed: ${calls.join("; ")}`);
	const runs = calls.filter((call) => call.startsWith("pane run "));
	assert.equal(runs.length, 2, "the live pi is quit first, then the Manager started again in its pane");
	assert.ok(runs[1].includes(`--session ${session}`), `the restart resumes the stale Manager's own conversation: ${runs[1]}`);
	assert.equal(m.notices("em-repo-fac-99").length, 1);
	assert.match(m.notices("em-repo-fac-99")[0], /carry on from your last instructions/);
	assert.equal(m.comments().length, 1);
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /stood still/);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /restarted em-repo-fac-99/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("two passes send no Escape to a working Manager whose transcript holds a submit and cancel line above its empty editor", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-busy.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 60, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", transcriptAboveEditor);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);

	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a hint-like line in the transcript above the editor is not pi's dialog overlay at the bottom of the screen, so no Escape aborts its live turn");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is typed into the pane");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "a working Manager is no fault, so the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass sends no key to a focused stale working Manager showing a dialog", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-stale.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 2400, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: true, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", selectorDialog);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "no key ever goes to a focused pane, so no Escape is typed into the person's dialog");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no /quit is typed into the dialog either");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /left alone em-repo-fac-99 is focused/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone an anchored dialog whose session moved between the two passes that saw it", () => {
	const m = makeMachine();
	const session = m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-live.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 300, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", editorDialog);
	m.setReadAfterEsc("w1:p1", plainEditor);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a dialog first seen on this pass is left for the next pass");
	const moved = Date.now() / 1000;
	utimesSync(session, moved, moved);

	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a live turn writes to its session between passes, so a dialog whose session moved is not a Manager waiting on input and gets no Escape");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is typed into the pane");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "a moved session is no fault, so the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("two passes send no Escape to an unfocused working Manager whose main editor holds a submit and cancel draft", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-draft.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 60, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", draftInEditor);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);

	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a person's draft in the main editor is not pi's input dialog, whose hint line is its exact enter submit and escape cancel line, so no Escape aborts the Manager's work");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is typed into the pane");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "a working Manager holding a draft is no fault, so the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass cancels a pi text input dialog that stood on the previous pass with its session unmoved, and tells the Manager to carry on", () => {
	const m = makeMachine();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", inputDialog);
	m.setReadAfterEsc("w1:p1", plainEditor);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a dialog first seen on this pass is left for the next pass: it has not waited two minutes yet");
	const result = m.agedSecondRun("em-repo-fac-99");

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call === "pane send-keys w1:p1 esc"), ["pane send-keys w1:p1 esc"], "the text input dialog is cancelled once with Escape");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no restart command is typed into the pane");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the Manager is told by one Notice, once Escape closed the dialog");
	assert.match(m.notices("em-repo-fac-99")[0], /carry on from your last instructions/);
	assert.equal(m.comments().length, 1, "the cancellation is commented on the Epic");
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /cancelled/);
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /cancelled em-repo-fac-99/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass sends no Escape and no restart to a stale working Manager whose main editor holds typed text", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-stale-draft.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 2400, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", draftInEditor);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "the typed-text restart rule is weighed before any key, so no Escape goes into a pane holding a person's draft");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no /quit or start command reaches a pane holding typed text");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /typed text/, "the pane is left alone for its typed text, and the log line says so");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("one pass leaves alone a stale working Manager whose dialog cancellation is inside the ten minute cooldown, logging the skipped cancellation", () => {
	const m = makeMachine();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-stale-cooldown.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 2400, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", selectorDialog);
	m.stampCancelled("em-repo-fac-99", 60);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane send-keys ")), [], "a cancellation inside the ten minute cooldown sends no Escape");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "no /quit is typed into a dialog that still stands");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1);
	assert.match(m.log()[0], /cancellation was skipped/);
	assert.match(m.log()[0], /within 10 minutes/);
	assert.doesNotMatch(m.log()[0], /after Escape/, "no Escape was sent, so the log line never says the dialog still shows after Escape");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("a third instance of one fault kind within 24 hours sends exactly one report-pm to the Factory Project Manager naming the kind, each instance and what fixed it", () => {
	const m = makeMachine();
	m.listFactoryProject();
	m.setPanes([m.targetPane, m.factoryPmPane]);

	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.deepEqual(m.notices("pm-factory"), [], "one instance reports nothing");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.deepEqual(m.notices("pm-factory"), [], "two instances in 24 hours report nothing");

	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "the third instance sends exactly one report to the Factory Project Manager");
	assert.equal(m.accumulated().length, 1, "the one report went through report-pm, which saves its copy for the GM");
	const report = m.notices("pm-factory")[0];
	assert.match(report, /chronic fault/i);
	assert.match(report, /Manager pi exited with open work/, "the report names the fault kind");
	assert.match(report, /manager-pi-exited/, "the report names the kind's label slug, so the Project Manager can label the Bead it files");
	assert.equal(report.match(/em-repo-fac-99/g)?.length ?? 0, 3, "the report names each instance's pane");
	assert.equal(report.match(/restarted it in its pane on its own conversation/g)?.length ?? 0, 3, "the report names what fixed each instance");
	assert.match(report, /watchdog-chronic:manager-pi-exited/, "the report says which label the Bead filed for it carries");
	assert.match(m.log().join("\n"), /reported chronic fault/, "the watchdog log says the chronic fault was reported");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("repeats of a chronic kind while the Bead filed for it stays open send nothing and do not count toward a new report once that Bead closes", () => {
	const m = makeMachine();
	m.listFactoryProject();
	m.setPanes([m.targetPane, m.factoryPmPane]);

	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "the third instance reported the chronic kind once");

	// The Factory Project Manager files one Bead for the kind, labelled as the report names and created after that report, as a filed Bead is, and it stays open.
	const filedAt = new Date().toISOString();
	const filedBead = (status: string): Bead => ({ id: "fac-77", title: "Manager pi exited with open work, three times in 24 hours", status, issue_type: "task", parent: "fac-1", labels: ["watchdog-chronic:manager-pi-exited"], created_at: filedAt });
	m.setBeads([...defaultBeads(), filedBead("open")]);

	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "a fourth instance sends nothing while the filed Bead stays open");
	assert.equal(m.accumulated().length, 1, "no second report goes through report-pm either");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "a fifth instance sends nothing while the filed Bead stays open");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "a sixth instance sends nothing while the filed Bead stays open");

	// That Bead closes. The repeats recorded while it stood open do not count toward a new report: a new run of three must gather from this instance on.
	m.setBeads([...defaultBeads(), filedBead("closed")]);

	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "the first instance after the filed Bead closes reports nothing yet");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "the second instance after it closes reports nothing yet");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 2, "the third instance after it closes reports the kind again, once");
	assert.equal(m.accumulated().length, 2);
	const second = m.notices("pm-factory")[1];
	assert.equal(second.match(/em-repo-fac-99/g)?.length ?? 0, 3, "the second report names the three new instances and none from the old run");
	assert.match(m.log().join("\n"), /reported chronic fault/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("a chronic kind whose filed Bead has closed reports again, then sends no third report while only that closed Bead stands, and reports once more after a newer labelled Bead closes", () => {
	const m = makeMachine();
	m.listFactoryProject();
	m.setPanes([m.targetPane, m.factoryPmPane]);

	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "the third instance reported the chronic kind once");

	// The Factory Project Manager files a Bead for that report, created after it, and then closes it; three new instances report the kind again.
	const firstFiledAt = new Date().toISOString();
	const firstBead = (status: string): Bead => ({ id: "fac-77", title: "Manager pi exited with open work, three times in 24 hours", status, issue_type: "task", parent: "fac-1", labels: ["watchdog-chronic:manager-pi-exited"], created_at: firstFiledAt });
	m.setBeads([...defaultBeads(), firstBead("open")]);
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "an instance while the filed Bead stays open sends nothing");
	m.setBeads([...defaultBeads(), firstBead("closed")]);
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "the first instance after the filed Bead closes reports nothing yet");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 1, "the second instance after it closes reports nothing yet");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 2, "the third instance after it closes reports the kind again, once");
	assert.equal(m.accumulated().length, 2);

	// Only that first, already closed Bead carries the label now, and it was created before this second report, so it cannot end it: later instances send no third report, however often the fault recurs.
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 2, "the first instance after the second report sends nothing while no Bead filed for it stands");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 2, "the second instance after the second report sends nothing either");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 2, "the third instance after the second report still sends no third report");
	assert.equal(m.accumulated().length, 2, "no third report goes through report-pm either");

	// The Factory Project Manager files a newer Bead for the second report, created after it, and closes it; three new instances then report once more.
	const secondFiledAt = new Date().toISOString();
	const secondBead = (status: string): Bead => ({ id: "fac-78", title: "Manager pi exited with open work, three times in 24 hours again", status, issue_type: "task", parent: "fac-1", labels: ["watchdog-chronic:manager-pi-exited"], created_at: secondFiledAt });
	m.setBeads([...defaultBeads(), firstBead("closed"), secondBead("open")]);
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 2, "an instance while the newer filed Bead stays open sends nothing");
	m.setBeads([...defaultBeads(), firstBead("closed"), secondBead("closed")]);
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 2, "the first instance after the newer Bead closes reports nothing yet");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 2, "the second instance after the newer Bead closes reports nothing yet");
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.equal(m.notices("pm-factory").length, 3, "the third instance after the newer Bead closes reports the kind once more");
	assert.equal(m.accumulated().length, 3);
	const third = m.notices("pm-factory")[2];
	assert.equal(third.match(/em-repo-fac-99/g)?.length ?? 0, 3, "the third report names the three new instances and none from the old runs");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("a fault kind needing a change to the Factory machinery is reported at its first instance", () => {
	const m = makeMachine();
	m.listFactoryProject();
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", editorDialog);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.notices("pm-factory"), [], "a dialog first seen on this pass is no instance yet");

	const result = m.agedSecondRun("em-repo-fac-99");
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call === "pane send-keys w1:p1 esc"), ["pane send-keys w1:p1 esc"], "Escape is sent once at the aged dialog and the prompt still shows");
	assert.equal(m.notices("pm-factory").length, 1, "the first instance of this kind is reported at once, with no waiting for a pattern");
	assert.equal(m.accumulated().length, 1, "the report went through report-pm");
	const report = m.notices("pm-factory")[0];
	assert.match(report, /Manager waiting on an input prompt that still showed after Escape/, "the report names the fault kind");
	assert.match(report, /needs a change to the Factory's machinery/, "the report says the kind needs a machinery change");
	assert.match(report, /em-repo-fac-99/, "the report names the instance's pane");
	assert.match(report, /Escape was sent but the prompt still showed/, "the report names what was tried for the instance");
	assert.match(m.log().join("\n"), /reported chronic fault/);
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("three instances of one fault kind spread over more than 24 hours send nothing", () => {
	const m = makeMachine();
	m.listFactoryProject();
	m.setPanes([m.targetPane, m.factoryPmPane]);

	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.deepEqual(m.notices("pm-factory"), [], "one instance reports nothing");

	// The scratch fault log is aged as a day passing between passes would age it: the first instance stands 26 hours back, outside any 24-hour window the next creates.
	m.shiftFaultLogBack(26 * 3600);
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.deepEqual(m.notices("pm-factory"), [], "the second instance is alone in its 24 hours, the first having aged out");

	m.shiftFaultLogBack(13 * 3600);
	m.exitedRestartPass("em-repo-fac-99", "w1:p1");
	assert.deepEqual(m.notices("pm-factory"), [], "three instances with no three inside one 24 hours report nothing");
	assert.deepEqual(m.accumulated(), [], "no report went through report-pm");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("a nudge whose Notice cannot be left counts as an instance of its kind, and the chronic report names that nothing fixed each such instance", () => {
	const m = makeMachine();
	m.listFactoryProject();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);
	m.blockNoticeFile("em-repo-fac-99");

	const pass = (): void => {
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(m.log().join("\n"), /nudged em-repo-fac-99/);
		assert.match(m.log().join("\n"), /could not be left/, "each pass tried the nudge and its Notice could not be left");
	};

	pass();
	assert.deepEqual(m.notices("pm-factory"), [], "one unfixed nudge instance reports nothing");
	pass();
	assert.deepEqual(m.notices("pm-factory"), [], "two unfixed nudge instances report nothing");
	pass();
	assert.equal(m.notices("pm-factory").length, 1, "the third unfixed nudge instance sends exactly one report");
	assert.equal(m.accumulated().length, 1, "the report went through report-pm");
	const report = m.notices("pm-factory")[0];
	assert.match(report, /Manager idle while a Notice waited for it/, "the report names the fault kind");
	assert.equal(report.match(/nothing fixed it/g)?.length ?? 0, 3, "the report names, for each instance, that nothing fixed it");
	assert.deepEqual(m.piCalls(), [], "a pass makes no model call");
});

void test("a blocked Manager with no dialog and no Ask naming it, standing two passes with open work, starts one detached triage agent on the watchdog Chain holding exactly the read tools plus tell_pm, report_pm and look, and a later pass records its exactly one Notice to that Manager", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.triageCalls(), [], "a state first seen on this pass starts no triage agent yet");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written on the first sighting");

	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	await m.waitForTriageCalls(1);
	const calls = m.triageCalls();
	assert.equal(calls.length, 1, "the aged unclassified fault starts exactly one triage agent");
	assert.ok(calls[0].includes("chain/watchdog"), `the triage agent runs on the watchdog Chain: ${calls[0].join(" ")}`);
	assert.equal(calls[0].includes("--no-extensions"), false, `the triage agent starts with extension discovery on, so the Managers' folder loads pi-chains and its providers as it does for an Epic Manager: ${calls[0].join(" ")}`);
	assert.ok(calls[0].some((arg) => arg.includes("triage-tools.ts")), `the triage agent loads its own small extension file: ${calls[0].join(" ")}`);
	assert.ok(calls[0].includes("read,grep,find,ls,tell_pm,report_pm,look"), `the triage agent is started with read tools plus tell_pm, report_pm and look only: ${calls[0].join(" ")}`);
	assert.match(m.log().join("\n"), /started triage agent for em-repo-fac-99/, "the starting pass goes on without waiting for the agent and logs that it started");

	await m.finishTriage();

	assert.deepEqual([...m.triageTools()].sort(), ["find", "grep", "look", "ls", "read", "report_pm", "tell_pm"], "the session's active tools are exactly the read tools plus tell_pm, report_pm and look, with no bash, edit, write, land or answer tool");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "exactly one Notice reaches the Manager that owns the stuck work");
	assert.match(m.notices("em-repo-fac-99")[0], /triage/i);
	assert.match(m.notices("em-repo-fac-99")[0], /blocked/);
	assert.deepEqual(m.notices("pm-factory"), [], "the Factory Project Manager gets no Notice for work this Manager owns");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "nothing is typed into a pane and nothing is restarted");
	assert.equal(m.comments().length, 1, "the triage outcome is commented on the Epic");
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /triage/i);
	assert.match(m.comments()[0].text, /sent one Notice to em-repo-fac-99/, "the comment says who got the Notice, from the evidence the Notice tool recorded");
	assert.match(m.log().join("\n"), /triaged em-repo-fac-99/);
	assert.match(m.log().join("\n"), /sent one Notice to em-repo-fac-99/);
	assert.match(m.log().join("\n"), /fac-99/);

	m.clearPassFiles();
	const again = m.run();
	assert.equal(again.status, 0, again.stderr || again.stdout);
	assert.equal(m.triageCalls().length, 0, "the same fault whose Notice was sent is not handed again within a day: this pass starts no agent");
	assert.match(m.log().join("\n"), /already handed to a triage agent within 24 hours/);
});

void test("a Manager in a herdr status no rule names, standing two passes with open work, starts one triage agent, and a later pass records its exactly one Notice to the Factory's Project Manager", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "mystery", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.triageCalls(), [], "a state first seen on this pass starts no triage agent yet");

	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);
	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the aged unclassified fault starts exactly one triage agent");

	await m.finishTriage();

	assert.equal(m.notices("pm-factory").length, 1, "exactly one Notice reaches the Factory Project Manager when the machinery is at fault");
	assert.match(m.notices("pm-factory")[0], /triage/i);
	assert.match(m.notices("pm-factory")[0], /mystery/, "the Notice names the status no rule names");
	assert.equal(m.accumulated().length, 1, "the Notice went through report-pm, which saves its copy for the GM");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "the Manager whose pane stands in the unnamed state gets no Notice for a machinery fault");
	assert.equal(m.comments().length, 1, "the triage outcome is commented on the Epic");
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.ok(m.comments()[0].text.includes(`sent one Notice to the Project Manager of ${m.factoryProject}`), "the comment names the project folder the report_pm evidence recorded, from the evidence the Notice tool recorded");
	assert.match(m.log().join("\n"), /triaged em-repo-fac-99/);
	assert.ok(m.log().join("\n").includes(`sent one Notice to the Project Manager of ${m.factoryProject}`), "the log line names the project folder the report_pm evidence recorded");
});

void test("a blocked Manager an open Ask names is left alone silently, with no triage agent started", () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setGate("em-repo-fac-99", "fac-99.1", "run-gate");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	assert.deepEqual(m.triageCalls(), [], "its wait is shown to the person as an Ask, so it is no unclassified fault");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/);
});

void test("a fault already handed to a detached triage agent is not handed again while that agent runs, the starting pass does not wait for it, and a later pass records its outcome as a comment and a log line", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.triageCalls(), [], "a state first seen on this pass starts no triage agent yet");

	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	m.holdTriage();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);
	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the first aged pass started its triage agent and returned without waiting for the held model to reply");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "the held agent has sent nothing yet");
	assert.deepEqual(m.comments(), [], "no outcome is recorded while the agent still runs");
	assert.match(m.log().join("\n"), /started triage agent for em-repo-fac-99/);

	const second = m.run();
	assert.equal(second.status, 0, second.stderr || second.stdout);
	assert.equal(m.triageCalls().length, 1, "the fault already handed to triage is not handed again while that agent runs");
	assert.match(m.log().join("\n"), /already handed to a triage agent that is still running/);
	assert.deepEqual(m.comments(), [], "still no outcome is recorded while the agent runs");

	m.releaseTriage();
	await m.finishTriage();

	assert.equal(m.triageCalls().length, 1, "exactly one triage agent ran for the fault");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "exactly one Notice was sent");
	assert.equal(m.comments().length, 1, "the triage outcome is commented on the Epic");
	assert.equal(m.comments()[0].bead, "fac-99");
	assert.match(m.comments()[0].text, /triage/i);
	assert.match(m.comments()[0].text, /sent one Notice to em-repo-fac-99/);
	assert.match(m.log().join("\n"), /triaged em-repo-fac-99/, "the triage outcome is one line in the watchdog log");
});

void test("a triage agent that ends saying no Notice was sent is recorded from the evidence file as sending none, is not handed the same fault again for 30 minutes, and its next none-sent outcome is logged with no second comment", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.sendNoNotice();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);
	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the aged fault starts one triage agent");

	await m.finishTriage();

	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice reached the Manager");
	assert.deepEqual(m.notices("pm-factory"), [], "no Notice reached the Factory Project Manager either");
	assert.equal(m.comments().length, 1, "the outcome is still commented on the Epic");
	assert.match(m.comments()[0].text, /no Notice is known to have been sent/, "the comment says plainly that none was sent, because the evidence file holds no Notice");
	assert.match(m.comments()[0].text, /none was sent/, "the comment carries the agent's own reason");
	assert.match(m.log().join("\n"), /sent no Notice/, "the log line says no Notice was sent");

	const tooSoon = m.run();
	assert.equal(tooSoon.status, 0, tooSoon.stderr || tooSoon.stdout);
	assert.equal(m.triageCalls().length, 1, "the same fault whose triage sent nothing is not handed again within 30 minutes: this pass starts no agent");
	assert.match(m.log().join("\n"), /sent no Notice at its last triage within 30 minutes/);

	m.ageTriageNoneSent("em-repo-fac-99", 31 * 60);
	const retry = m.run();
	assert.equal(retry.status, 0, retry.stderr || retry.stdout);
	await m.waitForTriageCalls(2);
	assert.equal(m.triageCalls().length, 2, "once 30 minutes have passed with no Notice sent, the fault is handed to a triage agent again");

	await m.runUntilLog("triage for em-repo-fac-99 (em) for fac-99 sent no Notice", 2);

	assert.equal(m.comments().length, 1, "the second none-sent outcome leaves no second comment on the Epic within 24 hours");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "still no Notice reached the Manager");
});

void test("a Manager pane whose read fails is skipped and logged, and never reaches triage", () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setReadUnreadable("w1:p1");

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	assert.deepEqual(m.triageCalls(), [], "a read that cannot answer leaves the pane alone: no triage agent is started for it");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is written");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.log().length, 1, "the pane left alone is one log line");
	assert.match(m.log()[0], /could not be read/, "the log line says the pane could not be read");
});

void test("at most one triage agent runs at a time: a second unclassified fault waits for a later pass, logged, and is triaged once the first agent has ended", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" },
		{ pane_id: "w1:p3", label: "em-repo-fac-98", cwd: m.epic98Worktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" },
	]);
	m.setRead("w1:p1", plainEditor);
	m.setRead("w1:p3", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.ageTriageSeen("em-repo-fac-98", 300);
	m.clearPassFiles();
	m.holdTriage();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);

	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "only one triage agent is started while it runs");
	assert.match(m.log().join("\n"), /started triage agent for em-repo-fac-99/);
	assert.match(m.log().join("\n"), /em-repo-fac-98.*waits for a later pass/, "the second fault is logged as waiting for a later pass");
	assert.deepEqual(m.notices("em-repo-fac-98"), [], "the second fault gets no Notice yet");

	m.releaseTriage();
	await m.finishTriage(2);

	assert.equal(m.triageCalls().length, 2, "each fault gets its own triage agent, one at a time");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the first fault's Manager got its Notice");
	assert.equal(m.notices("em-repo-fac-98").length, 1, "the second fault's Manager got its Notice");
	assert.equal(m.comments().length, 2, "both outcomes are commented");
});

void test("look refuses factory land, factory answer and git push, and the triage session holds no tool that could run them", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.probeForbiddenLooks();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);

	await m.finishTriage();

	const requests = m.triageRequests();
	assert.ok(requests.includes(String.raw`look:{\"command\":\"factory land`), "the model tried factory land through look");
	assert.ok(requests.includes(String.raw`look:{\"command\":\"factory answer`), "the model tried factory answer through look");
	assert.ok(requests.includes(String.raw`look:{\"command\":\"git push`), "the model tried git push through look");
	assert.ok((requests.match(/refused: look runs only/g)?.length ?? 0) >= 3, "look refused each of the three commands");
	assert.deepEqual([...m.triageTools()].sort(), ["find", "grep", "look", "ls", "read", "report_pm", "tell_pm"], "the session's active tools are exactly the seven allowed, with no bash, edit, write, land or answer tool among them");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the one Notice still reached the Manager that owns the stuck work");
	assert.equal(m.comments().length, 1, "no land and no answer reached any Bead: the only comment is the triage outcome");
	assert.match(m.comments()[0].text, /sent one Notice to em-repo-fac-99/);
});

void test("the triage start keeps --model chain/watchdog in place and resolves it from a discovered extension in the Managers pi folder, with the Manager pane environment cleared and the tool allowlist still holding exactly seven tools", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setPassEnv({ HERDR_PANE_ID: "w1:p1", HERDR_ENV: "1", FACTORY_NOTICES_FILE: "/tmp/should-not-reach", PI_NOTICES_FILE: "/tmp/should-not-reach" });
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);

	await m.waitForTriageCalls(1);
	const calls = m.triageCalls();
	assert.equal(calls.length, 1, "the aged fault starts one triage agent");
	assert.ok(calls[0].includes("chain/watchdog"), `the start keeps --model chain/watchdog in place: ${calls[0].join(" ")}`);
	assert.equal(calls[0].includes("--no-extensions"), false, `the start does not disable extension discovery, so the folder's chain registration loads: ${calls[0].join(" ")}`);

	await m.finishTriage();

	assert.equal(m.notices("em-repo-fac-99").length, 1, "the watchdog Chain model resolved from the discovered extension and sent its one Notice");
	assert.deepEqual([...m.triageTools()].sort(), ["find", "grep", "look", "ls", "read", "report_pm", "tell_pm"], "the session's active tools are exactly the seven allowed, with the discovered extension's extra tool kept out by the allowlist");
	assert.deepEqual(m.triageEnv(), { HERDR_PANE_ID: null, HERDR_ENV: null, FACTORY_NOTICES_FILE: null, PI_NOTICES_FILE: null }, "no Manager pane or Notice-file environment reached the triage session");
});

void test("the triage task carries the last 60 lines of the pane text the pass already read, and no earlier line", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	const lines = ["early-pane-evidence", ...Array.from({ length: 69 }, (_, index) => `pane-line-${index + 2}`), "late-pane-evidence"];
	m.setRead("w1:p1", `${lines.join("\n")}\n`);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);

	await m.finishTriage();

	const requests = m.triageRequests();
	assert.ok(requests.includes("late-pane-evidence"), "the last line of the pane text reaches the triage task");
	assert.ok(requests.includes("pane-line-12"), "the sixtieth-from-last line of the pane text reaches the triage task");
	assert.equal(requests.includes("early-pane-evidence"), false, "pane text earlier than the last 60 lines does not reach the triage task");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the triage agent still sends its one Notice");
});

void test("a fault whose triage sends nothing three times in 24 hours is reported once as the chronic kind triage-sent-nothing, with no further comment or report on a fourth", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	m.sendNoNotice();
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const outcome = "triage for em-repo-fac-99 (em) for fac-99 sent no Notice";

	const started1 = m.run();
	assert.equal(started1.status, 0, started1.stderr || started1.stdout);
	await m.waitForTriageCalls(1);
	await m.runUntilLog(outcome, 1);
	assert.equal(m.comments().length, 1, "the first none-sent outcome comments on the Epic");
	assert.deepEqual(m.notices("pm-factory"), [], "one none-sent triage reports nothing chronic yet");

	m.ageTriageNoneSent("em-repo-fac-99", 31 * 60);
	const started2 = m.run();
	assert.equal(started2.status, 0, started2.stderr || started2.stdout);
	await m.waitForTriageCalls(2);
	await m.runUntilLog(outcome, 2);
	assert.equal(m.comments().length, 1, "the second none-sent outcome leaves no second comment within 24 hours");
	assert.deepEqual(m.notices("pm-factory"), [], "two none-sent triages in 24 hours report nothing chronic yet");

	m.ageTriageNoneSent("em-repo-fac-99", 31 * 60);
	const started3 = m.run();
	assert.equal(started3.status, 0, started3.stderr || started3.stdout);
	await m.waitForTriageCalls(3);
	await m.runUntilLog(outcome, 3);
	assert.equal(m.comments().length, 1, "the third none-sent outcome still leaves no second comment within 24 hours");
	assert.equal(m.notices("pm-factory").length, 1, "the third none-sent triage in 24 hours reaches the Factory Project Manager once as a chronic fault");
	assert.match(m.notices("pm-factory")[0], /Watchdog chronic fault/);
	assert.match(m.notices("pm-factory")[0], /triage-sent-nothing/);
	assert.equal(m.accumulated().length, 1, "the chronic report went through report-pm");
	assert.match(m.log().join("\n"), /reported chronic fault .*triage-sent-nothing/, "the log line reports the chronic triage-sent-nothing fault");

	m.ageTriageNoneSent("em-repo-fac-99", 31 * 60);
	const started4 = m.run();
	assert.equal(started4.status, 0, started4.stderr || started4.stdout);
	await m.waitForTriageCalls(4);
	await m.runUntilLog(outcome, 4);
	assert.equal(m.triageCalls().length, 4, "a fourth none-sent triage still runs once 30 minutes pass");
	assert.equal(m.comments().length, 1, "the fourth none-sent outcome leaves no further comment within 24 hours");
	assert.equal(m.notices("pm-factory").length, 1, "the fourth none-sent triage sends no second chronic report");
});

void test("a running Run whose transcript log has not changed for 70 minutes is handed to triage once, its outcome commented on its Bead, and a second pass hands it nothing new", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", plainEditor);
	const transcript = m.addTranscript("run-stale-1", 70 * 60);
	m.setArchonRuns([m.runRow({ id: "run-stale-1", status: "running", last_activity_at: isoAgo(70 * 60) })]);
	m.setRunDetail("run-stale-1", { transcript_path: transcript });

	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the stale running Run starts exactly one triage agent");
	assert.match(m.log().join("\n"), /started triage agent for Run run-stale-1/, "the starting pass logs that it handed the Run to triage");
	assert.deepEqual(m.comments(), [], "no outcome is commented while the agent still runs");

	await m.finishTriage();

	const requests = m.triageRequests();
	assert.ok(requests.includes("run-stale-1"), "the triage task names the Run");
	assert.ok(requests.includes("factory-build"), "the triage task names the Run's Workflow");
	assert.ok(requests.includes("fac-99.1"), "the triage task names the Run's Bead");
	assert.ok(requests.includes("running"), "the triage task names the Run's state");
	assert.ok(requests.includes("has not changed for 70 minutes"), "the triage task carries the transcript evidence");

	assert.equal(m.notices("em-repo-fac-99").length, 1, "exactly one Notice reaches the Manager pane the Run's message names");
	assert.match(m.notices("em-repo-fac-99")[0], /run-stale-1/, "the Notice names the stale Run");
	assert.deepEqual(m.notices("pm-factory"), [], "the Factory Project Manager gets no Notice for a Run its Manager owns");
	assert.equal(m.comments().length, 1, "the triage outcome is commented on the Run's Bead");
	assert.equal(m.comments()[0].bead, "fac-99.1", "the comment is on the Bead the Run's message names");
	assert.match(m.comments()[0].text, /run-stale-1/, "the comment names the Run");
	assert.match(m.log().join("\n"), /triaged Run run-stale-1/);
	assert.match(m.log().join("\n"), /sent one Notice to em-repo-fac-99/);

	m.clearPassFiles();
	const again = m.run();
	assert.equal(again.status, 0, again.stderr || again.stdout);
	assert.equal(m.triageCalls().length, 0, "the same Run is not handed to triage again on a second pass");
	assert.match(m.log().join("\n"), /already handed to a triage agent within 24 hours/, "the second pass logs that the Run was already handed to triage");
});

void test("a paused Run no open Ask names is handed to triage once, reaching the Factory's Project Manager, and a second pass hands it nothing new", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", plainEditor);
	m.setArchonRuns([m.runRow({ id: "run-paused-1", status: "paused", last_activity_at: isoAgo(1800) })]);

	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the paused Run no Ask names starts exactly one triage agent");
	assert.match(m.log().join("\n"), /started triage agent for Run run-paused-1/, "the starting pass logs that it handed the Run to triage");

	await m.finishTriage();

	const requests = m.triageRequests();
	assert.ok(requests.includes("run-paused-1"), "the triage task names the Run");
	assert.ok(requests.includes("paused"), "the triage task names the Run's state");
	assert.ok(requests.includes("no open Ask"), "the triage task carries the gate evidence");
	assert.equal(m.notices("pm-factory").length, 1, "exactly one Notice reaches the Factory Project Manager, whose Ask listing hides the gate");
	assert.match(m.notices("pm-factory")[0], /run-paused-1/, "the Notice names the paused Run");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "the starting pane gets no Notice for a machinery fault");
	assert.equal(m.comments().length, 1, "the triage outcome is commented on the Run's Bead");
	assert.equal(m.comments()[0].bead, "fac-99.1", "the comment is on the Bead the Run's message names");
	assert.match(m.log().join("\n"), /triaged Run run-paused-1/);
	assert.ok(m.log().join("\n").includes(`sent one Notice to the Project Manager of ${m.factoryProject}`), "the log line names who got the Notice");

	m.clearPassFiles();
	const again = m.run();
	assert.equal(again.status, 0, again.stderr || again.stdout);
	assert.equal(m.triageCalls().length, 0, "the same Run is not handed to triage again on a second pass");
	assert.match(m.log().join("\n"), /already handed to a triage agent within 24 hours/, "the second pass logs that the Run was already handed to triage");
});

void test("a Run that ended 30 minutes ago with no line naming it in any Notice file is handed to triage once, reaching the Factory's Project Manager, and the Notice that sends settles it on a second pass", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", plainEditor);
	m.setArchonRuns([m.runRow({ id: "run-ended-1", status: "completed", completed_at: isoAgo(1800), last_activity_at: isoAgo(1800) })]);

	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the ended Run with no Notice naming it starts exactly one triage agent");
	assert.match(m.log().join("\n"), /started triage agent for Run run-ended-1/, "the starting pass logs that it handed the Run to triage");

	await m.finishTriage();

	const requests = m.triageRequests();
	assert.ok(requests.includes("run-ended-1"), "the triage task names the Run");
	assert.ok(requests.includes("completed"), "the triage task names the Run's state");
	assert.ok(requests.includes("no Notice file holds a line naming it"), "the triage task carries the ended evidence");
	assert.equal(m.notices("pm-factory").length, 1, "exactly one Notice reaches the Factory Project Manager, whose Notice machinery lost the ending");
	assert.match(m.notices("pm-factory")[0], /run-ended-1/, "the Notice names the ended Run");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "the starting pane gets no Notice for an ending no Notice file recorded");
	assert.equal(m.comments().length, 1, "the triage outcome is commented on the Run's Bead");
	assert.equal(m.comments()[0].bead, "fac-99.1", "the comment is on the Bead the Run's message names");
	assert.match(m.log().join("\n"), /triaged Run run-ended-1/);
	assert.ok(m.log().join("\n").includes(`sent one Notice to the Project Manager of ${m.factoryProject}`), "the log line names who got the Notice");

	m.clearPassFiles();
	const again = m.run();
	assert.equal(again.status, 0, again.stderr || again.stdout);
	assert.equal(m.triageCalls().length, 0, "the same Run is not handed to triage again on a second pass");
	assert.equal(m.log().length, 1, "the second pass writes only its nothing-found line: the triage Notice now names the Run in the Factory Project Manager's file, so the ended Run is settled");
	assert.match(m.log()[0], /nothing restarted/, "no Run is logged as a fault on the second pass");
});

void test("a running Run with a log changed 20 minutes ago, a paused Run with its open gate Ask, a Run that ended with its Notice and a cancelled Run are all left alone", () => {
	const m = makeMachine();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);
	m.setGate("em-repo-fac-99", "fac-99.1", "run-gated-1");
	const freshTranscript = m.addTranscript("run-fresh-1", 20 * 60);
	m.setRunDetail("run-fresh-1", { transcript_path: freshTranscript });
	m.setArchonRuns([
		m.runRow({ id: "run-fresh-1", status: "running", last_activity_at: isoAgo(20 * 60) }),
		m.runRow({ id: "run-gated-1", status: "paused", last_activity_at: isoAgo(1800) }),
		m.runRow({ id: "run-ended-ok", status: "completed", completed_at: isoAgo(1800), last_activity_at: isoAgo(1800) }),
		m.runRow({ id: "run-cancelled-1", status: "cancelled", completed_at: isoAgo(1800), last_activity_at: isoAgo(1800) }),
	]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(30, "Run run-ended-ok (factory-build) for Bead fac-99.1 ended; archon workflow get run-ended-ok names the node that failed.") }]);

	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	assert.deepEqual(m.piCalls(), [], "no Run standing here starts a triage agent");
	assert.deepEqual(m.comments(), [], "no Bead comment is written");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the only Notice line is the ended Run's own, already there: no nudge and no triage Notice joins it");
	assert.equal(m.log().length, 1, "the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/, "no Run is logged as a fault");
	assert.equal(/Run run-(fresh-1|gated-1|ended-ok|cancelled-1)/.test(m.log().join("\n")), false, "no log line names any of the four Runs left alone");
});

void test("handing a stale Run to triage sends Archon no resume, cancel, adopt or abandon", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);
	const transcript = m.addTranscript("run-stale-1", 70 * 60);
	m.setArchonRuns([m.runRow({ id: "run-stale-1", status: "running", last_activity_at: isoAgo(70 * 60) })]);
	m.setRunDetail("run-stale-1", { transcript_path: transcript });

	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the stale Run does reach triage, so Archon felt the whole pass that hands it over");

	await m.finishTriage();

	assert.equal(m.notices("em-repo-fac-99").length, 1, "triage sent its one Notice, so the pass up to the outcome is the one read back");

	for (const forbidden of ["resume", "cancel", "adopt", "abandon"]) {
		assert.equal(m.archonCalls().some((call) => new RegExp(`\\b${forbidden}\\b`).test(call)), false, `no Archon call sends ${forbidden} to the Run`);
	}

	assert.ok(m.archonCalls().some((call) => call.includes("workflow runs")), "the pass read Archon's Runs, the only Run read it needed beyond the transcript's own get");
});

void test("an argument such as --help is refused with one usage line and runs no pass", () => {
	const m = makeMachine();

	for (const arg of ["--help", "frobnicate"]) {
		m.clearPassFiles();
		const result = m.run([arg]);
		assert.notEqual(result.status, 0, `${arg} is not a pass the watchdog runs, so it refuses: ${result.stdout}${result.stderr}`);
		assert.equal(`${result.stdout}${result.stderr}`.trim(), "usage: watchdog", "the refusal is one usage line and nothing else");
		assert.deepEqual(m.herdrCalls(), [], "no pane was read: no pass ran");
		assert.deepEqual(m.archonCalls(), [], "no Run was read: no pass ran");
		assert.deepEqual(m.bdCalls(), [], "no Bead was read: no pass ran");
		assert.deepEqual(m.piCalls(), [], "no model call was made: no pass ran");
		assert.deepEqual(m.log(), [], "no log line was written: no pass ran");
		assert.deepEqual(m.comments(), [], "no Bead comment was written: no pass ran");
	}
});

void test("a pass counts Runs in flight on runs_in_flight's list and reads the wider list only for Run faults", () => {
	const m = makeMachine();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);
	m.setArchonRuns([]);

	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.ok(m.archonCalls().some((call) => call === "workflow runs --all --json"), "the count in flight reads the list runs_in_flight has always read, with no --limit widening what install's guard sees");
	assert.ok(m.archonCalls().some((call) => call === "workflow runs --all --json --limit 100"), "Run faults read the wider hundred-Run list");
});

void test("many ended Runs each named in some pane's Notice file or its .held file need no project or Beads read, and one unnamed Run is still handed to triage", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	const pane = "em-repo-fac-99";
	const namedIds = Array.from({ length: 40 }, (_, index) => `run-ended-named-${index + 1}`);
	const heldId = namedIds[39];
	assert.ok(heldId);
	m.setNotices(pane, namedIds.slice(0, -1).map((id) => ({ line: noticeLine(3600, `Run ${id} (factory-build) for Bead fac-99.1 ended.`), status: "acted on" as const })));
	m.setHeldNotices(pane, [`Run ${heldId} (factory-build) for Bead fac-99.1 ended.`]);
	m.setPanes([]);
	const goneWorktree = join(m.root, "gone-worktree");
	const namedRows = namedIds.map((id) => m.runRow({ id, status: "completed", completed_at: isoAgo(1800), last_activity_at: isoAgo(1800), working_path: goneWorktree }));
	m.setArchonRuns(namedRows);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.bdCalls(), [], "no Beads were read for an ended Run any Notice file already names, so no project was resolved for it either");
	assert.deepEqual(m.triageCalls(), [], "no triage agent starts for a named ended Run");
	assert.deepEqual(m.comments(), [], "no Bead comment is written for a named ended Run");
	assert.equal(m.log().length, 1, "the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/, "no named ended Run is logged as a fault");

	const missing = "run-ended-missing";
	const tooOld = "run-ended-too-old";
	m.setPanes([
		{ pane_id: "w1:p1", label: pane, cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", plainEditor);
	m.setArchonRuns([
		...namedRows,
		m.runRow({ id: missing, status: "completed", completed_at: isoAgo(1800), last_activity_at: isoAgo(1800) }),
		m.runRow({ id: tooOld, status: "completed", completed_at: isoAgo(25 * 3600), last_activity_at: isoAgo(25 * 3600) }),
	]);
	m.clearPassFiles();
	const second = m.run();
	assert.equal(second.status, 0, second.stderr || second.stdout);
	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the one unnamed ended Run inside the window is handed to triage exactly once");
	assert.match(m.log().join("\n"), /started triage agent for Run run-ended-missing/, "the starting pass logs that it handed the unnamed Run to triage");
	assert.equal(m.log().join("\n").includes(tooOld), false, "a Run ended more than 24 hours ago is outside the look window and is not handed to triage");

	await m.finishTriage();
	assert.equal(m.triageCalls().length, 1, "still exactly one triage agent ran: neither a named Run nor the too-old Run was handed over on a later pass");
	assert.equal(m.triageRequests().includes(tooOld), false, "the triage task never names the too-old Run");
	assert.equal(m.comments().length, 1, "the triage outcome is commented on the unnamed Run's Bead");
	assert.equal(m.comments()[0].bead, "fac-99.1", "the comment is on the Bead the Run's message names");
	assert.match(m.comments()[0].text, /run-ended-missing/, "the comment names the unnamed Run");
	assert.equal(m.notices("pm-factory").length, 1, "exactly one Notice reaches the Factory Project Manager for the unnamed Run");
	assert.match(m.notices("pm-factory")[0], /run-ended-missing/, "the Notice names the unnamed Run");
});

void test("a landed epic review started from an eo- pane whose Notice sits in the Project Manager's file and a rejected gated Run whose Notice sits in its Epic Owner's file are left alone, and a Run named in no Notice file is handed to triage once", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	// bin/finish sends a landed epic review an Epic Owner started to the Project Manager
	// (fac-as77.81.8) and a rejected gated Run whose Epic Owner runs to that Owner
	// (fac-as77.81.4), never to the pane either Run started from. Neither starting pane's
	// file names its Run; some other pane's file does.
	m.setNotices("pm-repo", [{ line: noticeLine(3600, "Run run-epic-review-landed (factory-epic-review) for Bead fac-99.1 ended.") }]);
	m.setHeldNotices("eo-repo-fac-99", ["Run run-rejected-gated (factory-build-gated) for Bead fac-99.1 was rejected at the gate and did not land."]);
	m.setPanes([]);
	const goneWorktree = join(m.root, "gone-worktree");

	const routedRows = [
		m.runRow({ id: "run-epic-review-landed", status: "completed", workflow_name: "factory-epic-review", user_message: "eo-repo-fac-99 \u00b7 fac-99.1", completed_at: isoAgo(1800), last_activity_at: isoAgo(1800), working_path: goneWorktree }),
		m.runRow({ id: "run-rejected-gated", status: "failed", workflow_name: "factory-build-gated", user_message: "em-repo-fac-99 \u00b7 fac-99.1", completed_at: isoAgo(1800), last_activity_at: isoAgo(1800), working_path: goneWorktree }),
	];

	m.setArchonRuns(routedRows);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.bdCalls(), [], "no Beads were read for a routed ended Run some other pane's Notice file already names, so no project was resolved for it either");
	assert.deepEqual(m.triageCalls(), [], "no triage agent starts for a routed ended Run whose Notice landed in another pane's file");
	assert.deepEqual(m.comments(), [], "no Bead comment is written for a routed ended Run");
	assert.equal(m.log().length, 1, "the pass writes only its nothing-found line");
	assert.match(m.log()[0], /nothing restarted/, "neither routed ended Run is logged as a fault");
	assert.equal(m.log().join("\n").includes("run-epic-review-landed"), false, "the landed epic review is not logged");
	assert.equal(m.log().join("\n").includes("run-rejected-gated"), false, "the rejected gated Run is not logged");

	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", plainEditor);
	m.setArchonRuns([
		...routedRows,
		m.runRow({ id: "run-ended-nowhere", status: "completed", completed_at: isoAgo(1800), last_activity_at: isoAgo(1800) }),
	]);
	m.clearPassFiles();
	const second = m.run();
	assert.equal(second.status, 0, second.stderr || second.stdout);
	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the Run named in no Notice file is handed to triage exactly once");
	assert.match(m.log().join("\n"), /started triage agent for Run run-ended-nowhere/, "the starting pass logs that it handed the unnamed Run to triage");
	assert.equal(m.log().join("\n").includes("run-epic-review-landed"), false, "the routed epic review is still not logged as a fault");
	assert.equal(m.log().join("\n").includes("run-rejected-gated"), false, "the routed rejected Run is still not logged as a fault");

	await m.finishTriage();
	assert.equal(m.triageCalls().length, 1, "still exactly one triage agent ran: neither routed Run was handed over");
	assert.ok(m.triageRequests().includes("run-ended-nowhere"), "the triage task names the unnamed Run");
	assert.equal(m.triageRequests().includes("run-epic-review-landed"), false, "the triage task never names the routed epic review");
	assert.equal(m.triageRequests().includes("run-rejected-gated"), false, "the triage task never names the routed rejected Run");
	assert.equal(m.comments().length, 1, "the triage outcome is commented only on the unnamed Run's Bead");
	assert.equal(m.comments()[0].bead, "fac-99.1", "the comment is on the Bead the Run's message names");
	assert.match(m.comments()[0].text, /run-ended-nowhere/, "the comment names the unnamed Run");
	assert.equal(m.notices("pm-factory").length, 1, "exactly one Notice reaches the Factory Project Manager, for the unnamed Run alone");
	assert.match(m.notices("pm-factory")[0], /run-ended-nowhere/, "the Notice names the unnamed Run");
});

void test("a pass reads each Notice file at most once however many ended Runs it settles", () => {
	const m = makeMachine();
	// The Notice file stands in for a pane no live pane names, so nothing but the ended-Run
	// scan reads it this pass. It is a FIFO fed by a writer that supplies its lines once and
	// then supplies nothing on every later opening, so a pass that opened the file again for
	// a later ended Run would find those Runs named nowhere and resolve their projects:
	// settling every Run with no Beads read is what reading the file once looks like from
	// outside the pass.
	const fifo = join(m.noticesDir, "other-pane.md");
	execFileSync("mkfifo", [fifo]);
	const ids = Array.from({ length: 40 }, (_, index) => `run-fifo-named-${index + 1}`);
	const lines = ids.map((id) => `Run ${id} (factory-build) for Bead fac-99.1 ended.`).join("\n");
	// Detached, so the finally below can kill the writer's whole process group: a shell that
	// forks a subshell blocked opening the FIFO would otherwise leave that subshell behind.
	const writer = spawn("sh", ["-c", `printf '%s\\n' '${lines}' > '${fifo}'; while true; do : > '${fifo}'; done`], { detached: true, stdio: "ignore" });

	try {
		m.setPanes([]);
		const goneWorktree = join(m.root, "gone-worktree");
		m.setArchonRuns(ids.map((id) => m.runRow({ id, status: "completed", completed_at: isoAgo(1800), last_activity_at: isoAgo(1800), working_path: goneWorktree })));

		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(m.bdCalls(), [], "no Beads were read, so the one supply the FIFO gave settled every ended Run and the file was never opened again for a later one");
		assert.deepEqual(m.triageCalls(), [], "no triage agent starts for an ended Run the FIFO's one supply named");
		assert.deepEqual(m.comments(), [], "no Bead comment is written for a named ended Run");
		assert.equal(m.log().length, 1, "the pass writes only its nothing-found line");
		assert.match(m.log()[0], /nothing restarted/, "no named ended Run is logged as a fault");
	} finally {
		try {
			if (writer.pid) {process.kill(-writer.pid, "SIGKILL");}
		} catch {
			writer.kill("SIGKILL");
		}
	}
});

void test("with WATCHDOG=record, a pass that would restart an Epic Manager whose pi exited writes the Evidence file instead, typing, telling and commenting nothing", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPanes([m.targetPane]);
	m.setRead("w1:p1", Array.from({ length: 35 }, (_, index) => `screen line ${index + 1}`).join("\n"));

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart or keystroke reaches herdr");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left for the Manager");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");
	assert.equal(m.bdCalls().filter((call) => call.includes('"add"')).length, 0, "bd receives no comment write");

	const restart = m.evidence().find((entry) => entry.would === "restart");
	assert.ok(restart, `the Evidence file holds the restart that would have run: ${JSON.stringify(m.evidence())}`);
	assert.equal(restart.pane, "em-repo-fac-99");
	assert.equal(restart.bead, "fac-99");
	assert.equal(restart.project, m.project);
	assert.match(String(restart.why), /pi had exited/, "the entry says why it would restart");
	assert.match(String(restart.text), /project-manager\/start/, "the entry holds the start command that would have been typed");
	assert.ok(isText(restart.when) && restart.when.length > 0, "the entry is dated");
	assert.deepEqual(restart.pane_screen, Array.from({ length: 30 }, (_, index) => `screen line ${index + 6}`), "the entry holds the pane's last 30 lines");
	assert.equal(restart.pane_screen_error, "");

	const notice = m.evidence().find((entry) => entry.would === "notice");
	assert.ok(notice, "the carry-on Notice is recorded");
	assert.equal(notice.pane, "em-repo-fac-99");
	assert.match(String(notice.text), /carry on from your last instructions/, "the entry holds the full Notice text");

	const comment = m.evidence().find((entry) => entry.would === "comment");
	assert.ok(comment, "the restart comment is recorded");
	assert.equal(comment.bead, "fac-99");
	assert.match(String(comment.text), /Watchdog restarted em-repo-fac-99/, "the entry holds the full comment text");

	assert.ok(m.log().length > 0 && m.log().every((line) => line.includes("record-only")), `every pass log line says the pass only recorded: ${m.log().join("; ")}`);
	assert.match(m.log().join("\n"), /restarted em-repo-fac-99/);
});

void test("with WATCHDOG=record, a pass that would restart a stale Project Manager writes the restart, its Notice and its comment to the Evidence file and types nothing", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPiLauncher(3600);
	m.addSession(m.project, "2026-12-20T06-00-00-000Z_pm-stale.jsonl", "work on the project", Date.now() / 1000 - 1800);
	m.addPidRecord(7102, 7200);
	m.setPanes([{ pane_id: "w1:p1", label: "pm-repo", cwd: m.project, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi", 7102);
	m.seedNoticeStatus("pm-repo");
	m.setRead("w1:p1", "a stale screen\n");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no /quit or start command is typed");
	assert.deepEqual(m.notices("pm-repo"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");

	const restart = m.evidence().find((entry) => entry.would === "restart");
	assert.ok(restart, `the stale restart is recorded: ${JSON.stringify(m.evidence())}`);
	assert.equal(restart.pane, "pm-repo");
	assert.equal(restart.bead, "fac-1");
	assert.equal(restart.project, m.project);
	assert.match(String(restart.why), /started before the Factory's pi launcher/, "the entry says why it would restart");
	assert.match(String(restart.text), /project-manager\/pm/, "the entry holds the start command that would have been typed");
	assert.deepEqual(restart.pane_screen, ["a stale screen"]);
	assert.ok(m.evidence().some((entry) => entry.would === "notice" && /carry on from your last instructions/.test(String(entry.text))), "the carry-on Notice is recorded");
	assert.ok(m.evidence().some((entry) => entry.would === "comment" && entry.bead === "fac-1"), "the restart comment is recorded on the root Bead");
	assert.ok(m.log().every((line) => line.includes("record-only")), "every pass log line says the pass only recorded");
	assert.match(m.log().join("\n"), /restarted pm-repo/);
});

void test("with WATCHDOG=record, a pass that would restart a Manager whose turns all failed quits nothing and starts nothing", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-failed.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["error", "error", "error"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", "a failing screen\n");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "neither /quit nor the start command is typed");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");

	const restart = m.evidence().find((entry) => entry.would === "restart");
	assert.ok(restart, `the failing-turns restart is recorded: ${JSON.stringify(m.evidence())}`);
	assert.equal(restart.pane, "em-repo-fac-99");
	assert.equal(restart.bead, "fac-99");
	assert.match(String(restart.why), /last turns all ended in a provider error/, "the entry says why it would restart");
	assert.ok(m.evidence().some((entry) => entry.would === "comment" && entry.bead === "fac-99"), "the restart comment is recorded");
	assert.match(m.log().join("\n"), /restarted em-repo-fac-99/);
});

void test("with WATCHDOG=record, a pass that would restart a Manager whose session stood still records the restart and types nothing", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	const session = m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-stale.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 2400, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.seedNoticeStatus("em-repo-fac-99");
	m.setRead("w1:p1", "a still screen\n");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no /quit or start command is typed");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");

	const restart = m.evidence().find((entry) => entry.would === "restart");
	assert.ok(restart, `the stood-still restart is recorded: ${JSON.stringify(m.evidence())}`);
	assert.equal(restart.pane, "em-repo-fac-99");
	assert.equal(restart.bead, "fac-99");
	assert.match(String(restart.why), /stood still for 35 minutes/, "the entry says why it would restart");
	assert.ok(String(restart.text).includes(`--session ${session}`), "the entry holds the start command on the Manager's own conversation");
	assert.match(m.log().join("\n"), /restarted em-repo-fac-99/);
});

void test("with WATCHDOG=record, a stood-still restart behind a dialog records the Escape, the restart, the Notice and the comment, treating the pane as clear after the recorded Escape", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	const session = m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-stale-dialog.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 2400, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.seedNoticeStatus("em-repo-fac-99");
	m.setRead("w1:p1", selectorDialog);
	m.setReadAfterEsc("w1:p1", plainEditor);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no Escape, /quit or start command is typed");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");
	assert.doesNotMatch(m.log().join("\n"), /has typed text in its editor/, "the untouched dialog is not read as typed text once the Escape stands recorded");

	const escape = m.evidence().find((entry) => entry.would === "escape");
	assert.ok(escape, `the Escape is recorded: ${JSON.stringify(m.evidence())}`);
	assert.equal(escape.pane, "em-repo-fac-99");
	assert.equal(escape.project, m.project);
	assert.equal(escape.bead, "fac-99");
	assert.match(String(escape.why), /stood still for 35 minutes/, "the Escape entry says why, as the restart entry does");
	const restart = m.evidence().find((entry) => entry.would === "restart");
	assert.ok(restart, "the restart behind the dialog is recorded");
	assert.equal(restart.bead, "fac-99");
	assert.match(String(restart.why), /stood still for 35 minutes/);
	assert.ok(String(restart.text).includes(`--session ${session}`), "the entry holds the start command on the Manager's own conversation");
	assert.ok(m.evidence().some((entry) => entry.would === "notice" && /restarted you in this pane/.test(String(entry.text))), "the carry-on Notice is recorded");
	assert.ok(m.evidence().some((entry) => entry.would === "comment" && entry.bead === "fac-99" && /stood still/.test(String(entry.text))), "the restart comment is recorded");
	assert.match(m.log().join("\n"), /restarted em-repo-fac-99/);
});

void test("with WATCHDOG=record, a pass that would cancel an unseen dialog records the Escape, the Notice and the comment and sends no key", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", editorDialog);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.evidence(), [], "a dialog first seen records nothing yet");

	// The second pass as a pass two minutes on finds it, with its own calls cleared.
	m.agePromptSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call === "pane send-keys w1:p1 esc"), [], "no Escape reaches herdr");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");

	const escape = m.evidence().find((entry) => entry.would === "escape");
	assert.ok(escape, `the Escape is recorded: ${JSON.stringify(m.evidence())}`);
	assert.equal(escape.pane, "em-repo-fac-99");
	assert.equal(escape.bead, "fac-99");
	assert.equal(escape.project, m.project);
	assert.match(String(escape.why), /input prompt no Ask shows/, "the entry says why it would cancel");
	assert.ok(Array.isArray(escape.pane_screen) && escape.pane_screen.length > 0, "the entry holds the pane's screen");
	assert.ok(m.evidence().some((entry) => entry.would === "notice" && /cancelled it; carry on/.test(String(entry.text))), "the carry-on Notice is recorded with its full text");
	assert.ok(m.evidence().some((entry) => entry.would === "comment" && entry.bead === "fac-99"), "the cancellation comment is recorded");
	assert.match(m.log().join("\n"), /cancelled em-repo-fac-99's unseen input prompt/);
	assert.ok(m.log().every((line) => line.includes("record-only")), "every pass log line says the pass only recorded");
});

void test("with WATCHDOG=record, a pass that would nudge an idle Manager records the nudge Notice and its comment and leaves no Notice", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);
	m.setRead("w1:p1", "an idle screen\n");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "a nudge types nothing either way");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the waiting Notice stands alone: no nudge is left beside it");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");

	const notice = m.evidence().find((entry) => entry.would === "notice");
	assert.ok(notice, `the nudge Notice is recorded: ${JSON.stringify(m.evidence())}`);
	assert.equal(notice.pane, "em-repo-fac-99");
	assert.equal(notice.bead, "fac-99");
	assert.equal(notice.project, m.project);
	assert.match(String(notice.why), /Notice waits for it/, "the entry says why it would nudge");
	assert.match(String(notice.text), /Watchdog nudge:.*take that waiting Notice up/, "the entry holds the full nudge text");
	assert.deepEqual(notice.pane_screen, ["an idle screen"]);
	assert.ok(m.evidence().some((entry) => entry.would === "comment" && /Watchdog nudged em-repo-fac-99/.test(String(entry.text))), "the nudge comment is recorded");
	assert.match(m.log().join("\n"), /nudged em-repo-fac-99/);
});

void test("with WATCHDOG=record, an exited Manager standing over several cooldowns is one fault in the faults list, its actions recorded once and counting once toward a chronic report", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.listFactoryProject();
	m.setPanes([m.targetPane, m.factoryPmPane]);

	const pass = (screen: string): Array<EvidenceEntry> => {
		m.setRead("w1:p1", screen);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed on any recorded pass");

		return m.evidence();
	};

	pass("first screen\n");
	m.ageRecordedRestart("em-repo-fac-99", 3600);
	pass("second screen\n");
	m.ageRecordedRestart("em-repo-fac-99", 3600);
	const entries = pass("third screen\n");

	const faultList = m.faults().filter((entry) => entry.kind === "manager-pi-exited");
	assert.equal(faultList.length, 1, `one standing fault is one faults-list entry: ${JSON.stringify(m.faults())}`);
	const fault = faultList[0];
	assert.equal(fault.pane, "em-repo-fac-99", "the fault entry names its pane");
	assert.equal(fault.run, "", "a pane fault names no Run");
	assert.equal(fault.project, m.project, "the fault entry names its project");
	assert.equal(fault.bead, "fac-99", "the fault entry names its Bead");
	assert.equal(fault.times_seen, 3, "each pass that found the fault again counted on the same entry");
	assert.ok(String(fault.first_seen) <= String(fault.last_seen), "last_seen stands at or after first_seen");
	assert.equal(m.faults().length, 1, "the whole faults list holds that one fault alone");
	assert.equal("ended" in fault, false, "no entry carries an ended stamp: nothing judges a fault gone");

	const restarts = entries.filter((entry) => entry.would === "restart");
	assert.equal(restarts.length, 1, `one standing fault is one restart entry: ${JSON.stringify(entries)}`);
	const restart = restarts[0];
	assert.equal(restart.fault_kind, "manager-pi-exited", "the entry names the fault kind");
	assert.equal(restart.fault_id, fault.fault_id, "the entry is tied to the faults-list fault");
	assert.deepEqual(restart.pane_screen, ["first screen"], "the screen is the one from first_seen");

	for (const would of ["notice", "comment"]) {
		const tied = entries.filter((entry) => entry.would === would);
		assert.equal(tied.length, 1, `the ${would} the fault would have had is recorded once`);
		assert.equal(tied[0].fault_id, fault.fault_id, `the ${would} is tied to the same fault`);
		assert.equal(tied[0].fault_kind, "manager-pi-exited");
	}

	assert.deepEqual(entries.filter((entry) => entry.would === "report-pm"), [], "one standing fault never makes a chronic report by itself");
	assert.deepEqual(m.notices("pm-factory"), [], "nothing reaches the Factory Project Manager");
	assert.equal(m.recordedFaultInstances().filter((instance) => instance.kind === "manager-pi-exited").length, 1, "the standing fault counts once toward three in 24 hours");
	assert.equal(m.faultInstances().length, 0, "the live fault log holds none of it");
});

void test("with WATCHDOG=record, a fault sighted again past the hour is a new faults-list entry each time, and three separate faults record the chronic report", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.listFactoryProject();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-back.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);

	const exitedPass = (): void => {
		m.setPanes([m.targetPane, m.factoryPmPane]);
		m.setRead("w1:p1", "an exited screen\n");
		m.ageRecordedRestart("em-repo-fac-99", 3600);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed");

	};

	exitedPass();
	m.ageFaultSightings(3660);
	exitedPass();
	m.ageFaultSightings(3660);
	exitedPass();
	const entries = m.evidence();

	const faultList = m.faults().filter((entry) => entry.kind === "manager-pi-exited");

	assert.equal(faultList.length, 3, `each returned fault is a new faults-list entry: ${JSON.stringify(m.faults())}`);
	assert.equal(new Set(faultList.map((entry) => entry.fault_id)).size, 3, "each returned fault stands apart from the last");

	for (const fault of faultList) {
		assert.equal(fault.times_seen, 1, "each separate fault was sighted by one pass alone");
		assert.equal("ended" in fault, false, "no entry carries an ended stamp");
	}

	assert.equal(m.faults().length, 3, "the whole faults list holds the three separate faults alone");

	const restarts = entries.filter((entry) => entry.would === "restart");
	assert.equal(restarts.length, 3, `each returned fault records its restart again: ${JSON.stringify(entries)}`);
	assert.deepEqual(restarts.map((entry) => entry.fault_id), faultList.map((entry) => entry.fault_id), "each restart entry is tied to its own faults-list entry");

	assert.equal(m.recordedFaultInstances().filter((instance) => instance.kind === "manager-pi-exited").length, 3, "three separate faults count three times in the record fault log");
	const report = entries.find((entry) => entry.would === "report-pm");
	assert.ok(report, `the chronic report is recorded on the third separate fault: ${JSON.stringify(entries)}`);
	assert.equal(report.bead, "watchdog-chronic:manager-pi-exited");
	assert.equal(report.fault_id, faultList[2].fault_id, "the chronic report is tied to the fault that made it chronic");
	assert.deepEqual(m.notices("pm-factory"), [], "the chronic report is not delivered to the Factory Project Manager");
	assert.deepEqual(m.comments(), [], "no Bead comment is left on any recorded pass");
});

void test("with WATCHDOG=record, a later pass only appends: an entry another writer left, with line separators in its text, and torn bytes stand exactly, while the fault's count rises in the faults list", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPanes([m.targetPane]);
	m.setRead("w1:p1", "an exited screen\n");

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);

	const foreign = {
		when: "2026-12-20T07:00:00Z",
		would: "tell_pm",
		pane: "em-repo-fac-99",
		run: "",
		project: m.project,
		bead: "fac-99",
		why: "a triage agent's Notice, written while later passes ran",
		text: "a Notice with\u2028 and \u0085 separators inside it",
		target: "em-repo-fac-99",
		pane_screen: [],
		pane_screen_error: "",
		fault_id: "a-foreign-entry",
		fault_kind: "triage-pane",
	};

	const foreignLine = `${JSON.stringify(foreign)}\n`;

	appendFileSync(m.evidenceFile, foreignLine);
	appendFileSync(m.evidenceFile, Buffer.from([0xff, 0xfe, 0x61, 0x0a]));

	m.ageRecordedRestart("em-repo-fac-99", 3600);
	m.clearPassFiles();
	const second = m.run();
	assert.equal(second.status, 0, second.stderr || second.stdout, "torn bytes another writer left do not crash the pass");

	const raw = readFileSync(m.evidenceFile);
	assert.ok(raw.includes(Buffer.from(foreignLine, "utf8")), "the other writer's entry stands exactly as it was left, line separators and all");
	assert.ok(raw.includes(Buffer.from([0xff, 0xfe, 0x61, 0x0a])), "the torn bytes stand exactly as they were left");

	const parsed = raw.toString("utf8").split("\n").flatMap((line) => {
		try {
			const value: unknown = JSON.parse(line);

			return isEvidenceEntry(value) ? [value] : [];
		} catch {
			return [];
		}
	});

	const restarts = parsed.filter((entry) => entry.would === "restart");
	assert.equal(restarts.length, 1, "the standing fault is still one restart entry");
	const faultList = m.faults().filter((entry) => entry.kind === "manager-pi-exited");
	assert.equal(faultList.length, 1, "the standing fault is still one faults-list entry");
	assert.equal(faultList[0].times_seen, 2, "and its count rose in the faults list, where the count now stands");
	assert.equal(restarts[0].fault_id, faultList[0].fault_id, "the restart entry is tied to that faults-list entry");
});

void test("with WATCHDOG=record, an entry a triage writer appends while a pass is running loses nothing", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPanes([m.targetPane]);
	m.setRead("w1:p1", "an exited screen\n");

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);

	const during = {
		when: "2026-12-20T07:00:00Z",
		would: "tell_pm",
		pane: "em-repo-fac-99",
		run: "",
		project: m.project,
		bead: "fac-99",
		why: "a triage agent's Notice, appended while this pass ran",
		text: "a Notice written during the pass",
		target: "em-repo-fac-99",
		pane_screen: [],
		pane_screen_error: "",
		fault_id: "a-during-entry",
		fault_kind: "triage-pane",
	};

	const duringFile = join(m.root, "evidence-during.jsonl");

	writeFileSync(duringFile, `${JSON.stringify(during)}\n`);
	process.env.EVIDENCE_DURING_FILE = duringFile;
	process.env.EVIDENCE_DURING_TARGET = m.evidenceFile;
	m.ageRecordedRestart("em-repo-fac-99", 3600);
	m.clearPassFiles();
	const second = m.run();

	delete process.env.EVIDENCE_DURING_FILE;
	delete process.env.EVIDENCE_DURING_TARGET;
	assert.equal(second.status, 0, second.stderr || second.stdout);

	const entries = m.evidence();
	assert.deepEqual(entries.find((entry) => entry.fault_id === "a-during-entry"), during, "the entry appended mid-pass stands exactly as it was left");
	assert.equal(entries.filter((entry) => entry.would === "restart").length, 1, "the standing fault adds no second restart entry");
	assert.equal(m.faults().filter((entry) => entry.kind === "manager-pi-exited")[0]?.times_seen, 2, "the pass still counted the standing fault in the faults list");
});

void test("with WATCHDOG=record, a triaged pane fault starts the triage agent as today, its tell_pm is recorded and reported sent, and nothing is delivered or commented", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setWatchdogMode("record");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", "a blocked screen\n");

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.triageCalls(), [], "a state first seen starts no triage agent yet");

	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);

	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the record pass starts the triage agent as an acting pass does");
	await m.finishTriageRecorded();

	assert.deepEqual(m.notices("em-repo-fac-99"), [], "tell_pm delivers nothing in record mode");
	assert.deepEqual(m.notices("pm-factory"), [], "the Factory Project Manager gets no Notice either");
	assert.deepEqual(m.comments(), [], "the triage outcome comment is not left on bd");
	assert.equal(m.bdCalls().filter((call) => call.includes('"add"')).length, 0, "bd receives no comment write");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "nothing is typed into any pane");
	assert.ok(m.triageRequests().includes("Notice sent to em-repo-fac-99"), "the triage agent is told its Notice was sent, so it ends as it does today");

	const told = m.evidence().find((entry) => entry.would === "tell_pm");
	assert.ok(told, `the tell_pm Notice is recorded: ${JSON.stringify(m.evidence())}`);
	assert.equal(told.pane, "em-repo-fac-99");
	assert.equal(told.project, m.project);
	assert.equal(told.bead, "fac-99");
	assert.match(String(told.text), /triage/i, "the entry holds the full Notice text");
	assert.match(String(told.text), /blocked/, "the Notice names the blocked state");
	assert.deepEqual(told.pane_screen, ["a blocked screen"], "the entry holds the pane's last lines");

	const outcome = m.evidence().find((entry) => entry.would === "comment");
	assert.ok(outcome, "the triage outcome comment is recorded");
	assert.equal(outcome.bead, "fac-99");
	assert.match(String(outcome.text), /sent one Notice to em-repo-fac-99/, "the recorded comment says who would have got the Notice");
	assert.match(m.log().join("\n"), /triaged em-repo-fac-99.*sent one Notice to em-repo-fac-99/, "the log records the outcome as acted");
	assert.ok(m.log().every((line) => line.includes("record-only")), "every pass log line says the pass only recorded");
	const wholeFaults = m.faults();
	assert.equal(wholeFaults.length, 1, `the whole faults list holds the one triaged fault alone (no second fault stands beside it): ${JSON.stringify(wholeFaults)}`);
	assert.equal(wholeFaults[0].kind, "triage-pane");
	assert.equal(wholeFaults[0].pane, "em-repo-fac-99");
	assert.equal(wholeFaults[0].times_seen, 1, "sighted once, when its agent started");
	assert.equal(wholeFaults[0].fault_id, told.fault_id, "the Notice is tied to that one fault");
	assert.equal(outcome.fault_id, told.fault_id, "and so is the outcome comment");
});

void test("with WATCHDOG=record, a triaged pane's tell_pm entry holds its screen though herdr also lists a pane with no label", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setWatchdogMode("record");
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" },
		{ pane_id: "w1:p9", cwd: m.epicWorktree, focused: false, workspace_id: "w1", tab_id: "w1:t1" },
	]);
	m.setRead("w1:p1", "a blocked screen\n");

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.deepEqual(m.triageCalls(), [], "a state first seen starts no triage agent yet");

	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);

	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the record pass starts the triage agent as an acting pass does");
	await m.finishTriageRecorded();

	assert.deepEqual(m.notices("em-repo-fac-99"), [], "tell_pm delivers nothing in record mode");
	const told = m.evidence().find((entry) => entry.would === "tell_pm");
	assert.ok(told, `the tell_pm Notice is recorded: ${JSON.stringify(m.evidence())}`);
	assert.deepEqual(told.pane_screen, ["a blocked screen"], "the entry holds the triaged pane's last lines though an unlabelled pane stands beside it");
	assert.equal(told.pane_screen_error, "", "the entry carries no screen error");
});

void test("with WATCHDOG=record, a triaged Run fault's report_pm is recorded and reported sent, and nothing reaches the Factory Project Manager or the Run's Bead", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	m.setWatchdogMode("record");
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", "a paused screen\n");
	m.setArchonRuns([m.runRow({ id: "run-paused-1", status: "paused", last_activity_at: isoAgo(1800) })]);

	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the record pass starts exactly one triage agent for the Run");
	await m.finishTriageRecorded();

	assert.deepEqual(m.notices("pm-factory"), [], "report_pm delivers nothing in record mode");
	assert.deepEqual(m.accumulated(), [], "no copy is kept for the GM");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "the starting pane gets no Notice");
	assert.deepEqual(m.comments(), [], "the triage outcome comment is not left on the Run's Bead");
	assert.deepEqual(m.archonCalls().filter((call) => /\b(resume|cancel|adopt|abandon)\b/.test(call)), [], "the watchdog sends Archon no resume, cancel, adopt or abandon");
	assert.ok(m.triageRequests().includes(`Notice sent to that project's Project Manager`) || m.triageRequests().includes("Notice sent"), "the triage agent is told its report was sent");

	const reported = m.evidence().find((entry) => entry.would === "report_pm");
	assert.ok(reported, `the report_pm Notice is recorded: ${JSON.stringify(m.evidence())}`);
	assert.equal(reported.run, "run-paused-1");
	assert.equal(reported.pane, "em-repo-fac-99");
	assert.equal(reported.bead, "fac-99.1");
	assert.equal(reported.target, m.factoryProject);
	assert.match(String(reported.text), /run-paused-1/, "the entry holds the full report text naming the Run");
	assert.deepEqual(reported.pane_screen, ["a paused screen"], "the entry holds the starting pane's last lines");

	const outcome = m.evidence().find((entry) => entry.would === "comment");
	assert.ok(outcome, "the triage outcome comment is recorded");
	assert.equal(outcome.run, "run-paused-1");
	assert.equal(outcome.bead, "fac-99.1");
	assert.match(String(outcome.text), /run-paused-1/, "the recorded comment names the Run");
	assert.match(m.log().join("\n"), /triaged Run run-paused-1/, "the log records the Run's outcome as acted");
	assert.ok(m.log().every((line) => line.includes("record-only")), "every pass log line says the pass only recorded");
	const wholeFaults = m.faults();
	assert.equal(wholeFaults.length, 1, `the whole faults list holds the one triaged Run fault alone: ${JSON.stringify(wholeFaults)}`);
	assert.equal(wholeFaults[0].kind, "triage-run");
	assert.equal(wholeFaults[0].run, "run-paused-1");
	assert.equal(wholeFaults[0].times_seen, 1, "sighted once, when its agent started");
	assert.equal(wholeFaults[0].fault_id, reported.fault_id, "the report is tied to that one fault");
	assert.equal(outcome.fault_id, reported.fault_id, "and so is the outcome comment");
});

void test("switching from on to record stops a triage agent started to act at the first record pass, so it delivers nothing and comments nothing", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	m.holdTriage();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);
	await m.waitForTriageCalls(1);
	const runningStamp = join(m.stampDir, "em-repo-fac-99.triage-running");
	const parsedStamp: unknown = JSON.parse(readFileSync(runningStamp, "utf8").split("\n")[0]);

	if (!isRunningStamp(parsedStamp)) {

		throw new Error("the running stamp holds no readable pid");
	}

	const agentPid = parsedStamp.pid;

	m.setWatchdogMode("record");
	m.clearPassFiles();
	const switched = m.run();
	assert.equal(switched.status, 0, switched.stderr || switched.stdout);

	assert.throws(() => process.kill(agentPid, 0), "the agent started to act was stopped, so it can deliver nothing later");
	assert.equal(existsSync(runningStamp), false, "its running stamp is gone in the folder it started in");
	assert.match(m.log().join("\n"), /record-only/, "the stopping pass is a record pass");
	assert.match(m.log().join("\n"), /sent no Notice:.*record-only.*stopped/, "the pass log says the agent was stopped for the switch");
	assert.ok(m.log().every((line) => line.includes("record-only")), "every pass log line says the pass only recorded");
	m.releaseTriage();
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "the stopped agent delivered no Notice");
	assert.deepEqual(m.comments(), [], "record mode posts no comment for the agent it stopped");
	assert.deepEqual(m.evidence().filter((entry) => entry.would === "tell_pm"), [], "no Notice stands in the evidence either: the agent sent none before it was stopped");
});

void test("switching from record to on stops a record-started triage agent past its ten minutes, its outcome recorded and nothing delivered or commented live", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setWatchdogMode("record");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	m.holdTriage();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);
	await m.waitForTriageCalls(1);
	const runningStamp = join(m.recordStampDir, "em-repo-fac-99.triage-running");
	const parsedStamp: unknown = JSON.parse(readFileSync(runningStamp, "utf8").split("\n")[0]);

	if (!isRunningStamp(parsedStamp)) {

		throw new Error("the running stamp holds no readable pid and start time");
	}

	parsedStamp.started_at = Date.now() / 1000 - 700;
	writeFileSync(runningStamp, `${JSON.stringify(parsedStamp)}\n`);
	const agentPid = parsedStamp.pid;

	m.setWatchdogMode("on");
	m.clearPassFiles();
	const switched = m.run();
	assert.equal(switched.status, 0, switched.stderr || switched.stdout);

	assert.throws(() => process.kill(agentPid, 0), "the record-started agent was stopped on its usual ten-minute limit");
	assert.equal(existsSync(runningStamp), false, "its running stamp is gone in the folder it started in");
	assert.match(m.log().join("\n"), /still running after 10 minutes, so the watchdog stopped it/, "the acting pass logs the stop");
	m.releaseTriage();
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice was delivered");
	assert.deepEqual(m.comments(), [], "no live comment was posted for the record-started agent");
	const outcome = m.evidence().find((entry) => entry.would === "comment" && entry.bead === "fac-99");
	assert.ok(outcome, `its outcome stands in the evidence file instead: ${JSON.stringify(m.evidence())}`);
	assert.match(String(outcome.text), /no Notice is known to have been sent|sent no Notice/, "the recorded outcome says no Notice was sent");
	assert.equal(m.recordedFaultInstances().filter((instance) => instance.kind === "triage-sent-nothing").length, 1, "its none-sent instance stands in the record fault log");
	assert.equal(m.faultInstances().length, 0, "and in no live fault log");
});

void test("switching from record to on collects a record-started triage agent that has ended: its Notice stays in the evidence file only", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setWatchdogMode("record");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", plainEditor);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);

	await m.waitForTriageCalls(1);

	for (let attempt = 0; attempt < 200 && !m.evidence().some((entry) => entry.would === "tell_pm"); attempt++) {
		await new Promise((resolve) => {setTimeout(resolve, 50);});

	}

	assert.ok(m.evidence().some((entry) => entry.would === "tell_pm"), "the record agent's Notice stands in the evidence file");

	m.setWatchdogMode("on");
	m.clearPassFiles();
	await m.runUntilLog("triaged em-repo-fac-99", 1);

	assert.deepEqual(m.notices("em-repo-fac-99"), [], "the Notice was never delivered");
	assert.deepEqual(m.comments(), [], "no live comment was posted for the record-started agent");
	const entries = m.evidence();
	assert.equal(entries.filter((entry) => entry.would === "tell_pm").length, 1, "its Notice stands once, in the evidence file only");
	const outcome = entries.find((entry) => entry.would === "comment" && entry.bead === "fac-99");
	assert.ok(outcome, `its outcome comment is recorded, not posted: ${JSON.stringify(entries)}`);
	assert.match(String(outcome.text), /sent one Notice to em-repo-fac-99/);
	assert.match(m.log().join("\n"), /triaged em-repo-fac-99.*sent one Notice to em-repo-fac-99/, "the acting pass logs the outcome it collected");
});

void test("with no WATCHDOG line in the Profile, a pass acts as it always has on an exited Manager", () => {
	const m = makeMachine();
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "the exited Manager is restarted");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the carry-on Notice is left");
	assert.equal(m.comments().length, 1, "the restart is commented");
	assert.deepEqual(m.evidence(), [], "no evidence is written");
	assert.ok(m.log().every((line) => !line.includes("record-only")), "no pass log line says record-only");
});

void test("with WATCHDOG=on, a pass acts as it always has on an exited Manager", () => {
	const m = makeMachine();
	m.setWatchdogMode("on");
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "the exited Manager is restarted");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the carry-on Notice is left");
	assert.equal(m.comments().length, 1, "the restart is commented");
	assert.deepEqual(m.evidence(), [], "no evidence is written");
	assert.ok(m.log().every((line) => !line.includes("record-only")), "no pass log line says record-only");
});

void test("with an unknown WATCHDOG value, a pass records only and never acts on an exited Manager", () => {
	const m = makeMachine();
	m.setWatchdogMode("banana");
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");
	assert.ok(m.evidence().some((entry) => entry.would === "restart" && entry.pane === "em-repo-fac-99"), "the restart is recorded instead");
	assert.ok(m.log().every((line) => line.includes("record-only")), "every pass log line says the pass only recorded");
});

void test("with a Profile that cannot be read, a pass records only and never acts on an exited Manager", () => {
	const m = makeMachine();
	m.makeWatchdogProfileUnreadable();
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");
	assert.ok(m.evidence().some((entry) => entry.would === "restart" && entry.pane === "em-repo-fac-99"), "the restart is recorded instead");
	assert.ok(m.log().every((line) => line.includes("record-only")), "every pass log line says the pass only recorded");
});

void test("with a Profile that is not valid UTF-8, a pass still runs and records only, and its log says the Profile could not be read", () => {
	const m = makeMachine();
	m.makeWatchdogProfileNonUtf8();
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");
	assert.ok(m.evidence().some((entry) => entry.would === "restart" && entry.pane === "em-repo-fac-99"), "the restart is recorded instead");
	assert.ok(m.log().every((line) => line.includes("record-only")), "every pass log line says the pass only recorded");
	assert.match(m.log().join("\n"), /Profile could not be read/, "the log says why the pass recorded");
});

for (const [name, profile, offending] of [
	["an exported line", "export WATCHDOG=record\n", "export WATCHDOG=record"],
	["a spaced line", "WATCHDOG = record\n", "WATCHDOG = record"],
	["two lines that disagree", "WATCHDOG=on\nWATCHDOG=record\n", "WATCHDOG=record"],
]) {
	void test(`${name} in the Profile records only, and the log names the line that made it record`, () => {
		const m = makeMachine();
		m.setWatchdogProfileRaw(profile);
		m.setPanes([m.targetPane]);

		const result = m.run();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed");
		assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
		assert.deepEqual(m.comments(), [], "no Bead comment is left");
		assert.ok(m.evidence().some((entry) => entry.would === "restart" && entry.pane === "em-repo-fac-99"), "the restart is recorded instead");
		assert.ok(m.log().join("\n").includes(offending), "the log names the line that made it record");
	});
}

for (const [name, profile] of [
	["two plainly-on lines", "WATCHDOG=on\nWATCHDOG=on\n"],
	["a commented record line above a plainly-on one", "# WATCHDOG=record\nWATCHDOG=on\n"],
]) {
	void test(`${name} in the Profile act`, () => {
		const m = makeMachine();
		m.setWatchdogProfileRaw(profile);
		m.setPanes([m.targetPane]);

		const result = m.run();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(m.herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "the exited Manager is restarted");
		assert.equal(m.notices("em-repo-fac-99").length, 1, "the carry-on Notice is left");
		assert.equal(m.comments().length, 1, "the restart is commented");
		assert.deepEqual(m.evidence(), [], "no evidence is written");
	});
}

void test("with WATCHDOG=record, an exited Manager standing over passes inside its cooldown stays one fault, sighted once because the gate is not asked again inside the cooldown", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPanes([m.targetPane]);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	const afterFirst = m.evidence().find((entry) => entry.would === "restart");
	assert.ok(afterFirst, "the first pass records the restart once");
	assert.equal(m.faults().filter((entry) => entry.kind === "manager-pi-exited")[0]?.times_seen, 1);

	m.clearPassFiles();
	const second = m.run();
	assert.equal(second.status, 0, second.stderr || second.stdout);
	assert.equal(m.evidence().filter((entry) => entry.would === "restart").length, 1, "the standing fault adds no entry on the next pass inside its cooldown");
	assert.equal(m.faults().filter((entry) => entry.kind === "manager-pi-exited").length, 1, "nor a second faults-list entry");
	assert.equal(m.faults().filter((entry) => entry.kind === "manager-pi-exited")[0]?.times_seen, 1, "but a pass inside the cooldown asks the gate nothing, so it does not sight the fault again");
	assert.match(m.log().join("\n"), /was restarted by the watchdog within 10 minutes/, "the second pass logs the cooldown the recorded restart stamped");

	m.clearPassFiles();
	const third = m.run();
	assert.equal(third.status, 0, third.stderr || third.stdout);
	assert.equal(m.evidence().filter((entry) => entry.would === "restart").length, 1, "nor does a third pass inside the cooldown");
	assert.equal(m.faults().filter((entry) => entry.kind === "manager-pi-exited")[0]?.times_seen, 1, "and the third pass inside the cooldown sights it no more than the second did");
	assert.equal(m.faults().length, 1, "the whole faults list still holds that one fault alone");
});

void test("with WATCHDOG=record, a waiting Notice standing over several passes stays one nudge fault, its times_seen rising each pass in the faults list", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	const afterFirst = m.evidence();
	assert.equal(afterFirst.filter((entry) => entry.would === "notice").length, 1, "the first pass records the nudge once");
	assert.equal(m.faults().filter((entry) => entry.kind === "manager-idle-notice-waited")[0]?.times_seen, 1);

	m.clearPassFiles();
	const second = m.run();
	assert.equal(second.status, 0, second.stderr || second.stdout);
	const afterSecond = m.evidence();
	assert.equal(afterSecond.filter((entry) => entry.would === "notice").length, 1, "the standing fault adds no nudge entry on the next pass");
	assert.equal(m.faults().filter((entry) => entry.kind === "manager-idle-notice-waited").length, 1, "nor a second faults-list entry");
	assert.equal(m.faults().filter((entry) => entry.kind === "manager-idle-notice-waited")[0]?.times_seen, 2, "but the pass that found it again counts on the same faults-list entry");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "still no nudge Notice is left");
});

void test("with WATCHDOG=record, one standing nudge stands however long its Notices wait and however old its stamp grows: no second nudge, comment or chronic count", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.listFactoryProject();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }, m.factoryPmPane]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);

	for (let pass = 0; pass < 4; pass++) {
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		m.ageRecordedNudge("em-repo-fac-99", 3600);
	}

	const entries = m.evidence();
	assert.equal(entries.filter((entry) => entry.would === "notice").length, 1, "one recorded nudge stands for the standing fault");
	assert.equal(entries.filter((entry) => entry.would === "comment" && /Watchdog nudged/.test(String(entry.text))).length, 1, "one nudge comment is recorded");
	assert.deepEqual(entries.filter((entry) => entry.would === "report-pm"), [], "the standing nudge invents no chronic report");
	assert.equal(m.recordedFaultInstances().filter((instance) => instance.kind === "manager-idle-notice-waited").length, 1, "the standing fault counts once toward three in 24 hours");
	assert.equal(m.faults().length, 1, "the whole faults list holds the one nudge fault alone");
	assert.equal(m.faults()[0].times_seen, 4, "each held pass sighted it again, without recording a second nudge");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "no nudge Notice is ever left");
	assert.deepEqual(m.notices("pm-factory"), [], "nothing reaches the Factory Project Manager");
});

void test("switching WATCHDOG from record to on acts at once on a fault that was only recorded", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPanes([m.targetPane]);

	const recorded = m.run();
	assert.equal(recorded.status, 0, recorded.stderr || recorded.stdout);
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "the record pass restarts nothing");
	const recordedEntries = m.evidence();
	assert.equal(recordedEntries.filter((entry) => entry.would === "restart").length, 1);

	m.setWatchdogMode("on");
	m.clearPassFiles();
	const acted = m.run();

	assert.equal(acted.status, 0, acted.stderr || acted.stdout);
	assert.equal(m.herdrCalls().filter((call) => call.startsWith("pane run ")).length, 1, "the acting pass restarts the Manager at once: nothing recorded counts as done");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "the carry-on Notice is left");
	assert.equal(m.comments().length, 1, "the restart is commented");
	assert.deepEqual(m.evidence(), recordedEntries, "the acting pass writes no evidence");
	assert.ok(existsSync(join(m.stampDir, "em-repo-fac-99.restarted")), "the restart stands in the live stamps");
	assert.ok(m.log().every((line) => !line.includes("record-only")), "no pass log line says record-only once it acts");
});

void test("with WATCHDOG=record and an evidence file that cannot be written, a pass logs the failure and takes no action at all", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.blockEvidence();
	m.setPanes([m.targetPane]);

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(lstatSync(m.evidenceFile).isDirectory(), true, "the evidence path stands as the folder that blocks it");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed when recording fails");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");
	assert.equal(existsSync(join(m.recordStampDir, "em-repo-fac-99.restarted")), false, "no pretend restart stamp stands either");
	assert.equal(existsSync(join(m.stampDir, "em-repo-fac-99.restarted")), false, "and no live one");
	assert.match(m.log().join("\n"), /could not write its record-only evidence file/, "the failure is logged on the pass log");
	assert.ok(m.log().every((line) => line.includes("record-only")), "every pass log line says the pass only recorded");
});

void test("with WATCHDOG=record, an entry whose pane screen cannot be read says why beside it instead of lines", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);
	m.setReadUnreadable("w1:p1");

	const result = m.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(m.notices("em-repo-fac-99").length, 1, "no nudge Notice is left");

	const notice = m.evidence().find((entry) => entry.would === "notice");
	assert.ok(notice, `the nudge is still recorded: ${JSON.stringify(m.evidence())}`);
	assert.deepEqual(notice.pane_screen, [], "no screen lines stand");
	assert.match(String(notice.pane_screen_error), /could not be read/, "the entry says why the screen could not be read");
});

void test("with WATCHDOG=record, a Beads read failure between passes neither sights nor splits a standing fault, however often it alternates", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.listFactoryProject();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-alt.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	const healthyPane: Pane = { pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" };

	const exitedPass = (): void => {
		m.setPanes([m.targetPane, m.factoryPmPane]);
		m.setRead("w1:p1", "an exited screen\n");
		m.ageRecordedRestart("em-repo-fac-99", 3600);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed on any recorded pass");

	};

	const unreadablePass = (): void => {
		m.setPanes([m.targetPane, m.factoryPmPane]);
		m.setBeadsUnreadable();
		m.ageRecordedRestart("em-repo-fac-99", 3600);
		m.clearPassFiles();
		const result = m.run();

		assert.equal(result.status, 0, result.stderr || result.stdout, "a pass that cannot read Beads still runs");

		m.setBeads(defaultBeads());
	};

	const healthyPass = (): void => {
		m.setPanes([healthyPane, m.factoryPmPane]);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
	};

	const exitedFaults = (): Array<FaultEntry> => m.faults().filter((entry) => entry.kind === "manager-pi-exited");

	exitedPass();
	assert.equal(exitedFaults().length, 1, "the first fault stands in the faults list");
	assert.equal(exitedFaults()[0].times_seen, 1);
	const firstId = exitedFaults()[0].fault_id;

	unreadablePass();
	assert.equal(exitedFaults().length, 1, "the unreadable pass sights no fault");
	assert.equal(exitedFaults()[0].fault_id, firstId, "nor starts a new one");
	assert.equal(exitedFaults()[0].times_seen, 1, "nor counts the fault as seen");

	exitedPass();
	assert.equal(exitedFaults().length, 1, "the fault returning to a readable pass is the same fault");
	assert.equal(exitedFaults()[0].times_seen, 2, "and is sighted once for that readable pass");
	assert.equal(m.evidence().filter((entry) => entry.would === "restart").length, 1, "its restart was still recorded only once");

	healthyPass();
	assert.equal(exitedFaults().length, 1, "a healthy pass sights nothing and splits nothing");
	assert.equal(exitedFaults()[0].times_seen, 2, "so its count stands where the readable passes left it");

	exitedPass();
	unreadablePass();
	exitedPass();
	healthyPass();

	assert.equal(m.faults().length, 1, "the whole faults list holds the one standing fault alone, however often Beads failed between its passes");
	assert.equal(exitedFaults()[0].fault_id, firstId, "under the identity it first stood under");
	assert.equal(exitedFaults()[0].times_seen, 4, "sighted once by each of the four readable passes that asked the gate");
	assert.deepEqual(m.evidence().filter((entry) => entry.would === "report-pm"), [], "alternating unreadable passes invent no chronic report");
	assert.equal(m.recordedFaultInstances().filter((instance) => instance.kind === "manager-pi-exited").length, 1, "the one standing fault counted once toward three in 24 hours");
});

void test("with WATCHDOG=record, a Beads read failure neither sights nor splits a standing Run fault, keyed by the Run", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.listFactoryProject();
	m.setWatchdogMode("record");
	m.setPanes([
		{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" },
		m.factoryPmPane,
	]);
	m.setRead("w1:p1", "a paused screen\n");
	m.setArchonRuns([m.runRow({ id: "run-paused-1", status: "paused", last_activity_at: isoAgo(1800) })]);

	const result = m.run();
	assert.equal(result.status, 0, result.stderr || result.stdout);
	await m.waitForTriageCalls(1);
	await m.finishTriageRecorded();

	const runFaults = (): Array<FaultEntry> => m.faults().filter((entry) => entry.run === "run-paused-1");

	assert.equal(m.faults().length, 1, `the whole faults list holds the one Run fault alone: ${JSON.stringify(m.faults())}`);
	assert.ok(runFaults().some((entry) => entry.kind === "triage-run"), "the Run fault stands keyed by its Run");
	assert.equal(runFaults()[0].times_seen, 1, "sighted once, when its agent started");

	m.setBeadsUnreadable();
	m.clearPassFiles();
	const unreadable = m.run();
	assert.equal(unreadable.status, 0, unreadable.stderr || unreadable.stdout, "a pass that cannot read Beads still runs");

	assert.equal(runFaults().length, 1, "the unreadable pass sights no second Run fault");
	assert.equal(runFaults()[0].times_seen, 1, "and does not sight the standing one");

	m.setBeads(defaultBeads());
	m.clearPassFiles();
	const restored = m.run();
	assert.equal(restored.status, 0, restored.stderr || restored.stdout);
	assert.equal(runFaults().length, 1, "the restored pass still finds the one Run fault standing");
	assert.equal(runFaults()[0].times_seen, 1, "and a pass whose fault was already handed to triage sights it no more");
	assert.deepEqual(m.evidence().filter((entry) => entry.would === "report_pm").length, 1, "its one report_pm Notice still stands once");
});

void test("with WATCHDOG=record, a triage outcome after its pane recovered ties to the fault the agent started under, and counts nothing as seen", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setWatchdogMode("record");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", "a blocked screen\n");

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	m.holdTriage();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);
	await m.waitForTriageCalls(1);

	const triageFaults = (): Array<FaultEntry> => m.faults().filter((entry) => entry.kind === "triage-pane");

	assert.equal(triageFaults().length, 1, "the fault the agent started under stands in the faults list");
	const savedId = triageFaults()[0].fault_id;
	const seenBefore = triageFaults()[0].times_seen;

	// The pane recovers while the held agent still runs.
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "working", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.clearPassFiles();
	const recovered = m.run();
	assert.equal(recovered.status, 0, recovered.stderr || recovered.stdout);
	assert.equal(triageFaults()[0].times_seen, seenBefore, "the recovered pass sighted it no more while its agent still ran");

	m.releaseTriage();
	await m.finishTriageRecorded();

	const entries = m.evidence();
	const told = entries.find((entry) => entry.would === "tell_pm");
	const outcome = entries.find((entry) => entry.would === "comment");

	assert.ok(told, `the agent's Notice is recorded: ${JSON.stringify(entries)}`);
	assert.ok(outcome, `the outcome comment is recorded: ${JSON.stringify(entries)}`);
	assert.equal(told.fault_id, savedId, "the Notice carries the fault identity saved when the agent started");
	assert.equal(outcome.fault_id, savedId, "the outcome comment carries that same fault identity");
	assert.equal(m.faults().length, 1, "the whole faults list holds that one fault alone");
	assert.equal(triageFaults()[0].times_seen, seenBefore, "finishing the agent sighted the fault by no pass");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "tell_pm delivered nothing");
	assert.deepEqual(m.comments(), [], "the outcome comment was posted nowhere");
});

void test("with WATCHDOG=record, a fault handed to triage again past the day, as acting would, is sighted past the hour as a new fault and its second Notice recorded under it", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setWatchdogMode("record");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", "a blocked screen\n");

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const started = m.run();
	assert.equal(started.status, 0, started.stderr || started.stdout);
	await m.waitForTriageCalls(1);
	await m.finishTriageRecorded();
	assert.equal(m.evidence().filter((entry) => entry.would === "tell_pm").length, 1, "the first agent's one Notice stands");
	const firstFaults = m.faults().filter((entry) => entry.kind === "triage-pane");
	assert.equal(firstFaults.length, 1, "one fault stands for the first handing");
	const firstId = firstFaults[0].fault_id;

	// A day and more on, the same fault still standing: the standing rules
	// hand it to triage again past the day, and a sighting past the hour is
	// a new fault, so the second Notice stands under a new identity.
	m.ageTriaged("em-repo-fac-99", 25 * 3600);
	m.ageFaultSightings(25 * 3600);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const later = m.run();
	assert.equal(later.status, 0, later.stderr || later.stdout);
	await m.waitForTriageCalls(1);
	assert.equal(m.triageCalls().length, 1, "the standing rules handed the fault to a second triage agent");
	await m.finishTriageRecorded();

	const toldEntries = m.evidence().filter((entry) => entry.would === "tell_pm");
	assert.equal(toldEntries.length, 2, "each handing's Notice is recorded once");
	assert.notEqual(toldEntries[1].fault_id, firstId, "the second Notice stands under the new fault");
	const triageFaults = m.faults().filter((entry) => entry.kind === "triage-pane");
	assert.equal(triageFaults.length, 2, "each handing past the hour is its own faults-list entry");
	assert.equal(triageFaults[0].fault_id, firstId);
	assert.equal(triageFaults[0].times_seen, 1, "the first fault was sighted by its handing alone");
	assert.equal(triageFaults[1].times_seen, 1, "and the second by its own");
	assert.equal(toldEntries[1].fault_id, triageFaults[1].fault_id, "the second Notice is tied to the second fault");
	assert.equal(m.faults().length, 2, "the whole faults list holds those two faults alone");
});

void test("with WATCHDOG=record, an exited pane with no open work counts as no fault, so work returning starts the fault then", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.listFactoryProject();
	m.setPanes([m.targetPane, m.factoryPmPane]);
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z" },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "finished work", status: "closed", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);

	for (let pass = 0; pass < 3; pass++) {
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
	}

	assert.deepEqual(m.faults(), [], "the whole faults list is empty for a pane with nothing to carry on");
	assert.deepEqual(m.evidence(), [], "and nothing was recorded for it");

	m.setBeads(defaultBeads());
	m.clearPassFiles();
	const withWork = m.run();
	assert.equal(withWork.status, 0, withWork.stderr || withWork.stdout);

	const faultList = m.faults().filter((entry) => entry.kind === "manager-pi-exited");
	assert.equal(faultList.length, 1, "the fault starts when open work stands");
	assert.equal(faultList[0].times_seen, 1, "seen by that pass alone, not by the passes before it");
});

void test("switching to on makes the next recorded sighting a new fault, so switching back starts a fault afresh", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.listFactoryProject();
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-switch.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	const healthyPane: Pane = { pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" };

	const exitedFaults = (): Array<FaultEntry> => m.faults().filter((entry) => entry.kind === "manager-pi-exited");

	m.setPanes([m.targetPane, m.factoryPmPane]);
	m.setRead("w1:p1", "an exited screen\n");
	const recorded = m.run();
	assert.equal(recorded.status, 0, recorded.stderr || recorded.stdout);
	assert.equal(exitedFaults().length, 1, "the recorded fault stands in the list");
	assert.equal(exitedFaults()[0].times_seen, 1);
	const firstId = exitedFaults()[0].fault_id;

	m.setWatchdogMode("on");
	m.setPanes([healthyPane, m.factoryPmPane]);
	m.clearPassFiles();
	const acting = m.run();
	assert.equal(acting.status, 0, acting.stderr || acting.stdout);
	assert.equal(exitedFaults().length, 1, "the acting pass adds no entry and removes none");
	assert.equal(exitedFaults()[0].fault_id, firstId, "the recorded fault stands as it was left");
	assert.equal(exitedFaults()[0].times_seen, 1, "sighted once, by its recorded pass alone");

	m.setWatchdogMode("record");
	m.setPanes([m.targetPane, m.factoryPmPane]);
	m.ageRecordedRestart("em-repo-fac-99", 3600);
	m.clearPassFiles();
	const again = m.run();
	assert.equal(again.status, 0, again.stderr || again.stdout);

	assert.equal(exitedFaults().length, 2, "the next recorded sighting after the acting pass is a new faults-list entry");
	assert.notEqual(exitedFaults()[1].fault_id, firstId, "under a new fault identity");
	assert.equal(exitedFaults()[1].times_seen, 1, "sighted by that pass alone");
	assert.equal(m.faults().length, 2, "the whole faults list holds those two faults alone");
	assert.equal(m.evidence().filter((entry) => entry.would === "restart").length, 2, "and its restart was recorded again under the new fault");
});

void test("with WATCHDOG=record, a faults file that cannot be written is logged on the pass and nothing is acted on", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPanes([m.targetPane]);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.equal(m.faults().filter((entry) => entry.kind === "manager-pi-exited").length, 1, "the first pass wrote the faults list");

	const logsDir = join(m.home, "Library", "Logs", "factory");
	m.ageRecordedRestart("em-repo-fac-99", 3600);
	m.clearPassFiles();
	chmodSync(logsDir, 0o555);
	let result: RunResult;

	try {
		result = m.run();
	} finally {
		chmodSync(logsDir, 0o755);
	}

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(m.log().join("\n"), /could not write its record-only evidence faults file/, "the faults write failure is logged on that pass");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart was typed");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice was left");
	assert.deepEqual(m.comments(), [], "no Bead comment was left");
});

void test("with WATCHDOG=record, a faults list that cannot be read is set aside, logged and started afresh, and the pass still records", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPanes([m.targetPane]);

	const first = m.run();

	assert.equal(first.status, 0, first.stderr || first.stdout);

	writeFileSync(m.faultsFile, "not a faults list\n");
	m.ageRecordedRestart("em-repo-fac-99", 3600);
	m.clearPassFiles();
	const second = m.run();
	assert.equal(second.status, 0, second.stderr || second.stdout, "an unreadable faults list does not crash the pass");

	const aside = `${m.faultsFile}.unreadable`;

	assert.equal(readFileSync(aside, "utf8"), "not a faults list\n", "the unreadable list stands set aside exactly as it was");
	assert.match(m.log().join("\n"), /could not read its evidence faults file.*started afresh/, "the set-aside is logged on the pass");
	const faultList = m.faults().filter((entry) => entry.kind === "manager-pi-exited");
	assert.equal(faultList.length, 1, "a fresh faults list holds the fault afresh");
	assert.equal(faultList[0].times_seen, 1, "seen by this pass alone in the fresh list");
	assert.equal(m.evidence().filter((entry) => entry.would === "restart").length, 2, "its restart was recorded again, the fresh list holding no standing fault to tie it to");
});

void test("with WATCHDOG=record, a stale Manager that works between passes is sighted once over three idle passes past its cooldown, and counts once toward a chronic report", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPiLauncher(3600);
	m.addPidRecord(7103, 7200);
	m.setForeground("w1:p1", "pi", 7103);
	m.seedNoticeStatus("em-repo-fac-99");
	const idlePane: Pane = { pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" };
	const workingPane: Pane = { ...idlePane, agent_status: "working" };

	const idlePass = (): void => {
		m.setPanes([idlePane]);
		m.ageRecordedRestart("em-repo-fac-99", 3600);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed on any recorded pass");
	};

	const workingPass = (): void => {
		m.setPanes([workingPane]);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
	};

	idlePass();
	workingPass();
	idlePass();
	workingPass();
	idlePass();

	const wholeFaults = m.faults();
	assert.equal(wholeFaults.length, 1, `the whole faults list holds the one stale fault alone: ${JSON.stringify(wholeFaults)}`);
	assert.equal(wholeFaults[0].kind, "stale-launcher");
	assert.equal(wholeFaults[0].pane, "em-repo-fac-99");
	assert.equal(wholeFaults[0].times_seen, 3, "sighted once by each idle pass that asked the gate, and not by the working passes between them");
	assert.equal(m.evidence().filter((entry) => entry.would === "restart").length, 1, "its restart was recorded once");
	assert.deepEqual(m.evidence().filter((entry) => entry.would === "report-pm"), [], "the same old pi running throughout invents no chronic report");
	assert.equal(m.recordedFaultInstances().filter((instance) => instance.kind === "stale-launcher").length, 1, "the standing fault counts once toward three in 24 hours");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "no Notice is left");
	assert.deepEqual(m.comments(), [], "no Bead comment is left");
});

void test("with WATCHDOG=record, a stale Manager whose foreground process cannot be read on alternate passes is sighted once over its readable passes, and counts once", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPiLauncher(3600);
	m.addPidRecord(7103, 7200);
	m.seedNoticeStatus("em-repo-fac-99");
	const idlePane: Pane = { pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" };

	const readablePass = (): void => {
		m.setForeground("w1:p1", "pi", 7103);
		m.setPanes([idlePane]);
		m.ageRecordedRestart("em-repo-fac-99", 3600);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed on any recorded pass");
	};

	const unreadablePass = (): void => {
		m.setForegroundUnreadable("w1:p1");
		m.setPanes([idlePane]);
		m.ageRecordedRestart("em-repo-fac-99", 3600);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
	};

	readablePass();
	unreadablePass();
	readablePass();
	unreadablePass();
	readablePass();

	const wholeFaults = m.faults();
	assert.equal(wholeFaults.length, 1, `the whole faults list holds the one stale fault alone: ${JSON.stringify(wholeFaults)}`);
	assert.equal(wholeFaults[0].kind, "stale-launcher");
	assert.equal(wholeFaults[0].times_seen, 3, "sighted once by each readable pass, and not by the passes that could not read its process");
	assert.equal(m.evidence().filter((entry) => entry.would === "restart").length, 1, "its restart was recorded once");
	assert.deepEqual(m.evidence().filter((entry) => entry.would === "report-pm"), [], "alternating unreadable passes invent no chronic report");
	assert.equal(m.recordedFaultInstances().filter((instance) => instance.kind === "stale-launcher").length, 1, "the standing fault counts once toward three in 24 hours");
});

void test("with WATCHDOG=record, a Manager whose turns failed and whose session cannot be read on alternate passes is sighted once over its readable passes, and counts once", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	const session = m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-failed-alt.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["error", "error", "error"]);
	const idlePane: Pane = { pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" };
	m.setForeground("w1:p1", "pi");
	m.setRead("w1:p1", "a failing screen\n");

	const readablePass = (): void => {
		chmodSync(session, 0o644);
		m.setPanes([idlePane]);
		m.ageRecordedRestart("em-repo-fac-99", 3600);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ") || call.startsWith("pane send-keys ")), [], "no restart is typed on any recorded pass");
	};

	const unreadablePass = (): void => {
		chmodSync(session, 0o000);
		m.setPanes([idlePane]);
		m.ageRecordedRestart("em-repo-fac-99", 3600);
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
	};

	readablePass();
	unreadablePass();
	readablePass();
	unreadablePass();
	readablePass();
	chmodSync(session, 0o644);

	const wholeFaults = m.faults();
	assert.equal(wholeFaults.length, 1, `the whole faults list holds the one failed-turns fault alone: ${JSON.stringify(wholeFaults)}`);
	assert.equal(wholeFaults[0].kind, "manager-turns-failed");
	assert.equal(wholeFaults[0].times_seen, 3, "sighted once by each readable pass, and not by the passes that could not read its session");
	assert.equal(m.evidence().filter((entry) => entry.would === "restart").length, 1, "its restart was recorded once");
	assert.deepEqual(m.evidence().filter((entry) => entry.would === "report-pm"), [], "alternating unreadable passes invent no chronic report");
	assert.equal(m.recordedFaultInstances().filter((instance) => instance.kind === "manager-turns-failed").length, 1, "the standing fault counts once toward three in 24 hours");
});

void test("with WATCHDOG=record, an exited Manager in a project below the priority floor sights no fault at all", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([m.targetPane]);

	for (let pass = 0; pass < 2; pass++) {
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
	}

	assert.deepEqual(m.faults(), [], "the whole faults list is empty: the gate was never asked for a held project");
	assert.deepEqual(m.evidence(), [], "and nothing was recorded for it");
	assert.deepEqual(m.herdrCalls().filter((call) => call.startsWith("pane run ")), [], "and nothing was restarted");
});

void test("with WATCHDOG=record, an exited pane running another program sights no fault at all", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPanes([m.targetPane]);
	m.setForeground(m.targetPane.pane_id, "vim");

	for (let pass = 0; pass < 2; pass++) {
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
	}

	assert.deepEqual(m.faults(), [], "the whole faults list is empty: the gate was never asked for a pane running vim");
	assert.deepEqual(m.evidence(), [], "and nothing was recorded for it");
});

void test("with WATCHDOG=record, a blocked Manager in a project below the priority floor sights no fault at all and starts no triage agent", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.setWatchdogMode("record");
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", "a blocked screen\n");

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const second = m.run();
	assert.equal(second.status, 0, second.stderr || second.stdout);

	assert.deepEqual(m.triageCalls(), [], "no triage agent was started for a held project");
	assert.deepEqual(m.faults(), [], "the whole faults list is empty: the gate was never asked");
	assert.deepEqual(m.evidence(), [], "and nothing was recorded for it");
});

void test("with WATCHDOG=record, a waiting Notice in a project below the priority floor sights no fault at all", () => {
	const m = makeMachine();
	m.setWatchdogMode("record");
	m.setPriorityFloor("P2");
	m.setBeads([
		{ id: "fac-1", title: "repo", status: "open", issue_type: "epic", parent: null, labels: ["project-root"], created_at: "2026-12-01T00:00:00Z", priority: 3 },
		{ id: "fac-99", title: "the epic", status: "open", issue_type: "epic", parent: "fac-1", labels: [], created_at: "2026-12-02T00:00:00Z" },
		{ id: "fac-99.1", title: "open work", status: "in_progress", issue_type: "task", parent: "fac-99", labels: [], created_at: "2026-12-03T00:00:00Z" },
	]);
	m.addSessionWithTurns(m.epicWorktree, "2026-12-20T06-00-00-000Z_em-idle-held.jsonl", firstMessage("em", "fac-99"), Date.now() / 1000 - 1800, ["stop"]);
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "idle", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setNotices("em-repo-fac-99", [{ line: noticeLine(3600, "a Run landed"), status: "delivered", ageSeconds: 3600 }]);

	for (let pass = 0; pass < 2; pass++) {
		m.clearPassFiles();
		const result = m.run();
		assert.equal(result.status, 0, result.stderr || result.stdout);
	}

	assert.deepEqual(m.faults(), [], "the whole faults list is empty: the gate was never asked for a held project");
	assert.deepEqual(m.evidence(), [], "and no nudge was recorded for it");
	assert.equal(m.notices("em-repo-fac-99").length, 1, "and no nudge Notice was left");
});

void test("with WATCHDOG=record, a triage fault whose first agent sent no Notice and whose retry sent one records both outcome comments", async () => {
	const m = makeMachine();
	m.useTriageProvider();
	m.sendNoNotice();
	m.setWatchdogMode("record");
	m.setPanes([{ pane_id: "w1:p1", label: "em-repo-fac-99", cwd: m.epicWorktree, focused: false, agent: "pi", agent_status: "blocked", workspace_id: "w1", tab_id: "w1:t1" }]);
	m.setRead("w1:p1", "a blocked screen\n");

	const first = m.run();
	assert.equal(first.status, 0, first.stderr || first.stdout);
	m.ageTriageSeen("em-repo-fac-99", 300);
	m.clearPassFiles();
	const outcome = "triage for em-repo-fac-99 (em) for fac-99 sent no Notice";
	const started1 = m.run();
	assert.equal(started1.status, 0, started1.stderr || started1.stdout);
	await m.waitForTriageCalls(1);
	await m.runUntilLog(outcome, 1);

	const afterFirst = m.evidence().filter((entry) => entry.would === "comment");
	assert.equal(afterFirst.length, 1, "the first outcome's comment is recorded");
	assert.match(String(afterFirst[0].text), /no Notice is known to have been sent/, "it says no Notice was sent");

	m.sendNotice();
	m.ageTriageNoneSent("em-repo-fac-99", 31 * 60);
	const started2 = m.run();
	assert.equal(started2.status, 0, started2.stderr || started2.stdout);
	await m.waitForTriageCalls(2);
	await m.finishTriageRecorded();

	const comments = m.evidence().filter((entry) => entry.would === "comment");
	assert.equal(comments.length, 2, `both different outcome comments stand in the evidence file: ${JSON.stringify(m.evidence())}`);
	assert.match(String(comments[0].text), /no Notice is known to have been sent/, "the first says no Notice was sent");
	assert.match(String(comments[1].text), /sent one Notice to em-repo-fac-99/, "the second says a Notice was sent");
	assert.equal(m.evidence().filter((entry) => entry.would === "tell_pm").length, 1, "the retry's one Notice stands once");
	const wholeFaults = m.faults();
	assert.deepEqual(wholeFaults.map((entry) => entry.kind), ["triage-pane", "triage-sent-nothing"], "the whole faults list holds the triage fault and, created only when an agent ended without a Notice, its sent-nothing fault");
	assert.equal(wholeFaults[0].times_seen, 2, "the triage fault was sighted once by each handing within the hour");
	assert.equal(wholeFaults[1].times_seen, 1, "the sent-nothing fault was sighted by the first agent's ending alone");
	assert.deepEqual(m.notices("em-repo-fac-99"), [], "nothing was delivered");
	assert.deepEqual(m.comments(), [], "no Bead comment was left");
});
