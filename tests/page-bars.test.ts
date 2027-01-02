/**
 * The status page's other screens: Memory and Usage, from the menu bar apps' own snapshots (bars.py in
 * bin/factory_core/page/, drawn by bar.js), and the facts of Runs, from the Factory itself
 * (runs_facts.py there; what its page shows is tests/page-runs-view.test.ts). The example snapshots are
 * bar-kit's own, which every program that draws one tests against.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, loopStep, promised } from "./fixtures/factory-home.ts";
import type { ArchonRun, Bead, Home, Json } from "./fixtures/factory-home.ts";
import { all, button, keyIn, openScreen, seen, tap, the, withClass } from "./fixtures/page-browser.ts";
import type { PageElement } from "./fixtures/page-browser.ts";
import { pause, servePage } from "./fixtures/page-server.ts";
import type { PageServer, RunsData } from "./fixtures/page-server.ts";

type Snapshot = { title: string; label?: { text: string }; sections: Array<{ kind: string; title?: string; subtitle?: string; items?: Array<{ title: string }> }> };

type BarData = { title: string; pages: Array<{ title: string; href: string; current: boolean }>; snapshot: Snapshot | null; message: string | null };

const example = (name: string): string => readFileSync(join(import.meta.dirname, "fixtures", "bar-snapshots", `${name}.json`), "utf8");
const barsFolder = (mac: Home): string => join(mac.home, ".local", "state", "bars");

/** Writes an app's snapshot file, as old as the seconds named. */
const snapshot = (mac: Home, name: string, text: string, old = 0): void => {
	mkdirSync(barsFolder(mac), { recursive: true });
	const file = join(barsFolder(mac), `${name}.json`);
	writeFileSync(file, text);
	utimesSync(file, Date.now() / 1000 - old, Date.now() / 1000 - old);
};

/** An app's program: a shell script that notes each call in <name>.calls, beside the snapshots. */
const program = (mac: Home, name: string, body: string): void => {
	const bin = join(mac.home, ".local", "bin");
	mkdirSync(bin, { recursive: true });
	mkdirSync(barsFolder(mac), { recursive: true });
	writeFileSync(join(bin, name), `#!/bin/sh\necho "$*" >> "${join(barsFolder(mac), `${name}.calls`)}"\n${body}\n`);
	chmodSync(join(bin, name), 0o755);
};

/** A home whose PARTS has these switches on. */
const macWith = (parts: string): Home => {
	const mac = factoryHome();
	mac.profile(`PARTS="${parts}"\n`);

	return mac;
};

/** A home with both apps' pages switched on. */
const macWithPages = (): Home => macWith("memory-page usage-page");

const calls = (mac: Home, name: string): number => {
	const file = join(barsFolder(mac), `${name}.calls`);

	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").length : 0;
};

const barData = async (page: PageServer, path: string): Promise<BarData> => promised<BarData>((await page.ask(`${path}data.json`)).body);
const runsData = async (page: PageServer, query = ""): Promise<RunsData> => promised<RunsData>((await page.ask(`/runs/data.json${query}`)).body);

type Setting = { id: string; value: Json };

/** What the server hands a bar page over for a snapshot. */
const handedOver = (text: string) => () => ({ pages: [], snapshot: promised<object>(text), message: null });

const drawn = async (text: string): Promise<PageElement> => (await openScreen("bar", { "data.json": handedOver(text) }, "http://mac.test/usage/")).body;
const inputIn = (root: PageElement): PageElement => the(root, "an input", (each) => each.tagName === "INPUT");

for (const { path, title, app } of [{ path: "memory", title: "Memory", app: "memory-bar" }, { path: "usage", title: "Usage", app: "usage-bar" }]) {
	void test(`the ${title} page is in the sidebar and answers while its switch is on, and is gone while it is off`, async () => {
		const mac = macWith(`${path}-page`);
		snapshot(mac, app, example(app));
		program(mac, `${app}-config`, `cat <<'END'\n${example("usage-bar-settings")}\nEND`);
		const page = await servePage(mac);
		const inSidebar = async (): Promise<boolean> => (await page.data()).pages?.some((each) => each.title === title) ?? false;
		const addresses = [`/${path}/`, `/${path}/data.json`, `/${path}/settings.json`, `/${path}`];
		const statuses = (): Promise<Array<number>> => Promise.all(addresses.map(async (address) => (await page.ask(address)).status));

		assert.equal(await inSidebar(), true);
		assert.deepEqual(await statuses(), [200, 200, 200, 301]);

		// The app itself, and the other page, are on: neither stands for this page's switch.
		mac.profile(`PARTS="usage-app memory-app ${path === "usage" ? "memory" : "usage"}-page"\n`);
		assert.equal(await inSidebar(), false);
		assert.deepEqual(await statuses(), [404, 404, 404, 404]);
		assert.equal((await page.ask(`/${path}/settings`, { method: "POST", body: "{}" })).status, 405, "and takes no change of settings");
	});
}

void test("with the usage app off and nothing saved, the Usage page shows every login the snapshot program reports", async () => {
	const mac = macWith("usage-page");
	program(mac, "usage-bar-snapshot", `cat <<'END'\n${JSON.stringify({
		schema: "bar-snapshot/1", title: "Usage", sections: ["Claude", "Codex one", "Codex two", "OpenCode Go"].map((title) => ({
			kind: "meters", title, items: [{ id: "five-hour", title: "5 Hour", value: { text: "12% used" }, percent: 12 }],
		})),
	})}\nEND`);
	const page = await servePage(mac);
	const { snapshot: shown } = await barData(page, "/usage/");
	assert.deepEqual(shown?.sections.map((each) => each.title), ["Claude", "Codex one", "Codex two", "OpenCode Go"]);
	const screen = await drawn(JSON.stringify(shown));
	assert.deepEqual(["Claude", "Codex one", "Codex two", "OpenCode Go"].filter((login) => !seen(screen).includes(login)), [], "and each is on the screen");
});

void test("a fresh snapshot is read as it stands, and one that is old or missing is made anew once", async () => {
	const mac = macWithPages();
	program(mac, "memory-bar-snapshot", `cat <<'END'\n${example("memory-bar")}\nEND`);
	snapshot(mac, "memory-bar", example("usage-bar"));
	const page = await servePage(mac);
	assert.deepEqual([(await barData(page, "/memory/")).snapshot?.title, calls(mac, "memory-bar-snapshot")], ["Usage", 0]);
	assert.ok(existsSync(join(barsFolder(mac), "memory-bar.wanted")), "the app is told somebody looks");

	for (const change of [() => { snapshot(mac, "memory-bar", example("usage-bar"), 3600); }, () => { rmSync(join(barsFolder(mac), "memory-bar.json")); }]) {
		change();
		await barData(page, "/memory/");
		assert.equal((await barData(page, "/memory/")).snapshot?.title, "Memory");
	}

	assert.equal(calls(mac, "memory-bar-snapshot"), 1, "one answer serves until it is old itself");
});

void test("the main page never tells an app somebody looks, and does not wait for a slow one", async () => {
	const mac = macWithPages();
	const folder = mac.project("alpha", { beads: [{ id: "alpha-1", issue_type: "epic", parent: "alpha-root" }] });
	const at = new Date().toISOString();
	const pm = mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	assert.equal(mac.run("record", ["manager-state", String(pm.pid), "idle", "pm-session", ""]).status, 0);
	assert.equal(mac.run("record", ["session", "pm-session", "manager", "pm-alpha", folder, "pm", "", "", "", "", "", "opencode-go", "pm-model", "high", String(pm.pid), "x", at, at, at, ""]).status, 0);
	program(mac, "usage-bar-snapshot", `sleep 4; cat <<'END'\n${example("usage-bar")}\nEND`);
	const page = await servePage(mac);
	const began = Date.now();
	const data = await page.data();
	assert.ok(Date.now() - began < 3500, "the providers panel did not wait for the slow snapshot program");
	assert.deepEqual(data.providers, { in_use: [{ name: "opencode-go", section: null }], runs_not_known: false, usage_taken_at: null }, "while the program is still running, the Manager's provider stands with its usage not known");
	assert.ok(!existsSync(join(barsFolder(mac), "usage-bar.wanted")));
});

void test("while an app's snapshot program runs slowly for its own page, the main page is built without waiting for it", async () => {
	const mac = macWithPages();
	mac.project("alpha", { beads: [{ id: "alpha-1", issue_type: "epic", parent: "alpha-root" }] });
	program(mac, "usage-bar-snapshot", `sleep 6; cat <<'END'\n${example("usage-bar")}\nEND`);
	const page = await servePage(mac);
	const ownPage = barData(page, "/usage/");
	await pause(0.6);
	assert.equal(calls(mac, "usage-bar-snapshot"), 1, "the app's own page has its program running");
	const began = Date.now();
	const data = await page.data();
	assert.ok(Date.now() - began < 4000, "the main page did not wait behind the lock the slow program held");
	assert.deepEqual(data.projects.map((each) => each.project), ["alpha"]);
	assert.deepEqual(data.providers, { in_use: [], runs_not_known: false, usage_taken_at: null }, "and the providers panel stands empty rather than waiting behind it");
	assert.equal((await ownPage).snapshot?.title, "Usage", "and the app's own page gets its fresh snapshot when the program answers");
});

void test("a Mac without the app has no such page to open, and one whose app fails says so in a line", async () => {
	const mac = macWithPages();
	const page = await servePage(mac);
	assert.deepEqual((await page.data()).pages?.map((each) => [each.title, each.href, each.current]), [["Main", "./", true], ["Epics", "epics/", false], ["Runs", "runs/", false], ["Settings", "settings/", false]]);

	for (const [what, make] of Object.entries({
		"nothing": () => { program(mac, "memory-bar-snapshot", "true"); }, "a failure": () => { program(mac, "memory-bar-snapshot", "exit 3"); },
		"no snapshot in the file": () => { snapshot(mac, "memory-bar", "{}"); }, "bytes that are no text": () => { program(mac, "memory-bar-snapshot", String.raw`printf '\377\376'`); },
	})) {
		make();
		const answer = await barData(page, "/memory/");
		assert.deepEqual([answer.snapshot, answer.message], [null, "Memory is not available right now."], what);
	}

	assert.deepEqual((await barData(page, "/memory/")).pages.map((each) => [each.title, each.href, each.current]), [["Main", "../", false], ["Epics", "../epics/", false], ["Memory", "../memory/", true], ["Runs", "../runs/", false], ["Settings", "../settings/", false]]);
	const down = await openScreen("bar", { "data.json": () => Promise.reject(new Error("down")) }, "http://mac.test/usage/");
	assert.ok(seen(down.body).includes("Usage is not available right now."));
});

/** A project alpha of one Epic called "runs page", with two Beads, and a Bead under no Epic. */
const alphaBeads: Array<Bead> = [
	{ id: "alpha-1", title: "The Runs page names what is built", issue_type: "epic", parent: "alpha-root", metadata: { short_name: "runs page" } },
	{ id: "alpha-1.1", title: "Every Run is named", parent: "alpha-1" },
	{ id: "alpha-1.2", title: "The page folds", parent: "alpha-1" },
	{ id: "alpha-2", title: "A Bead of its own", parent: "alpha-root" },
];

const going = (id: string, message: string, more: Partial<ArchonRun> = {}): ArchonRun => ({
	id, status: "running", workflow_name: "factory-build", codebase_name: "x/alpha", user_message: message, started_at: "2026-12-25T10:00:00Z", ...more,
});

/** A build of a Bead as `queued` takes it. */
const build = (pane: string, bead: string, from: string) => ({ args: ["run", "factory-build", `${pane} · ${bead}`], folder: from, pane });

/** Asks for starts that have to wait, in this order: each the arguments of `archon workflow`, the folder and the pane. */
const queued = (mac: Home, starts: Array<{ args: Array<string>; folder: string; pane: string }>): void => {
	mac.run("factory", ["pause"]);

	for (const { args, folder, pane } of starts) {
		assert.match(mac.run("run-slots", ["--", "archon", "workflow", ...args], { cwd: folder, env: { FACTORY_PM_AGENT: pane } }).stderr, /queued for a free Run slot/);
	}

	mac.unpause();
};

/** Changes a Bead, which moves the project's store on. */
const change = (mac: Home, folder: string): void => { assert.equal(mac.run("factory", ["ask", "alpha-2", "decision", "--replace", "Which one?"], { cwd: folder }).status, 0); };

/** How often bd was asked for every Bead of a project. */
const lists = (mac: Home): number => mac.log("bd").split("\n").filter((line) => line.startsWith("list --all")).length;

/** The Runs page's facts once they hold every one of these names: a slow bd or Archon leaves ids standing for a moment. */
const onceNamed = async (page: PageServer, ...names: Array<string>): Promise<RunsData> => {
	for (let tries = 0; tries < 100; tries += 1) {
		const data = await runsData(page);

		if (names.every((name) => JSON.stringify(data).includes(name))) {return data;}

		await pause(0.1);
	}

	throw new Error(`the Runs page never named ${names.join(" and ")}`);
};

/** Each project's Runs as a person reads them: the names of those under no Epic, then each Epic's with the names of its own. */
const runNames = (data: RunsData): Array<[string, Array<string | [string, Array<string>]>]> =>
	(data.projects ?? []).map((each) => [each.name, [...each.runs.map((run) => run.title), ...each.epics.map((epic): [string, Array<string>] => [epic.name, epic.runs.map((run) => run.title)])]]);

/** Every Run the page's facts hold. */
const everyRun = (data: RunsData) => (data.projects ?? []).flatMap((each) => [...each.runs, ...each.epics.flatMap((epic) => epic.runs)]);

void test("the Runs page puts every Run under its Epic and project, whichever pane started it, each name once", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: alphaBeads });
	const graph = { working_path: folder, metadata: { terminal_graph: { node_ids: ["work", "review", "land"] } } };
	mac.runs([
		going("run-1", "em-alpha-alpha-1 · alpha-1.1", { ...graph, active_nodes: ["review"] }),
		going("run-2", "em-alpha-alpha-1 · alpha-1.2", { ...graph, status: "paused", question: "Right?" }),
		going("run-3", "em-alpha-alpha-1 · alpha-1", { ...graph, workflow_name: "factory-epic-review" }),
		going("run-4", "em-alpha-alpha-1 · Which feed?\nLook at both.", { ...graph, workflow_name: "factory-research" }),
		going("run-5", "pm-alpha · alpha-2", graph),
		going("run-6", "Compare one · two", { ...graph, workflow_name: "other" }),
	]);

	const step = (node: string, model: string) => mac.run("record", ["session", `s-${node}`, "run-step", "", "alpha", "work", "", "alpha-1.1", "run-1", "factory-build", node, "codex-a", model, "high", "1", "x", "2026-12-25T10:00:00Z", "", "", ""]);

	step("work", "gpt-6.1-lumen");
	step("review", "claude-opus-5-6");
	const page = await servePage(mac);
	const every = await onceNamed(page, "Every Run is named");
	assert.deepEqual(runNames(every), [["alpha", ["Which feed?", "A Bead of its own", "Compare one · two", ["runs page", ["Every Run is named", "Epic review", "The page folds"]]]]]);
	const [building, review, waiting] = every.projects?.[0].epics[0].runs ?? [];
	assert.deepEqual([building.note, building.step, building.on, review.note], ["alpha-1.1 · factory-build", "review", "codex-a/claude-opus-5-6/high", "alpha-1 · factory-epic-review"]);
	const served = JSON.stringify(every.projects);
	assert.deepEqual(["Every Run is named", "runs page", '"alpha"', "alpha-1.1", "The Runs page names"].map((each) => served.split(each).length - 1), [1, 1, 1, 1, 0], "each is written once");
	assert.doesNotMatch(served, /(em|eo|pm)-alpha/, "no pane is named");
	assert.deepEqual([waiting.state, building.state], ["asks", "building"]);
	assert.deepEqual(building.steps, [
		{ name: "work", on: "codex-a/gpt-6.1-lumen/high", role: "work", state: "done" },
		{ name: "review", on: "codex-a/claude-opus-5-6/high", role: "work", state: "now", since: "2026-12-25T10:00:00Z" }, { name: "land", on: "", role: null, state: "next" },
	]);

	// The address no longer narrows the page to one project or Epic: the facts a filtered
	// address once named are every project's Runs, with no filter answered.
	const one = await runsData(page, "?project=alpha&epic=alpha-1");
	assert.deepEqual(["filter" in one, runNames(one)], [false, [["alpha", ["Which feed?", "A Bead of its own", "Compare one · two", ["runs page", ["Every Run is named", "Epic review", "The page folds"]]]]]]);
	assert.deepEqual(runNames(await runsData(page, "?project=nothing")), runNames(every), "an address naming no project shows the same Runs");
});

/** A Mac with one build Run on a step inside its loop, and `session` to record what one of its AI steps runs on. */
function loopRun(step: string, nodes: Array<ReturnType<typeof loopStep>>) {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [{ id: "alpha-1.1" }] });
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	mac.runs([{
		id: "run-1", status: "running", workflow_name: "factory-build", codebase_name: "x/alpha", working_path: folder, started_at: "2026-12-25T10:00:00Z",
		user_message: "em-alpha-alpha-1 · alpha-1.1", active_nodes: ["rounds", `rounds.${step}`], nodes,
		metadata: { terminal_graph: { node_ids: ["bead", "prompts", "rounds", "standards", "land"] }, workflow_source: { root: mac.capturedWorkflow() }, dispatch: { source: "global", pack: "factory", pack_workflow: "factory-build" } },
	}]);
	const session = (node: string, model: string, started: string, role = "work") => mac.run("record", ["session", `s-${node}`, "run-step", "", "alpha", role, "", "alpha-1.1", "run-1", "factory-build", node, "codex-a", model, "high", "1", "x", started, "", "", ""]);

	return { mac, session };
}

void test("the Runs page lists a loop Run's steps inside it in their order, marks done and now, and shows each AI step's model", async () => {
	const { mac, session } = loopRun("spec", [loopStep("work", 2), loopStep("git-config", 2), loopStep("checks", 2), loopStep("work-finished", 2), loopStep("spec", 2, "running", "2026-12-25T11:00:00Z"), loopStep("verdict", 1)]);

	session("rounds.work", "gpt-6.1-lumen", "2026-12-25T09:00:00Z");
	session("rounds.spec", "claude-opus-5-6", "2026-12-25T09:30:00Z");
	const page = await servePage(mac);
	const [building] = everyRun(await runsData(page));
	assert.deepEqual([building.step, building.on], ["spec, round 2", "codex-a/claude-opus-5-6/high"]);
	assert.deepEqual(building.steps.map((each) => [each.name, each.on, each.state]), [
		["bead", "", "done"],
		["prompts", "", "done"],
		["round-open", "", "done"],
		["work", "codex-a/gpt-6.1-lumen/high", "done"],
		["git-config", "", "done"],
		["checks", "", "done"],
		["work-finished", "", "done"],
		["spec", "codex-a/claude-opus-5-6/high", "now"],
		["verdict", "", "next"],
		["standards", "", "next"],
		["land", "", "next"],
	]);
	assert.equal(building.steps.find((each) => each.name === "spec")?.since, "2026-12-25T11:00:00Z", "now counts from this round's step, not its first round's session");
});

void test("the Runs page lists every loop step from a first round still on its work, the ones ahead still to come", async () => {
	const { mac, session } = loopRun("work", [loopStep("work", 1, "running", "2026-12-25T10:05:00Z")]);
	session("rounds.work", "gpt-6.1-lumen", "2026-12-25T10:00:00Z");

	const page = await servePage(mac);
	const [building] = everyRun(await runsData(page));
	assert.deepEqual([building.step, building.on], ["work", "codex-a/gpt-6.1-lumen/high"]);
	assert.deepEqual(building.steps.map((each) => [each.name, each.on, each.state]), [
		["bead", "", "done"],
		["prompts", "", "done"],
		["round-open", "", "done"],
		["work", "codex-a/gpt-6.1-lumen/high", "now"],
		["git-config", "", "next"],
		["checks", "", "next"],
		["work-finished", "", "next"],
		["spec", "", "next"],
		["verdict", "", "next"],
		["standards", "", "next"],
		["land", "", "next"],
	]);
});

void test("the Runs page gives a Run and each of its steps the role its session recorded, and none where the session names none or a role the Factory does not have", async () => {
	const { mac, session } = loopRun("spec", [loopStep("work", 2), loopStep("git-config", 2), loopStep("checks", 2), loopStep("work-finished", 2), loopStep("spec", 2, "running", "2026-12-25T11:00:00Z"), loopStep("verdict", 1)]);
	session("rounds.work", "gpt-6.1-lumen", "2026-12-25T09:00:00Z", "work");
	session("rounds.git-config", "gpt-6.1-lumen", "2026-12-25T09:15:00Z", "standards-review");
	session("rounds.spec", "claude-opus-5-6", "2026-12-25T09:30:00Z", "review");
	session("verdict", "gpt-6.1-lumen", "2026-12-25T09:45:00Z", "");
	const page = await servePage(mac);
	const [building] = everyRun(await runsData(page));
	assert.equal(building.role, "review", "the Run's own line gives its current step's recorded role");
	assert.deepEqual(building.steps.filter((each) => each.on).map((each) => [each.name, each.role ?? null]), [["work", "work"], ["git-config", null], ["spec", "review"], ["verdict", null]], "each step that shows what it runs on gives its session's role, and none where the session names none or a role the Factory does not have");
});

void test("a Run whose Bead cannot be read is named by the Bead's id, and an Epic without a short name by its title", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: alphaBeads });
	const beta = mac.project("beta", { beads: [{ id: "beta-1", title: "The list", issue_type: "epic", parent: "beta-root" }, { id: "beta-1.1", title: "It is sorted", parent: "beta-1" }] });
	writeFileSync(join(alpha, ".beads", "broken"), "");
	mac.runs([
		going("run-1", "em-alpha-alpha-1 · alpha-1.1", { working_path: alpha }),
		going("run-2", "em-beta-beta-1 · beta-1.1", { working_path: beta }), going("run-3", "em-beta-beta-1 · beta-1.9", { working_path: beta }),
	]);
	const page = await servePage(mac);
	const data = await onceNamed(page, "It is sorted");
	assert.deepEqual(runNames(data), [["alpha", ["alpha-1.1"]], ["beta", ["beta-1.9", ["The list", ["It is sorted"]]]]]);
	assert.equal(data.projects?.[0].runs[0].note, "factory-build", "the id is written once");
	assert.deepEqual((await page.data()).projects.find((each) => each.project === "alpha")?.runs?.map((each) => each.title), ["alpha-1.1"]);
});

void test("the Runs page answers within seconds while bd hangs, and has the names once it answers", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: alphaBeads });
	change(mac, folder);
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ list: 5 }));
	mac.runs([going("run-1", "em-alpha-alpha-1 · alpha-1.1", { working_path: folder })]);
	const page = await servePage(mac);
	const began = Date.now();
	assert.deepEqual(runNames(await runsData(page)), [["alpha", ["alpha-1.1"]]]);
	assert.ok(Date.now() - began < 4500);
	await onceNamed(page, "Every Run is named");
	assert.equal(lists(mac), 1, "the polls meanwhile waited on the one read");
});

void test("polls of the Runs page read a project's Beads again only once one changed", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: alphaBeads });
	mac.runs([going("run-1", "em-alpha-alpha-1 · alpha-1.1", { working_path: folder })]);
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "0" });
	change(mac, folder);
	await onceNamed(page, "Every Run is named");
	await runsData(page);
	await runsData(page);
	assert.equal(lists(mac), 1);
	await page.data();
	assert.equal(lists(mac), 1, "the main page names its Runs from the same reading");
	change(mac, folder);
	await runsData(page);
	assert.equal(lists(mac), 2);
});

void test("with an Archon that never answers, the Runs page answers within the page's limit and says Archon could not be read", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [{ id: "alpha-1" }] });
	mac.stand("archon-hang-args", "workflow runs --all");
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "1" });
	const began = Date.now();
	const data = await runsData(page);
	assert.ok(Date.now() - began < 4000, "the answer did not wait for a hanging listing");
	assert.deepEqual([data.projects, /Archon could not be read/.test(data.message ?? "")], [null, true]);
});

void test("the first answer of the Runs page says which Run waits for him without making the main page's picture", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [{ id: "alpha-1" }] });
	mac.project("beta", { beads: [{ id: "beta-1" }] });
	const run = { status: "paused", workflow_name: "factory-build", codebase_name: "x/alpha", working_path: folder, started_at: "2026-12-25T10:00:00Z" };
	mac.runs([{ ...run, id: "run-1", user_message: "pm-alpha · alpha-1", question: "Right?" }, { ...run, id: "run-2", user_message: "pm-alpha · alpha-1" }]);
	const page = await servePage(mac);
	assert.deepEqual(everyRun(await runsData(page)).map((each) => [each.id, each.state]), [["run-1", "asks"], ["run-2", "paused"]], "one paused for another reason asks nothing");
	assert.equal(mac.log("bd").trim().split("\n").length, 1, "only the Beads of the project that has Runs were read, and every project's are for a picture of the main page");
});

void test("while one project's gates cannot be read, another project's Run whose question was answered no longer waits for him", async () => {
	const mac = factoryHome();
	const run = (name: string) => ({ id: `run-${name}`, status: "paused", workflow_name: "factory-build", codebase_name: `x/${name}`, working_path: mac.project(name, { beads: [{ id: `${name}-1` }] }), user_message: `pm-${name} · ${name}-1`, started_at: "2026-12-25T10:00:00Z" });
	const [alpha, beta] = [run("alpha"), run("beta")];
	mac.runs([{ ...alpha, question: "Alpha?" }, { ...beta, question: "Beta?" }]);
	const page = await servePage(mac);
	const states = async () => everyRun(await runsData(page)).map((each) => [each.id, each.state]);
	assert.deepEqual(await states(), [["run-alpha", "asks"], ["run-beta", "asks"]]);
	mac.stand("archon-broken", "alpha");
	mac.runs([alpha, beta]);
	assert.deepEqual(await states(), [["run-alpha", "asks"], ["run-beta", "paused"]]);
});

void test("the Runs page names the builds that wait for their turn as it names Runs, in their order, and what holds them back", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: alphaBeads });
	const worktree = join(mac.home, "epics", "alpha-1");
	mac.git(folder, "worktree", "add", "-q", "--detach", worktree);
	const beta = mac.project("beta", { beads: [{ id: "beta-1", title: "Beta's own", parent: "beta-root" }] });
	mac.runs([]);
	const gone = join(mac.home, "epics", "gone");
	mac.git(folder, "worktree", "add", "-q", "--detach", gone);
	queued(mac, [
		build("em-alpha-alpha-1", "alpha-1.2", worktree),
		build("pm-beta", "beta-1", beta),
		{ args: ["run", "factory-research", "pm-beta · Which feed?"], folder: beta, pane: "pm-beta" },
		{ args: ["resume", "1234"], folder: beta, pane: "pm-beta" },
		build("em-alpha-alpha-1", "alpha-1.1", gone),
	]);
	rmSync(gone, { recursive: true });
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder: worktree });
	const page = await servePage(mac);
	await onceNamed(page, "The page folds", "Beta's own");

	const waits = async (query = "") => {
		const { starts, held_back } = await runsData(page, query);

		return [held_back, starts?.map((each) => [each.place, each.title, each.project, each.epic, each.note])];
	};

	const [first, last] = [[1, "The page folds", "alpha", "runs page", "alpha-1.2 · factory-build"], [5, "Every Run is named", "alpha", "runs page", "alpha-1.1 · factory-build"]];
	assert.deepEqual(await waits(), ["", [first, [2, "Beta's own", "beta", "", "beta-1 · factory-build"], [3, "Which feed?", "beta", "", "factory-research"], [4, "resume of Run 1234", "beta", "", ""], last]], "one whose folder leads to no project is of its Manager's");
	mac.run("factory", ["pause", "the Mac is needed"]);

	for (const query of ["?project=alpha", "?project=alpha&epic=alpha-1"]) {
		assert.deepEqual(await waits(query), ["the Factory is paused: the Mac is needed", [first, [2, "Beta's own", "beta", "", "beta-1 · factory-build"], [3, "Which feed?", "beta", "", "factory-research"], [4, "resume of Run 1234", "beta", "", ""], last]], "the address no longer narrows the waiting builds either");
	}

	assert.match(mac.run("factory", ["runs"]).stdout, /waiting 4 {2}resume of Run 1234: .*\nwaiting 5 {2}factory-build Run for Bead alpha-1\.1: .*\nnothing that waits may start now: the Factory is paused: the Mac is needed/);
});

void test("a resumed Run that waits for its turn is named as Runs are, with its Workflow, once Archon has said what it is", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: alphaBeads });
	const stopped = { working_path: folder, status: "failed" };
	mac.runs([
		going("11111111-build", "em-alpha-alpha-1 · alpha-1.1", stopped),
		going("22222222-review", "em-alpha-alpha-1 · alpha-1", { ...stopped, workflow_name: "factory-epic-review" }),
	]);
	mac.run("factory", ["pause", "the Mac is needed"]);

	for (const run of ["11111111-build", "22222222-review"]) {
		const { stderr } = mac.run("run-slots", ["--", "archon", "workflow", "resume", run], { cwd: folder });
		assert.match(stderr, /queued for a free Run slot/);
	}

	const page = await servePage(mac);
	const { starts } = await onceNamed(page, "Every Run is named", "Epic review");
	assert.deepEqual(starts?.map((each) => [each.title, each.project, each.epic, each.note]), [
		["Every Run is named", "alpha", "runs page", "alpha-1.1 · factory-build"],
		["Epic review", "alpha", "runs page", "alpha-1 · factory-epic-review"],
	]);
});

void test("figures, meters, lists and links are drawn from the example snapshots, and a notice in its colour", async () => {
	const memory = await drawn(example("memory-bar"));
	const figures = withClass(memory, "snapshot-figure").map((each) => seen(each));
	assert.deepEqual([figures[0], figures.at(-1)], [["Memory Used", "47.21 GB"], ["Total CPU Used", "46%"]]);
	assert.deepEqual(withClass(memory, "snapshot-row").map((each) => seen(each)).slice(0, 3), [["Safari Web Content", "1.2 GB"], ["WindowServer", "812.4 MB"], ["kernel_task", "Unavailable"]]);
	assert.ok(withClass(memory, "snapshot-label")[0].className.includes("snapshot-color-yellow"));

	const usage = await drawn(example("usage-bar"));
	const [first] = withClass(usage, "snapshot-meter");
	assert.deepEqual(seen(first).slice(0, 2), ["5 Hour", "12% used"]);
	assert.equal(withClass(first, "snapshot-meter-fill")[0].attributes.get("style"), "width:12%");
	assert.equal(withClass(usage, "snapshot-meter").length - withClass(usage, "snapshot-meter-fill").length, 1, "a meter nobody could read draws no bar");
	assert.equal(the(usage, "a link", (each) => each.tagName === "A" && each.textContent.startsWith("OpenAI status")).href, "https://status.openai.com/");

	const [notice] = withClass(await drawn(JSON.stringify({ title: "Usage", sections: [{ kind: "notice", color: "red", text: "Codex could not be read" }] })), "snapshot-notice");
	assert.deepEqual([notice.textContent, notice.className.includes("snapshot-color-red")], ["Codex could not be read", true]);
});

void test("a time ticks in the words every app uses", async () => {
	const { cases } = promised<{ cases: Array<{ direction: string; seconds: number; text: string }> }>(example("ticking-time"));
	const now = Date.now();

	const items = cases.map(({ direction, seconds }, place) => ({
		name: `case ${place}`, value: direction === "down" ? { until: new Date(now + seconds * 1000 + 750).toISOString() } : { since: new Date(now - seconds * 1000).toISOString() },
	}));

	const body = await drawn(JSON.stringify({ title: "Times", sections: [{ kind: "figures", items }] }));
	assert.deepEqual(withClass(body, "snapshot-value").map((each) => each.textContent), cases.map((each) => each.text));
});

void test("only a full web address opens", async () => {
	const items = ["https://example.test/a", "../relative/", "//example.test/b", "javascript:alert(1)"].map((url) => ({ title: url, url }));
	const body = await drawn(JSON.stringify({ title: "Links", sections: [{ kind: "links", items }] }));
	assert.deepEqual(withClass(body, "snapshot-link").map((each) => [each.textContent, each.tagName]), [["https://example.test/a", "A"], ["../relative/", "SPAN"], ["//example.test/b", "SPAN"], ["javascript:alert(1)", "SPAN"]]);
});

void test("a list is searched as the person types, and a refresh keeps the words and the keyboard", async () => {
	const screen = await openScreen("bar", { "data.json": handedOver(example("memory-bar")) }, "http://mac.test/memory/");
	const search = withClass(screen.body, "snapshot-search")[0];
	const shown = () => withClass(screen.body, "snapshot-row").filter((each) => !each.hidden).map((each) => seen(each)[0]);
	const before = shown();
	search.value = "wIndow";
	search.focus();
	search.oninput?.();
	assert.deepEqual(shown(), ["WindowServer"]);
	await screen.refresh();
	assert.deepEqual([shown(), screen.document.activeElement === search], [["WindowServer"], true]);
	search.value = "";
	search.oninput?.();
	assert.deepEqual(shown(), before);
});

void test("an app's settings open in a window with each kind of control, and go back to the app's own program", async () => {
	const settings = promised<{ fields: Array<Setting> }>(example("usage-bar-settings"));

	const screen = await openScreen("bar", {
		"data.json": handedOver(example("usage-bar")), "settings.json": () => ({ settings, message: null }), "settings": () => ({ settings, message: "Settings saved." }),
	}, "http://mac.test/usage/");

	const panel = screen.document.getElementById("settings-window");
	assert.ok(panel);
	assert.equal(panel.hidden, true);
	await tap(the(screen.body, "the settings button", (each) => each.attributes.get("id") === "settings-button"));
	const field = (id: string) => the(panel, id, (each) => each.attributes.get("data-field") === id);
	assert.ok(seen(panel).includes("Usage Bar Settings"));
	await tap(the(panel, "a way to move Codex up", (each) => each.attributes.get("aria-label") === "Move Codex up"));
	inputIn(the(panel, "OpenRouter", (each) => each.attributes.get("data-choice") === "openrouter")).checked = false;
	the(field("labelProvider"), "its choice", (each) => each.tagName === "SELECT").value = "codex";
	inputIn(field("showUnavailable")).checked = true;
	inputIn(field("refreshSeconds")).value = "600";
	await tap(button(withClass(field("links"), "settings-entry")[1], "Remove"));
	await tap(button(field("links"), "Add entry"));
	const added = withClass(field("links"), "settings-entry").at(-1);
	assert.ok(added);
	const boxes = all(added).filter((each) => each.tagName === "INPUT");
	[boxes[0].value, boxes[1].value] = ["News", "https://example.test/"];
	await tap(button(panel, "Save settings"));
	const [saved] = screen.sent;
	const { providers, labelProvider, showUnavailable, refreshSeconds, links, ...untouched } = promised<{ values: Record<string, Json> }>(JSON.stringify(saved.body)).values;
	assert.deepEqual([saved.path, saved.key, { providers, labelProvider, showUnavailable, refreshSeconds, links }], ["settings", keyIn("bar"), {
		providers: ["claude", "codex", "opencode-go"], labelProvider: "codex", showUnavailable: true, refreshSeconds: 600,
		links: [{ title: "OpenRouter", url: "https://openrouter.ai/activity" }, { title: "News", url: "https://example.test/" }],
	}]);
	assert.deepEqual(untouched, Object.fromEntries(settings.fields.filter((each) => each.id in untouched).map((each) => [each.id, each.value])), "what nobody changed goes back as it was");
	assert.ok(seen(panel).includes("Settings saved."));
	await tap(button(panel, "Close"));
	assert.equal(panel.hidden, true);
});

void test("a change of settings needs the person's key, and the app's program accepts it or says why not", async () => {
	const mac = macWithPages();
	snapshot(mac, "usage-bar", example("usage-bar"));
	const page = await servePage(mac);
	assert.doesNotMatch((await page.ask("/usage/")).body, /id="settings-button"/, "no program, no button");
	program(mac, "usage-bar-config", `[ "$1" = get ] || cat > "$0.given"\ncat <<'END'\n${example("usage-bar-settings")}\nEND`);
	assert.match((await page.ask("/usage/")).body, /id="settings-button"/);
	assert.match((await page.ask("/usage/settings.json")).body, /Usage Bar Settings/);
	const before = calls(mac, "usage-bar-config");
	assert.equal((await page.act("/usage/settings", { values: { refreshSeconds: 600 } }, { "X-Hub-Key": "" })).status, 403);
	assert.equal((await page.act("/usage/settings", {})).status, 400);
	assert.equal(calls(mac, "usage-bar-config"), before);
	assert.deepEqual(await page.act("/usage/settings", { values: { refreshSeconds: 600 } }), { status: 200, message: "Settings saved." });
	assert.deepEqual(JSON.parse(readFileSync(join(mac.home, ".local", "bin", "usage-bar-config.given"), "utf8")), { schema: "bar-config/1", values: { refreshSeconds: 600 } });
	program(mac, "usage-bar-config", `echo '{"error":{"text":"It must step by 60 seconds."}}'; exit 1`);
	assert.deepEqual(await page.act("/usage/settings", { values: { refreshSeconds: 90 } }), { status: 409, message: "It must step by 60 seconds." });
	program(mac, "usage-bar-config", "exit 1");
	assert.match((await page.ask("/usage/settings.json")).body, /Usage settings are not available right now\./);
});
