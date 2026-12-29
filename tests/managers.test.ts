/**
 * Who runs on this Mac (factory_core/managers.py over factory_core/record.py), and how the programs
 * that need a Manager find one, write to one and bring one back: `factory managers`, `factory
 * restart`, `factory spaces`, pm-find-manager, epic-owner-pane, manager-resume and tell-pm.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { factoryHome, promised } from './fixtures/factory-home.ts';
import type { Home } from './fixtures/factory-home.ts';
import { programsStarted } from "./fixtures/programs-started.ts";

type Row = { label: string; role: string; project: string; epic: string; pane: string; pid: number; state: string; model: string };

const listed = (mac: Home): Array<Row> => promised<Array<Row>>(mac.run("factory", ["managers", "--json"]).stdout);

const lines = (mac: Home, label: string): Array<string> => {
	const file = join(mac.factory, "notices", `${label}.md`);

	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
};

/** A project with an open Ask and no Manager running. herdr lists the pane a new space gets, new-pane, in space w-new. */
const askedProject = (mac: Home): string => {
	const folder = mac.project("app", { beads: [{ id: "app-1", title: "something to build" }] });
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Which one?"], { cwd: folder, env: { FACTORY_PM_AGENT: "pm-app" } });
	assert.equal(asked.status, 0, asked.stderr);
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "new-pane", workspace_id: "w-new", tab_id: "t-new" }] } }));

	return folder;
};

/** The Notice kept for a Manager's next session, or "" when none was kept. */
const heldNotice = (mac: Home, label: string): string => {
	const file = join(mac.factory, "notices", `${label}.held`);

	return existsSync(file) ? readFileSync(file, "utf8") : "";
};

/** An Epic with its Owner and its Epic Manager in the panes above each other. */
const epic = (mac: Home, owner = true) => {
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });

	if (owner) {mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p1", state: "idle" });}

	mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p2", state: "working" });

	return folder;
};

void test("the Managers running are the ones that recorded themselves and whose process still runs", () => {
	const mac = factoryHome();
	const folder = epic(mac);
	const gone = mac.manager("pm-app", { role: "pm", folder, pane: "p3", state: "idle" });
	assert.deepEqual(listed(mac).map(({ label, role, project, epic: of, pane, state }) => [label, role, project, of, pane, state]), [
		["pm-app", "pm", "app", "", "p3", "idle"],
		["em-app-app-1", "em", "app", "app-1", "p2", "working"],
		["eo-app-app-1", "eo", "app", "app-1", "p1", "idle"],
	]);

	mac.run("record", ["manager-ended", String(gone.pid)]);
	assert.deepEqual(listed(mac).map(({ label }) => label), ["em-app-app-1", "eo-app-app-1"]);
});

void test("every Manager's project is named from its folder, and thirty Managers start no more programs than two", () => {
	const mac = factoryHome();
	const started = programsStarted();
	const app = mac.project("app");

	const linked = (folder: string): string => {
		mac.git(app, "worktree", "add", "-q", "--detach", folder);

		return folder;
	};

	const projects = (): Record<string, string> => {
		const { stdout } = mac.run("factory", ["managers", "--json"], { env: started.env });

		return Object.fromEntries(promised<Array<Row>>(stdout).map(({ label, project }) => [label, project]));
	};

	mac.manager("in-main", { role: "pm", folder: app });
	mac.manager("in-epic", { role: "em", epic: "app-1", folder: linked(join(mac.factory, "epics", "app", "app-1")) });
	assert.deepEqual(projects(), { "in-main": "app", "in-epic": "app" });
	const forTwo = started.take();
	assert.ok(forTwo.length > 0, "the programs started are counted");

	const gone = linked(join(mac.factory, "epics", "app", "app-2"));
	mac.manager("in-gone", { role: "em", epic: "app-2", folder: gone });
	mac.git(app, "worktree", "remove", gone);
	const others = Array.from({ length: 27 }, (_, place) => `in-linked-${place}`);

	for (const label of others) {mac.manager(label, { role: "eo", epic: label, folder: linked(join(mac.home, "elsewhere", label)) });}

	assert.deepEqual(projects(), Object.fromEntries(["in-main", "in-epic", "in-gone", ...others].map((label) => [label, "app"])));
	assert.deepEqual(started.take(), forTwo);
});

void test("a pane that only kept a Manager's label is no Manager", () => {
	const mac = factoryHome();
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p1", label: "pm-app", agent: "pi", agent_status: "idle" }] } }));
	assert.deepEqual(listed(mac), []);
	assert.equal(mac.run("pm-find-manager", ["pm-app"]).status, 1);
});

void test("the update command of the release before is told which Managers it leaves on the old release", () => {
	const mac = factoryHome();
	epic(mac);
	const panes = [["p1", "eo-app-app-1"], ["p2", "em-app-app-1"], ["p5", "pm-app"], ["p6", "notes"], ["p8", ""]].map(([id, label]) => ({ pane_id: id, label }));
	mac.stand("panes.json", JSON.stringify({ result: { panes } }));
	mac.stand("process-info.json", JSON.stringify({ result: { process_info: { foreground_processes: [{ argv0: "pi" }] } } }));
	const said = mac.run("restart-stale-managers", ["--cutoff", "1"]).stdout;
	assert.match(said, /^left-alone\tpm-app\tit still runs the release before; type \/quit there and start it again with pm in its project's folder/);
	assert.equal(said.trim().split("\n").length, 1, "a Manager that restarts itself is not named, nor a pane of the person's own");

	mac.stand("process-info.json", JSON.stringify({ result: { process_info: { foreground_processes: [{ argv0: "-zsh" }] } } }));
	assert.equal(mac.run("restart-stale-managers", ["--cutoff", "1"]).stdout, "", "a pane that only kept the label holds no Manager");
	mac.stand("herdr-broken", "");
	assert.equal(mac.run("restart-stale-managers", ["--cutoff", "1"]).stdout, "herdr-unreadable\n");
});

void test("a number the system gave to another process is not the Manager that had it", () => {
	const mac = factoryHome();
	mac.manager("pm-app", { role: "pm", folder: mac.project("app") });
	assert.equal(mac.run("pm-find-manager", ["pm-app"]).status, 0);
	const store = new DatabaseSync(join(mac.factory, "record.db"));
	store.exec("UPDATE managers SET pid_started = 'Mon Jan 1 00:00:00 2024'");
	store.close();
	assert.equal(mac.run("pm-find-manager", ["pm-app"]).status, 1);
});

void test("a caller finds another Manager under its label and never itself", () => {
	const mac = factoryHome();
	const stands = mac.manager("pm-app", { role: "pm", folder: mac.project("app"), pane: "p1" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p1", workspace_id: "w1", tab_id: "t1" }] } }));

	assert.equal(mac.run("pm-find-manager", ["pm-app"]).stdout, "w1 t1\n");
	assert.equal(mac.run("pm-find-manager", ["--pane-id", "pm-app"]).stdout, "p1\n");
	assert.equal(mac.run("pm-find-manager", ["pm-app", "p1"]).status, 1, "its own pane");
	assert.equal(mac.run("pm-find-manager", ["pm-app", "", String(stands.pid)]).status, 1, "its own process");
});

void test("a restart asked for is left for the Manager itself, and typed into no pane", () => {
	const mac = factoryHome();
	const stands = mac.manager("pm-app", { role: "pm", folder: mac.project("app") });
	const asked = mac.run("factory", ["restart", "pm-app", "a new pi"]);
	assert.equal(asked.status, 0, asked.stderr);
	assert.equal(readFileSync(join(mac.factory, "restart", String(stands.pid)), "utf8"), "a new pi\n");
	assert.equal(mac.log("herdr"), "");
	assert.equal(mac.run("factory", ["restart", "pm-nowhere"]).status, 1);
});

void test("a line sent to an Epic reaches its Owner, from the Owner its Epic Manager, and without an Owner the Project Manager", () => {
	const mac = factoryHome();
	const cwd = epic(mac);
	assert.equal(mac.run("tell-pm", ["app-1", "from the Epic Manager"], { cwd, env: { FACTORY_PM_AGENT: "em-app-app-1" } }).status, 0);
	assert.equal(mac.run("tell-pm", ["app-1.1", "named by\na Bead"], { cwd }).status, 0);
	assert.equal(mac.run("tell-pm", ["app-1", "from the Owner"], { cwd, env: { FACTORY_PM_AGENT: "eo-app-app-1" } }).status, 0);
	assert.deepEqual(lines(mac, "eo-app-app-1").map((line) => line.slice(17)), ["from the Epic Manager", "named by a Bead"]);
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["from the Owner"]);
	assert.match(lines(mac, "em-app-app-1")[0] ?? "", /^\d{4}-\d\d-\d\d \d\d:\d\d /);

	const alone = factoryHome();
	const folder = epic(alone, false);
	alone.run("tell-pm", ["app-1", "nobody owns it now"], { cwd: folder });
	assert.deepEqual(lines(alone, "pm-app").map((line) => line.slice(17)), ["nobody owns it now"]);
	assert.equal(alone.log("herdr"), "", "nothing is typed into a pane");
});

void test("a line for a label no Manager ever had is refused, naming the ones there are", () => {
	const mac = factoryHome();
	const cwd = epic(mac);
	const refused = mac.run("tell-pm", ["em-app-1", "lost"], { cwd });
	assert.equal(refused.status, 1);
	assert.match(refused.stderr, /no Manager has had the label em-app-1.*em-app-app-1, eo-app-app-1/s);
	assert.equal(mac.run("tell-pm", ["app-9", "lost"], { cwd }).status, 1);
	assert.equal(existsSync(join(mac.factory, "notices")), false);
	assert.equal(mac.run("tell-pm", ["--known", "em-later", "a Run's ending"], { cwd }).status, 0);
	assert.equal(lines(mac, "em-later").length, 1);
});

void test("a Bead's Epic Owner is named with whether it runs", () => {
	const mac = factoryHome();
	const cwd = epic(mac);
	assert.equal(mac.run("epic-owner-pane", ["app-1.1"], { cwd }).stdout, "epic=app-1\npane=eo-app-app-1\nstate=running\n");
	assert.equal(mac.run("epic-owner-pane", ["app-9"], { cwd }).status, 1);

	const alone = factoryHome();
	assert.match(alone.run("epic-owner-pane", ["app-1.1"], { cwd: epic(alone, false) }).stdout, /state=stopped/);
});

void test("herdr brings a pane back as the Manager it held last, on its own conversation", () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const session = join(mac.home, "held.jsonl");
	writeFileSync(session, "{}\n");
	mac.manager("pm-app", { role: "pm", folder, pane: "p1", state: "idle", session: join(mac.home, "older.jsonl") });
	mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p1", state: "idle", session });

	// The launcher it becomes stops at once where no Profile stands, and says which launcher it is.
	rmSync(join(mac.home, ".config", "factory", "profile"));
	const back = mac.run("manager-resume", [], { env: { HERDR_PANE_ID: "p1" } });
	assert.match(back.stderr, /start: no Profile at/);

	const unknown = mac.run("manager-resume", [], { env: { HERDR_PANE_ID: "p9" } });
	assert.equal(unknown.status, 1);
	assert.match(unknown.stderr, /names no Manager for pane p9/);
});

void test("a label given to manager-resume does not choose the Manager: the record's Manager for its pane comes back", () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	mac.manager("pm-app", { role: "pm", folder, pane: "p1", state: "idle" });
	mac.manager("gm", { role: "gm", folder, pane: "p1", state: "idle" });

	// The launcher it becomes stops at once where no Profile stands, and says which launcher it is:
	// the GM's, though the label given is the Project Manager's.
	rmSync(join(mac.home, ".config", "factory", "profile"));
	const back = mac.run("manager-resume", ["pm-app"], { env: { HERDR_PANE_ID: "p1" } });
	assert.match(back.stderr, /gm: no Profile at/);
});

void test("a space is closed only when nothing in it has work, and how to bring its Manager back is printed", () => {
	const mac = factoryHome();
	const app = mac.project("app");
	const busy = mac.project("busy", { beads: [{ id: "busy-1", issue_type: "epic", status: "in_progress" }] });
	mac.manager("pm-app", { role: "pm", folder: app, pane: "p1", state: "idle" });
	mac.manager("em-busy-busy-1", { role: "em", epic: "busy-1", folder: busy, pane: "p2", state: "working" });
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	mac.stand("workspaces.json", JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "app", focused: false }, { workspace_id: "w2", label: "busy", focused: false }] } }));
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p1", workspace_id: "w1", tab_id: "t1", label: "pm-app" }, { pane_id: "p2", workspace_id: "w2", tab_id: "t2", label: "em-busy-busy-1" }] } }));

	const spaces = mac.run("factory", ["spaces"]).stdout;
	assert.match(spaces, /CLOSE\s+app/);
	assert.match(spaces, /KEEP\s+busy/);
	mac.run("factory", ["spaces", "--close"]);
	assert.match(mac.log("herdr"), /workspace close w1/);
	assert.doesNotMatch(mac.log("herdr"), /workspace close w2/);
});

void test("when herdr refuses the command that starts a Manager, no space is left behind", () => {
	const mac = factoryHome();
	const folder = askedProject(mac);
	const herdr = join(dirname(mac.home), "bin", "herdr");
	renameSync(herdr, `${herdr}-shared`);
	putProgram(herdr, `#!/bin/sh
[ "$1 $2" != "pane run" ] || { echo "herdr refused the command" >&2; exit 1; }
exec "$0-shared" "$@"
`);

	const answered = mac.run("factory", ["answer", "app-1", "Tonight."], { cwd: folder });

	assert.equal(answered.status, 0, answered.stderr);
	assert.match(answered.stderr, /herdr refused the command/);
	assert.match(heldNotice(mac, "pm-app"), /Tonight\./);
	assert.match(mac.log("herdr"), /workspace create/);
	assert.match(mac.log("herdr"), /workspace close w-new/);
});

void test("a Manager that is not ready in time and does not run leaves no space behind", () => {
	const mac = factoryHome();
	const folder = askedProject(mac);
	// No pane runs what is typed in it, so no Manager ever starts in the new space.
	const answered = mac.run("factory", ["answer", "app-1", "Tonight."], { cwd: folder, env: { FACTORY_ANSWER_START_SECONDS: "1" } });

	assert.equal(answered.status, 0, answered.stderr);
	assert.match(answered.stderr, /session did not take its Notices within 1 seconds/);
	assert.match(heldNotice(mac, "pm-app"), /Tonight\./);
	assert.match(mac.log("herdr"), /workspace close w-new/);
});

void test("a Manager that runs in its new space but is not ready in time keeps that space", () => {
	const mac = factoryHome();
	const folder = askedProject(mac);
	mac.panesRun();
	// The launcher records its Manager as running in the new pane, then pi stands there without taking its Notices.
	putProgram(join(dirname(mac.home), "bin", "pi"), "#!/bin/sh\nexec sleep 30\n");

	const answered = mac.run("factory", ["answer", "app-1", "Tonight."], { cwd: folder, env: { FACTORY_ANSWER_START_SECONDS: "5" } });

	assert.equal(answered.status, 0, answered.stderr);
	assert.match(answered.stderr, /session did not take its Notices within 5 seconds/);
	assert.doesNotMatch(mac.log("herdr"), /workspace close/);
	assert.deepEqual(listed(mac).map(({ label, pane }) => [label, pane]), [["pm-app", "new-pane"]]);
});
