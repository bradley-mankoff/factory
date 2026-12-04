/**
 * factory quiet: the one question a surface asks the Factory about a project without asking
 * the Human, is a Run of it moving while nothing waits on him (fac-o2r.2)? The seam is the
 * subcommand, run against a temporary project with stand-ins for `bd` and `archon` first on
 * PATH: each answers one of the three reads from a fixture and writes down every call, so a
 * test sets the project's open Asks, paused Runs and running Runs without a real Beads
 * database or Archon. The stand-ins are the only `bd` and `archon` on the child's PATH, so
 * the Mac's own state is never read.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "..");
const factoryCommand = path.join(repoRoot, "bin", "factory");

/** One Run still moving, as `archon workflow runs --status running --json` lists it. */
const RUNNING_RUN = [{ id: "run-b", status: "running" }];

type State = {
	/** The project's Beads carrying `waiting-on-human`, as `bd list --label` lists them. */
	asks?: Array<unknown>;
	/** The project's paused Runs, as `archon workflow attention --json` lists them. */
	attention?: Array<unknown>;
	/** The whole answer the attention read gives, when a test wants another shape. */
	attentionAnswer?: string;
	/** The project's Runs still moving, as `archon workflow runs --status running` lists them. */
	runs?: Array<unknown>;
	/** What the stand-in for `bd` exits with, when a test wants its read to fail. */
	bdStatus?: number;
	/** What the stand-in for `archon` exits with, when a test wants its reads to fail. */
	archonStatus?: number;
	/** What the stand-in for `archon` exits with for the running Runs read alone. */
	runsStatus?: number;
	/** Leave `archon` off PATH, the way a Mac without it would have it. */
	withoutArchon?: boolean;
};

type Machine = {
	repo: string;
	/** Runs `factory quiet --project <the test's repo>`, as any surface would. */
	run: () => { status: number | null; stdout: string; stderr: string };
	/** Every `bd` call, in the words the stand-in was given. */
	bdCalls: () => Array<string>;
	/** The folder each `archon` call ran in, in the order the calls came. */
	archonFolders: () => Array<string>;
};

/** The JSON lines one stand-in wrote, as the lines it recorded. */
const lines = (file: string): Array<string> =>
	fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];

/** One temporary Mac for one test: a project repo and the two stand-ins on PATH. */
function makeMachine(state: State = {}): Machine {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "factory-quiet-"));
	const repo = path.join(root, "project");
	const bin = path.join(root, "bin");
	fs.mkdirSync(path.join(repo, ".beads"), { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	const asks = path.join(root, "asks.json");
	const attention = path.join(root, "attention.json");
	const runs = path.join(root, "runs.json");
	const bdLog = path.join(root, "bd.log");
	const archonLog = path.join(root, "archon.log");
	const bdStatus = path.join(root, "bd.status");
	const archonStatus = path.join(root, "archon.status");
	const runsStatus = path.join(root, "runs.status");
	fs.writeFileSync(asks, `${JSON.stringify(state.asks ?? [])}\n`);
	fs.writeFileSync(
		attention,
		state.attentionAnswer ??
			`${JSON.stringify({ ok: true, action: "attention", scope: { kind: "project" }, items: state.attention ?? [] })}\n`,
	);
	fs.writeFileSync(runs, `${JSON.stringify({ runs: state.runs ?? [] })}\n`);

	if (state.bdStatus) {fs.writeFileSync(bdStatus, `${state.bdStatus}\n`);}

	if (state.archonStatus) {fs.writeFileSync(archonStatus, `${state.archonStatus}\n`);}

	if (state.runsStatus) {fs.writeFileSync(runsStatus, `${state.runsStatus}\n`);}

	// The stand-in answers the Ask read from its fixture and every other bd verb with an
	// empty list; a test can make it fail instead, the way a Beads database bd cannot read does.
	fs.writeFileSync(
		path.join(bin, "bd"),
		`#!/bin/sh
printf '%s\\n' "$*" >> "$QUIET_BD_LOG"
[ -s "$QUIET_BD_STATUS" ] && exit "$(cat "$QUIET_BD_STATUS")"
case "$*" in
	*"--label waiting-on-human"*) cat "$QUIET_ASKS" ;;
	*) printf '[]\\n' ;;
esac
`,
		{ mode: 0o755 },
	);

	if (!state.withoutArchon) {
		// The stand-in answers the two Archon reads by their subcommand, in the folder it
		// ran in, and exits with the status the test asked for.
		fs.writeFileSync(
			path.join(bin, "archon"),
			`#!/bin/sh
printf '%s\\t%s\\n' "$(pwd -P)" "$*" >> "$QUIET_ARCHON_LOG"
[ -s "$QUIET_ARCHON_STATUS" ] && exit "$(cat "$QUIET_ARCHON_STATUS")"
case "$1 $2" in
	"workflow attention") cat "$QUIET_ATTENTION" ;;
	"workflow runs")
		[ -s "$QUIET_RUNS_STATUS" ] && exit "$(cat "$QUIET_RUNS_STATUS")"
		cat "$QUIET_RUNS" ;;
esac
`,
			{ mode: 0o755 },
		);
	}

	// Only the stand-ins, the system's own python3 for bin/factory, and nothing else: no
	// Mac `bd`, `archon` or `factory` can answer a read the test left out. No inherited
	// HERDR_ variable reaches bin/factory either: a Run inherits its Project Manager's
	// pane id, and factory new calls herdr itself (fac-v8yg).
	const env: NodeJS.ProcessEnv = {
		...process.env,
		PATH: [bin, "/usr/bin", "/bin"].join(":"),
		QUIET_BD_LOG: bdLog,
		QUIET_BD_STATUS: bdStatus,
		QUIET_ASKS: asks,
		QUIET_ARCHON_LOG: archonLog,
		QUIET_ARCHON_STATUS: archonStatus,
		QUIET_ATTENTION: attention,
		QUIET_RUNS: runs,
		QUIET_RUNS_STATUS: runsStatus,
	};

	for (const key of Object.keys(env)) {
		if (key.startsWith("HERDR_")) {delete env[key];}
	}

	const run = () => spawnSync(factoryCommand, ["quiet", "--project", repo], { encoding: "utf8", env });

	return {
		repo,
		run,
		bdCalls: () => lines(bdLog),
		archonFolders: () => lines(archonLog).map((line) => line.split("\t")[0]),
	};
}

void test("a running Run with nothing waiting is quiet", () => {
	const machine = makeMachine({ runs: RUNNING_RUN });

	const result = machine.run();

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout, "", "quiet says nothing");
});

void test("an open Ask is not quiet", () => {
	const machine = makeMachine({ asks: [{ id: "fac-1" }], runs: RUNNING_RUN });

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /an Ask waits on the Human in project/);
});

void test("a Run paused at an attention wait is not quiet", () => {
	// A wait `factory asks` does not list on a Bead: a Human gate, or a wait for a plain
	// answer. Archon's queue holds both, and either one waits on the Human.
	const machine = makeMachine({
		attention: [{ runId: "run-a", kind: "attention", form: "response", message: "Which screen?" }],
		runs: RUNNING_RUN,
	});

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /a Run of project waits in Archon's attention queue/);
});

void test("a project with no running Run is not quiet", () => {
	const machine = makeMachine();

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /no Run of project is running/);
});

void test("without archon the answer is not quiet", () => {
	const machine = makeMachine({ runs: RUNNING_RUN, withoutArchon: true });

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /could not read project's attention queue/);
});

void test("an archon read that fails is not quiet", () => {
	const machine = makeMachine({ runs: RUNNING_RUN, archonStatus: 1 });

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /could not read project's attention queue/);
});

void test("a bd read that fails is not quiet", () => {
	// The project's Asks cannot be read, so nothing may be held on a guess. The running Run
	// beside it is there to show the read alone decides the answer.
	const machine = makeMachine({ runs: RUNNING_RUN, bdStatus: 1 });

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /could not read project's open Asks/);
});

void test("each read asks about the project the caller names", () => {
	// A surface runs quiet from anywhere, and Archon answers for the folder its command
	// runs in, so both Archon reads and the bd read must name the project, not the caller.
	const machine = makeMachine({ runs: RUNNING_RUN });

	assert.equal(machine.run().status, 0, "the quiet answer lets the reads finish first");
	const project = fs.realpathSync(machine.repo);
	assert.deepEqual(machine.archonFolders(), [project, project]);
	const [askRead] = machine.bdCalls();
	assert.ok(askRead?.includes(project), `the Ask read names the project: ${askRead}`);
});

void test("a failed read of the running Runs is not quiet", () => {
	const machine = makeMachine({ runs: RUNNING_RUN, runsStatus: 1 });

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /could not read project's running Runs/);
});

void test("an attention answer that is not its list is not quiet", () => {
	// An answer the check cannot read is no answer: it may not be mistaken for "nothing
	// waits", so the pane plays rather than being held on a shape the check did not expect.
	const machine = makeMachine({ attentionAnswer: "[]\n", runs: RUNNING_RUN });

	const result = machine.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /could not read project's attention queue/);
});
