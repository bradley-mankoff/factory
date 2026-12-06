/**
 * report-pm hands a report to another project's Project Manager (GLOSSARY.md, `Notice`;
 * fac-61f). The seam is the command: run it with a project folder and a line, a temporary
 * home, the repo's own bin/pm-pane and bin/tell-pm, and a stand-in herdr on PATH. The stand-in
 * writes down each call and answers from the test's settings, so the tests read the calls it
 * made and the Notice file the command left, never the command's internals. A Notice that
 * reaches a Project Manager's file before its session starts is pre-marked acted on, so the order
 * these tests hold is what keeps a report from being lost.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "..");
const reportPm = path.join(repoRoot, "bin", "report-pm");
const startLauncher = path.join(repoRoot, "project-manager", "start");

/** A pane as herdr lists it: a Project Manager's pane carries the pi agent, a stopped one carries none. */
type Pane = { label: string; agent?: string; pane_id: string };

type Options = { panes?: Array<Pane>; createExit?: number; waitExit?: number; statusLag?: number };

function makeHarness(options: Options = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "factory-report-pm-"));
	const home = path.join(root, "home");
	const bin = path.join(root, "bin");
	let project = path.join(root, "Projects", "radio-silence");
	const herdrLog = path.join(root, "herdr.log");
	const noticeFile = path.join(home, ".local", "share", "factory", "notices", "pm-radio-silence.md");
	const statusFile = path.join(home, ".local", "share", "factory", "notices", "pm-radio-silence.status");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	fs.mkdirSync(project, { recursive: true });
	execFileSync("git", ["init", "-q", project]);
	// git prints the repo top without the /tmp -> /private/tmp symlink, so the harness
	// uses the resolved path throughout, the way start's `cd "$top"` does.
	project = fs.realpathSync(project);
	const herdr = path.join(bin, "herdr");
	fs.writeFileSync(
		herdr,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
	"pane list")
		printf '{"result":{"panes":%s}}\\n' "$HERDR_PANES"
		;;
	"workspace create")
		[ "$HERDR_CREATE_EXIT" = 0 ] || { echo "no room for a workspace" >&2; exit 1; }
		printf '{"result":{"root_pane":{"pane_id":"w9-1"}}}\\n'
		;;
	"pane wait-output")
		printf 'notice lines when ready: %s\\n' "$(cat "$NOTICE_FILE" 2>/dev/null | wc -l | tr -d ' ')" >> "$HERDR_LOG"
		# The Project Manager's session_start records the Notices already in the file, then refreshes
		# the status file beside it, touching it even when the file already exists and there is
		# nothing to record, the way project-manager/notices.ts does. pi draws the footer, showing
		# pm, before it runs session_start, so the fresh write comes HERDR_STATUS_LAG seconds after
		# pm shows. touch creates the file when it is missing and refreshes it when it is not,
		# never truncating the records beside it.
		if [ "$HERDR_WAIT_EXIT" = 0 ]; then
			( sleep "$HERDR_STATUS_LAG"
			  printf 'notice lines when the session took the pane: %s\\n' "$(cat "$NOTICE_FILE" 2>/dev/null | wc -l | tr -d ' ')" >> "$HERDR_LOG"
			  mkdir -p "$(dirname "$STATUS_FILE")"
			  touch "$STATUS_FILE" ) >/dev/null 2>&1 &
		fi
		exit "$HERDR_WAIT_EXIT"
		;;
esac
exit 0
`,
	);
	fs.chmodSync(herdr, 0o755);

	/** What the command reported: its exit code and its error output. */
	type RunResult = { status: number | null; stderr: string };

	function run(line: string, folder = project): RunResult {
		// No inherited HERDR_ variables reach the command: a Run started from a Project
		// Manager's pane inherits that pane's id, and report-pm calls herdr itself (fac-v8yg).
		// The test's own HERDR_ control variables for the stub are added back below.
		const base: NodeJS.ProcessEnv = { ...process.env };

		for (const key of Object.keys(base)) {
			if (key.startsWith("HERDR_")) {delete base[key];}
		}

		const result = spawnSync(reportPm, [folder, line], {
			cwd: home,
			encoding: "utf8",
			env: {
				...base,
				HOME: home,
				PATH: `${bin}:${process.env.PATH ?? ""}`,
				HERDR_LOG: herdrLog,
				HERDR_PANES: JSON.stringify(options.panes ?? []),
				HERDR_CREATE_EXIT: String(options.createExit ?? 0),
				HERDR_WAIT_EXIT: String(options.waitExit ?? 0),
				HERDR_STATUS_LAG: String(options.statusLag ?? 0),
				NOTICE_FILE: noticeFile,
				STATUS_FILE: statusFile,
			},
		});

		return { status: result.status, stderr: result.stderr };
	}

	const calls = (): Array<string> => (fs.existsSync(herdrLog) ? fs.readFileSync(herdrLog, "utf8").split("\n").filter(Boolean) : []);
	const notices = (): Array<string> => (fs.existsSync(noticeFile) ? fs.readFileSync(noticeFile, "utf8").split("\n").filter(Boolean) : []);

	return { root, project, run, calls, notices };
}

void test("a report to a project whose Project Manager is running is left at once, with no pane opened", () => {
	const h = makeHarness({ panes: [{ label: "pm-radio-silence", agent: "pi", pane_id: "w3:p1" }] });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(h.calls(), ["pane list"], "herdr is only asked which panes run");
	assert.equal(h.notices().length, 1);
	assert.match(h.notices()[0], /Run 50ae54e5 for Bead fac-61f ended merged\.$/);
});

void test("a report to a project with no running Project Manager looks first, then opens one in a new herdr space that takes no focus", () => {
	const h = makeHarness();

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	const calls = h.calls();
	const paneList = calls.indexOf("pane list");
	const create = calls.indexOf(`workspace create --cwd ${h.project} --label radio-silence --no-focus`);
	const start = calls.indexOf(`pane run w9-1 ${startLauncher}`);
	const wait = calls.indexOf("pane wait-output w9-1 --match (chain) pm --timeout 60000");
	assert.equal(paneList, 0, "the command looks for a running Project Manager before it opens one");
	assert.ok(create > paneList, "herdr opens a workspace in the project's folder, without taking focus");
	assert.ok(start > create, "the Project Manager starts in that workspace's pane");
	assert.ok(wait > start, "the command waits for the Project Manager's pi to show its model");
});

void test("the report is left only once the Project Manager's session has taken the pane's Notices, so none is recorded as acted on", () => {
	const h = makeHarness({ statusLag: 1 });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.ok(h.calls().includes("notice lines when the session took the pane: 0"), "the session records the file before any Notice is in it");
	assert.equal(h.notices().length, 1, "the Notice is left after that");
});

void test("the report is left only after the Project Manager's pi is ready", () => {
	const h = makeHarness();

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.ok(h.calls().includes("notice lines when ready: 0"), "no Notice is in the file while the Project Manager starts");
	assert.equal(h.notices().length, 1, "the Notice is left once the Project Manager is ready");
});

void test("a pane that has stopped, with no agent in it, does not count as a running Project Manager", () => {
	const h = makeHarness({ panes: [{ label: "pm-radio-silence", pane_id: "w3:p2" }] });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.ok(h.calls().some((call) => call.startsWith("workspace create ")), "a new Project Manager opens in its own space");
});

void test("a Project Manager that does not become ready leaves no Notice and says so", () => {
	const h = makeHarness({ waitExit: 1 });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /pm-radio-silence/, "the person is told which Project Manager did not start");
	assert.match(result.stderr, /not left/, "the person is told the report was not left");
	assert.deepEqual(h.notices(), [], "no Notice is written for a Project Manager that never started");
});

void test("a herdr that cannot open a workspace leaves no Notice and names the command that starts the Project Manager by hand", () => {
	const h = makeHarness({ createExit: 1 });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.notEqual(result.status, 0);
	assert.ok(result.stderr.includes(startLauncher), "the person is given the launcher to run by hand");
	assert.deepEqual(h.notices(), [], "no Notice is written for a Project Manager that never started");
	assert.equal(h.calls().some((call) => call.startsWith("pane run")), false, "nothing is typed into a pane that was never opened");
});

void test("a subfolder of a project names the pane start would name for that repo", () => {
	const h = makeHarness();
	const sub = path.join(h.project, "skills");
	fs.mkdirSync(sub, { recursive: true });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.", sub);

	assert.equal(result.status, 0, result.stderr);
	assert.ok(
		h.calls().includes(`workspace create --cwd ${h.project} --label radio-silence --no-focus`),
		"the workspace opens in the repo top folder, not the given subfolder",
	);
	assert.equal(h.notices().length, 1, "the Notice is left in the repo pane's file");
});

void test("a folder that is no project is refused before herdr is asked anything", () => {
	const h = makeHarness();
	const plain = path.join(h.root, "Projects", "plain");
	fs.mkdirSync(plain, { recursive: true });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.", plain);

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /is not a project/, "the person is told the folder is no project");
	assert.match(result.stderr, new RegExp(plain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the refusal names the folder it would have used");
	assert.deepEqual(h.calls(), [], "herdr is not asked about a folder that is no project");
	assert.deepEqual(h.notices(), [], "no Notice is written for a folder that is no project");
});

void test("a status file left by an earlier session does not count: the report waits for the new session", () => {
	const h = makeHarness({ statusLag: 1 });
	const statusFile = path.join(h.root, "home", ".local", "share", "factory", "notices", "pm-radio-silence.status");
	fs.mkdirSync(path.dirname(statusFile), { recursive: true });
	fs.writeFileSync(statusFile, "");
	const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
	fs.utimesSync(statusFile, old, old);

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.ok(
		h.calls().includes("notice lines when the session took the pane: 0"),
		"the new session records the file before any Notice is in it, not the earlier session's file",
	);
	assert.equal(h.notices().length, 1, "the Notice is left after the new session takes the pane");
});

void test("a folder that is not there is refused before herdr is asked anything", () => {
	const h = makeHarness();

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.", path.join(h.root, "Projects", "missing"));

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /is not a folder/, "the person is told the project's folder is missing");
	assert.deepEqual(h.calls(), [], "herdr is not asked about a project that does not exist");
	assert.deepEqual(h.notices(), []);
});
