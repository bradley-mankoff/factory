/**
 * Who runs on this Mac (factory_core/managers.py over factory_core/record.py), and how the programs
 * that need a Manager find one, write to one and bring one back: `factory managers`, `factory
 * restart`, pm-find-manager, epic-manager-pane, manager-resume and tell-pm.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { factoryHome, promised, root, stopManager } from './fixtures/factory-home.ts';
import type { Answer, Home } from './fixtures/factory-home.ts';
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

/** An Epic with its one agent, its Epic Manager, running. */
const epic = (mac: Home, manager = true) => {
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });

	if (manager) {mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p2", state: "working" });}

	return folder;
};

void test("the Managers running are the ones that recorded themselves and whose process still runs", () => {
	const mac = factoryHome();
	const folder = epic(mac);
	const gone = mac.manager("pm-app", { role: "pm", folder, pane: "p3", state: "idle" });
	assert.deepEqual(listed(mac).map(({ label, role, project, epic: of, pane, state }) => [label, role, project, of, pane, state]), [
		["pm-app", "pm", "app", "", "p3", "idle"],
		["em-app-app-1", "em", "app", "app-1", "p2", "working"],
	]);

	mac.run("record", ["manager-ended", String(gone.pid)]);
	assert.deepEqual(listed(mac).map(({ label }) => label), ["em-app-app-1"]);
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

	for (const label of others) {mac.manager(label, { role: "em", epic: label, folder: linked(join(mac.home, "elsewhere", label)) });}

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
	mac.stand("process-info.json", JSON.stringify({ result: { process_info: { shell_pid: 4242, foreground_process_group_id: 9999, foreground_processes: [{ argv0: "pi" }] } } }));
	const said = mac.run("restart-stale-managers", ["--cutoff", "1"]).stdout;
	assert.match(said, /^left-alone\teo-app-app-1\tit still runs the release before; type \/quit there and start it again with em <Epic id>/, "a pane still under the pre-rename label is told to restart as em");
	assert.match(said, /^left-alone\tpm-app\tit still runs the release before; type \/quit there and start it again with pm in its project's folder/m);
	assert.equal(said.trim().split("\n").length, 2, "a Manager that restarts itself is not named, nor a pane of the person's own");

	mac.stand("process-info.json", JSON.stringify({ result: { process_info: { shell_pid: 4242, foreground_process_group_id: 4242, foreground_processes: [{ argv0: "-zsh" }] } } }));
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

void test("a line sent to an Epic reaches its Manager, from the Manager itself included, and without a Manager the Project Manager", () => {
	const mac = factoryHome();
	const cwd = epic(mac);

	for (const [address, text, env] of [
		["app-1", "from another pane", { FACTORY_PM_AGENT: "pm-app" }],
		["app-1.1", "named by\na Bead", {}],
	] as const) {
		const told = mac.run("tell-pm", [address, text], { cwd, env });
		assert.equal(told.status, 0, told.stderr);
		assert.equal(told.stdout, "", "a running Manager is told nothing");
	}

	const fromManager = mac.run("tell-pm", ["app-1", "from the Manager"], { cwd, env: { FACTORY_PM_AGENT: "em-app-app-1" } });
	assert.equal(fromManager.status, 0, fromManager.stderr);
	assert.equal(fromManager.stdout, "", "a running Manager is told nothing");
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["from another pane", "named by a Bead", "from the Manager"], "every sender's line lands with the one agent of the Epic, the Manager itself included");
	assert.deepEqual(lines(mac, "eo-app-app-1"), [], "the file of its pre-rename label is not written for the renamed agent");
	assert.equal(mac.log("herdr"), "", "running Managers open nothing");

	const alone = factoryHome();
	const folder = epic(alone, false);
	alone.panesRun();
	alone.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p2", workspace_id: "w2", tab_id: "t2" }] } }));
	const toldAlone = alone.run("tell-pm", ["app-1", "nobody owns it now"], { cwd: folder });
	assert.equal(toldAlone.status, 0, toldAlone.stderr);
	assert.deepEqual(lines(alone, "pm-app").map((line) => line.slice(17)), ["For Epic app-1: nobody owns it now"]);
	assert.match(toldAlone.stdout, /Epic app-1 has never had a Manager.*pm-app/, "the sender is told the line went to the Project Manager naming the Epic");
	assert.match(alone.log("herdr"), /^workspace create --cwd .* --label app --no-focus/m, "the Project Manager that never ran is opened in a new space to read it");
});

void test("the limit on leaving a line is longer than the wait bin/tell-pm allows itself for a new Manager", () => {
	// bin/tell-pm waits SESSION_TIMEOUT by default (FACTORY_TELL_PM_START_SECONDS) for a
	// Manager it opens as new; the one limit every caller of tell-pm or report-pm shares
	// must exceed it, so a start that goes well is never cut off by its caller.
	const mac = factoryHome();
	const asked = spawnSync("python3", ["-c", `import sys; sys.path.insert(0, ${JSON.stringify(join(root, "bin"))}); from factory_core.managers import SESSION_TIMEOUT, TELL_TIMEOUT_SECONDS; print(SESSION_TIMEOUT, TELL_TIMEOUT_SECONDS)`], { cwd: mac.home, env: mac.env, encoding: "utf8" });

	assert.equal(asked.status, 0, asked.stderr);
	const [session, limit] = asked.stdout.trim().split(" ").map(Number);
	assert.ok(session !== undefined && limit !== undefined && limit > session, `the limit ${String(limit)} exceeds tell-pm's wait ${String(session)}`);
});

void test("a line for a stopped Epic Manager is in its Notice file before herdr is asked, and the Manager is opened on its conversation in one sentence", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const conversation = join(mac.home, "the-managers.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));

	const told = mac.run("tell-pm", ["app-1", "a stopped Manager hears this"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /^tell-pm: the line is in em-app-app-1's Notice file, and started em-app-app-1 in pane \S+\.\n$/, "one sentence says the Manager was opened");
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["a stopped Manager hears this"]);
	assert.match(mac.log("herdr"), /^pane run \S+ FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=work \S+ --session \S*the-managers\.jsonl$/m, "the Manager was started on its last conversation");
});

void test("a stopped Epic Manager whose newest record names no conversation is opened on its older conversation", async () => {
	// The launcher writes a record before pi opens its conversation, so a Manager that ends in
	// those seconds leaves a newest record with no conversation while its older one stands.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const conversation = join(mac.home, "the-managers.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));
	// In the same pane it died in, as the watchdog restarts it there: the older record is
	// still a record of this label, pane or no pane.
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle" }));

	const told = mac.run("tell-pm", ["app-1", "a stopped Manager hears this"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(mac.log("herdr"), new RegExp(`^pane run \\S+ FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=work \\S+ --session ${conversation}$`, "m"), "the Manager was started on its older conversation, not on an empty one");
});

void test("a Manager that restarted itself under the same process number and ended before it reported a conversation is opened by tell-pm on the conversation it had", async () => {
	// A Manager that restarts itself keeps its process number, and its launcher records it started
	// again under that number with no conversation yet. That second record must keep the
	// conversation the row had, until the Manager reports its own: if pi then ends in its first
	// seconds, the old conversation stands in no other record for last_known to find.
	const mac = factoryHome();
	const folder = mac.project("app");
	const conversation = join(mac.home, "the-pms.jsonl");
	writeFileSync(conversation, "{}\n");
	const stands = mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle", session: conversation });
	const restarted = mac.run("record", ["manager-started", "pm-app", "pm", "", "", folder, String(stands.pid)], { env: { HERDR_PANE_ID: "p5" } });
	assert.equal(restarted.status, 0, restarted.stderr);
	await stopManager(stands);

	const told = mac.run("tell-pm", ["pm-app", "hi"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(mac.log("herdr"), new RegExp(`^pane run new-pane \\S+ --session ${conversation}$`, "m"), "tell-pm opened it on the first conversation");
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["hi"]);
});

void test("a Manager that ran two conversations is opened by tell-pm on the later one", async () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const older = join(mac.home, "older.jsonl");
	const newer = join(mac.home, "newer.jsonl");
	writeFileSync(older, "{}\n");
	writeFileSync(newer, "{}\n");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle", session: older }));
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle", session: newer }));

	const told = mac.run("tell-pm", ["pm-app", "hi"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(mac.log("herdr"), new RegExp(`^pane run new-pane \\S+ --session ${newer}$`, "m"), "tell-pm opened it on the later conversation");
	assert.doesNotMatch(mac.log("herdr"), new RegExp(`--session ${older}`), "not the older conversation");
});

void test("two lines close together open a stopped Manager once, not twice", async () => {
	// The start command is typed and bring_back returns before the Manager's record exists,
	// so a second line in that window must find the start noted, not open another pane.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const conversation = join(mac.home, "the-managers.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));

	const first = mac.run("tell-pm", ["app-1", "first line"], { cwd: folder });
	const second = mac.run("tell-pm", ["app-1", "second line"], { cwd: folder });

	assert.equal(first.status, 0, first.stderr);
	assert.match(first.stdout, /started em-app-app-1 in pane \S+/);
	assert.equal(second.status, 0, second.stderr);
	assert.match(second.stdout, /is being started/, "the second sender is told the Manager is being started, not that it already runs");
	const asked = mac.log("herdr").split("\n");
	assert.equal(asked.filter((line) => line.startsWith("tab create")).length, 1, "one tab was made");
	assert.equal(asked.filter((line) => line.startsWith("pane run ")).length, 1, "one start was typed");
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["first line", "second line"]);
});

void test("a Manager tell-pm opened that recorded itself running and ended again within a minute is opened by the next line", async () => {
	// tell-pm typed the first start and did not wait, so its start note still stands when the
	// pane's session records itself running and ends again. That later record spends the note:
	// the next line opens the Manager again instead of being told it already runs (fac-as77.179.5).
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const conversation = join(mac.home, "the-managers.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));

	const first = mac.run("tell-pm", ["app-1", "first line"], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);
	assert.match(first.stdout, /started em-app-app-1 in pane \S+/);

	// The opened session records itself, as its launcher does, and then ends.
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));

	const second = mac.run("tell-pm", ["app-1", "second line"], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);
	assert.match(second.stdout, /started em-app-app-1 in pane \S+/, "the next line opened the Manager again");
	const asked = mac.log("herdr").split("\n");
	assert.equal(asked.filter((line) => line.startsWith("pane run ")).length, 2, "one start typed for each line");
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["first line", "second line"]);
});

void test("tell-pm --later to a stopped Manager leaves its line in the Notice file and opens no pane", async () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle" }));

	const told = mac.run("tell-pm", ["--later", "pm-app", "The landing is done."], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["[later] The landing is done."]);
	assert.doesNotMatch(mac.log("herdr"), /workspace create|tab create|pane split|pane run/, "no pane was opened and no start was typed");
});

void test("a --later line arriving while its Manager closes opens it neither then nor after", async () => {
	// tell-pm decides on `--later` before it looks at whether the Manager runs, so the moment of
	// closing makes no difference: the line is left in its file with no pane opened, whether the
	// Manager is still recorded running as it closes or gone once it has closed.
	const mac = factoryHome();
	const folder = mac.project("app");
	const manager = mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle" });

	const whileClosing = mac.run("tell-pm", ["--later", "pm-app", "while it closes"], { cwd: folder });
	assert.equal(whileClosing.status, 0, whileClosing.stderr);
	assert.doesNotMatch(mac.log("herdr"), /workspace create|tab create|pane split|pane run/, "no pane was opened while it closes");

	await stopManager(manager);

	const afterClose = mac.run("tell-pm", ["--later", "pm-app", "after it closed"], { cwd: folder });
	assert.equal(afterClose.status, 0, afterClose.stderr);
	assert.doesNotMatch(mac.log("herdr"), /workspace create|tab create|pane split|pane run/, "and none after it closed");
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["[later] while it closes", "[later] after it closed"]);
});

void test("tell-pm --later for a closed Epic leaves its line in the Project Manager's file, tells the sender where it went, and opens nobody", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", status: "closed" }, { id: "app-1.1", parent: "app-1" }] });
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" }));
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle" }));

	const told = mac.run("tell-pm", ["--later", "app-1", "the news"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /Epic app-1 is closed, so the line naming Epic app-1 is in pm-app's Notice file\./, "the sender is told where the later line went");
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["[later] For Epic app-1: the news"]);
	assert.doesNotMatch(mac.log("herdr"), /workspace create|tab create|pane split|pane run/, "nobody was opened for it");
});

void test("a line for a closed Epic goes to the Project Manager naming the Epic, and the sender is told", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", status: "closed" }, { id: "app-1.1", parent: "app-1" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle" }));

	const told = mac.run("tell-pm", ["app-1", "the Epic is shut"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /Epic app-1 is closed.*pm-app/, "the sender is told where the line went");
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["For Epic app-1: the Epic is shut"]);
	assert.deepEqual(lines(mac, "em-app-app-1"), [], "the closed Epic's Manager is not opened for it");
	assert.equal(mac.log("herdr"), "");
});

void test("a line for an Epic that never had a Manager goes to the running Project Manager naming the Epic, and the sender is told", () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });

	const told = mac.run("tell-pm", ["app-1", "no Manager ever stood here"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /Epic app-1 has never had a Manager.*pm-app/);
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["For Epic app-1: no Manager ever stood here"]);
	assert.equal(mac.log("herdr"), "");
});

void test("when herdr fails the line stays in the stopped Manager's file and the sender is told nobody reads it yet and why", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
		await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle" }));
	mac.stand("herdr-broken", "");

	const told = mac.run("tell-pm", ["app-1", "kept though herdr is down"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["kept though herdr is down"], "the line was in the file before herdr was asked");
	assert.match(told.stdout, /nobody reads it yet: .*no server is running/, "the reason herdr gave is printed");
	assert.match(mac.log("herdr"), /^workspace create/m, "herdr was asked after the line was written");
});

void test("nothing is opened and the sender is told why when the stopped Manager's project is paused", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { state: "paused", beads: [{ id: "app-1", issue_type: "epic" }] });
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle" }));

	const told = mac.run("tell-pm", ["app-1", "for a paused project"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /nobody reads it yet: em-app-app-1 is in a project that is paused/);
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["for a paused project"], "the line is in the Notice file, unread");
	assert.equal(mac.log("herdr"), "");
});

void test("nothing is opened and the sender is told why when the stopped Manager's project is retired", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { state: "retired", beads: [{ id: "app-1", issue_type: "epic" }] });
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle" }));

	const told = mac.run("tell-pm", ["app-1", "for a retired project"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /nobody reads it yet: em-app-app-1 is in a project that is retired/);
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["for a retired project"]);
	assert.equal(mac.log("herdr"), "");
});

void test("nothing is opened and the sender is told why when the stopped Manager's project is below the priority floor", async () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P1\n");
	const folder = mac.project("app", { priority: 2, beads: [{ id: "app-1", issue_type: "epic" }] });
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle" }));

	const told = mac.run("tell-pm", ["app-1", "below the floor"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /nobody reads it yet: em-app-app-1 is in a project that is below the priority floor P1/);
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["below the floor"]);
	assert.equal(mac.log("herdr"), "");
});

void test("nothing is opened and the sender is told why when the stopped Manager's folder is gone", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	const gone = join(mac.home, "gone-folder");
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: gone, pane: "p5", state: "idle" }));

	const told = mac.run("tell-pm", ["app-1", "its folder is gone"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /nobody reads it yet: em-app-app-1 has a folder that is gone \(/);
	assert.ok(told.stdout.includes(gone), "the gone folder is named");
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["its folder is gone"]);
	assert.equal(mac.log("herdr"), "");
});

void test("nothing is opened and the sender is told why for the GM", async () => {
	const mac = factoryHome();
	await stopManager(mac.manager("gm", { role: "gm", folder: mac.home, pane: "p9", state: "idle" }));

	const told = mac.run("tell-pm", ["gm", "for the GM"], { cwd: mac.home });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /nobody reads it yet: gm is the GM, whose start belongs to other work/);
	assert.deepEqual(lines(mac, "gm").map((line) => line.slice(17)), ["for the GM"]);
	assert.equal(mac.log("herdr"), "");
});

void test("nothing is opened and the sender is told why from an agent inside a Run", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle" }));

	const told = mac.run("tell-pm", ["app-1", "from inside a Run"], { cwd: folder, env: { WORKFLOW_ID: "run-1" } });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /nobody reads it yet: em-app-app-1 is not opened from inside a Run/);
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["from inside a Run"]);
	assert.equal(mac.log("herdr"), "");
});

void test("when bd cannot be read, tell-pm by an Epic id says Beads could not be read and to try again, and leaves nothing", () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	writeFileSync(join(folder, ".beads", "broken"), "");

	const told = mac.run("tell-pm", ["app-1", "nowhere"], { cwd: folder });

	assert.notEqual(told.status, 0);
	assert.match(told.stderr, /Beads could not be read/);
	assert.match(told.stderr, /Try again/);
	assert.equal(existsSync(join(mac.factory, "notices")), false, "nothing was left");
});

void test("with a record that cannot be read, tell-pm --known leaves the line and says in one sentence that nobody could be opened", () => {
	// --known names the Manager, so its Notice file is known without reading the record: the
	// line is left there first, and the unreadable record is told as why nobody was opened.
	const mac = factoryHome();
	mac.project("app");
	writeFileSync(join(mac.factory, "record.db"), "not a database\n");

	const told = mac.run("tell-pm", ["--known", "pm-app", "hi"], { cwd: mac.home });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /^tell-pm: the line is in pm-app's Notice file, but nobody reads it yet: nobody could be opened: .+\.\n$/, "one sentence says nobody could be opened and why");
	assert.equal(told.stdout.trim().split("\n").length, 1, "the sentence stands alone");
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["hi"], "the line was left in its Notice file");
});

void test("with a record that cannot be read, tell-pm for a closed Epic leaves the line for its Project Manager and says nobody could be opened", () => {
	// Beads has said the Epic is closed, so the line belongs to the Project Manager naming the
	// Epic: that file is known once its label is worked out, before its record is read for
	// the Manager, so an unreadable record leaves the line there and is told as the reason.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", status: "closed" }] });
	writeFileSync(join(mac.factory, "record.db"), "not a database\n");

	const told = mac.run("tell-pm", ["app-1", "hi"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /^tell-pm: the line is in pm-app's Notice file, but nobody reads it yet: nobody could be opened: .+\.\n$/);
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["For Epic app-1: hi"], "the line was left in the Project Manager's Notice file");
});

void test("with a record that cannot be read, tell-pm from a Manager to its Epic leaves the line in the Manager's file and says nobody could be opened", () => {
	// From the Manager's own pane a line for its Epic belongs to the Manager, whose label is
	// worked out from the Epic alone: where its record cannot be read to tell whether it
	// stands, the line is written in its file and the unreadable record is told as the reason.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	writeFileSync(join(mac.factory, "record.db"), "not a database\n");

	const told = mac.run("tell-pm", ["app-1", "hi"], { cwd: folder, env: { FACTORY_PM_AGENT: "em-app-app-1" } });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /^tell-pm: the line is in em-app-app-1's Notice file, but nobody reads it yet: nobody could be opened: .+\.\n$/);
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["hi"], "the line was left in the Epic Manager's Notice file");
});

void test("with a record that cannot be read, tell-pm for a typed label with a status file leaves the line and says nobody could be opened", () => {
	// A status file with no readable record still names whose file it is: the line is left
	// there before any folder is searched for, and the unreadable record is told as why
	// nobody was opened.
	const mac = factoryHome();
	mac.project("app");
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "pm-app.status"), "an earlier session's\n");
	writeFileSync(join(mac.factory, "record.db"), "not a database\n");

	const told = mac.run("tell-pm", ["pm-app", "hi"], { cwd: mac.home });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /^tell-pm: the line is in pm-app's Notice file, but nobody reads it yet: nobody could be opened: .+\.\n$/);
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["hi"]);
});

void test("for an id bd does not know, tell-pm still says it names no Epic and leaves nothing", () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });

	const told = mac.run("tell-pm", ["app-9", "nowhere"], { cwd: folder });

	assert.equal(told.status, 1);
	assert.match(told.stderr, /app-9 names no Epic/);
	assert.equal(existsSync(join(mac.factory, "notices")), false);
});

void test("--now stands in the line after its date, in any order with the other options, and only when given", () => {
	const mac = factoryHome();
	const cwd = epic(mac);

	for (const options of [["--now"], ["--now", "--known"], ["--known", "--now"], []]) {
		const told = mac.run("tell-pm", [...options, "em-app-app-1", "Stop."], { cwd });
		assert.equal(told.status, 0, told.stderr);
	}

	const [plain, ...now] = lines(mac, "em-app-app-1").toReversed();
	assert.match(plain ?? "", /^\d{4}-\d\d-\d\d \d\d:\d\d Stop\.$/);
	assert.equal(now.length, 3);

	for (const line of now) {assert.match(line, /^\d{4}-\d\d-\d\d \d\d:\d\d \[now\] Stop\.$/);}
});

void test("a line for a Project Manager with a status file and no record, for a project that moved, opens it in the folder given", () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const moved = join(mac.home, "moved", "app");
	mkdirSync(join(mac.home, "moved"), { recursive: true });
	renameSync(folder, moved);
	mac.listed([folder, moved]);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "pm-app.status"), "an earlier session's\n");

	const told = mac.run("tell-pm", ["pm-app", "Hello."], { cwd: moved });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /started pm-app in pane/);
	assert.ok(mac.log("herdr").split("\n").includes(`workspace create --cwd ${moved} --label app --no-focus`), "pm-app was opened in the folder given, not in the gone folder the list names first");
});

void test("a line for a Project Manager with a status file and no record, for a project that moved and whose list keeps only its old folder, opens it in the folder given", () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const moved = join(mac.home, "moved", "app");
	mkdirSync(join(mac.home, "moved"), { recursive: true });
	renameSync(folder, moved);
	mac.listed([folder]);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "pm-app.status"), "an earlier session's\n");

	const told = mac.run("tell-pm", ["pm-app", "Hello."], { cwd: moved });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /started pm-app in pane/);
	assert.ok(mac.log("herdr").split("\n").includes(`workspace create --cwd ${moved} --label app --no-focus`), "pm-app was opened in the folder given, the list naming only its gone folder");
});

void test("a line for a Project Manager with a status file and no record opens it in its listed folder, not in a same-named folder the sender stands in", () => {
	// bin/pm-pane names a folder by its basename alone, so a second clone called app carries
	// pm-app too: the listed project's folder is the Manager's project folder, the clone's
	// is not, whatever folder the sender happens to stand in.
	const mac = factoryHome();
	const folder = mac.project("app");
	const clone = join(mac.home, "scratch", "app");
	mkdirSync(clone, { recursive: true });
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "pm-app.status"), "an earlier session's\n");

	const told = mac.run("tell-pm", ["pm-app", "Hello."], { cwd: clone });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /started pm-app in pane/);
	assert.ok(mac.log("herdr").split("\n").includes(`workspace create --cwd ${folder} --label app --no-focus`), "pm-app was opened in its listed project's folder, not in the sender's clone");
});

void test("a line for a Project Manager with a status file and no record is left unread when no listed project carries its label, though the sender stands in a same-named folder", () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	mac.listed([]);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "pm-app.status"), "an earlier session's\n");

	const told = mac.run("tell-pm", ["pm-app", "Hello."], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /nobody reads it yet: pm-app has no record on this Mac/);
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["Hello."]);
	assert.equal(mac.log("herdr"), "", "nothing was opened in the sender's folder");
});

void test("a line for a listed project's Project Manager with a status file and no record opens it as one that never ran", () => {
	// The record of Managers began after this Manager last ran, so its session left a status
	// file but no record stands: silence would read as "it was read", so it is opened instead.
	const mac = factoryHome();
	const folder = mac.project("app");
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "pm-app.status"), "an earlier session's\n");

	const told = mac.run("tell-pm", ["pm-app", "Hello."], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /^tell-pm: the line is in pm-app's Notice file, and started pm-app in pane \S+\.\n$/);
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["Hello."]);
	assert.ok(mac.log("herdr").split("\n").includes(`workspace create --cwd ${folder} --label app --no-focus`), "pm-app was opened in its listed project's folder");
});

void test("a line for an Epic Manager label with a status file and no record is left unread, and the sender is told why", () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "eo-app-app-1.status"), "an earlier session's\n");

	const told = mac.run("tell-pm", ["eo-app-app-1", "Hello."], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /nobody reads it yet: em-app-app-1 has no record on this Mac/, "the line is named by the file it was left in, the renamed agent's");
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["Hello."], "in the renamed agent's file, where its next session reads it");
	assert.deepEqual(lines(mac, "eo-app-app-1"), [], "and not in the old label's file");
	assert.equal(mac.log("herdr"), "", "nothing was opened");
});

void test("a line for a label no Manager ever had is refused, naming the ones there are", () => {
	const mac = factoryHome();
	const cwd = epic(mac);
	const refused = mac.run("tell-pm", ["eo-app-1", "lost"], { cwd });
	assert.equal(refused.status, 1);
	assert.match(refused.stderr, /no Manager has had the label eo-app-1.*em-app-app-1/s);
	assert.doesNotMatch(refused.stderr, /eo-app-app-1/, "the renamed agent is named by its new label only");
	assert.equal(mac.run("tell-pm", ["app-9", "lost"], { cwd }).status, 1);
	assert.equal(existsSync(join(mac.factory, "notices")), false);
	assert.equal(mac.run("tell-pm", ["--known", "em-later", "a Run's ending"], { cwd }).status, 0);
	assert.equal(lines(mac, "em-later").length, 1);
});

void test("the Manager that hears of an Epic is its Manager where he qualifies and otherwise its Project Manager, in the one answer bin/finish and a Workflow both ask", async () => {
	const mac = factoryHome();
	const cwd = epic(mac);

	assert.equal(mac.run("epic-manager-pane", ["--manager", "app-1.1"], { cwd }).stdout, "em-app-app-1\n", "a running Manager is the Manager that qualifies");
	assert.equal(mac.run("epic-manager-pane", ["--hears", "app-1.1", "pm-app"], { cwd }).stdout, "em-app-app-1\n", "a running Manager hears of its Epic");

	const alone = factoryHome();
	const aloneFolder = epic(alone, false);

	assert.equal(alone.run("epic-manager-pane", ["--manager", "app-1.1"], { cwd: aloneFolder }).stdout, "", "a Manager this Mac has no record of does not qualify");
	assert.equal(alone.run("epic-manager-pane", ["--hears", "app-1.1", "pm-app"], { cwd: aloneFolder }).stdout, "pm-app\n", "where no Manager qualifies, the Project Manager hears of the Epic");

	const stoppedOpen = factoryHome();
	const openFolder = stoppedOpen.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	await stopManager(stoppedOpen.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: openFolder, pane: "p1", state: "idle" }));

	assert.equal(stoppedOpen.run("epic-manager-pane", ["--manager", "app-1.1"], { cwd: openFolder }).stdout, "em-app-app-1\n", "a stopped Manager on an Epic that is not closed qualifies");
	assert.equal(stoppedOpen.run("epic-manager-pane", ["--hears", "app-1.1", "pm-app"], { cwd: openFolder }).stdout, "em-app-app-1\n", "a stopped Manager on an open Epic hears of it");

	const stopped = factoryHome();
	const stoppedFolder = stopped.project("app", { beads: [{ id: "app-1", issue_type: "epic", status: "closed" }, { id: "app-1.1", parent: "app-1" }] });
	await stopManager(stopped.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: stoppedFolder, pane: "p1", state: "idle" }));

	assert.equal(stopped.run("epic-manager-pane", ["--manager", "app-1.1"], { cwd: stoppedFolder }).stdout, "", "a stopped Manager on a closed Epic does not qualify");
	assert.equal(stopped.run("epic-manager-pane", ["--hears", "app-1.1", "em-app-app-1"], { cwd: stoppedFolder }).stdout, "pm-app\n", "where the Epic is closed, the Project Manager hears of it");
	assert.equal(stopped.run("epic-manager-pane", ["--hears", "app-9", "em-app-app-1"], { cwd: stoppedFolder }).stdout, "pm-app\n", "where bd names no Epic, the Project Manager hears of it");
});

/** Calls factory_core.managers.bring_back for a label's newest record, as a caller that opens a stopped Manager does. */
const bringBackCall = `import sys
sys.path.insert(0, ${JSON.stringify(join(root, "bin"))})
from factory_core import managers
manager = max((each for each in managers.every() if each.label == sys.argv[1]), key=lambda each: each.started_at)
print(managers.bring_back(manager, asked_as="test"))`;

/** Leaves this process free while it runs, so that two can run at once and a test can answer as herdr's socket. */
const bringBack = async (mac: Home, label: string, env: NodeJS.ProcessEnv = {}): Promise<Answer> => {
	const child = spawn("python3", ["-c", bringBackCall, label], { cwd: mac.home, env: { ...mac.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });

	const [stdout, stderr, status] = await Promise.all([
		text(child.stdout), text(child.stderr),
		new Promise<number | null>((resolve, reject) => {child.once("error", reject); child.once("close", resolve);}),
	]);

	return { status, stdout, stderr };
};

void test("bring_back puts a stopped Project Manager in a tab in the space where its project's Manager runs, --no-focus, on its conversation", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	mac.panesRun();
	mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p2", state: "working" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p2", workspace_id: "w2", tab_id: "t2" }] } }));
	const conversation = join(mac.home, "the-pms.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle", session: conversation }));

	const back = await bringBack(mac, "pm-app");

	assert.equal(back.status, 0, back.stderr);
	assert.equal(back.stdout, "started pm-app\n");
	assert.match(mac.log("herdr"), new RegExp(`^tab create --workspace w2 --cwd ${folder} --label app --no-focus$`, "m"));
	const { args } = mac.started("pm-app");
	assert.equal(args[args.indexOf("--session") + 1], conversation);
});

void test("bring_back uses another running Manager's space when herdr cannot place the Project Manager", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", metadata: { short_name: "quiet drafts" } }] });
	mac.panesRun();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.manager("em-app-app-2", { role: "em", epic: "app-2", branch: "work", folder, pane: "p2", state: "working" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p2", workspace_id: "w2", tab_id: "t2" }] } }));
	const conversation = join(mac.home, "the-managers.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));

	const back = await bringBack(mac, "em-app-app-1");

	assert.equal(back.status, 0, back.stderr);
	assert.equal(back.stdout, "started em-app-app-1\n");
	assert.match(mac.log("herdr"), new RegExp(`^tab create --workspace w2 --cwd ${folder} --label quiet drafts --no-focus$`, "m"));
});

/** Calls factory_core.managers.open_in_new_space without waiting for readiness, as a caller whose line is already safe does. */
const openInNewSpaceCall = `import sys
sys.path.insert(0, ${JSON.stringify(join(root, "bin"))})
from factory_core import managers
print(managers.open_in_new_space(sys.argv[1], sys.argv[2], managers.START, "test", wait=False))`;

const openInNewSpace = (mac: Home, folder: string, label: string): Answer => spawnSync("python3", ["-c", openInNewSpaceCall, folder, label], { cwd: mac.home, env: mac.env, encoding: "utf8" });

void test("on a fresh home the first Manager opened in a new space leaves its start note, so a second line opens no second Manager", async () => {
	// factory new opens a project's first Manager through open_in_new_space directly, not under
	// bring_back's lock, so no lock has made the start-locks folder yet on a fresh home: the note
	// written as the start command is typed is the only thing that stops the next line opening
	// the same Manager again before its record exists.
	const mac = factoryHome();
	const folder = mac.project("app");
	assert.equal(existsSync(join(mac.factory, "start-locks")), false, "a fresh home has no folder for start locks yet");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle" }));

	const opened = openInNewSpace(mac, folder, "pm-app");
	assert.equal(opened.status, 0, opened.stderr);
	assert.equal(opened.stdout, "new-pane\n");
	assert.equal(existsSync(join(mac.factory, "start-locks", "pm-app.starting")), true, "the first start leaves the note that its start is under way");

	const second = mac.run("tell-pm", ["pm-app", "second line"], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);
	assert.match(second.stdout, /pm-app is being started/, "the second line finds the first start under way");
	const asked = mac.log("herdr").split("\n");
	assert.equal(asked.filter((line) => line.startsWith("workspace create")).length, 1, "one space was made");
	assert.equal(asked.filter((line) => line.startsWith("pane run ")).length, 1, "one start was typed");
});

void test("two processes asking for the same stopped Manager at the same moment start it once", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	mac.panesRun();
	mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p2", state: "working" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p2", workspace_id: "w2", tab_id: "t2" }] } }));
	const conversation = join(mac.home, "the-pms.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle", session: conversation }));

	const both = await Promise.all([bringBack(mac, "pm-app"), bringBack(mac, "pm-app")]);

	assert.deepEqual(both.map(({ stdout }) => stdout).sort(), ["pm-app already runs\n", "started pm-app\n"]);
	const made = mac.log("herdr").split("\n");
	assert.equal(made.filter((line) => line.startsWith("tab create")).length, 1, "one tab");
	assert.equal(made.filter((line) => line.startsWith("pane run")).length, 1, "one start at herdr");
});

void test("herdr brings a pane back as the Manager it held last, on its own conversation", () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const session = join(mac.home, "held.jsonl");
	writeFileSync(session, "{}\n");
	mac.manager("pm-app", { role: "pm", folder, pane: "p1", state: "idle", session: join(mac.home, "older.jsonl") });
	mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p1", state: "idle", session });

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

void test("herdr brings a pane back on the older conversation its newest record does not name", async () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const session = join(mac.home, "held.jsonl");
	writeFileSync(session, "{}\n");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p1", state: "idle", session }));
	// A later start in the same pane ends before pi opens a conversation, so its record names none.
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p1", state: "idle" }));
	// A pi that only records how it was started and exits at once, so the resume returns.
	putProgram(join(dirname(mac.home), "bin", "pi"), `#!/usr/bin/env python3
import json, os, sys
label = os.environ["FACTORY_PM_AGENT"]
with open(os.path.join(os.environ["STAND_INS"], f"pi-{label}.json"), "w") as handle:
    json.dump({"args": sys.argv[1:], "env": dict(os.environ), "folder": os.getcwd()}, handle)
`);

	const back = mac.run("manager-resume", [], { env: { HERDR_PANE_ID: "p1" } });

	assert.equal(back.status, 0, back.stderr);
	const { args } = mac.started("pm-app");
	assert.equal(args[args.indexOf("--session") + 1], session, "on the older conversation, the newest one that still exists");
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
	assert.match(answered.stderr, /the answer waits for pm-app/, "standard error says the answer waits");
	assert.match(readFileSync(join(mac.factory, "notices", "pm-app.md"), "utf8"), /\[now\] .*Tonight\./, "the line is in the Notice file");
	assert.match(mac.log("herdr"), /workspace create/);
	assert.match(mac.log("herdr"), /workspace close w-new/);
});

void test("a Manager that is not ready in time and does not run leaves no space behind", () => {
	const mac = factoryHome();
	const folder = askedProject(mac);
	// No pane runs what is typed in it, so no Manager ever starts in the new space.
	const answered = mac.run("factory", ["answer", "app-1", "Tonight."], { cwd: folder, env: { FACTORY_TELL_PM_START_SECONDS: "1" } });

	assert.equal(answered.status, 0, answered.stderr);
	assert.match(answered.stderr, /session did not take its Notices within 1 seconds/);
	assert.match(readFileSync(join(mac.factory, "notices", "pm-app.md"), "utf8"), /\[now\] .*Tonight\./, "the line is in the Notice file");
	assert.match(mac.log("herdr"), /workspace close w-new/);
});

void test("a Manager that runs in its new space but is not ready in time keeps that space", () => {
	const mac = factoryHome();
	const folder = askedProject(mac);
	mac.panesRun();
	// The launcher records its Manager as running in the new pane, then pi stands there without taking its Notices.
	putProgram(join(dirname(mac.home), "bin", "pi"), "#!/bin/sh\nexec sleep 30\n");

	const answered = mac.run("factory", ["answer", "app-1", "Tonight."], { cwd: folder, env: { FACTORY_TELL_PM_START_SECONDS: "5" } });

	assert.equal(answered.status, 0, answered.stderr);
	assert.match(answered.stderr, /session did not take its Notices within 5 seconds/);
	assert.doesNotMatch(mac.log("herdr"), /workspace close/);
	assert.deepEqual(listed(mac).map(({ label, pane }) => [label, pane]), [["pm-app", "new-pane"]]);
});

void test("a line for an Epic whose retired agent's record was set aside at the install, though it is the newer, opens its renamed agent on the planning conversation", async () => {
	// Install sets every em record aside under the retired label and role before anything
	// takes the new name (judged by the install test); the records here are as it leaves
	// them, the set-aside one the newer of the two.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const planning = join(mac.home, "planning.jsonl");
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(planning, "{}\n");
	writeFileSync(retired, "{}\n");
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: planning }));
	await stopManager(mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "work", folder, pane: "p6", state: "idle", session: retired }));

	const told = mac.run("tell-pm", ["app-1", "the retired record is newer"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /^tell-pm: the line is in em-app-app-1's Notice file, and started em-app-app-1 in pane \S+\.\n$/, "the line went to the renamed agent under its new label");
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["the retired record is newer"]);
	assert.match(mac.log("herdr"), new RegExp(`^pane run \\S+ FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=work \\S+ --session ${planning}$`, "m"), "opened on the planning conversation, not the retired agent's newer one");
});

void test("a line for an Epic whose renamed agent has opened once and closed still opens the planning conversation", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const planning = join(mac.home, "planning.jsonl");
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(planning, "{}\n");
	writeFileSync(retired, "{}\n");
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: planning }));
	await stopManager(mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "work", folder, pane: "p6", state: "idle", session: retired }));
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle", session: planning }));

	const told = mac.run("tell-pm", ["app-1", "after the renamed agent closed"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(mac.log("herdr"), new RegExp(`^pane run \\S+ FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=work \\S+ --session ${planning}$`, "m"), "still the planning conversation, though the renamed agent has records of its own now");
});

void test("an Epic with only the retired agent's records, set aside at the install, goes to its Project Manager and opens no retired conversation", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(retired, "{}\n");
	await stopManager(mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "work", folder, pane: "p6", state: "idle", session: retired }));

	const told = mac.run("tell-pm", ["app-1", "only the retired agent ran"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /Epic app-1 has never had a Manager.*pm-app/, "no planning agent ever ran, so the Project Manager is told, as before");
	assert.deepEqual(lines(mac, "pm-app").map((line) => line.slice(17)), ["For Epic app-1: only the retired agent ran"]);
	assert.deepEqual(lines(mac, "em-app-app-1"), [], "no file under the new label is written");
	assert.deepEqual(lines(mac, "retired-em-app-app-1"), [], "and the retired agent's file is not written either");
	assert.doesNotMatch(mac.log("herdr"), /--session/, "no conversation was opened");
});

void test("a line for the old eo label, as a Run started before the install sends it, reaches the renamed agent", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const planning = join(mac.home, "planning.jsonl");
	writeFileSync(planning, "{}\n");
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: planning }));
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p6", state: "idle", session: planning }));

	const told = mac.run("tell-pm", ["--known", "--allow-in-run", "eo-app-app-1", "a Run that started before the install ended"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /started em-app-app-1 in pane \S+/, "the renamed agent was opened for the old label's line");
	assert.deepEqual(lines(mac, "em-app-app-1").map((line) => line.slice(17)), ["a Run that started before the install ended"], "in the renamed agent's Notice file");
	assert.deepEqual(lines(mac, "eo-app-app-1"), [], "not in the old label's file");
	assert.match(mac.log("herdr"), new RegExp(`^pane run \\S+ FACTORY_EM_EPIC=app-1 .* --session ${planning}$`, "m"), "on the planning conversation");
});

void test("a line for the old eo label while its agent still runs under it lands in that file and opens nothing", () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle" });

	const told = mac.run("tell-pm", ["--known", "--allow-in-run", "eo-app-app-1", "while you still run under the old name"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.equal(told.stdout, "", "a running Manager is told nothing");
	assert.deepEqual(lines(mac, "eo-app-app-1").map((line) => line.slice(17)), ["while you still run under the old name"], "in the file the running agent reads");
	assert.equal(mac.log("herdr"), "", "nothing was opened");
});

void test("with the retired agent set aside at the install and the planning agent still running under eo, a line for the Epic goes to the planning agent's file and opens nothing", async () => {
	// After the switch install retired the old agent, so beside the still-running planning
	// agent only its set-aside record stands. The line belongs in the file the planning
	// agent reads, and no second pane is opened beside it.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const planning = join(mac.home, "planning.jsonl");
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(planning, "{}\n");
	writeFileSync(retired, "{}\n");
	mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: planning });
	await stopManager(mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "work", folder, pane: "p6", state: "idle", session: retired }));

	const told = mac.run("tell-pm", ["app-1", "the retired agent is gone"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.equal(told.stdout, "", "the running planning agent is told nothing");
	assert.deepEqual(lines(mac, "eo-app-app-1").map((line) => line.slice(17)), ["the retired agent is gone"], "in the planning agent's Notice file");
	assert.deepEqual(lines(mac, "em-app-app-1"), [], "never in a file under the new label while it still runs under the old");
	assert.equal(mac.log("herdr"), "", "nothing was opened");
});

void test("bring_back for the renamed agent finds it still running under its eo label and opens no second pane", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	mac.panesRun();
	const planning = join(mac.home, "planning.jsonl");
	writeFileSync(planning, "{}\n");
	mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: planning });
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p6", state: "idle", session: planning }));

	const back = await bringBack(mac, "em-app-app-1");

	assert.equal(back.status, 0, back.stderr);
	assert.equal(back.stdout, "em-app-app-1 already runs\n", "the one agent is already up, under its old label");
	assert.doesNotMatch(mac.log("herdr"), /^pane run /m, "no start was typed for a second pane");
});

void test("manager-resume in the retired agent's pane, with both former agents' records, comes back on the planning conversation", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	const planning = join(mac.home, "planning.jsonl");
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(planning, "{}\n");
	writeFileSync(retired, "{}\n");
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: planning }));
	await stopManager(mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "work", folder, pane: "p1", state: "idle", session: retired }));
	putProgram(join(dirname(mac.home), "bin", "pi"), `#!/usr/bin/env python3
import json, os, sys
label = os.environ["FACTORY_PM_AGENT"]
with open(os.path.join(os.environ["STAND_INS"], f"pi-{label}.json"), "w") as handle:
    json.dump({"args": sys.argv[1:], "env": dict(os.environ), "folder": os.getcwd()}, handle)
`);

	const back = mac.run("manager-resume", [], { env: { HERDR_PANE_ID: "p1" } });

	assert.equal(back.status, 0, back.stderr);
	const { args, env } = mac.started("em-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], planning, "the planning conversation, not the retired pane's own");
	assert.equal(env.FACTORY_EM_EPIC, "app-1");
});

void test("manager-resume in a pane whose only record is the retired agent's, set aside at the install, never opens its conversation", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(retired, "{}\n");
	await stopManager(mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "work", folder, pane: "p1", state: "idle", session: retired }));
	putProgram(join(dirname(mac.home), "bin", "pi"), `#!/usr/bin/env python3
import json, os, sys
label = os.environ["FACTORY_PM_AGENT"]
with open(os.path.join(os.environ["STAND_INS"], f"pi-{label}.json"), "w") as handle:
    json.dump({"args": sys.argv[1:], "env": dict(os.environ), "folder": os.getcwd()}, handle)
`);

	const back = mac.run("manager-resume", [], { env: { HERDR_PANE_ID: "p1" } });

	assert.equal(back.status, 0, back.stderr);
	const { args } = mac.started("em-app-app-1");
	assert.equal(args.includes("--session"), false, "no conversation was opened: the retired agent's is never opened again");
});

void test("the planning agent restarted in its own process, then closed, comes back on its current conversation, not an older eo one", async () => {
	// A Manager restarting itself keeps its process, so its record row is updated in place:
	// the running eo row becomes the em row, holding the current conversation, and the
	// older eo conversation still stands in an ended row. The way back must open the
	// current one, the renamed agent's own, not the older eo file.
	const mac = factoryHome();
	mac.panesRun();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const older = join(mac.home, "older.jsonl");
	const current = join(mac.home, "current.jsonl");
	writeFileSync(older, "{}\n");
	writeFileSync(current, "{}\n");
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: older }));
	const stands = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: current });

	// The record calls its self-restart makes: the same process started again, now as em,
	// reporting the conversation it kept.
	const restarted = mac.run("record", ["manager-started", "em-app-app-1", "em", "app-1", "work", folder, String(stands.pid)], { env: { HERDR_PANE_ID: "p5" } });
	assert.equal(restarted.status, 0, restarted.stderr);
	const stated = mac.run("record", ["manager-state", String(stands.pid), "idle", "a-session", current], { env: { HERDR_PANE_ID: "p5" } });
	assert.equal(stated.status, 0, stated.stderr);
	await stopManager(stands);

	const told = mac.run("tell-pm", ["app-1", "come back on your current conversation"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);

	// The pane's start runs in the background: the pi stand-in's capture lands just after.
	const capture = join(dirname(mac.home), "stand-ins", "pi-em-app-app-1.json");

	for (let attempt = 0; attempt < 100 && !existsSync(capture); attempt++) {
		await new Promise((resolve) => {setTimeout(resolve, 50);});
	}

	const { args } = mac.started("em-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], current, "the conversation its self-restart kept, newest among the planning and renamed agent's files");
	assert.doesNotMatch(mac.log("herdr"), new RegExp(older), "never the older eo conversation");
});
