/**
 * Who runs on this Mac (factory_core/managers.py over factory_core/record.py), and how the programs
 * that need a Manager find one, write to one and bring one back: `factory managers`, `factory
 * restart`, `factory spaces`, pm-find-manager, epic-owner-pane, manager-resume and tell-pm.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { text } from "node:stream/consumers";
import { after, test } from "node:test";
import { factoryHome, promised, root, stopManager } from './fixtures/factory-home.ts';
import type { Answer, Home } from './fixtures/factory-home.ts';
import { programsStarted } from "./fixtures/programs-started.ts";

type Row = { label: string; role: string; project: string; epic: string; pane: string; pid: number; state: string; model: string };

const listed = (mac: Home): Array<Row> => promised<Array<Row>>(mac.run("factory", ["managers", "--json"]).stdout);

const lines = (mac: Home, label: string): Array<string> => {
	const file = join(mac.factory, "notices", `${label}.md`);

	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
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

void test("--now stands in the line after its date, in any order with the other options, and only when given", () => {
	const mac = factoryHome();
	const cwd = epic(mac);

	for (const options of [["--now"], ["--now", "--known"], ["--known", "--now"], []]) {
		const told = mac.run("tell-pm", [...options, "eo-app-app-1", "Stop."], { cwd });
		assert.equal(told.status, 0, told.stderr);
	}

	const [plain, ...now] = lines(mac, "eo-app-app-1").toReversed();
	assert.match(plain ?? "", /^\d{4}-\d\d-\d\d \d\d:\d\d Stop\.$/);
	assert.equal(now.length, 3);

	for (const line of now) {assert.match(line, /^\d{4}-\d\d-\d\d \d\d:\d\d \[now\] Stop\.$/);}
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

void test("bring_back puts a stopped Epic Manager in a split below its running Owner, --no-focus, on its conversation", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	mac.panesRun();
	mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p1", state: "idle" });
	const conversation = join(mac.home, "the-ems.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p6", state: "idle", session: conversation }));

	const back = await bringBack(mac, "em-app-app-1");

	assert.equal(back.status, 0, back.stderr);
	assert.equal(back.stdout, "started em-app-app-1\n");
	assert.match(mac.log("herdr"), new RegExp(`^pane split p1 --direction down --cwd ${folder} --no-focus$`, "m"));
	assert.doesNotMatch(mac.log("herdr"), /pane swap/, "it stays below its Owner");
	const { args, env } = mac.started("em-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], conversation);
	assert.equal(env.FACTORY_EM_EPIC, "app-1");
});

void test("bring_back starts a stopped Owner on its conversation even when herdr refuses to put it above its Epic Manager, and says where it stands", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", metadata: { short_name: "quiet drafts" } }] });
	mac.panesRun();
	mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p2", state: "working" });
	const conversation = join(mac.home, "the-owners.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));
	mac.stand("swap-broken", "");

	const back = await bringBack(mac, "eo-app-app-1");

	assert.equal(back.status, 0, back.stderr);
	assert.equal(back.stdout, "started eo-app-app-1, but it stands below em-app-app-1 because herdr would not put it above: swap refused\n");
	const { args } = mac.started("eo-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], conversation, "it started on its conversation all the same");
});

void test("bring_back uses another running Manager's space when herdr cannot place the Project Manager", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", metadata: { short_name: "quiet drafts" } }] });
	mac.panesRun();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.manager("em-app-app-2", { role: "em", epic: "app-2", branch: "work", folder, pane: "p2", state: "working" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p2", workspace_id: "w2", tab_id: "t2" }] } }));
	const conversation = join(mac.home, "the-owners.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));

	const back = await bringBack(mac, "eo-app-app-1");

	assert.equal(back.status, 0, back.stderr);
	assert.equal(back.stdout, "started eo-app-app-1\n");
	assert.match(mac.log("herdr"), new RegExp(`^tab create --workspace w2 --cwd ${folder} --label quiet drafts --no-focus$`, "m"));
});

/** Answers herdr's socket method pane.focus for one test, recording the pane it was asked to focus. */
const socketFocus = async (): Promise<{ path: string; asked: Array<string> }> => {
	// A short path: unix socket paths are capped near 104 bytes, and the pretend home's is longer.
	const folder = mkdtempSync("/tmp/factory-herdr-");
	after(() => {rmSync(folder, { recursive: true, force: true });});
	const path = join(folder, "s");

	const asked: Array<string> = [];

	const server = createServer((socket) => {
		let buffered = "";

		socket.on("data", (chunk) => {
			buffered += chunk;

			for (const line of buffered.split("\n").filter(Boolean)) {
				const request = promised<{ id?: string; method?: string; params?: { pane_id?: string } }>(line);
				asked.push(`${request.method ?? ""} ${request.params?.pane_id ?? ""}`.trim());
				socket.write(`${JSON.stringify({ id: request.id ?? null, result: { type: "pane_info" } })}\n`);
			}

			buffered = "";
		});
	});

	await new Promise<void>((resolve) => {server.listen(path, resolve);});

	after(() => {server.close();});

	return { path, asked };
};

void test("bring_back puts the focus back on the exact pane the person was in, a third pane of the Epic's tab", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", metadata: { short_name: "quiet drafts" } }] });
	mac.panesRun();
	mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p2", state: "working" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [
		{ pane_id: "p2", workspace_id: "w1", tab_id: "t1" },
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: true },
	] } }));
	const conversation = join(mac.home, "the-owners.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));
	const herdrSocket = await socketFocus();

	const back = await bringBack(mac, "eo-app-app-1", { HERDR_SOCKET_PATH: herdrSocket.path });

	assert.equal(back.stdout, "started eo-app-app-1\n", back.stderr);
	assert.match(mac.log("herdr"), /^pane swap --source-pane p2 --target-pane split-pane$/m, "the Epic Manager is the swap's source");
	assert.deepEqual(herdrSocket.asked, ["pane.focus p7"], "the exact pane is focused again over the socket");
});

void test("bring_back keeps the focus in the Owner's new pane when the person is already in it", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", metadata: { short_name: "quiet drafts" } }] });
	mac.panesRun();
	mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p2", state: "working" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [
		{ pane_id: "p2", workspace_id: "w1", tab_id: "t1" },
		{ pane_id: "split-pane", workspace_id: "w1", tab_id: "t1", focused: true },
	] } }));
	const conversation = join(mac.home, "the-owners.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: conversation }));
	const herdrSocket = await socketFocus();

	const back = await bringBack(mac, "eo-app-app-1", { HERDR_SOCKET_PATH: herdrSocket.path });

	assert.equal(back.stdout, "started eo-app-app-1\n", back.stderr);
	assert.match(mac.log("herdr"), /^pane swap --source-pane split-pane --target-pane p2$/m, "the person's own pane is the swap's source, so the swap focuses where he already is");
	assert.deepEqual(herdrSocket.asked, ["pane.focus split-pane"]);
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
	mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p1", state: "idle", session });

	// The launcher it becomes stops at once where no Profile stands, and says which launcher it is.
	rmSync(join(mac.home, ".config", "factory", "profile"));
	const back = mac.run("manager-resume", [], { env: { HERDR_PANE_ID: "p1" } });
	assert.match(back.stderr, /start: no Profile at/);

	const unknown = mac.run("manager-resume", [], { env: { HERDR_PANE_ID: "p9" } });
	assert.equal(unknown.status, 1);
	assert.match(unknown.stderr, /names no Manager for pane p9/);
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
