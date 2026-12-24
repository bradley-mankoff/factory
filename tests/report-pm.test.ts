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
import path from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const reportPm = path.join(repoRoot, "bin", "report-pm");
const startLauncher = path.join(repoRoot, "project-manager", "start");

/** A pane as herdr lists it: a Project Manager's pane carries the pi agent, a stopped one carries none. */
type Pane = { label: string; agent?: string; pane_id: string };

type Options = {
	panes?: Array<Pane>;
	createExit?: number;
	waitExit?: number;
	statusLag?: number;
	/** The PRIORITY_FLOOR line of the scratch Profile, when the test gives a floor. */
	floor?: string;
	/** Lines of the scratch Profile, such as GM_PM_REQUEST=no. */
	profile?: Array<string>;
	/** Give the project a real Beads database, holding no root Bead unless rootPriority names one. */
	beads?: boolean;
	/** Extra environment for one report-pm call, as a Run's own environment is one. */
	env?: NodeJS.ProcessEnv;
	/** The priority of the project's root Bead, when the test gives the project one. */
	rootPriority?: number;
	/** Run a scratch copy of this repo's bin folder, so a bytecode cache beside the copy shows without dirtying this repo's bin folder. */
	scratchBin?: boolean;
};

/** The non-blank lines of a harness file, or none when the file is not there. */
const linesOf = (file: string): Array<string> =>
	fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];

function makeHarness(options: Options = {}) {
	const root = scratchDir("factory-report-pm-");
	const home = path.join(root, "home");
	const bin = path.join(root, "bin");
	let project = path.join(root, "Projects", "radio-silence");
	const herdrLog = path.join(root, "herdr.log");
	const noticeFile = path.join(home, ".local", "share", "factory", "notices", "pm-radio-silence.md");
	const accumulatedFile = path.join(home, ".local", "share", "factory", "notices", "gm.accumulated");
	const keptFile = path.join(home, ".local", "share", "factory", "notices", "gm.kept");
	const heldFile = path.join(home, ".local", "share", "factory", "notices", "pm-radio-silence.held");
	const statusFile = path.join(home, ".local", "share", "factory", "notices", "pm-radio-silence.status");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	fs.mkdirSync(project, { recursive: true });
	const scratchBin = options.scratchBin ? path.join(root, "bin-copy") : null;

	if (scratchBin) {
		fs.mkdirSync(scratchBin, { recursive: true });

		for (const name of ["report-pm", "factory", "pm-pane", "pm-find-manager", "tell-pm", "epic-owner-pane"]) {
			const from = path.join(repoRoot, "bin", name);
			const to = path.join(scratchBin, name);
			fs.copyFileSync(from, to);
			fs.chmodSync(to, 0o755);
		}
	}

	const command = scratchBin ? path.join(scratchBin, "report-pm") : reportPm;
	execFileSync("git", ["init", "-q", project]);
	// git prints the repo top without the /tmp -> /private/tmp symlink, so the harness
	// uses the resolved path throughout, the way start's `cd "$top"` does.
	project = fs.realpathSync(project);

	if (options.beads || options.rootPriority !== undefined) {
		execFileSync("git", ["-C", project, "config", "user.name", "Factory Test"]);
		execFileSync("git", ["-C", project, "config", "user.email", "factory-test@example.com"]);
		execFileSync("bd", ["init", "--role", "maintainer", "--quiet"], { cwd: project });

		if (options.rootPriority !== undefined) {
			const created = spawnSync(
				"bd",
				["create", "--silent", "--type=epic", "--title=radio-silence", "--labels=project-root", `-p=${options.rootPriority}`],
				{ cwd: project, encoding: "utf8" },
			);

			assert.equal(created.status, 0, `bd create: ${created.stderr || created.stdout}`);
		}
	}

	const profileLines = [...(options.profile ?? [])];

	if (options.floor !== undefined) {
		profileLines.push(`PRIORITY_FLOOR=${options.floor}`);
	}

	if (profileLines.length > 0) {
		const profileDir = path.join(home, ".config", "factory");
		fs.mkdirSync(profileDir, { recursive: true });
		fs.writeFileSync(path.join(profileDir, "profile"), `${profileLines.join("\n")}\n`);
	}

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

	/** What the command reported: its exit code, what it printed and its error output. */
	type RunResult = { status: number | null; stdout: string; stderr: string };

	function run(line: string, folder = project, sender?: string): RunResult {
		// No inherited HERDR_ variables reach the command: a Run started from a Project
		// Manager's pane inherits that pane's id, and report-pm calls herdr itself (fac-v8yg).
		// The test's own HERDR_ control variables for the stub are added back below.
		const base: NodeJS.ProcessEnv = { ...process.env };

		for (const key of Object.keys(base)) {
			if (key.startsWith("HERDR_")) {delete base[key];}
		}

		// A runner that sets PYTHONDONTWRITEBYTECODE would hide a bytecode cache this command writes itself.
		delete base.PYTHONDONTWRITEBYTECODE;
		// The sending Manager is named per run, so a runner pane's own name never leaks in.
		delete base.FACTORY_PM_AGENT;
		// A Run environment around the test runner never reaches report-pm unless a test
		// names it through Options.env (fac-as77.90.1).
		delete base.WORKFLOW_ID;
		delete base.ARTIFACTS_DIR;

		if (sender) {base.FACTORY_PM_AGENT = sender;}

		const result = spawnSync(command, [folder, line], {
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
				...(options.env ?? {}),
			},
		});

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	}

	const calls = (): Array<string> => linesOf(herdrLog);
	const notices = (): Array<string> => linesOf(noticeFile);

	/** The reports kept for the pane's next session: one dated line a report, beside the Notice file. */
	const held = (): Array<string> => linesOf(heldFile);

	/** The copies kept for the GM's second file: one dated line a request between Project Managers. */
	const accumulated = (): Array<string> => linesOf(accumulatedFile);

	/** The lines kept for the GM's catch-up: one dated line an event whose setting is off. */
	const kept = (): Array<string> => linesOf(keptFile);

	return { root, project, run, calls, notices, held, accumulated, kept, scratchBin: scratchBin ?? "" };
}

void test("a report to a project whose Project Manager is running is left at once, with no pane opened", () => {
	const h = makeHarness({ panes: [{ label: "pm-radio-silence", agent: "pi", pane_id: "w3:p1" }] });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(h.calls(), ["pane list"], "herdr is only asked which panes run");
	assert.equal(h.notices().length, 1);
	assert.match(h.notices()[0], /Run 50ae54e5 for Bead fac-61f ended merged\.$/);
});

void test("a report left for a running Project Manager also saves one dated copy in the GM's accumulated file, naming who asked whom", () => {
	const h = makeHarness({ panes: [{ label: "pm-radio-silence", agent: "pi", pane_id: "w3:p1" }] });

	const result = h.run("The board export is broken in radio-silence.", h.project, "pm-calc");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.notices().length, 1, "the report itself is left as a Notice for its Manager");
	assert.equal(h.accumulated().length, 1, "one copy waits for the GM in its second file");
	assert.match(h.accumulated()[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} pm-calc asked radio-silence: The board export is broken in radio-silence\.$/);
	assert.deepEqual(h.kept(), [], "nothing waits in the kept-for-catch-up store while the key is absent");
});

void test("a report left while the between-Managers request setting is on still saves its copy in the second file and nothing in the kept store", () => {
	const h = makeHarness({
		panes: [{ label: "pm-radio-silence", agent: "pi", pane_id: "w3:p1" }],
		profile: ["GM_PM_REQUEST=yes"],
	});

	const result = h.run("The board export is broken in radio-silence.", h.project, "pm-calc");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.notices().length, 1, "the report itself is left as a Notice for its Manager");
	assert.match(h.notices()[0], /The board export is broken in radio-silence\.$/);
	assert.equal(h.accumulated().length, 1, "one copy waits for the GM in its second file");
	assert.match(h.accumulated()[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} pm-calc asked radio-silence: The board export is broken in radio-silence\.$/);
	assert.deepEqual(h.kept(), [], "nothing waits in the kept-for-catch-up store while the setting is on");
});

void test("a report left while the between-Managers request setting is off waits in the kept-for-catch-up store, not the second file", () => {
	const h = makeHarness({
		panes: [{ label: "pm-radio-silence", agent: "pi", pane_id: "w3:p1" }],
		profile: ["GM_PM_REQUEST=no"],
	});

	const result = h.run("The board export is broken in radio-silence.", h.project, "pm-calc");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.notices().length, 1, "the report itself is left as a Notice for its Manager");
	assert.match(h.notices()[0], /The board export is broken in radio-silence\.$/);
	assert.deepEqual(h.accumulated(), [], "nothing reaches the GM's second file");
	assert.equal(h.kept().length, 1, "one copy waits for the GM's catch-up");
	assert.match(h.kept()[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} pm-calc asked radio-silence: The board export is broken in radio-silence\.$/);
});

void test("a report the GM itself sends to a Project Manager saves no accumulated copy for the GM", () => {
	// The GM passes the person's words on with report-pm in the very turn the person spoke,
	// so a copy kept for its next turn would only repeat its own errand back to it
	// (fac-as77.31.5).
	const h = makeHarness({ panes: [{ label: "pm-radio-silence", agent: "pi", pane_id: "w3:p1" }] });

	const result = h.run("From the GM, on the person's word: get to work", h.project, "gm");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.notices().length, 1, "the report is still left for its Manager");
	assert.deepEqual(h.accumulated(), [], "nothing waits for the GM");
	assert.deepEqual(h.kept(), [], "nothing waits in the kept-for-catch-up store either");
});

void test("a report the GM itself sends saves no copy while the between-Managers request setting is off", () => {
	const h = makeHarness({
		panes: [{ label: "pm-radio-silence", agent: "pi", pane_id: "w3:p1" }],
		profile: ["GM_PM_REQUEST=no"],
	});

	const result = h.run("From the GM, on the person's word: get to work", h.project, "gm");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.notices().length, 1, "the report is still left for its Manager");
	assert.deepEqual(h.accumulated(), [], "nothing waits for the GM in its second file");
	assert.deepEqual(h.kept(), [], "nothing waits in the kept-for-catch-up store either");
});

void test("a report kept below the priority floor also saves its copy in the GM's accumulated file", () => {
	const h = makeHarness({ floor: "P2", rootPriority: 3 });

	const result = h.run("The board export is broken in radio-silence.", h.project, "pm-calc");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.held().length, 1, "the report is kept for its Manager's next session");
	assert.equal(h.accumulated().length, 1, "and its copy waits for the GM");
	assert.match(h.accumulated()[0], /pm-calc asked radio-silence: The board export is broken in radio-silence\.$/);
	assert.deepEqual(h.kept(), [], "nothing waits in the kept-for-catch-up store while the key is absent");
});

void test("a report kept below the priority floor still waits for its Manager and its GM copy goes to the kept store while the request setting is off", () => {
	const h = makeHarness({ floor: "P2", rootPriority: 3, profile: ["GM_PM_REQUEST=no"] });

	const result = h.run("The board export is broken in radio-silence.", h.project, "pm-calc");

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /waits/);
	assert.match(result.stdout, /next woken/);
	assert.equal(h.held().length, 1, "the report is kept for its Manager's next session exactly as today");
	assert.match(h.held()[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} The board export is broken in radio-silence\.$/);
	assert.equal(h.kept().length, 1, "its copy waits in the kept-for-catch-up store");
	assert.match(h.kept()[0], /pm-calc asked radio-silence: The board export is broken in radio-silence\.$/);
	assert.deepEqual(h.accumulated(), [], "nothing reaches the second file while the setting is off");
});

void test("a report whose Project Manager does not start saves no accumulated copy, because nothing was left", () => {
	const h = makeHarness({ waitExit: 1 });

	const result = h.run("The board export is broken in radio-silence.", h.project, "pm-calc");

	assert.notEqual(result.status, 0);
	assert.deepEqual(h.notices(), [], "no Notice is left");
	assert.deepEqual(h.accumulated(), [], "no copy waits for the GM either");
	assert.deepEqual(h.kept(), [], "nor in the kept-for-catch-up store");
});

void test("a report that was not left saves no copy while the between-Managers request setting is off", () => {
	const h = makeHarness({ waitExit: 1, profile: ["GM_PM_REQUEST=no"] });

	const result = h.run("The board export is broken in radio-silence.", h.project, "pm-calc");

	assert.notEqual(result.status, 0);
	assert.deepEqual(h.notices(), [], "no Notice is left");
	assert.deepEqual(h.held(), [], "nothing is held for the Manager either");
	assert.deepEqual(h.accumulated(), [], "no copy waits for the GM in its second file");
	assert.deepEqual(h.kept(), [], "no copy waits in the kept-for-catch-up store");
});

void test("a report to a project below the priority floor with no running Project Manager opens nothing, is kept, and says it waits until the project is next woken", () => {
	const h = makeHarness({ floor: "P2", rootPriority: 3 });

	const result = h.run("The board export is broken in radio-silence.");

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /waits/, "the command says the report waits");
	assert.match(result.stdout, /next woken/, "the command says the report waits until the project is next woken");
	assert.deepEqual(h.calls(), ["pane list"], "herdr is only asked which panes run: no herdr space is opened and no Manager is started");
	assert.deepEqual(h.notices(), [], "no Notice is in the file a new session would record as acted on");
	assert.equal(h.held().length, 1, "the report is kept for the pane's next session");
	assert.match(h.held()[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} The board export is broken in radio-silence\.$/);
});

void test("a report to a project below the priority floor whose Project Manager is running is delivered at once", () => {
	const h = makeHarness({
		panes: [{ label: "pm-radio-silence", agent: "pi", pane_id: "w3:p1" }],
		floor: "P2",
		rootPriority: 3,
	});

	const result = h.run("The board export is broken in radio-silence.");

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(h.calls(), ["pane list"], "herdr is only asked which panes run");
	assert.equal(h.notices().length, 1, "the running Manager gets the report at once, whatever its priority");
	assert.deepEqual(h.held(), [], "nothing is kept for a later session");
});

void test("a report to a project at or above the priority floor opens its Project Manager as today", () => {
	const h = makeHarness({ floor: "P2", rootPriority: 1 });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.ok(h.calls().some((call) => call.startsWith("workspace create ")), "a new Project Manager opens in its own space");
	assert.equal(h.notices().length, 1, "the Notice is left once the session has taken the pane");
	assert.deepEqual(h.held(), [], "nothing is kept");
});

void test("a report on a Mac with no priority floor opens the Project Manager as today, whatever the project's priority", () => {
	const h = makeHarness({ floor: "", rootPriority: 3 });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.ok(h.calls().some((call) => call.startsWith("workspace create ")), "with no floor every project is woken");
	assert.equal(h.notices().length, 1);
	assert.deepEqual(h.held(), [], "nothing is kept");
});

void test("a project with no root Bead counts as at or above the floor, so its Project Manager opens", () => {
	const h = makeHarness({ floor: "P2", beads: true });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.ok(h.calls().some((call) => call.startsWith("workspace create ")), "the floor never hides a project the roadmap cannot place");
	assert.equal(h.notices().length, 1);
	assert.deepEqual(h.held(), [], "nothing is kept");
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
	assert.match(result.stderr, new RegExp(plain.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)), "the refusal names the folder it would have used");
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

void test("running report-pm leaves no __pycache__ folder beside the bin/factory it loads", () => {
	const h = makeHarness({ scratchBin: true });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.ok(h.scratchBin, "the harness made the scratch copy of the bin folder");
	assert.equal(fs.existsSync(path.join(h.scratchBin, "__pycache__")), false, "loading bin/factory as a module writes no bytecode cache beside the copy");
	assert.equal(h.notices().length, 1, "the report is left as it is when the bin folder is this repo's own");
});

void test("report-pm inside a Run still starts a stopped Project Manager and leaves its report (fac-as77.90.1)", () => {
	// bin/report-pm is left unguarded, because a Run's finish reports to its Project Manager
	// through it: with WORKFLOW_ID set and no named herdr session it starts a stopped Manager
	// and leaves the Notice exactly as before (fac-as77.90.1). It helps itself here, not
	// through bin/factory's guarded start.
	const h = makeHarness({ panes: [], env: { WORKFLOW_ID: "wf-1" } });

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.ok(h.calls().some((call) => call.startsWith("workspace create")), "a stopped Project Manager is started inside a Run, through report-pm itself");
	assert.equal(h.notices().length, 1, "the report is left as a Notice for its Manager");
	assert.match(h.notices()[0], /Run 50ae54e5 for Bead fac-61f ended merged\.$/);
});

void test("a folder that is not there is refused before herdr is asked anything", () => {
	const h = makeHarness();

	const result = h.run("Run 50ae54e5 for Bead fac-61f ended merged.", path.join(h.root, "Projects", "missing"));

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /is not a folder/, "the person is told the project's folder is missing");
	assert.deepEqual(h.calls(), [], "herdr is not asked about a project that does not exist");
	assert.deepEqual(h.notices(), []);
});
