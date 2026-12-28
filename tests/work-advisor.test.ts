/**
 * The command a stuck builder uses to ask one fresh agent for advice
 * (fac-as77.191): `bin/work-advisor <bead id> "<question>"`. The seam is the
 * command run as a separate program, with a stand-in pi (named by
 * WORK_ADVISOR_PI, its mode by STANDIN_PI_MODE) recording what it was given —
 * its arguments, its working folder and its environment —
 * and answering, answering nothing, refusing its login or hanging, as the
 * test names. The Bead comes from the tests' one stand-in bd, first on PATH. What
 * these tests miss is whether a real model follows the advisor's system
 * prompt; that waits for the first real pieces, as the Epic's Testing
 * Decisions say.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const advisor = join(root, "bin", "work-advisor");

/** The answer the stand-in pi gives when it answers. */
const cannedAnswer = "What is wrong: the sprocket is loose.\nWhat to try: tighten it.";

/** The title of the Bead the stand-in bd holds. */
const beadTitle = "Tighten the sprocket";

/** The question the builder asks. */
const question = "why will the sprocket not tighten?";

/** The one line printed when no help could be had. */
const noHelpLine = "work-advisor: no help could be had — building on alone.";

/** Run variables naming the Run's record and its checks, which the advisor must start without. */
const runVariables = [
	"ARTIFACTS_DIR",
	"WORKFLOW_ID",
	"FACTORY_PM_AGENT",
	"FACTORY_EM_EPIC",
	"FACTORY_EO_EPIC",
	"FACTORY_CHECK",
	"FACTORY_BASE_BRANCH",
	"FACTORY_BASE_COMMIT",
	"PI_SESSION_FILE",
	"PI_CHAINS_FILE",
	"PI_MODEL",
	"ARGUMENTS",
	"ARCHON_NODE_EXECUTION",
];

/** What the stand-in pi recorded about the one run the helper started. */
type PiRecord = { argv: Array<string>; cwd: string; prompt: string; diff: string; env: Record<string, string> };

/** A guard that checks a text value before the test reads it. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A guard that checks a parsed JSON object before the test reads its fields. */
function isJsonRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks the stand-in pi's record before the test reads it as one. */
function isPiRecord(value: unknown): value is PiRecord {
	return (
		isJsonRecord(value) &&
		Array.isArray(value.argv) &&
		value.argv.every(isString) &&
		isString(value.cwd) &&
		isString(value.prompt) &&
		isString(value.diff) &&
		isJsonRecord(value.env) &&
		Object.values(value.env).every(isString)
	);
}

/** What one run of the command did and left. */
type AdvisorRun = {
	worktree: string;
	status: number | null;
	stdout: string;
	stderr: string;
	record: PiRecord | undefined;
	artifactsBefore: Record<string, string>;
	artifactsAfter: Record<string, string>;
	checkTriggered: boolean;
	advisorPid: number | undefined;
	childPid: number | undefined;
	detachedPid: number | undefined;
	durationMs: number;
};

/** Whether a condition comes to hold within a few seconds. */
const soon = (holds: () => boolean, waitMs = 3000): boolean => {
	const deadline = Date.now() + waitMs;

	while (!holds() && Date.now() < deadline) {
		spawnSync("sleep", ["0.05"]);
	}

	return holds();
};

/** A limit no other test file running on this Mac is likely to use, so its watchdog's sleep can be told apart. */
const ownLimit = `${100 + (process.pid % 900)}.25`;

/** Whether no watchdog's sleep of that limit is running, once it had time to be reaped. */
const watchdogGone = (): boolean => soon(() => spawnSync("pgrep", ["-f", `sleep ${ownLimit}`]).status === 1);

/** The stand-in pi: it records what it was given, then answers, says nothing, refuses or hangs. */
const standInPi = `#!/usr/bin/env python3
import json, os, re, subprocess, sys, time

args = sys.argv[1:]
prompt = args[-1] if args else ""
diff = ""
found = re.search(r"([^ ]*change[.]diff)", prompt)
if found and os.path.exists(found.group(1)):
    with open(found.group(1), errors="replace") as handle:
        diff = handle.read()
record = {"argv": args, "cwd": os.getcwd(), "prompt": prompt, "diff": diff, "env": dict(os.environ)}
with open(os.environ["STANDIN_PI_LOG"], "a") as log:
    log.write(json.dumps(record) + "\\n")
with open(os.environ["STANDIN_PI_PIDFILE"], "w") as pidfile:
    pidfile.write(str(os.getpid()))
if os.environ.get("STANDIN_PI_DETACHED") == "1":
    detached = subprocess.Popen(["sleep", "12"], start_new_session=True)
    with open(os.environ["STANDIN_PI_DETACHED_PIDFILE"], "w") as pidfile:
        pidfile.write(str(detached.pid))
if os.environ.get("STANDIN_PI_WITH_CHILD") == "1":
    held = None if os.environ.get("STANDIN_PI_CHILD_HOLDS_OUTPUT") == "1" else subprocess.DEVNULL
    child = subprocess.Popen(["sleep", "30"], stdout=held, stderr=held)
    with open(os.environ["STANDIN_PI_CHILD_PIDFILE"], "w") as pidfile:
        pidfile.write(str(child.pid))
mode = os.environ.get("STANDIN_PI_MODE", "answer")
if mode == "hang":
    time.sleep(60)
elif mode in ("refused", "refused-pipe"):
    sys.stderr.write("login refused\\n")
    sys.exit(1)
elif mode == "answer":
    sys.stdout.write(${JSON.stringify(`${cannedAnswer}\n`)})
`;

/** A folder's files and their contents, for comparing before and after. */
const snapshot = (dir: string) => {
	const held: Record<string, string> = {};

	for (const name of readdirSync(dir).sort()) {
		held[name] = readFileSync(join(dir, name), "utf8");
	}

	return held;
};

/** One git command in the scratch worktree, which must succeed; it returns what git printed. */
const git = (dir: string, home: string, ...args: Array<string>): string => {
	const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, HOME: home } });
	assert.equal(result.status, 0, result.stderr);

	return `${result.stdout}`.trim();
};

/** Whether a process is gone, once its new parent had time to reap it. */
const processGone = (pid: number, waitMs = 3000): boolean =>
	soon(() => {
		try {
			process.kill(pid, 0);

			return false;
		} catch {
			return true;
		}
	}, waitMs);

/** Where the command is run, and the starting commit the Run's variables name there, empty where they name none. */
type Place = { worktree: string; baseCommit: string };

/** A git repo on main whose one commit holds a.txt. */
const repoWithOneCommit = (dir: string): Place => {
	const worktree = join(dir, "work");
	mkdirSync(worktree);
	git(worktree, dir, "-c", "init.defaultBranch=main", "init", "-q");
	git(worktree, dir, "config", "user.email", "test@example.invalid");
	git(worktree, dir, "config", "user.name", "Test");
	writeFileSync(join(worktree, "a.txt"), "one\n");
	git(worktree, dir, "add", "a.txt");
	git(worktree, dir, "commit", "-qm", "one");

	return { worktree, baseCommit: git(worktree, dir, "rev-parse", "HEAD") };
};

/** Commits a second line of work in a checkout. */
const commitAChange = (worktree: string, dir: string): void => {
	writeFileSync(join(worktree, "a.txt"), "one, committed sprocket line\n");
	git(worktree, dir, "commit", "-qam", "two");
};

/** The change is one uncommitted edit. */
const uncommittedChange = (dir: string): Place => {
	const place = repoWithOneCommit(dir);
	writeFileSync(join(place.worktree, "a.txt"), "one, changed\n");

	return place;
};

/** The change is committed, and the tree is clean. */
const committedChange = (dir: string): Place => {
	const place = repoWithOneCommit(dir);
	commitAChange(place.worktree, dir);

	return place;
};

/** The change is committed on a branch cut from develop, and no variable names the starting commit. */
const committedOnABranch = (dir: string): Place => {
	const { worktree } = repoWithOneCommit(dir);
	git(worktree, dir, "branch", "develop");
	commitAChange(worktree, dir);

	return { worktree, baseCommit: "" };
};

/** The change is committed in a linked worktree, as a Run's is, and no variable names the starting commit. */
const committedInALinkedWorktree = (dir: string): Place => {
	const worktree = join(dir, "linked");
	git(repoWithOneCommit(dir).worktree, dir, "worktree", "add", "-q", "-b", "epic", worktree);
	commitAChange(worktree, dir);

	return { worktree, baseCommit: "" };
};

/** The change holds a byte that is not UTF-8. */
const latin1Change = (dir: string): Place => {
	const place = repoWithOneCommit(dir);
	writeFileSync(join(place.worktree, "a.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));

	return place;
};

/** The change is one new file git does not track yet, whose name git would quote. */
const newFile = (dir: string): Place => {
	const place = repoWithOneCommit(dir);
	writeFileSync(join(place.worktree, "né w.txt"), "a new sprocket\n");

	return place;
};

/** A folder in no git repo. */
const noRepo = (dir: string): Place => {
	const worktree = join(dir, "work");
	mkdirSync(worktree);

	return { worktree, baseCommit: "0123abc" };
};

/** The prepared scratch Mac, worktree and environment one run of the command starts in. */
type PreparedRun = {
	worktree: string;
	artifacts: string;
	artifactsBefore: Record<string, string>;
	env: NodeJS.ProcessEnv;
	logPath: string;
	pidPath: string;
	childPidPath: string;
	detachedPidPath: string;
	checkSentinel: string;
};

/** Prepare a scratch place to run in, and what the stand-in pi is to do there. */
const prepareRun = (mode: string, timeout: string, place: (dir: string) => Place, pi: Record<string, string>): PreparedRun => {
	const dir = scratchDir("factory-work-advisor-");
	const binDir = join(dir, "bin");
	const artifacts = join(dir, "artifacts");
	const logPath = join(dir, "pi-log.jsonl");
	const pidPath = join(dir, "pi.pid");
	const childPidPath = join(dir, "pi-child.pid");
	const detachedPidPath = join(dir, "pi-detached.pid");
	const checkSentinel = join(dir, "check-ran");
	const piPath = join(binDir, "pi-standin");
	const beads = join(dir, "beads.json");

	mkdirSync(binDir);
	mkdirSync(artifacts);
	writeFileSync(join(artifacts, "keep.txt"), "as it was\n");
	writeFileSync(beads, JSON.stringify({ beads: [{ id: "fac-test-1", title: beadTitle }] }));
	copyFileSync(join(import.meta.dirname, "fixtures", "stand-in-bd.py"), join(binDir, "bd"));
	chmodSync(join(binDir, "bd"), 0o755);
	writeFileSync(piPath, standInPi, { mode: 0o755 });

	const { worktree, baseCommit } = place(dir);

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: dir,
		BD_STATE: beads,
		PATH: `${binDir}:${process.env.PATH ?? ""}`,
		WORK_ADVISOR_PI: piPath,
		WORK_ADVISOR_TIMEOUT: timeout,
		STANDIN_PI_LOG: logPath,
		STANDIN_PI_MODE: mode,
		STANDIN_PI_PIDFILE: pidPath,
		STANDIN_PI_CHILD_PIDFILE: childPidPath,
		STANDIN_PI_DETACHED_PIDFILE: detachedPidPath,
		ARTIFACTS_DIR: artifacts,
		WORKFLOW_ID: "run-1",
		FACTORY_PM_AGENT: "pm-test",
		FACTORY_EM_EPIC: "fac-test-0",
		FACTORY_EO_EPIC: "fac-test-0",
		FACTORY_CHECK: `touch ${checkSentinel}`,
		FACTORY_BASE_BRANCH: "main",
		FACTORY_BASE_COMMIT: baseCommit,
		PI_SESSION_FILE: join(dir, "session.jsonl"),
		PI_CHAINS_FILE: join(dir, "pane-chains.json"),
		PI_MODEL: "chain/work",
		ARGUMENTS: "pane · fac-test-1",
		ARCHON_NODE_EXECUTION: "{}",
		...pi,
	};

	return { worktree, artifacts, artifactsBefore: snapshot(artifacts), env, logPath, pidPath, childPidPath, detachedPidPath, checkSentinel };
};

/** What a finished run did and left, read back from its stand-in pi's record. */
const finishRun = (prepared: PreparedRun, status: number | null, stdout: string, stderr: string, durationMs: number): AdvisorRun => {
	const recordLine = existsSync(prepared.logPath) ? readFileSync(prepared.logPath, "utf8").split("\n").filter((line) => line !== "")[0] : undefined;
	const parsedRecord: unknown = recordLine ? JSON.parse(recordLine) : undefined;

	return {
		worktree: realpathSync(prepared.worktree),
		status,
		stdout,
		stderr,
		record: isPiRecord(parsedRecord) ? parsedRecord : undefined,
		artifactsBefore: prepared.artifactsBefore,
		artifactsAfter: snapshot(prepared.artifacts),
		checkTriggered: existsSync(prepared.checkSentinel),
		advisorPid: existsSync(prepared.pidPath) ? Number(readFileSync(prepared.pidPath, "utf8")) : undefined,
		childPid: existsSync(prepared.childPidPath) ? Number(readFileSync(prepared.childPidPath, "utf8")) : undefined,
		detachedPid: existsSync(prepared.detachedPidPath) ? Number(readFileSync(prepared.detachedPidPath, "utf8")) : undefined,
		durationMs,
	};
};

/** Run the command as a separate program in a prepared scratch worktree. */
const runAdvisor = (mode: string, timeout = "10", place = uncommittedChange, pi: Record<string, string> = {}): AdvisorRun => {
	const prepared = prepareRun(mode, timeout, place, pi);
	const startedAt = Date.now();
	const result = spawnSync(advisor, ["fac-test-1", question], { cwd: prepared.worktree, encoding: "utf8", timeout: 30_000, env: prepared.env });

	return finishRun(prepared, result.status, `${result.stdout}`, `${result.stderr}`, Date.now() - startedAt);
};

/** The record of the advisor the helper started, failing the test when it started none. */
const startedAdvisor = (run: AdvisorRun): PiRecord => {
	assert.ok(run.record, "the helper started the stand-in pi");

	return run.record;
};

void test("with a pi that answers, the command prints its answer", () => {
	const run = runAdvisor("answer");

	assert.equal(run.status, 0, run.stderr);
	assert.equal(run.stdout.trim(), cannedAnswer, "the advisor's answer is what the builder reads");
});

void test("the advisor was given the question, the Bead and where the change is, on the work-advisor role with reading tools only", () => {
	const run = runAdvisor("answer");
	const record = startedAdvisor(run);

	assert.ok(record.prompt.includes(question), "the advisor was given the builder's question");
	assert.ok(record.prompt.includes(beadTitle), "the advisor was given the Bead");
	assert.ok(record.prompt.includes("a.txt"), "the advisor was told where the change is");
	assert.ok(record.diff.includes("one, changed"), "the advisor was given the uncommitted change itself");
	assert.equal(record.cwd, run.worktree, "the advisor started in the worktree, where the code is");
	const modelAt = record.argv.indexOf("--model");
	assert.equal(record.argv[modelAt + 1], "chain/work-advisor", "the advisor ran on the work-advisor role");
	const toolsAt = record.argv.indexOf("--tools");
	assert.deepEqual(`${record.argv[toolsAt + 1]}`.split(",").sort(), ["find", "grep", "ls", "read"], "the advisor had tools for reading only");
});

void test("a new file git does not track yet is given to the advisor as part of the change", () => {
	const record = startedAdvisor(runAdvisor("answer", "10", newFile));

	assert.ok(record.prompt.includes("né w.txt"), "the new file is named");
	assert.ok(record.diff.includes("a new sprocket"), "the new file's text is in the diff the advisor can read");
});

void test("a committed change with a clean tree is given to the advisor as the change", () => {
	const run = runAdvisor("answer", "10", committedChange);
	const record = startedAdvisor(run);

	assert.equal(run.status, 0, run.stderr);
	assert.ok(record.prompt.includes("a.txt"), "the committed change's file is named");
	assert.ok(record.diff.includes("committed sprocket line"), "the committed change itself is in the diff the advisor can read");
});

void test("with no Run variables naming the starting commit, a committed change is still found from the landing branch", () => {
	const run = runAdvisor("answer", "10", committedOnABranch);
	const record = startedAdvisor(run);

	assert.equal(run.status, 0, run.stderr);
	assert.ok(record.diff.includes("committed sprocket line"), "the committed change itself is in the diff");
});

void test("in a linked worktree with no Run variables, the change since its first checkout is found", () => {
	const run = runAdvisor("answer", "10", committedInALinkedWorktree);
	const record = startedAdvisor(run);

	assert.equal(run.status, 0, run.stderr);
	assert.ok(record.diff.includes("committed sprocket line"), "the committed change itself is in the diff");
});

void test("where git cannot answer, the advisor is told so instead of being told nothing changed", () => {
	const run = runAdvisor("answer", "10", noRepo);
	const record = startedAdvisor(run);

	assert.equal(run.status, 0, run.stderr);
	assert.match(record.prompt, /git could not tell/, "the prompt says git could not tell where the change is");
	assert.equal(record.diff, "", "no diff was given");
});

void test("the advisor started without the Run's own variables, in the Runs' pi folder", () => {
	const run = runAdvisor("answer");
	const record = startedAdvisor(run);

	for (const name of runVariables) {
		assert.equal(record.env[name], undefined, `${name} was not passed to the advisor`);
	}

	assert.match(`${record.env.PI_CODING_AGENT_DIR}`, /[/\\]\.local[/\\]share[/\\]factory[/\\]pi-agent$/, "the advisor started in the Runs' pi folder");
});

void test("when no answer comes, the command says no help could be had in one line and does not fail the builder's work, and nothing it started is still running", () => {
	const run = runAdvisor("empty", ownLimit, uncommittedChange, { STANDIN_PI_WITH_CHILD: "1" });

	assert.equal(run.status, 0, "the builder's work does not fail");
	assert.deepEqual(run.stdout.trim().split("\n"), [noHelpLine], "one line says no help could be had");
	const childPid = run.childPid;

	assert.ok(childPid, "the stand-in pi left a child");
	assert.ok(processGone(childPid), "the child pi left behind is not still running");
	assert.ok(watchdogGone(), "the watchdog's sleep is not still running");
});

void test("when the login is refused, the command says no help could be had in one line and does not fail the builder's work, and nothing it started is still running", () => {
	const run = runAdvisor("refused", ownLimit, uncommittedChange, { STANDIN_PI_WITH_CHILD: "1" });

	assert.equal(run.status, 0, "the builder's work does not fail");
	assert.deepEqual(run.stdout.trim().split("\n"), [noHelpLine], "one line says no help could be had");
	const childPid = run.childPid;

	assert.ok(childPid, "the stand-in pi left a child");
	assert.ok(processGone(childPid), "the child pi left behind is not still running");
	assert.ok(watchdogGone(), "the watchdog's sleep is not still running");
});

void test("when pi is refused while a child holds its output, the command still ends at the limit and the child is not still running", () => {
	const run = runAdvisor("refused-pipe", "2", uncommittedChange, { STANDIN_PI_WITH_CHILD: "1", STANDIN_PI_CHILD_HOLDS_OUTPUT: "1" });

	assert.equal(run.status, 0, "the builder's work does not fail");
	assert.deepEqual(run.stdout.trim().split("\n"), [noHelpLine], "one line says no help could be had");
	const childPid = run.childPid;

	assert.ok(childPid, "the stand-in pi left a child");
	assert.ok(processGone(childPid), "nothing the helper started is still running");
});

void test("when pi answers and leaves a child behind, the answer is printed and nothing the helper started is still running", () => {
	const run = runAdvisor("answer", ownLimit, uncommittedChange, { STANDIN_PI_WITH_CHILD: "1" });

	assert.equal(run.status, 0, run.stderr);
	assert.equal(run.stdout.trim(), cannedAnswer, "the advisor's answer is what the builder reads");
	const childPid = run.childPid;

	assert.ok(childPid, "the stand-in pi left a child");
	assert.ok(processGone(childPid), "the child pi left behind is not still running");
	assert.ok(watchdogGone(), "the watchdog's sleep is not still running");
});

void test("when a detached child holds pi's output, the command still ends at its limit", () => {
	const run = runAdvisor("hang", "2", uncommittedChange, { STANDIN_PI_DETACHED: "1" });

	assert.equal(run.status, 0, "the builder's work does not fail");
	assert.deepEqual(run.stdout.trim().split("\n"), [noHelpLine], "one line says no help could be had");
	assert.ok(run.durationMs < 8000, `the command ended at its limit, not when the detached child ended (${run.durationMs} ms)`);
	const pid = run.detachedPid;

	assert.ok(pid, "the stand-in pi left a detached child");
	process.kill(pid, "SIGKILL");
	assert.ok(processGone(pid), "the detached child was stopped by the test's cleanup");
});

void test("a change holding text that is not UTF-8 still gives the advisor its diff and prints its answer", () => {
	const run = runAdvisor("answer", "10", latin1Change);
	const record = startedAdvisor(run);

	assert.equal(run.status, 0, run.stderr);
	assert.equal(run.stdout.trim(), cannedAnswer, "the advisor's answer is what the builder reads");
	assert.ok(record.diff.includes("caf"), "the diff the advisor can read holds the changed line");
});

void test("when the time limit passes, the command says no help could be had in one line and nothing it started is still running", () => {
	const run = runAdvisor("hang", "1", uncommittedChange, { STANDIN_PI_WITH_CHILD: "1" });

	assert.equal(run.status, 0, "the builder's work does not fail");
	assert.deepEqual(run.stdout.trim().split("\n"), [noHelpLine], "one line says no help could be had");
	const pid = run.advisorPid;
	const childPid = run.childPid;

	assert.ok(pid, "the stand-in pi recorded its pid");
	assert.ok(childPid, "the stand-in pi left a child");
	assert.ok(processGone(pid), "the advisor is not still running");
	assert.ok(processGone(childPid), "the advisor's child is not still running");
});

void test("when the command itself is killed, the advisor and its child still end at the limit", async () => {
	const prepared = prepareRun("hang", "2", uncommittedChange, { STANDIN_PI_WITH_CHILD: "1" });
	const started = spawn(advisor, ["fac-test-1", question], { cwd: prepared.worktree, env: prepared.env });

	assert.ok(soon(() => existsSync(prepared.childPidPath) && readFileSync(prepared.childPidPath, "utf8") !== "", 5000), "the advisor started and left a child");
	const advisorPid = Number(readFileSync(prepared.pidPath, "utf8"));
	const childPid = Number(readFileSync(prepared.childPidPath, "utf8"));

	started.kill("SIGKILL");
	await new Promise<{ signal: NodeJS.Signals | null }>((resolve) => {
		started.once("exit", (_code, signal) => resolve({ signal }));
	});
	assert.ok(processGone(advisorPid, 8000), "the advisor ended at its limit though the command was killed");
	assert.ok(processGone(childPid, 8000), "the advisor's child ended too");
});

void test("the helper writes nothing into the Run's artifacts folder and triggers none of the Run's checks", () => {
	const run = runAdvisor("answer");
	startedAdvisor(run);
	assert.equal(run.status, 0, run.stderr);

	assert.deepEqual(run.artifactsAfter, run.artifactsBefore, "the artifacts folder is as it was");
	assert.equal(run.checkTriggered, false, "the Run's check was not triggered");
});

void test("with no bead id or question, the command ends in a usage error and starts no advisor", () => {
	const result = spawnSync(advisor, [], { encoding: "utf8", env: process.env });

	assert.equal(result.status, 2, "a missing question is the caller's error");
	assert.match(result.stderr, /usage: work-advisor/, "the usage line names the command");
});
