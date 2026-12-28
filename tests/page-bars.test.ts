/**
 * The status page's other screens: Runs, from the Factory itself, and Memory and Usage, from the menu
 * bar apps' own snapshots (bars.py and runs_page.py in bin/factory_core/page/, drawn by bar.js). The
 * example snapshots are bar-kit's own, which every program that draws one tests against.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, loopStep, promised } from "./fixtures/factory-home.ts";
import type { Home, Json } from "./fixtures/factory-home.ts";
import { all, button, keyIn, openScreen, seen, tap, the, withClass } from "./fixtures/page-browser.ts";
import type { PageElement } from "./fixtures/page-browser.ts";
import { servePage } from "./fixtures/page-server.ts";
import type { PageServer } from "./fixtures/page-server.ts";

type Snapshot = { title: string; label?: { text: string }; sections: Array<{ kind: string; title?: string; subtitle?: string; items?: Array<Item> }> };

type Item = { id: string; title: string; detail?: string; children?: Array<{ title: string; detail?: string; value?: { text: string; since?: string } }>; actions?: Array<{ url: string; serverLink?: boolean }> };

type BarData = { title: string; pages: Array<{ title: string; href: string; current: boolean }>; snapshot: Snapshot | null; message: string | null; filter: { project?: string; pane?: string } | null };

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

const barData = async (page: PageServer, path: string): Promise<BarData> => promised<BarData>((await page.ask(`${path.split("?")[0]}data.json${path.includes("?") ? `?${path.split("?")[1]}` : ""}`)).body);

type Setting = { id: string; value: Json };

/** What the server hands a bar page over for a snapshot. */
const handedOver = (text: string) => () => ({ pages: [], snapshot: promised<object>(text), message: null, filter: null });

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
	mac.project("alpha", { beads: [{ id: "alpha-1", issue_type: "epic", parent: "alpha-root" }] });
	program(mac, "usage-bar-snapshot", `sleep 4; cat <<'END'\n${example("usage-bar")}\nEND`);
	const page = await servePage(mac);
	const began = Date.now();
	await page.data();
	assert.ok(Date.now() - began < 3500);
	assert.ok(!existsSync(join(barsFolder(mac), "usage-bar.wanted")));
});

void test("a Mac without the app has no such page to open, and one whose app fails says so in a line", async () => {
	const mac = macWithPages();
	const page = await servePage(mac);
	assert.deepEqual((await page.data()).pages?.map((each) => [each.title, each.href, each.current]), [["Main", "./", true], ["Runs", "runs/", false]]);

	for (const [what, make] of Object.entries({
		"nothing": () => { program(mac, "memory-bar-snapshot", "true"); }, "a failure": () => { program(mac, "memory-bar-snapshot", "exit 3"); },
		"no snapshot in the file": () => { snapshot(mac, "memory-bar", "{}"); }, "bytes that are no text": () => { program(mac, "memory-bar-snapshot", String.raw`printf '\377\376'`); },
	})) {
		make();
		const answer = await barData(page, "/memory/");
		assert.deepEqual([answer.snapshot, answer.message], [null, "Memory is not available right now."], what);
	}

	assert.deepEqual((await barData(page, "/memory/")).pages.map((each) => [each.title, each.href, each.current]), [["Main", "../", false], ["Memory", "../memory/", true], ["Runs", "../runs/", false]]);
	const down = await openScreen("bar", { "data.json": () => Promise.reject(new Error("down")) }, "http://mac.test/usage/");
	assert.ok(seen(down.body).includes("Usage is not available right now."));
});

void test("a Manager on the main page carries what is left of the login it runs on, when the app reads that login", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [{ id: "alpha-1", issue_type: "epic", parent: "alpha-root" }] });
	snapshot(mac, "usage-bar", example("usage-bar"));
	const page = await servePage(mac);

	for (const [login, left] of [["claude-bridge", [88, 60]], ["opencode-go", [96, 82]], ["codex:seat@example.com", [38, 69]], ["unknown", null]] as const) {
		const pm = mac.manager("pm-alpha", { role: "pm", folder, state: "idle", session: "/a" });
		const at = new Date().toISOString();
		assert.equal(mac.run("record", ["session", "a-session", "manager", "pm-alpha", folder, "pm", "", "", "", "", "", login, "some-model", "high", String(pm.pid), "x", at, at, at, ""]).status, 0);
		const facts = await page.until(`the login ${login}`, (data) => (data.projects[0].manager?.model === `${login}/some-model` ? data.projects[0].manager : false));
		assert.deepEqual(facts.usage ? [facts.usage.five_hour?.left, facts.usage.weekly?.left] : null, left, login);
	}
});

void test("the Runs page groups every Run under its project and Manager, waiting ones first, each with its steps and its question", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [{ id: "alpha-1.1" }, { id: "alpha-1.2" }] });
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	const run = { workflow_name: "factory-build", codebase_name: "x/alpha", working_path: folder, started_at: "2026-12-25T10:00:00Z", metadata: { terminal_graph: { node_ids: ["work", "review", "land"] } } };
	mac.runs([
		{ ...run, id: "run-1", status: "running", user_message: "em-alpha-alpha-1 · alpha-1.1", active_nodes: ["review"] },
		{ ...run, id: "run-2", status: "paused", user_message: "em-alpha-alpha-1 · alpha-1.2", question: "Right?" },
		{ ...run, id: "run-3", status: "running", user_message: "pm-alpha · Which feed?", workflow_name: "factory-research" },
	]);

	const step = (node: string, model: string) => mac.run("record", ["session", `s-${node}`, "run-step", "", "alpha", "work", "", "alpha-1.1", "run-1", "factory-build", node, "codex-a", model, "high", "1", "x", "2026-12-25T10:00:00Z", "", "", ""]);

	step("work", "gpt-6.1-lumen");
	step("review", "claude-opus-5-6");
	const page = await servePage(mac);
	const every = await barData(page, "/runs/");
	assert.deepEqual(every.snapshot?.sections.map((each) => [each.title, each.subtitle, each.items?.map((item) => [item.title, item.detail])]), [
		["alpha", "em-alpha-alpha-1", [["factory-build · alpha-1 · alpha-1.2", undefined], ["factory-build · alpha-1 · alpha-1.1", "review · codex-a/claude-opus-5-6/high"]]],
		["alpha", "pm-alpha", [["factory-research", undefined]]],
	]);
	const [waiting, building] = every.snapshot?.sections[0].items ?? [];
	assert.deepEqual(waiting.actions?.map((each) => [each.url, each.serverLink]), [["../#ask-run-2", true]], "the waiting Run opens its question on the main page");
	assert.deepEqual(building.children?.map((each) => [each.title, each.detail, each.value?.text]), [["work", "· codex-a/gpt-6.1-lumen/high", "done"], ["review", "· codex-a/claude-opus-5-6/high", "now"], ["land", undefined, undefined]]);
	assert.equal(every.snapshot?.label?.text, "▶ 3");

	const one = await barData(page, "/runs/?project=alpha&pane=pm-alpha");
	assert.deepEqual([one.filter, one.snapshot?.label?.text, one.snapshot?.sections.map((each) => each.subtitle)], [{ project: "alpha", pane: "pm-alpha" }, "▶ 1", ["pm-alpha"]]);
	assert.deepEqual([(await barData(page, "/runs/?project=nothing")).snapshot].map((each) => [each?.label?.text, each?.sections]), [["Nothing is building", []]]);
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
	const session = (node: string, model: string, started: string) => mac.run("record", ["session", `s-${node}`, "run-step", "", "alpha", "work", "", "alpha-1.1", "run-1", "factory-build", node, "codex-a", model, "high", "1", "x", started, "", "", ""]);

	return { mac, session };
}

void test("the Runs page lists a loop Run's steps inside it in their order, marks done and now, and shows each AI step's model", async () => {
	const { mac, session } = loopRun("spec", [loopStep("work", 2), loopStep("git-config", 2), loopStep("checks", 2), loopStep("work-finished", 2), loopStep("spec", 2, "running", "2026-12-25T11:00:00Z"), loopStep("verdict", 1)]);

	session("rounds.work", "gpt-6.1-lumen", "2026-12-25T09:00:00Z");
	session("rounds.spec", "claude-opus-5-6", "2026-12-25T09:30:00Z");
	const page = await servePage(mac);
	const every = await barData(page, "/runs/");
	const [building] = every.snapshot?.sections[0].items ?? [];
	assert.equal(building.detail, "spec, round 2 · codex-a/claude-opus-5-6/high");
	assert.deepEqual(building.children?.map((each) => [each.title, each.detail, each.value?.text]), [
		["bead", undefined, "done"],
		["prompts", undefined, "done"],
		["work", "· codex-a/gpt-6.1-lumen/high", "done"],
		["git-config", undefined, "done"],
		["checks", undefined, "done"],
		["work-finished", undefined, "done"],
		["spec", "· codex-a/claude-opus-5-6/high", "now"],
		["verdict", undefined, undefined],
		["standards", undefined, undefined],
		["land", undefined, undefined],
	]);
	assert.deepEqual(building.children?.find((each) => each.title === "spec")?.value, { text: "now", since: "2026-12-25T11:00:00Z" }, "now counts from this round's step, not its first round's session");
});

void test("the Runs page lists every loop step from a first round still on its work, the ones ahead unmarked", async () => {
	const { mac, session } = loopRun("work", [loopStep("work", 1, "running", "2026-12-25T10:05:00Z")]);
	session("rounds.work", "gpt-6.1-lumen", "2026-12-25T10:00:00Z");

	const page = await servePage(mac);
	const every = await barData(page, "/runs/");
	const [building] = every.snapshot?.sections[0].items ?? [];
	assert.equal(building.detail, "work · codex-a/gpt-6.1-lumen/high");
	assert.deepEqual(building.children?.map((each) => [each.title, each.detail, each.value?.text]), [
		["bead", undefined, "done"],
		["prompts", undefined, "done"],
		["work", "· codex-a/gpt-6.1-lumen/high", "now"],
		["git-config", undefined, undefined],
		["checks", undefined, undefined],
		["work-finished", undefined, undefined],
		["spec", undefined, undefined],
		["verdict", undefined, undefined],
		["standards", undefined, undefined],
		["land", undefined, undefined],
	]);
});

void test("the Runs page names the builds that wait for their turn, and what holds them back", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	mac.runs([]);
	const queue = join(mac.factory, "run-queue");
	mkdirSync(queue);

	for (const [order, pane, bead] of [[1, "em-alpha-alpha-1", "alpha-1.1"], [2, "pm-beta", ""]] as const) {
		writeFileSync(join(queue, `0000000${order}-${process.pid}`), JSON.stringify({ state: "waiting", pid: process.pid, order, pane, bead, workflow: bead ? "factory-build" : "", description: "resume Run" }));
	}

	const page = await servePage(mac);
	const waits = async (address: string) => (await barData(page, address)).snapshot?.sections.map((each) => [each.title, each.subtitle, each.items?.map((item) => [item.title, item.detail])]);
	assert.deepEqual(await waits("/runs/"), [["Waiting to start", "", [["factory-build · alpha-1.1", "em-alpha-alpha-1"], ["resume Run", "pm-beta"]]]]);
	mac.run("factory", ["pause", "the Mac is needed"]);
	assert.deepEqual(await waits("/runs/?project=alpha"), [["Waiting to start", "the Factory is paused: the Mac is needed", [["factory-build · alpha-1.1", "em-alpha-alpha-1"]]]]);
	assert.match(mac.run("factory", ["runs"]).stdout, /waiting 2 {2}resume Run: It was queued before the update, so it goes ahead of every start queued since\. Its Epic is P2 and the piece is P2\.\nnothing that waits may start now: the Factory is paused: the Mac is needed/);
});

void test("the filter a Runs page was opened with is shown, and one tap takes it away", async () => {
	const answer = { pages: [], snapshot: { title: "Runs", sections: [] }, message: null, filter: { project: "alpha", pane: "pm-alpha" } };
	const screen = await openScreen("bar", { "data.json": () => answer }, "http://mac.test/hub/runs/?project=alpha&pane=pm-alpha");
	assert.deepEqual(screen.asked, ["/hub/runs/data.json?project=alpha&pane=pm-alpha"]);
	assert.ok(seen(screen.body).includes("Showing only alpha · pm-alpha Runs"));
	assert.equal(the(screen.body, "the way back", (each) => each.textContent === "Show all Runs").href, "http://mac.test/hub/runs/");
});

void test("figures, meters, lists, groups, links and notices are drawn from the example snapshots", async () => {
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

	const runs = await drawn(example("archon-bar"));
	const waiting = withClass(runs, "snapshot-group-item")[0];
	assert.ok(["factory", "fac-example", "waiting 3m", "Approve landing the change?", "Muse Spark · max"].every((each) => seen(waiting).includes(each)), String(seen(waiting)));
	assert.deepEqual(withClass(runs, "snapshot-group-title-struck").map((each) => each.textContent), ["review"]);
	assert.ok(withClass(runs, "snapshot-notice")[0].className.includes("snapshot-color-red"));
	assert.equal(the(runs, "a Run's link", (each) => each.tagName === "A" && each.textContent === "Open this Run").href, "https://example.invalid/runs/run-example-waiting");
	assert.doesNotMatch(runs.textContent, /Approve and land the change/, "what only the app itself can do is not offered");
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

void test("only a full web address opens, or a link the server itself added", async () => {
	const addresses = ["https://example.test/a", "../relative/", "//example.test/b", "javascript:alert(1)"];
	const items = [{ title: "One", actions: addresses.map((url) => ({ kind: "link", label: url, url })) }, { title: "Two", actions: [{ kind: "link", label: "joined", url: "../#ask-1", serverLink: true }] }];
	const body = await drawn(JSON.stringify({ title: "Links", sections: [{ kind: "groups", items }] }));
	assert.deepEqual(withClass(body, "snapshot-action").map((each) => [each.textContent, each.tagName]), [["https://example.test/a", "A"], ["../relative/", "SPAN"], ["//example.test/b", "SPAN"], ["javascript:alert(1)", "SPAN"], ["joined", "A"]]);

	const mac = macWithPages();
	snapshot(mac, "memory-bar", JSON.stringify({ schema: "bar-snapshot/1", title: "Memory", sections: [{ kind: "groups", items: [{ title: "One", actions: [{ kind: "link", url: "../#x", serverLink: true }] }] }] }));
	assert.doesNotMatch(JSON.stringify(await barData(await servePage(mac), "/memory/")), /serverLink/, "and an app cannot pass its own link for the server's");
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
