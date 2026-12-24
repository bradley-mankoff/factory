/**
 * tell-pm is how a Run's last node leaves its Notice for its Project Manager
 * (GLOSSARY.md, `Notice`; fac-qpv.2.1). The seam is the command itself: run it with the
 * address and the line it is given, a temporary home and stand-in herdr and bd on PATH,
 * then read the Notice file it wrote and the log of herdr calls. A
 * Notice file belongs to one Project Manager, at ~/.local/share/factory/notices/<pane>.md.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const tellPm = path.join(repoRoot, "bin", "tell-pm");
const epicOwnerPane = path.join(repoRoot, "bin", "epic-owner-pane");

type Result = { status: number | null; stderr: string };

/** What bin/epic-owner-pane printed for a Bead, its key=value lines read back by key. */
type EpicOwnerPaneAnswer = { status: number | null; fields: Record<string, string> };

type Pane = { label: string; agent?: string; pane_id: string; workspace_id?: string; tab_id?: string; cwd?: string };

/** The Bead fixture holding Epic pi-links-age.1 alone. */
const epicBead = { "pi-links-age.1": { id: "pi-links-age.1", issue_type: "epic" } };

/** The two panes a project with one Epic has running: its Project Manager's and that Epic's Epic Manager's. */
const projectManagerAndEpicManager: Array<Pane> = [
	{ label: "pm-pi-links", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
	{ label: "em-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2" },
];

function makeHarness() {
	const root = scratchDir("factory-tell-pm-");
	const home = path.join(root, "home");
	const bin = path.join(root, "bin");
	const herdrLog = path.join(root, "herdr.log");
	const bdFixture = path.join(root, "bd.json");
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	const herdr = path.join(bin, "herdr");
	fs.writeFileSync(
		herdr,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
if [ "$1 $2" = "pane list" ]; then printf '{"result":{"panes":%s}}\\n' "$HERDR_PANES"; fi
exit 0
`,
	);
	fs.chmodSync(herdr, 0o755);
	const bd = path.join(bin, "bd");
	fs.writeFileSync(
		bd,
		`#!/bin/sh
[ "$1" = "show" ] || exit 1
python3 -c 'import json,sys; data=json.load(open(sys.argv[1])); bead=data.get(sys.argv[2]) or sys.exit(1); print(json.dumps([bead]))' "$BD_FIXTURE" "$2"
`,
	);
	fs.chmodSync(bd, 0o755);
	let panes: Array<Pane> = [];

	const setPanes = (next: Array<Pane>): void => {
		panes = next;
	};

	const beads = (fixture: Record<string, { id: string; issue_type: string; parent?: string }>): void => {
		fs.writeFileSync(bdFixture, JSON.stringify(fixture));
	};

	/** Records that a Manager has taken this pane, the way its Notices session leaves a .status file. */
	const managerUsed = (pane: string): void => {
		fs.mkdirSync(path.join(home, ".local", "share", "factory", "notices"), { recursive: true });
		fs.writeFileSync(path.join(home, ".local", "share", "factory", "notices", `${pane}.status`), "");
	};

	/** A git project folder with this name, so bin/pm-pane names its panes for it. */
	const project = (name: string): string => {
		const folder = path.join(root, name);
		fs.mkdirSync(folder, { recursive: true });
		execFileSync("git", ["init", "-q", folder]);

		return fs.realpathSync(folder);
	};

	function env(extraEnv: Record<string, string> = {}): NodeJS.ProcessEnv {
		const environment: NodeJS.ProcessEnv = {
			...process.env,
			HOME: home,
			PATH: `${bin}:${process.env.PATH}`,
			HERDR_LOG: herdrLog,
			HERDR_PANES: JSON.stringify(panes),
			BD_FIXTURE: bdFixture,
			...extraEnv,
		};

		// The caller's own pane is part of what a test sets up, never the machine's:
		// without this, a suite run inside a Manager pane would silently route every
		// Epic-id tell-pm in these tests from that pane instead of the one named here.
		if (!("FACTORY_PM_AGENT" in extraEnv)) {delete environment.FACTORY_PM_AGENT;}

		return environment;
	}

	function runTellPm(address: string, message: string, extraEnv: Record<string, string> = {}, cwd = home, flags: Array<string> = []): Result {
		const result = spawnSync(tellPm, [...flags, address, message], { cwd, encoding: "utf8", env: env(extraEnv) });

		return { status: result.status, stderr: result.stderr };
	}

	/** bin/epic-owner-pane for a Bead, its key=value lines read back into a record by key. */
	function runEpicOwnerPane(bead: string, cwd: string): EpicOwnerPaneAnswer {
		const result = spawnSync(epicOwnerPane, [bead], { cwd, encoding: "utf8", env: env() });
		const fields: Record<string, string> = {};

		for (const line of result.stdout.split("\n").filter(Boolean)) {
			fields[line.slice(0, line.indexOf("="))] = line.slice(line.indexOf("=") + 1);
		}

		return { status: result.status, fields };
	}

	/** The command a Workflow's last node runs: the pane is the message's first field. */
	function runWorkflowNotice(runMessage: string, notice: string): Result {
		const result = spawnSync("/bin/sh", ["-c", '"$0" "${ARGUMENTS%% · *}" "$1"', tellPm, notice], {
			cwd: home,
			encoding: "utf8",
			env: env({ ARGUMENTS: runMessage }),
		});

		return { status: result.status, stderr: result.stderr };
	}

	const noticeFile = (pane: string) => path.join(home, ".local", "share", "factory", "notices", `${pane}.md`);

	const accumulatedFile = (pane: string) => path.join(home, ".local", "share", "factory", "notices", `${pane}.accumulated`);
	const keptFile = (pane: string) => path.join(home, ".local", "share", "factory", "notices", `${pane}.kept`);

	const noticeLines = (pane: string): Array<string> =>
		fs.readFileSync(noticeFile(pane), "utf8").split("\n").filter(Boolean);

	const herdrCalls = () => (fs.existsSync(herdrLog) ? fs.readFileSync(herdrLog, "utf8") : "");

	return { root, home, runTellPm, runEpicOwnerPane, runWorkflowNotice, noticeFile, accumulatedFile, keptFile, noticeLines, herdrCalls, setPanes, beads, managerUsed, project };
}

void test("tell-pm appends one dated line to the pane's Notice file and types nothing into any pane", () => {
	const harness = makeHarness();
	harness.managerUsed("pm-factory");

	const first = harness.runTellPm("pm-factory", "Run 50ae54e5 (factory-build) for Bead fac-qpv.2.1 ended failed.");
	const second = harness.runTellPm("pm-factory", "Run 61bf65f6 (factory-build) for Bead fac-qpv.2.2 ended merged.");

	assert.equal(first.status, 0, first.stderr);
	assert.equal(second.status, 0, second.stderr);
	const lines = harness.noticeLines("pm-factory");
	assert.equal(lines.length, 2, "each call adds one line");
	assert.match(lines[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Run 50ae54e5 \(factory-build\) for Bead fac-qpv\.2\.1 ended failed\.$/);
	assert.match(lines[1], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Run 61bf65f6 \(factory-build\) for Bead fac-qpv\.2\.2 ended merged\.$/);
	assert.equal(harness.herdrCalls(), "", "tell-pm must not type into any pane");
});

void test("tell-pm refuses --held without --known and keeps nothing", () => {
	// --held is bin/report-pm's alone, and it goes with --known there: a Manager passing
	// --held by hand would keep a report in a file no session reads as a Notice until the
	// pane next starts, so the flag is refused unless --known says a Factory helper derived
	// the pane (fac-as77.22.2). The pane is one a Manager has used, so only the missing
	// --known can be the refusal's cause.
	const harness = makeHarness();
	harness.managerUsed("pm-factory");

	const result = harness.runTellPm("pm-factory", "Run 50ae54e5 for Bead fac-as77.22.2 ended merged.", {}, harness.home, ["--held"]);

	assert.notEqual(result.status, 0, "--held without --known is refused");
	assert.match(result.stderr, /--held/, "the refusal names the flag");
	assert.match(result.stderr, /--known/, "the refusal names the flag it must go with");
	const heldFile = path.join(harness.home, ".local", "share", "factory", "notices", "pm-factory.held");
	assert.equal(fs.existsSync(heldFile), false, "no report is kept");
	assert.equal(fs.existsSync(harness.noticeFile("pm-factory")), false, "no Notice is left either");
});

void test("tell-pm --known --accumulated leaves one dated line in the GM's second file and no Notice", () => {
	// Work reaching main and requests between Project Managers wait for the GM in a second
	// file beside its Notice file (gm.accumulated): the Factory's own helpers pass --known
	// and --accumulated there, so the line is kept for the person's next message to the GM
	// rather than delivered as a Notice (fac-as77.31.5).
	const harness = makeHarness();

	const result = harness.runTellPm("gm", "Work reached main in calc: fac-9 landed on main (squashed onto main and pushed it).", {}, harness.home, ["--known", "--accumulated"]);

	assert.equal(result.status, 0, result.stderr);
	const accumulated = harness.accumulatedFile("gm");
	const lines = fs.readFileSync(accumulated, "utf8").split("\n").filter(Boolean);
	assert.equal(lines.length, 1, "one accumulated line is kept");
	assert.match(lines[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Work reached main in calc: fac-9 landed on main \(squashed onto main and pushed it\)\.$/);
	assert.equal(fs.existsSync(harness.noticeFile("gm")), false, "no Notice is left in the GM's Notice file");
});

void test("tell-pm refuses --accumulated without --known and keeps nothing", () => {
	const harness = makeHarness();
	harness.managerUsed("gm");

	const result = harness.runTellPm("gm", "Work reached main in calc: fac-9 landed on main.", {}, harness.home, ["--accumulated"]);

	assert.notEqual(result.status, 0, "--accumulated without --known is refused");
	assert.match(result.stderr, /--accumulated/, "the refusal names the flag");
	assert.match(result.stderr, /--known/, "the refusal names the flag it must go with");
	const accumulated = harness.accumulatedFile("gm");
	assert.equal(fs.existsSync(accumulated), false, "no event is kept");
	assert.equal(fs.existsSync(harness.noticeFile("gm")), false, "no Notice is left either");
});

void test("tell-pm refuses --held and --accumulated together and keeps nothing", () => {
	const harness = makeHarness();

	const result = harness.runTellPm("gm", "Work reached main in calc: fac-9 landed on main.", {}, harness.home, ["--known", "--held", "--accumulated"]);

	assert.notEqual(result.status, 0, "a line cannot be kept both ways");
	assert.match(result.stderr, /--held/, "the refusal names the flags");
	assert.match(result.stderr, /--accumulated/, "the refusal names the flags");
	const accumulated = harness.accumulatedFile("gm");
	assert.equal(fs.existsSync(accumulated), false, "no event is kept");
	const held = path.join(harness.home, ".local", "share", "factory", "notices", "gm.held");
	assert.equal(fs.existsSync(held), false, "no held report is kept either");
});

void test("tell-pm keeps one dated line in the kept store beside the GM's Notice file with --known and --kept", () => {
	// While a governed kind's setting is off, its one-line news waits in a store beside
	// the GM's Notice file that no Notice reader delivers and no ordinary message hands
	// over (gm.kept): the Factory's own helpers pass --known and --kept there, the same
	// dating and flattening as a Notice (fac-as77.125.1).
	const harness = makeHarness();

	const result = harness.runTellPm("gm", "New question waiting on the person in calc (fac-9, decision): Should the total round up?", {}, harness.home, ["--known", "--kept"]);

	assert.equal(result.status, 0, result.stderr);
	const lines = fs.readFileSync(harness.keptFile("gm"), "utf8").split("\n").filter(Boolean);
	assert.equal(lines.length, 1, "one kept line is kept");
	assert.match(lines[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} New question waiting on the person in calc \(fac-9, decision\): Should the total round up\?$/);
	assert.equal(fs.existsSync(harness.noticeFile("gm")), false, "no Notice is left in the GM's Notice file");
	assert.equal(fs.existsSync(harness.accumulatedFile("gm")), false, "nothing is left in the handed file either");
});

void test("tell-pm refuses --kept without --known and keeps nothing", () => {
	const harness = makeHarness();
	harness.managerUsed("gm");

	const result = harness.runTellPm("gm", "New question waiting on the person in calc (fac-9, decision): Should the total round up?", {}, harness.home, ["--kept"]);

	assert.notEqual(result.status, 0, "--kept without --known is refused");
	assert.match(result.stderr, /--kept/, "the refusal names the flag");
	assert.match(result.stderr, /--known/, "the refusal names the flag it must go with");
	assert.equal(fs.existsSync(harness.keptFile("gm")), false, "no line is kept");
	assert.equal(fs.existsSync(harness.noticeFile("gm")), false, "no Notice is left either");
});

void test("tell-pm refuses --kept and --accumulated together and keeps nothing", () => {
	const harness = makeHarness();

	const result = harness.runTellPm("gm", "New question waiting on the person in calc (fac-9, decision): Should the total round up?", {}, harness.home, ["--known", "--kept", "--accumulated"]);

	assert.notEqual(result.status, 0, "a line cannot be kept both ways");
	assert.match(result.stderr, /--kept/, "the refusal names the flags");
	assert.match(result.stderr, /--accumulated/, "the refusal names the flags");
	assert.equal(fs.existsSync(harness.keptFile("gm")), false, "no line is kept for the catch-up");
	assert.equal(fs.existsSync(harness.accumulatedFile("gm")), false, "no event is accumulated either");
});

void test("tell-pm refuses --kept and --held together and keeps nothing", () => {
	const harness = makeHarness();

	const result = harness.runTellPm("gm", "New question waiting on the person in calc (fac-9, decision): Should the total round up?", {}, harness.home, ["--known", "--kept", "--held"]);

	assert.notEqual(result.status, 0, "a line cannot be kept both ways");
	assert.match(result.stderr, /--kept/, "the refusal names the flags");
	assert.match(result.stderr, /--held/, "the refusal names the flags");
	assert.equal(fs.existsSync(harness.keptFile("gm")), false, "no line is kept for the catch-up");
	assert.equal(fs.existsSync(path.join(harness.home, ".local", "share", "factory", "notices", "gm.held")), false, "no held report is kept either");
});

void test("tell-pm names the Notice file after the pane it is given, not the folder it runs in", () => {
	// The pane is the whole address of a Notice: the Run's message starts with it, and the
	// last node passes it on. Nothing else names the file (fac-qpv.9).
	const harness = makeHarness();
	harness.managerUsed("pm-build-1");
	const project = path.join(harness.root, "My.Project_Name");
	fs.mkdirSync(project, { recursive: true });

	const result = harness.runTellPm("pm-build-1", "Run 50ae54e5 for Bead fac-qpv.2.1 ended failed.", { FACTORY_PM_AGENT: "pm-elsewhere" }, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("pm-build-1"), "utf8"), /Run 50ae54e5/);
	assert.equal(fs.existsSync(harness.noticeFile("pm-elsewhere")), false, "the environment does not name the file");
	assert.equal(fs.existsSync(harness.noticeFile("pm-my-project_name")), false, "the folder does not name the file");
});

void test("a Workflow's last node gives tell-pm the pane from the first field of '<pane> · <bead id>'", () => {
	// Every Workflow starts a Run with "<pane> · <bead id>" as its message and its last node
	// passes "${ARGUMENTS%% · *}" to tell-pm (fac-qpv.9).
	const harness = makeHarness();
	harness.managerUsed("pm-factory");

	const result = harness.runWorkflowNotice("pm-factory · fac-qpv.9", "Run 50ae54e5 (factory-build) for Bead fac-qpv.9 ended merged.");

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("pm-factory"), "utf8"), /Run 50ae54e5/);
});

void test("a message that carries a line break still makes one Notice line", () => {
	const harness = makeHarness();
	harness.managerUsed("pm-factory");

	const result = harness.runTellPm("pm-factory", "Run 50ae54e5 ended failed.\nThe merge node failed.");

	assert.equal(result.status, 0, result.stderr);
	const lines = harness.noticeLines("pm-factory");
	assert.equal(lines.length, 1, "the extension delivers one line as one Notice");
	assert.match(lines[0], /Run 50ae54e5 ended failed\. The merge node failed\.$/);
});

void test("tell-pm given an Epic id leaves the Notice for the running Epic Manager's pane, named by bin/pm-pane's rule", () => {
	// The Manager names the Epic by its id, as it writes a Bead id for pi-links to turn
	// into a link, and tell-pm works out the pane: bin/pm-pane turns the id's dots to
	// dashes, so no hand-built name can slip (fac-mre8.26).
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads(epicBead);
	harness.setPanes(projectManagerAndEpicManager);

	const result = harness.runTellPm("pi-links-age.1", "Please record the demo.", {}, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("em-pi-links-pi-links-age-1"), "utf8"), /Please record the demo\./);
	assert.equal(fs.existsSync(harness.noticeFile("pi-links-age.1")), false, "no file is named for the Epic id itself");
});

void test("epic-owner-pane names the Epic, its Epic Owner's pane and whether it runs, as key=value lines", () => {
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads({
		"pi-links-age.1": { id: "pi-links-age.1", issue_type: "epic" },
		"pi-links-age.1.1": { id: "pi-links-age.1.1", issue_type: "task", parent: "pi-links-age.1" },
	});
	harness.setPanes([{ label: "eo-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2" }]);

	const forEpic = harness.runEpicOwnerPane("pi-links-age.1", project);
	const forTask = harness.runEpicOwnerPane("pi-links-age.1.1", project);

	assert.equal(forEpic.status, 0);
	assert.deepEqual(forEpic.fields, { epic: "pi-links-age.1", pane: "eo-pi-links-pi-links-age-1", state: "running" });
	assert.deepEqual(forTask.fields, forEpic.fields, "a Bead under the Epic names the same Epic and Owner");
});

void test("epic-owner-pane says stopped when no Epic Owner pane has an agent in it", () => {
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads(epicBead);
	harness.setPanes([{ label: "eo-pi-links-pi-links-age-1", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2" }]);

	const result = harness.runEpicOwnerPane("pi-links-age.1", project);

	assert.equal(result.status, 0);
	assert.equal(result.fields.state, "stopped");
	assert.equal(result.fields.pane, "eo-pi-links-pi-links-age-1", "the Owner's pane is named even while it does not run");
});

void test("tell-pm given a Bead under an Epic leaves the Notice for that Epic's running Epic Manager", () => {
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads({
		"pi-links-age.1": { id: "pi-links-age.1", issue_type: "epic" },
		"pi-links-age.1.1": { id: "pi-links-age.1.1", issue_type: "task", parent: "pi-links-age.1" },
	});
	harness.setPanes([
		{ label: "em-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2" },
	]);

	const result = harness.runTellPm("pi-links-age.1.1", "Please record the demo.", {}, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("em-pi-links-pi-links-age-1"), "utf8"), /Please record the demo\./);
	assert.equal(fs.existsSync(harness.noticeFile("em-pi-links-pi-links-age-1-1")), false, "the Bead's own id does not name the pane");
});

void test("tell-pm \"<epic id>\" from that Epic's Epic Manager pane leaves the Notice for its Project Manager, not back for the sender", () => {
	// The documented Epic-to-Project-Manager form: an Epic Manager sends its ready-to-land
	// Notice by its Epic's id, and from its own pane (FACTORY_PM_AGENT is its pane, as
	// project-manager/start exports it) that address reaches the Project Manager of the
	// main checkout instead of coming back to the sender (fac-as77.35).
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads(epicBead);
	harness.setPanes(projectManagerAndEpicManager);

	const result = harness.runTellPm("pi-links-age.1", "Epic pi-links-age.1 is ready to land on develop.", { FACTORY_PM_AGENT: "em-pi-links-pi-links-age-1" }, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("pm-pi-links"), "utf8"), /Epic pi-links-age\.1 is ready to land on develop\./, "the Notice is written to the Project Manager pane's file");
	assert.equal(fs.existsSync(harness.noticeFile("em-pi-links-pi-links-age-1")), false, "no copy comes back to the sending Epic Manager's own pane file");
});

void test("tell-pm \"<epic id>\" from that Epic's Epic Manager pane leaves the Notice for its running Epic Owner, not its Project Manager", () => {
	// The Epic Manager's three reports go to its Owner when one runs (fac-as77.81.3):
	// from its own pane (FACTORY_PM_AGENT is its pane) the Epic-id form reaches the
	// eo- pane bin/pm-pane names for that Epic, instead of the Project Manager.
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads(epicBead);
	harness.setPanes([
		{ label: "pm-pi-links", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
		{ label: "eo-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2" },
		{ label: "em-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p3", workspace_id: "w1", tab_id: "w1:t2" },
	]);

	const result = harness.runTellPm("pi-links-age.1", "Epic pi-links-age.1 is ready to land on develop.", { FACTORY_PM_AGENT: "em-pi-links-pi-links-age-1" }, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("eo-pi-links-pi-links-age-1"), "utf8"), /Epic pi-links-age\.1 is ready to land on develop\./, "the Notice is written to the Epic Owner pane's file");
	assert.equal(fs.existsSync(harness.noticeFile("pm-pi-links")), false, "the Project Manager gets no copy while an Owner runs");
	assert.equal(fs.existsSync(harness.noticeFile("em-pi-links-pi-links-age-1")), false, "no copy comes back to the sending Epic Manager's own pane file");
});

void test("tell-pm \"<epic id>\" from that Epic's Epic Manager pane leaves the Notice for its Project Manager when no Epic Owner runs", () => {
	// An Epic opened before Owners existed has no running Owner, so its Epic Manager's
	// Notice keeps reaching the Project Manager (fac-as77.81.3): an Owner pane a Manager
	// once used (.status) but no pane running now does not turn the Notice.
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads(epicBead);
	harness.managerUsed("eo-pi-links-pi-links-age-1");
	harness.setPanes(projectManagerAndEpicManager);

	const result = harness.runTellPm("pi-links-age.1", "Epic pi-links-age.1 is ready to land on develop.", { FACTORY_PM_AGENT: "em-pi-links-pi-links-age-1" }, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("pm-pi-links"), "utf8"), /Epic pi-links-age\.1 is ready to land on develop\./, "the Notice is written to the Project Manager pane's file");
	assert.equal(fs.existsSync(harness.noticeFile("eo-pi-links-pi-links-age-1")), false, "no Owner runs, so the stopped Owner's file gets no copy");
	assert.equal(fs.existsSync(harness.noticeFile("em-pi-links-pi-links-age-1")), false, "no copy comes back to the sending Epic Manager's own pane file");
});

void test("tell-pm \"<epic id>\" from an Epic Owner pane leaves the Notice for another Epic's running Epic Owner", () => {
	// Owners reach each other in the same Epic-id form (fac-as77.81.3): from one
	// Epic's Owner pane, another Epic's id reaches that Epic's Owner pane when one
	// runs, not its Epic Manager below it.
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads(epicBead);
	harness.setPanes([
		{ label: "pm-pi-links", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
		{ label: "eo-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2" },
		{ label: "eo-pi-links-other-epic-9", agent: "pi", pane_id: "w1:p3", workspace_id: "w1", tab_id: "w1:t3" },
		{ label: "em-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p4", workspace_id: "w1", tab_id: "w1:t2" },
	]);

	const result = harness.runTellPm("pi-links-age.1", "These two Epics plan the same code.", { FACTORY_PM_AGENT: "eo-pi-links-other-epic-9" }, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("eo-pi-links-pi-links-age-1"), "utf8"), /These two Epics plan the same code\./, "the Notice is written to the addressed Epic's Owner pane's file");
	assert.equal(fs.existsSync(harness.noticeFile("em-pi-links-pi-links-age-1")), false, "the addressed Epic Manager gets no copy while its Owner runs");
	assert.equal(fs.existsSync(harness.noticeFile("pm-pi-links")), false, "the Project Manager gets no copy");
	assert.equal(fs.existsSync(harness.noticeFile("eo-pi-links-other-epic-9")), false, "no copy comes back to the sending Owner's own pane file");
});

void test("tell-pm \"<epic id>\" from the Project Manager pane still leaves the Notice for that Epic's Epic Manager", () => {
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads(epicBead);
	harness.setPanes(projectManagerAndEpicManager);

	const result = harness.runTellPm("pi-links-age.1", "Please record the demo.", { FACTORY_PM_AGENT: "pm-pi-links" }, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("em-pi-links-pi-links-age-1"), "utf8"), /Please record the demo\./);
	assert.equal(fs.existsSync(harness.noticeFile("pm-pi-links")), false, "the Project Manager's own file gets no copy");
});

void test("tell-pm \"<epic id>\" with FACTORY_PM_AGENT unset still leaves the Notice for that Epic's Epic Manager", () => {
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads(epicBead);
	harness.setPanes(projectManagerAndEpicManager);

	const result = harness.runTellPm("pi-links-age.1", "Please record the demo.", {}, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("em-pi-links-pi-links-age-1"), "utf8"), /Please record the demo\./);
	assert.equal(fs.existsSync(harness.noticeFile("pm-pi-links")), false, "no Project Manager file is written when the caller names no pane");
});

void test("tell-pm \"<epic id>\" from another Epic's Epic Manager pane still leaves the Notice for the addressed Epic's Epic Manager", () => {
	// Only that Epic's own Epic Manager pane turns the address back to the Project
	// Manager: an Epic Manager of a different Epic naming this Epic still reaches this
	// Epic's Epic Manager, as the Epic-id form does today.
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads(epicBead);
	harness.setPanes([
		{ label: "pm-pi-links", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
		{ label: "em-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2" },
		{ label: "em-pi-links-other-epic-9", agent: "pi", pane_id: "w1:p3", workspace_id: "w1", tab_id: "w1:t3" },
	]);

	const result = harness.runTellPm("pi-links-age.1", "Please record the demo.", { FACTORY_PM_AGENT: "em-pi-links-other-epic-9" }, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("em-pi-links-pi-links-age-1"), "utf8"), /Please record the demo\./);
	assert.equal(fs.existsSync(harness.noticeFile("pm-pi-links")), false, "another Epic's Epic Manager does not turn the address to the Project Manager");
});

void test("tell-pm given a Bead under an Epic from that Epic's Epic Manager pane leaves the Notice for its Project Manager", () => {
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.beads({
		"pi-links-age.1": { id: "pi-links-age.1", issue_type: "epic" },
		"pi-links-age.1.1": { id: "pi-links-age.1.1", issue_type: "task", parent: "pi-links-age.1" },
	});
	harness.setPanes(projectManagerAndEpicManager);

	const result = harness.runTellPm("pi-links-age.1.1", "Epic pi-links-age.1 is ready to land on develop.", { FACTORY_PM_AGENT: "em-pi-links-pi-links-age-1" }, project);

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("pm-pi-links"), "utf8"), /ready to land/);
	assert.equal(fs.existsSync(harness.noticeFile("em-pi-links-pi-links-age-1")), false, "no copy comes back to the sending Epic Manager's own pane file");
});

void test("tell-pm refuses a pane name no Manager has used, writes no file, and names this project's Manager panes that exist", () => {
	// The guessed name from the pi-links night (2026-12-10): the Epic id with its dot
	// kept, where the real pane took a dash. No .status and no running pane carry it,
	// so tell-pm fails loudly instead of leaving a file no session watches.
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.managerUsed("pm-pi-links");
	harness.managerUsed("pm-other");
	harness.setPanes(projectManagerAndEpicManager);

	const result = harness.runTellPm("em-pi-links-pi-links-age.1", "Please record the demo.", {}, project);

	assert.notEqual(result.status, 0, "a guessed pane name exits nonzero");
	assert.match(result.stderr, /em-pi-links-pi-links-age\.1/);
	assert.match(result.stderr, /pm-pi-links/, "the refusal names this project's Project Manager pane");
	assert.match(result.stderr, /em-pi-links-pi-links-age-1/, "the refusal names this project's running Epic Manager pane");
	assert.doesNotMatch(result.stderr, /pm-other/, "the refusal does not name another project's pane");
	assert.equal(fs.existsSync(harness.noticeFile("em-pi-links-pi-links-age.1")), false, "no Notice file is written");
});

void test("tell-pm given an Epic Owner pane name leaves the Notice in that pane's file", () => {
	// An Epic Owner pane is a Manager pane like an Epic Manager's: the name `em`
	// prints for it is an address tell-pm takes directly, naming its Notice file
	// (fac-as77.81.3).
	const harness = makeHarness();
	harness.managerUsed("eo-pi-links-pi-links-age-1");

	const result = harness.runTellPm("eo-pi-links-pi-links-age-1", "Please record the demo.");

	assert.equal(result.status, 0, result.stderr);
	assert.match(fs.readFileSync(harness.noticeFile("eo-pi-links-pi-links-age-1"), "utf8"), /Please record the demo\./);
});

void test("tell-pm refuses a pane name no Manager has used and names this project's running Epic Owner pane", () => {
	// The lists of Manager panes a refusal names include eo- panes (fac-as77.81.3):
	// this project's running Epic Owner, kept to this project, and not another
	// project's Owner pane that a Manager has used.
	const harness = makeHarness();
	const project = harness.project("pi-links");
	harness.managerUsed("pm-pi-links");
	harness.managerUsed("eo-other-pi-links-age-1");
	harness.setPanes([
		{ label: "pm-pi-links", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
		{ label: "eo-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2" },
		{ label: "em-pi-links-pi-links-age-1", agent: "pi", pane_id: "w1:p3", workspace_id: "w1", tab_id: "w1:t2" },
	]);

	const result = harness.runTellPm("eo-pi-links-pi-links-age.1", "Please record the demo.", {}, project);

	assert.notEqual(result.status, 0, "a guessed pane name exits nonzero");
	assert.match(result.stderr, /eo-pi-links-pi-links-age\.1/);
	assert.match(result.stderr, /pm-pi-links/, "the refusal names this project's Project Manager pane");
	assert.match(result.stderr, /eo-pi-links-pi-links-age-1/, "the refusal names this project's running Epic Owner pane");
	assert.match(result.stderr, /em-pi-links-pi-links-age-1/, "the refusal still names this project's running Epic Manager pane");
	assert.doesNotMatch(result.stderr, /eo-other-pi-links-age-1/, "the refusal does not name another project's Epic Owner pane");
	assert.equal(fs.existsSync(harness.noticeFile("eo-pi-links-pi-links-age.1")), false, "no Notice file is written");
});

void test("tell-pm refused in a long-named project names the running Epic Manager pane bin/pm-pane shortened", () => {
	// bin/pm-pane stops a pane name at 32 characters and shortens the project
	// part of an Epic Manager's name to keep the Epic's end, so in a project
	// whose name is long the running EM pane does not start with
	// em-<project>-: pi-cached-compaction's EM for pi-cached-compaction-o9r.4
	// is em-pi-pi-cached-compaction-o9r-4. A refusal that reconstructed the
	// Project Manager's project part and matched on it left that pane out, and
	// with it the one name the sender most likely needed (fac-mre8.26).
	const harness = makeHarness();
	const project = harness.project("pi-cached-compaction");
	execFileSync("git", ["-C", project, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "start"]);
	const emWorktree = path.join(harness.home, ".local", "share", "factory", "epics", "pi-cached-compaction", "pi-cached-compaction-o9r.4");
	fs.mkdirSync(path.dirname(emWorktree), { recursive: true });
	execFileSync("git", ["-C", project, "worktree", "add", "-q", "-b", "pi-cached-compaction-o9r.4-test", emWorktree]);
	harness.setPanes([
		{ label: "pm-pi-cached-compaction", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", cwd: project },
		{ label: "em-pi-pi-cached-compaction-o9r-4", agent: "pi", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2", cwd: emWorktree },
		{ label: "pm-other-long-project", agent: "pi", pane_id: "w1:p3", workspace_id: "w1", tab_id: "w1:t3", cwd: path.join(harness.root, "elsewhere") },
	]);

	const result = harness.runTellPm("em-pi-cached-compaction-pi-cached-compaction-o9r.4", "Please record the demo.", {}, project);

	assert.notEqual(result.status, 0, "a guessed pane name exits nonzero");
	assert.match(result.stderr, /pm-pi-cached-compaction/, "the refusal names this project's Project Manager pane");
	assert.match(result.stderr, /em-pi-pi-cached-compaction-o9r-4/, "the refusal names the running Epic Manager pane whose name bin/pm-pane shortened");
	assert.doesNotMatch(result.stderr, /pm-other-long-project/, "the refusal does not name another project's pane");
	assert.equal(fs.existsSync(harness.noticeFile("em-pi-cached-compaction-pi-cached-compaction-o9r.4")), false, "no Notice file is written");
});
