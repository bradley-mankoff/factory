/**
 * The status page's server and the facts it serves (bin/factory_core/page/): what each project's
 * section says, how it stays right while bd or Archon is slow or broken, what the person may do from
 * it, and who counts as the person. What the browser draws from the facts is tests/page-view.test.ts.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { PROFILE_ENDING_DEMOS_LINK, factoryHome, root } from "./fixtures/factory-home.ts";
import type { ArchonRun, Bead, Home } from "./fixtures/factory-home.ts";
import { asksOf, pause, servePage } from "./fixtures/page-server.ts";
import type { Ask, PageData, PageServer, Run } from "./fixtures/page-server.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const notices = (mac: Home, pane: string): string => {
	try {
		return readFileSync(join(mac.factory, "notices", `${pane}.md`), "utf8");
	} catch {
		return "";
	}
};

const bead = (mac: Home, project: string, id: string): Bead => {
	const found = mac.beads(project).find((each) => each.id === id);
	assert.ok(found, `${project} holds ${id}`);

	return found;
};

const epic = (id: string, more: Partial<Bead> = {}): Bead => ({ id, title: `Epic ${id}`, issue_type: "epic", parent: `${id.split("-")[0]}-root`, ...more });
const task = (id: string, more: Partial<Bead> = {}): Bead => ({ id, title: `Bead ${id}`, issue_type: "task", ...more });

/** A Run line as the main page is given it. */
const line = (each: Run): Array<string> => [each.title, each.epic, each.detail, each.note];

/** Puts an Ask as a Manager does. */
const ask = (mac: Home, folder: string, id: string, kind: string, question: string, pane = ""): void => {
	const asked = mac.run("factory", ["ask", id, kind, question], { cwd: folder, env: pane ? { FACTORY_PM_AGENT: pane } : {} });
	assert.equal(asked.status, 0, asked.stderr);
};

/** The round the page tests ask with its parts: Q4 to Q6, its last question's text left out. */
const pageRound = {
	heading: "Round 2",
	questions: [
		{ number: 4, title: "Which feed ships first?", text: "The archive has fast set.", recommended: "Ship the archive first" },
		{ number: 5, title: "What is it called?", text: "There is room for one name.", recommended: "Keep the plain name" },
		{ number: 6, title: "When does it arrive?", recommended: "From the first day" },
	],
};

/** Puts a grilling round Ask with its parts, as a Manager does. */
const askRound = (mac: Home, folder: string, id: string, pane = ""): void => {
	const asked = mac.run("factory", ["ask", id, "grilling", "--round"], { cwd: folder, env: pane ? { FACTORY_PM_AGENT: pane } : {}, input: JSON.stringify(pageRound) });
	assert.equal(asked.status, 0, asked.stderr);
};

const run = (id: string, project: string, more: Partial<ArchonRun> = {}): ArchonRun => ({
	id, status: "running", workflow_name: "factory-build", codebase_name: `someone/${project}`, started_at: "2026-12-25T10:00:00Z", ...more,
});

/** Makes calls to a project's bd take this many seconds, or answer at once again. */
const slow = (folder: string, calls: Record<string, number>): void => { writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify(calls)); };

const askOn = (data: PageData, project: string, id: string): Ask | undefined => asksOf(data, project).find((each) => each.bead === id);

/** What names one question in an answer the page sends, as the page now shows it: its project, Bead, Run and id. */
const shownOn = async (page: PageServer, project: string, id: string): Promise<{ project: string; bead: string; run: string | null; ask: string }> => {
	const shown = askOn(await page.data(), project, id);
	assert.ok(shown?.id, `the page shows a question on ${id}, with its id`);

	return { project, bead: id, run: shown.run, ask: shown.id };
};

void test("each project with something open or going has a section, in the person's order, each Run under the Epic that holds its Bead and each question under its Manager", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { priority: 2, beads: [epic("alpha-1", { title: "The mobile page", metadata: { short_name: "mobile page" } }), task("alpha-1.1", { parent: "alpha-1" }), epic("alpha-2"), task("alpha-2.1", { parent: "alpha-2" })] });
	mac.project("Zulu", { priority: 0, beads: [epic("Zulu-1")] });
	mac.project("beta", { priority: 0, due: "2099-01-01", beads: [epic("beta-1"), epic("beta-2", { status: "closed" })] });
	const gamma = mac.project("gamma", { priority: 1, beads: [task("gamma-1")] });
	mac.project("quiet", { priority: 0, beads: [epic("quiet-1", { status: "closed" })] });
	mac.manager("pm-alpha", { role: "pm", folder: alpha, state: "idle", session: "/a/session" });
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder: alpha, state: "working" });
	mac.runs([
		run("run-build", "alpha", { user_message: "em-alpha-alpha-1 · alpha-1.1", active_nodes: ["work"] }),
		run("run-question", "alpha", { user_message: "pm-alpha · Which feed is best?", workflow_name: "factory-research" }),
		run("run-review", "alpha", { user_message: "eo-alpha-alpha-1 · alpha-1", workflow_name: "factory-epic-review" }),
		run("run-other-epic", "alpha", { user_message: "em-alpha-alpha-1 · alpha-2.1" }),
		run("run-elsewhere", "not-listed", { user_message: "pm-not-listed · other-1" }),
		run("run-gate", "gamma", { status: "paused", user_message: "pm-gamma · gamma-1", working_path: gamma, question: "Does it look right?" }),
	]);
	const session = ["s-1", "run-step", "", "alpha", "work", "alpha-1", "alpha-1.1", "run-build", "factory-build", "work", "codex-a", "gpt-6.1-lumen", "high", "1", "x", "2026-12-25T10:00:00Z", "", "", ""];
	assert.equal(mac.run("record", ["session", ...session]).status, 0);
	ask(mac, alpha, "alpha-1", "decision", "Should the second Bead start today?", "em-alpha-alpha-1");

	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual(data.counts, { projects: 2, ems: 1, runs: 5 }, "a Run of a project this Mac does not list counts nowhere");
	assert.deepEqual(
		data.projects.map((each) => [each.project, each.priority, each.due ?? null, each.open_epics, each.em_count, each.run_count]),
		[["beta", 0, "2099-01-01", 1, 0, 0], ["Zulu", 0, null, 1, 0, 0], ["gamma", 1, null, 0, 0, 1], ["alpha", 2, null, 2, 1, 4]],
	);

	const [first] = data.projects.slice(-1);
	assert.deepEqual(first.runs?.map(line), [["Which feed is best?", "", "", "factory-research"], ["Bead alpha-2.1", "Epic alpha-2", "", "alpha-2.1 · factory-build"]], "a Run of no Epic, or of one with no section, stands at the project's own level");
	const [manager] = first.epic_managers;
	assert.deepEqual([manager.epic_title, manager.run_count, manager.asks.map((each) => each.question)], ["The mobile page", 2, ["Should the second Bead start today?"]]);
	assert.deepEqual(manager.runs?.map(line), [["Bead alpha-1.1", "", "work · codex-a/gpt-6.1-lumen/high", "alpha-1.1 · factory-build"], ["Epic review", "", "", "alpha-1 · factory-epic-review"]], "each of an Epic's Runs stands under it, whichever pane started it");
	assert.doesNotMatch(JSON.stringify([first.runs, manager.runs]), /(em|eo|pm)-alpha/);
	assert.deepEqual(asksOf(data, "gamma").map((each) => [each.kind, each.run, each.question]), [["gate", "run-gate", "Does it look right?"]]);
});

void test("while Archon cannot be read the page still shows the Managers and the questions, and the Runs page says so", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	ask(mac, folder, "alpha-1", "decision", "Which one?", "em-alpha-alpha-1");
	mac.stand("archon-broken", "");
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual([data.counts, asksOf(data, "alpha").length], [{ projects: 1, ems: 1, runs: 0 }, 1]);
	assert.deepEqual([data.runs_building, data.projects_going], [null, null], "what goes now is not known while Archon cannot be read, not stated as a number");
	assert.match((await page.ask("/runs/data.json")).body, /Archon could not be read/);
});

void test("the project's priority is its root Bead's, never that of another Bead carrying the label", async () => {
	const mac = factoryHome();
	mac.project("alpha", { priority: 3, beads: [task("alpha-1", { labels: ["project-root"], priority: 0, parent: "alpha-2" }), epic("alpha-2")] });
	const page = await servePage(mac);
	assert.equal((await page.data()).projects[0].priority, 3);
	const changed = await page.act("/priority", { project: "alpha", priority: 1 });
	assert.deepEqual([changed.status, bead(mac, "alpha", "alpha-root").priority, bead(mac, "alpha", "alpha-1").priority], [200, 1, 0]);
	assert.equal((await page.data()).projects[0].priority, 1, "the next poll shows it");
});

void test("a spec-review question brings its Spec and a landing question its closed Beads and branch", async () => {
	const mac = factoryHome();

	const folder = mac.project("alpha", { beads: [
		epic("alpha-1", { description: "# The page\n\nWhat it does." }),
		epic("alpha-2", { labels: ["epic-branch:alpha-2-the-list"] }),
		task("alpha-2.2", { parent: "alpha-2", status: "closed", title: "Second" }), task("alpha-2.1", { parent: "alpha-2", status: "closed", title: "First" }),
		task("alpha-2.3", { parent: "alpha-2" }), task("alpha-2.1.1", { parent: "alpha-2.1", status: "closed" }),
	] });

	ask(mac, folder, "alpha-1", "spec-review", "Approve this Spec?");
	ask(mac, folder, "alpha-2", "landing", "Land it?");
	ask(mac, folder, "alpha-root", "landing", "Move develop onto main?");
	const data = await (await servePage(mac)).data();
	assert.equal(askOn(data, "alpha", "alpha-1")?.spec, "# The page\n\nWhat it does.");
	const landing = askOn(data, "alpha", "alpha-2");
	assert.deepEqual([landing?.closed_beads?.map((each) => each.title).sort(), landing?.change_branch], [["First", "Second"], "alpha-2-the-list"]);
	assert.equal(askOn(data, "alpha", "alpha-root")?.change_branch, "develop");
});

void test("the server reads nothing until the page asks, and builds at most once in its cache's length", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.runs([]);
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "60" });
	const reads = () => mac.log("archon").split("\n").filter((line) => line.includes("--status")).length;
	assert.equal(reads(), 0);
	await page.data();
	const once = reads();
	await Promise.all([page.data(), page.data(), page.data()]);
	assert.ok(once > 0);
	assert.equal(reads(), once);
});

void test("a new question shows at once though a build waits on slow gates, and stays when that older build ends", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-2")] });
	const page = await servePage(mac);
	await page.data();
	mac.stand("archon-slow", "3");
	await pause(0.6);
	await page.data();
	const began = Date.now();
	ask(mac, folder, "alpha-2", "decision", "Now?");
	await page.until("the new question", (data) => askOn(data, "alpha", "alpha-2"));
	assert.ok(Date.now() - began < 3000, "it did not wait for the build");

	while (Date.now() - began < 5000) {
		assert.ok(askOn(await page.data(), "alpha", "alpha-2"), "and it stays");
		await pause(0.2);
	}
});

void test("one project's slow Beads hold up neither the page nor another project's question", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	const beta = mac.project("beta", { beads: [epic("beta-1")] });
	const page = await servePage(mac);
	await page.data();
	slow(alpha, { comments: 6 });
	ask(mac, alpha, "alpha-1", "decision", "Slow?");
	ask(mac, beta, "beta-1", "decision", "Quick?");
	const began = Date.now();
	const first = await page.data();
	assert.ok(Date.now() - began < 4000, "a poll waits two seconds at most");
	assert.ok(askOn(first, "beta", "beta-1") ?? await page.until("the quick project's question", (data) => askOn(data, "beta", "beta-1"), 3));
});

void test("a project whose Beads cannot be listed keeps its place, its questions and what each is judged by, and an answered one leaves", async () => {
	const mac = factoryHome();

	const folder = mac.project("alpha", { priority: 1, due: "2099-01-01", beads: [
		epic("alpha-1", { description: "The Spec." }), epic("alpha-2", { labels: ["epic-branch:the-branch"] }), task("alpha-2.1", { parent: "alpha-2", status: "closed", title: "Done" }),
	] });

	ask(mac, folder, "alpha-1", "spec-review", "Approve?");
	ask(mac, folder, "alpha-2", "landing", "Land?");
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1" });
	await page.data();
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	slow(folder, { list: 4, show: 4 });
	ask(mac, folder, "alpha-2.1", "decision", "And this?");
	const data = await page.until("the question asked while the list is cut off", (each) => (askOn(each, "alpha", "alpha-2.1") ? each : false));
	assert.deepEqual([data.projects[0].priority, data.projects[0].due, data.projects[0].open_epics], [1, "2099-01-01", 2]);
	assert.equal(askOn(data, "alpha", "alpha-1")?.spec, "The Spec.");
	assert.deepEqual([askOn(data, "alpha", "alpha-2")?.closed_beads, askOn(data, "alpha", "alpha-2")?.change_branch], [[{ id: "alpha-2.1", title: "Done" }], "the-branch"]);
	assert.equal(mac.run("factory", ["answer", "--yes", "alpha-2", "Yes"], { cwd: folder }).status, 0);
	await page.until("the answered question gone", (each) => !askOn(each, "alpha", "alpha-2") && askOn(each, "alpha", "alpha-1"));
});

void test("what a question is judged by is said to be unread when no read of it ever ended", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1", { description: "The Spec." }), epic("alpha-2", { labels: ["epic-branch:the-branch"] })] });
	ask(mac, folder, "alpha-1", "spec-review", "Approve?");
	ask(mac, folder, "alpha-2", "landing", "Land?");
	slow(folder, { list: 4, show: 4 });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1" });
	const data = await page.data();
	assert.match(askOn(data, "alpha", "alpha-1")?.spec ?? "", /could not be read/);
	assert.equal(askOn(data, "alpha", "alpha-2")?.landing_context_unread, true);
	slow(folder, {});
	const read = await page.until("the branch once it can be read", (each) => (askOn(each, "alpha", "alpha-2")?.change_branch ? each : false));
	assert.deepEqual([askOn(read, "alpha", "alpha-1")?.spec, askOn(read, "alpha", "alpha-2")?.landing_context_unread], ["The Spec.", false]);
});

void test("a question whose words cannot be read again stays as it was shown, while another's answer takes that one away", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "The slow one?");
	ask(mac, folder, "alpha-2", "decision", "The other?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1" });
	const other = await shownOn(page, "alpha", "alpha-2");
	slow(folder, { "comments alpha-1": 4 });
	assert.equal((await page.act("/answer", { ...other, answer: "Yes." })).status, 200);
	await page.until("the answered question gone", (data) => !askOn(data, "alpha", "alpha-2") && askOn(data, "alpha", "alpha-1")?.question === "The slow one?");
	const again = await page.act("/answer", { ...other, answer: "Yes." });
	assert.deepEqual([again.status, /no longer open/.test(again.message)], [409, true]);
});

void test("gates Archon cannot list stay as they were shown, for that project alone", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [task("alpha-1")] });
	const beta = mac.project("beta", { beads: [task("beta-1")] });
	const waiting = run("gate-a", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: alpha, question: "Alpha?" });
	mac.runs([waiting, run("gate-b", "beta", { status: "paused", user_message: "pm-beta · beta-1", working_path: beta, question: "Beta?" })]);
	const page = await servePage(mac);
	assert.equal(asksOf(await page.data(), "beta").length, 1);
	mac.stand("archon-broken", "alpha");
	mac.runs([waiting]);
	const data = await page.until("beta's answered gate gone", (each) => (asksOf(each, "beta").length === 0 ? each : false));
	assert.deepEqual(asksOf(data, "alpha").map((each) => each.question), ["Alpha?"]);
});

void test("gates stay as they were shown while the paused Runs cannot be read", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	mac.runs([run("gate-a", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Alpha?" })]);
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "0" });
	assert.equal(asksOf(await page.data(), "alpha").length, 1);
	mac.stand("archon-broken", "");
	const kept = await page.until("a picture made without Archon", (each) => (each.counts.runs === 0 ? each : false));
	assert.deepEqual(asksOf(kept, "alpha").map((each) => each.question), ["Alpha?"]);
	mac.runs([]);
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));
	await page.until("the answered gate gone", (each) => asksOf(each, "alpha").length === 0);
});

void test("a question's comments and Spec are read once while no Bead changes, and again in the next picture after one does", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1", { description: "The Spec." }), task("alpha-2")] });
	ask(mac, folder, "alpha-1", "spec-review", "Approve?");
	ask(mac, folder, "alpha-2", "decision", "Which one?");
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "0" });
	const reads = () => ["comments alpha-1 ", "comments alpha-2 ", "show alpha-1 "].map((call) => mac.log("bd").split("\n").filter((line) => line.startsWith(call)).length);
	// Only the read of the Runs going asks for the pending ones with their steps, and it does once a picture.
	const pictures = () => mac.log("archon").split("\n").filter((line) => line.includes('"pending"') && line.includes('"--verbose"')).length;

	/** Polls until the server has made this many more whole pictures. */
	const more = async (count: number): Promise<PageData> => {
		const enough = pictures() + count;

		return page.until("more pictures", (data) => (pictures() >= enough ? data : false));
	};

	const before = reads();
	await page.data();
	await more(3);
	assert.deepEqual(reads(), before.map((count) => count + 1));
	assert.equal(mac.run("factory", ["ask", "alpha-2", "decision", "--replace", "And now?"], { cwd: folder }).status, 0);
	// Waited for, because a poll that has waited its two seconds for the re-read serves the last build.
	await page.until("the replaced question", (data) => askOn(data, "alpha", "alpha-2")?.question === "And now?");
	// A picture under way while the question was replaced may read once more, so the count starts after it.
	await more(3);
	const replaced = reads();
	assert.ok(replaced.every((count, index) => count > before[index] + 1), "all are read again once a Bead changed");
	const data = await more(3);
	assert.deepEqual([askOn(data, "alpha", "alpha-2")?.question, askOn(data, "alpha", "alpha-1")?.spec], ["And now?", "The Spec."]);
	assert.deepEqual(reads(), replaced, "and not again while none changes");
});

void test("a read of comments that failed is tried again in the next picture, though no Bead changed", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1", { description: "The Spec." })] });
	ask(mac, folder, "alpha-1", "spec-review", "Approve?");
	slow(folder, { comments: 4, show: 4 });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1", HUB_CACHE_SECONDS: "0" });
	assert.equal(askOn(await page.data(), "alpha", "alpha-1"), undefined);
	slow(folder, { show: 4 });
	await page.until("the question, its Spec unread", (data) => /could not be read/.test(askOn(data, "alpha", "alpha-1")?.spec ?? ""));
	slow(folder, {});
	await page.until("its Spec", (data) => askOn(data, "alpha", "alpha-1")?.spec === "The Spec.");
});

void test("a change of priority bd does not finish is refused in time, and says so", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { priority: 2, beads: [epic("alpha-1")] });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1" });
	await page.data();

	for (const [call, words] of [["update", /did not answer in time/], ["list", /could not be read/]] as const) {
		// A comment moves the store on, so the server has to list the Beads again.
		mac.run("factory", ["ask", "alpha-1", "decision", "--replace", `While ${call} is slow?`], { cwd: folder });
		slow(folder, { [call]: 5 });
		const refused = await page.act("/priority", { project: "alpha", priority: 1 });
		assert.deepEqual([refused.status, words.test(refused.message)], [502, true], refused.message);
	}
});

void test("a build that began before a change does not put the old order back", async () => {
	const mac = factoryHome();
	mac.project("alpha", { priority: 2, beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	await page.data();
	mac.stand("archon-slow", "2");
	await pause(0.6);
	await page.data();
	const began = Date.now();
	assert.equal((await page.act("/priority", { project: "alpha", priority: 0 })).status, 200);

	while (Date.now() - began < 4000) {
		assert.equal((await page.data()).projects[0].priority, 0);
		await pause(0.2);
	}
});

void test("an answer reaches the Bead word for word, with the yes or no that was tapped, and its Manager is told", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?", "em-alpha-alpha-1");
	ask(mac, folder, "alpha-2", "spec-review", "Approve?", "eo-alpha-alpha-2");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	mac.manager("eo-alpha-alpha-2", { role: "eo", epic: "alpha-2", folder, state: "idle" });
	const page = await servePage(mac);
	const words = "The second one.\n\nIt can't wait: \"now\" is fine.";
	assert.equal((await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: words })).status, 200);
	assert.equal((await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-2"), answer: "Yes", decision: "yes" })).status, 200);
	const answered = bead(mac, "alpha", "alpha-1");
	assert.ok(answered.labels?.includes("answered") && answered.comments?.at(-1)?.text.includes(words));
	assert.match(bead(mac, "alpha", "alpha-2").comments?.at(-1)?.text ?? "", /yes/i);
	assert.match(notices(mac, "em-alpha-alpha-1"), /The second one\./);
	assert.equal(asksOf(await page.data(), "alpha").length, 0, "the next poll shows neither");
});

void test("a round and a landing's change ride through the page's facts as round and change, beside the readable question", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	askRound(mac, folder, "alpha-1");
	const landed = mac.run("factory", ["ask", "alpha-2", "landing", "--change", "https://example.test/pull/42", "Land it?"], { cwd: folder });
	assert.equal(landed.status, 0, landed.stderr);

	const data = await (await servePage(mac)).data();
	assert.deepEqual(askOn(data, "alpha", "alpha-1")?.round, {
		heading: "Round 2",
		questions: [
			{ number: 4, title: "Which feed ships first?", text: "The archive has fast set.", recommended: "Ship the archive first" },
			{ number: 5, title: "What is it called?", text: "There is room for one name.", recommended: "Keep the plain name" },
			{ number: 6, title: "When does it arrive?", text: "", recommended: "From the first day" },
		],
	}, "the round rides through as its parts");
	assert.match(askOn(data, "alpha", "alpha-1")?.question ?? "", /Which feed ships first\?/, "beside its readable question");
	assert.deepEqual([askOn(data, "alpha", "alpha-2")?.change, askOn(data, "alpha", "alpha-2")?.question], ["https://example.test/pull/42", "Land it?"], "the landing's change rides through beside its question");
});

void test("a gate's record on a Bead where a question waits leaves that question on the page", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?");
	ask(mac, folder, "alpha-1", "gate", "Does it look right?");
	assert.equal(bead(mac, "alpha", "alpha-1").comments?.length, 2, "the record is written");
	const page = await servePage(mac);
	assert.deepEqual(asksOf(await page.data(), "alpha").map((each) => [each.kind, each.question]), [["decision", "Which one?"]]);
});

void test("a second landing Ask on the same Bead that names no change does not carry the first Ask's change", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	const first = mac.run("factory", ["ask", "alpha-1", "landing", "--change", "https://example.test/pull/42", "Land one?"], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);
	const page = await servePage(mac);
	assert.equal(askOn(await page.data(), "alpha", "alpha-1")?.change, "https://example.test/pull/42");
	const second = mac.run("factory", ["ask", "alpha-1", "landing", "--replace", "Move develop onto main?"], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);

	const shown = await page.until("the second landing question", (data) => {
		const now = askOn(data, "alpha", "alpha-1");

		return now?.question === "Move develop onto main?" ? now : false;
	});

	assert.equal(shown.change, undefined, "no change was given for this Ask, so none of an earlier Ask's may ride along");
});

void test("answers posted to the page's server reach the Bead and the asking Manager by number, his words unchanged and Q5 left open", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	askRound(mac, folder, "alpha-1", "em-alpha-alpha-1");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	const page = await servePage(mac);

	const posted = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answers: [{ number: 4, yes: true }, { number: 6, words: "Call it Archive" }] });
	assert.equal(posted.status, 200, posted.message);
	const answered = bead(mac, "alpha", "alpha-1");
	assert.match(answered.comments?.at(-1)?.text ?? "", /Q4: yes\. Q5: left open\. Q6: Call it Archive\./, "the Bead's comment says each answer by number");
	assert.doesNotMatch(answered.comments?.at(-1)?.text ?? "", /no, Call it Archive/, "his words stand as he typed them");
	assert.match(notices(mac, "em-alpha-alpha-1"), /Q4: yes\. Q5: left open\. Q6: Call it Archive\./, "the asking Manager's Notice says the same");
	assert.equal(asksOf(await page.data(), "alpha").length, 0, "the next poll shows it answered");
});

void test("answers posted for a number the round does not hold are refused with nothing written", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	askRound(mac, folder, "alpha-1");
	const page = await servePage(mac);

	const refused = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answers: [{ number: 9, yes: true }] });

	assert.deepEqual([refused.status, /Q9/.test(refused.message)], [409, true], refused.message);
	assert.deepEqual([bead(mac, "alpha", "alpha-1").labels, bead(mac, "alpha", "alpha-1").comments?.length], [["waiting-on-human"], 1]);
});

void test("a gate takes a tap: yes approves it, no sends it back with the words, and words alone are refused", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2")] });
	const gate = (id: string, on: string) => run(id, "alpha", { status: "paused", user_message: `em-alpha-alpha-9 · ${on}`, working_path: folder, question: "Does it look right?" });
	mac.runs([gate("gate-1", "alpha-1"), gate("gate-2", "alpha-2")]);
	mac.manager("em-alpha-alpha-9", { role: "em", epic: "alpha-9", folder, state: "idle" });
	const page = await servePage(mac);
	const [first, second] = [await shownOn(page, "alpha", "alpha-1"), await shownOn(page, "alpha", "alpha-2")];
	const words = await page.act("/answer", { ...first, answer: "Looks good, ship it" });
	assert.equal(words.status, 400);
	assert.equal(asksOf(await page.data(), "alpha").length, 2);
	assert.equal((await page.act("/answer", { ...first, answer: "Yes", decision: "yes" })).status, 200);
	assert.equal((await page.act("/answer", { ...second, answer: "Make it blue", decision: "no" })).status, 200);
	const calls = mac.log("archon");
	assert.match(calls, /"approve", "gate-1"/);
	assert.match(calls, /"reject", "gate-2", "--reason", "Make it blue"/);
	assert.match(notices(mac, "em-alpha-alpha-9"), /gate-1/);
});

void test("an answer with the id of a question since replaced is refused, and one with no id asks for a reload, each with nothing written", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?");
	const page = await servePage(mac);
	const { ask: earlier, ...unnamed } = await shownOn(page, "alpha", "alpha-1");
	assert.equal(mac.run("factory", ["ask", "alpha-1", "spec-review", "--replace", "May I build it?"], { cwd: folder }).status, 0);
	const replaced = await page.act("/answer", { ...unnamed, ask: earlier, answer: "yes", decision: "yes" });
	assert.deepEqual([replaced.status, /the question has changed or is no longer open/.test(replaced.message)], [409, true], replaced.message);
	const old = await page.act("/answer", { ...unnamed, answer: "yes", decision: "yes" });
	assert.deepEqual([old.status, /reload the page/i.test(old.message)], [400, true], old.message);
	assert.deepEqual([bead(mac, "alpha", "alpha-1").labels, bead(mac, "alpha", "alpha-1").comments?.length], [["waiting-on-human"], 2], "only the two questions stand on the Bead");
});

void test("a tap for an earlier gate leaves the later gate on the same Run waiting, and the page's next poll shows the later one", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	const gateAt = (paused: string, question: string) => { mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, started_at: paused, question })]); };

	gateAt("2026-12-26T10:00:00.000Z", "Is the first demo right?");
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "60" });
	const earlier = await shownOn(page, "alpha", "alpha-1");
	gateAt("2026-12-26T10:20:00.000Z", "Is the second demo right?");
	assert.equal((await page.act("/answer", { ...earlier, answer: "yes", decision: "yes" })).status, 409);
	assert.doesNotMatch(mac.log("archon"), /"approve"/);
	assert.equal(askOn(await page.data(), "alpha", "alpha-1")?.question, "Is the second demo right?");
});

void test("an answer to a question on a Bead is recorded while Archon does not answer, whatever its words", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "When?");
	ask(mac, folder, "alpha-2", "decision", "Approve or reject?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac);
	const [when, which] = [await shownOn(page, "alpha", "alpha-1"), await shownOn(page, "alpha", "alpha-2")];
	mac.stand("archon-slow", "60");
	const began = Date.now();
	assert.equal((await page.act("/answer", { ...when, answer: "Ship it tonight." })).status, 200);
	assert.equal((await page.act("/answer", { ...which, answer: "approve" })).status, 200);
	assert.ok(Date.now() - began < 50_000, "neither waited for Archon");
	assert.match(bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "", /Ship it tonight\.$/);
	assert.match(bead(mac, "alpha", "alpha-2").comments?.at(-1)?.text ?? "", /: approve$/);
});

void test("a page opened before the server starts again has its answer recorded after it", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const before = await servePage(mac);
	const [key, shown] = [await before.key(), await shownOn(before, "alpha", "alpha-1")];
	await before.stop();
	const after = await servePage(mac);
	const answered = await after.act("/answer", { ...shown, answer: "Ship it tonight." }, { "X-Hub-Key": key });
	assert.equal(answered.status, 200, answered.message);
	assert.match(bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "", /Ship it tonight\.$/);
});

void test("the page's key is kept where its owner alone can read and write it, and made anew when its file is missing or empty", async () => {
	const mac = factoryHome();
	const file = join(mac.factory, "page-key");

	/** The key a server started now puts in its page. */
	const started = async (): Promise<string> => {
		const page = await servePage(mac);
		const key = await page.key();
		await page.stop();
		assert.equal(statSync(file).mode & 0o777, 0o600);

		return key;
	};

	const first = await started();
	assert.ok(first.length >= 32, "too long to guess");
	rmSync(file);
	const second = await started();
	writeFileSync(file, "");
	chmodSync(file, 0o644);
	const third = await started();
	assert.equal(new Set([first, second, third]).size, 3, "each is a new key");
	assert.ok(third.length >= 32, "an empty file is no key");
});

void test("the server says nothing about an answer when all went well, and names the pane a started but slow Manager waits in", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?", "em-alpha-alpha-1");
	ask(mac, folder, "alpha-2", "decision", "When?");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	// The Epic Manager's pane stands in space w1, where the Project Manager opens beside it.
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "pane-em-alpha-alpha-1", workspace_id: "w1", tab_id: "t1" }] } }));
	const page = await servePage(mac, { FACTORY_TELL_PM_START_SECONDS: "0.5" });
	assert.deepEqual(await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: "The second." }), { status: 200, message: "" });
	const kept = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-2"), answer: "Tonight." });
	assert.equal(kept.status, 200);
	assert.match(kept.message, /^factory: the answer waits for pm-alpha.*was started in pane .*look at that pane/, "a Manager that was started is named in its pane, never said to not run");
	assert.doesNotMatch(kept.message, /no Manager runs yet|did not start|Start it by hand/);
	assert.ok(bead(mac, "alpha", "alpha-2").labels?.includes("answered"));
});

void test("only the person acts: the page's key, at this Mac's own address or over Tailscale as the login install recorded", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { priority: 2, beads: [epic("alpha-1")] });
	mac.profile("HUB_TAILSCALE_LOGIN=person@example.com\nHUB_TAILSCALE_NAME=mac.tailnet.ts.net\n");
	ask(mac, folder, "alpha-1", "decision", "Which?");
	const page = await servePage(mac);
	const serve = { Host: "mac.tailnet.ts.net", "X-Forwarded-For": "100.64.0.1", "Tailscale-User-Login": "person@example.com" };
	const change = { project: "alpha", priority: 0 };
	const acts = [["/priority", change], ["/floor", { floor: 0 }], ["/runs-limit", { runs: 9 }], ["/project-limit", { projects: 9 }], ["/go", { project: "alpha" }], ["/go-all", {}], ["/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: "Yes" }]] as const;

	for (const [who, headers] of Object.entries<Record<string, string>>({
		"another name for the loopback address": { Host: "evil.example" },
		"the loopback name at another port": { Host: "127.0.0.1:1" },
		"another person on the tailnet": { ...serve, "Tailscale-User-Login": "other@example.com" },
		"a tagged device, which has no login": { ...serve, "Tailscale-User-Login": "", Host: `127.0.0.1:${page.port}` },
		"the login under another name": { ...serve, Host: "evil.example" },
	})) {
		for (const [path, payload] of acts) {
			const refused = await page.act(path, payload, headers);
			assert.deepEqual([refused.status, /^only the person can /.test(refused.message)], [403, true], `${path} from ${who}: ${refused.message}`);
		}
	}

	for (const [what, key] of [["no key", ""], ["another key", "a-key-of-an-older-page"]]) {
		for (const [path, payload] of acts) {
			const refused = await page.act(path, payload, { "X-Hub-Key": key });
			assert.deepEqual([refused.status, /reload the page/i.test(refused.message)], [403, true], `${path} with ${what}: ${refused.message}`);
		}
	}

	assert.deepEqual(bead(mac, "alpha", "alpha-1").labels, ["waiting-on-human"], "none of them answered it");

	assert.equal(bead(mac, "alpha", "alpha-root").priority, 2);
	const limits = await page.data();
	assert.deepEqual([limits.run_limit, limits.project_limit], [4, 4], "neither limit moved for anyone but the person");
	assert.equal((await page.act("/priority", change, serve)).status, 200, "the person's own phone");
	assert.equal((await page.ask("/data.json", { method: "POST" })).status, 405);
});

void test("a request that names nothing real is refused in words", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);

	for (const [path, payload, status] of [
		["/priority", { project: "alpha", priority: 5 }, 400], ["/priority", { project: "alpha", priority: true }, 400], ["/priority", { project: "nobody", priority: 1 }, 404],
		["/floor", { floor: "P1" }, 400], ["/floor", {}, 400], ["/go", {}, 400], ["/go", { project: "nobody" }, 404],
		["/answer", { project: "alpha", bead: "alpha-1", run: null, ask: "none", answer: "Yes" }, 409], ["/answer", { project: "alpha", bead: "alpha-1", run: null, ask: "none", answer: "  " }, 400],
		["/answer", { project: "nobody", bead: "alpha-1", run: null, ask: "none", answer: "Yes" }, 404],
	] as const) {
		const refused = await page.act(path, payload);
		assert.equal(refused.status, status, `${path} ${JSON.stringify(payload)}: ${refused.message}`);
	}
});

void test("go sets the named project going, the go for all fills the free places in order, and neither goes below the floor", async () => {
	const mac = factoryHome();
	const folders = ["first", "second", "third", "low"].map((name, place) => mac.project(name, { priority: place, beads: [epic(`${name}-1`), task(`${name}-2`)] }));
	mac.profile("PRIORITY_FLOOR=P2\nMAX_PROJECTS=2\n");
	mac.runs([]);

	for (const [place, name] of ["first", "second", "third", "low"].entries()) {mac.manager(`pm-${name}`, { role: "pm", folder: folders[place], state: "idle" });}

	const page = await servePage(mac);
	assert.equal((await page.data()).priority_floor, 2);
	const low = await page.act("/go", { project: "low" });
	assert.deepEqual([low.status, /below the priority floor P2/.test(low.message), notices(mac, "pm-low")], [409, true, ""]);
	writeFileSync(join(folders[3], ".beads", "broken"), "");
	const unread = await page.act("/go", { project: "low" });
	assert.deepEqual([unread.status, /could not be read/.test(unread.message), notices(mac, "pm-low")], [502, true, ""], "nor does one whose place cannot be read");
	rmSync(join(folders[3], ".beads", "broken"));
	const all = await page.act("/go-all", {});
	assert.equal(all.status, 200, all.message);
	assert.deepEqual(["first", "second", "third"].map((name) => /Get to work/.test(notices(mac, `pm-${name}`))), [true, true, false]);
	assert.equal((await page.act("/go", { project: "third" })).status, 200, "a project named goes whatever the limit");
	assert.match(notices(mac, "pm-third"), /Get to work/);
	assert.equal((await page.act("/floor", { floor: null })).status, 200);
	assert.equal((await page.data()).priority_floor, null);
});

void test("go and go-all judge the floor by the project's own level though it has an open P0 Epic", async () => {
	const mac = factoryHome();
	const low = mac.project("low", { priority: 4, beads: [epic("low-1", { priority: 0 }), task("low-2")] });
	const ordinary = mac.project("ordinary", { priority: 1, beads: [epic("ordinary-1"), task("ordinary-2")] });
	mac.profile("PRIORITY_FLOOR=P2\n");
	mac.runs([]);
	mac.manager("pm-low", { role: "pm", folder: low, state: "idle" });
	mac.manager("pm-ordinary", { role: "pm", folder: ordinary, state: "idle" });

	const page = await servePage(mac);
	const gone = await page.act("/go", { project: "low" });
	assert.deepEqual([gone.status, /below the priority floor P2/.test(gone.message), notices(mac, "pm-low")], [409, true, ""], "go is refused for the floor");
	const all = await page.act("/go-all", {});
	assert.equal(all.status, 200, all.message);
	assert.deepEqual([/Get to work/.test(notices(mac, "pm-ordinary")), notices(mac, "pm-low")], [true, ""], "go-all sets going the project at or above the floor, and not the one below it");
});

void test("both limits stand in the facts with what goes now, and posting each change writes the Profile", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\nMAX_PROJECTS=3\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const beta = mac.project("beta", { beads: [epic("beta-1")] });
	const gamma = mac.project("gamma", { beads: [epic("gamma-1")] });
	mac.manager("pm-gamma", { role: "pm", folder: gamma, state: "working" });
	mac.runs([
		run("run-a", "alpha"),
		run("run-b", "beta", { status: "paused", user_message: "pm-beta · beta-1", working_path: beta, question: "Right?" }),
		run("run-else", "elsewhere"),
	]);
	const page = await servePage(mac);
	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");
	const data = await page.data();
	// Building now counts every Run building on this Mac, a paused Run building nothing:
	// alpha's and the unlisted project's, not beta's paused one. Going now holds a
	// place as `factory motion` counts them: alpha and beta by their Runs, gamma by
	// its working Project Manager.
	assert.deepEqual([data.run_limit, data.runs_building, data.project_limit, data.projects_going], [2, 2, 3, 3]);
	assert.equal((await page.act("/runs-limit", { runs: 6 })).status, 200);
	assert.match(profile(), /^MAX_RUNS=6$/m);
	assert.equal((await page.data()).run_limit, 6, "the next poll shows the new Run limit");
	assert.equal((await page.act("/project-limit", { projects: null })).status, 200);
	assert.match(profile(), /^MAX_PROJECTS=none$/m);
	assert.equal((await page.data()).project_limit, null, "and no project limit once none is sent");
	assert.equal((await page.act("/project-limit", { projects: 5 })).status, 200);
	assert.match(profile(), /^MAX_PROJECTS=5$/m);
	assert.equal((await page.data()).project_limit, 5);
});

void test("building now leaves out a dead Run the limit itself does not count", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const twentyMinutesAgo = new Date(Date.now() - 20 * 60_000).toISOString();
	mac.runs([
		run("run-live", "alpha"),
		run("run-dead", "alpha", { owner: "unreachable", last_activity_at: twentyMinutesAgo }),
		run("run-paused", "alpha", { status: "paused" }),
	]);
	const data = await (await servePage(mac)).data();
	assert.equal(data.runs_building, 1, "only the live Run builds: a paused Run builds nothing, and a dead one holds no slot either (bin/run-slots, through runs.building())");
});

void test("when Archon's listing for how many build now does not answer in time, the count is blank and the page still appears", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.runs([run("run-live", "alpha")]);
	// Only the listing building() makes hangs: pending without --verbose. The Runs going are listed with --verbose, so they answer.
	mac.stand("archon-hang-args", "--all --status pending");
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "1" });
	const data = await page.data();
	assert.deepEqual([data.runs_building, data.projects_going, data.counts.runs], [null, 1, 1], "the count Archon could not answer in time is blank, beside the going count it did answer");
});

void test("when Archon hangs on every listing, the main page's data answers within the limit, with the projects shown and both counts from Archon blank", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.runs([run("run-live", "alpha")]);
	// Every Runs listing hangs, the going ones with --verbose and the building ones without; the gates read lists the paused Runs the same way inside `factory asks`, whose own per-read limit is shortened to a second here as the asks tests shorten it, so that read answers in time too.
	mac.stand("archon-hang-args", "workflow runs --all");
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "1", FACTORY_ASKS_READ_TIMEOUT_SECONDS: "1" });
	const began = Date.now();
	const data = await page.data();
	assert.ok(Date.now() - began < 5000, "the data answered within a few seconds of the one-second limit, not after a hanging listing");
	assert.deepEqual(data.projects.map((each) => each.project), ["alpha"], "the projects are shown though Archon did not answer");
	assert.deepEqual([data.runs_building, data.projects_going], [null, null], "both counts that come from Archon are blank, never stated as numbers");
});

void test("a limit change the hand-written Profile refuses names the setting, never its key", async () => {
	const mac = factoryHome();
	mac.profile("if true; then CLAUDE=yes; fi\nMAX_RUNS=2\nMAX_PROJECTS=3\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");
	const refused = await page.act("/runs-limit", { runs: 3 });
	assert.deepEqual([refused.status, /change Runs building at once in the file by hand/.test(refused.message), refused.message.includes("MAX_RUNS")], [409, true, false], refused.message);
	assert.equal(profile(), "if true; then CLAUDE=yes; fi\nMAX_RUNS=2\nMAX_PROJECTS=3\n", "nothing was written");
});

void test("a limit that is not allowed changes nothing, and the refusal says what is allowed", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\nMAX_PROJECTS=3\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");

	for (const [path, payload, status, allowed] of [
		["/runs-limit", { runs: -1 }, 409, /'-1' is not allowed for Runs building at once: it takes a whole number of at least 0/],
		["/runs-limit", { runs: "many" }, 409, /it takes a whole number of at least 0/],
		["/runs-limit", { runs: null }, 409, /it takes a whole number of at least 0/],
		["/project-limit", { projects: -1 }, 409, /'-1' is not allowed for Projects going at once: it takes a whole number of at least 0, or none/],
		["/project-limit", { projects: "many" }, 409, /it takes a whole number of at least 0, or none/],
		["/project-limit", { projects: "5-" }, 409, /'5-' is not allowed for Projects going at once: it takes a whole number of at least 0, or none/],
		["/runs-limit", { runs: "5-" }, 409, /'5-' is not allowed for Runs building at once: it takes a whole number of at least 0/],
		["/runs-limit", { runs: true }, 409, /it takes a whole number of at least 0/],
		["/project-limit", { projects: 1.5 }, 409, /'1.5' is not allowed/],
		["/project-limit", { projects: [5] }, 409, /it takes a whole number of at least 0, or none/],
		["/runs-limit", {}, 400, /must name/],
		["/project-limit", {}, 400, /must name/],
	] as const) {
		const refused = await page.act(path, payload);
		assert.deepEqual([refused.status, allowed.test(refused.message)], [status, true], `${path} ${JSON.stringify(payload)}: ${refused.message}`);
	}

	assert.equal(profile(), "MAX_RUNS=2\nMAX_PROJECTS=3\n", "nothing was written");
	const data = await page.data();
	assert.deepEqual([data.run_limit, data.project_limit], [2, 3], "the standing limits are unchanged");
});

void test("posting 0 to either limit saves 0, shows as 0, and an emptied project limit still means no limit", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\nMAX_PROJECTS=3\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");

	const runs = await page.act("/runs-limit", { runs: 0 });
	assert.equal(runs.status, 200, runs.message);
	assert.match(profile(), /^MAX_RUNS=0$/m);
	assert.equal((await page.data()).run_limit, 0, "0 Runs building at once shows as 0, not as a missing limit");
	const projects = await page.act("/project-limit", { projects: 0 });
	assert.equal(projects.status, 200, projects.message);
	assert.match(profile(), /^MAX_PROJECTS=0$/m);
	assert.equal((await page.data()).project_limit, 0, "0 projects going at once shows as 0, not as no limit");
	assert.equal((await page.act("/project-limit", { projects: null })).status, 200);
	assert.match(profile(), /^MAX_PROJECTS=none$/m, "an emptied project box still saves as no limit");
	assert.equal((await page.data()).project_limit, null);
	assert.equal((await page.act("/runs-limit", { runs: 1 })).status, 200, "raising it again from 0 works as any other number does");
	assert.equal((await page.data()).run_limit, 1);
});

void test("a limit written with thousands of digits, or a one followed by eighteen zeros, stands at the cap the slot holders enforce, not at nothing", async () => {
	const mac = factoryHome();
	mac.profile(`MAX_RUNS=${"9".repeat(5000)}\nMAX_PROJECTS=1000000000000000000\n`);
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const data = await (await servePage(mac)).data();
	assert.deepEqual([data.run_limit, data.project_limit], [1_000_000_000, 1_000_000_000]);
});

void test("a demo video plays from the demos folder, with the part a player asks for, and nothing outside it is served", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2"), epic("alpha-3"), epic("alpha-4")] });
	const demos = join(mac.factory, "demos");
	mkdirSync(join(demos, "sub"), { recursive: true });
	writeFileSync(join(demos, "gate-1.mp4"), "0123456789");
	writeFileSync(join(demos, "sub", "land.mp4"), "video");
	writeFileSync(join(mac.factory, "secret.mp4"), "secret");
	mac.runs(["1", "2"].map((n) => run(`gate-${n}`, "alpha", { status: "paused", user_message: `pm-alpha · alpha-${n}`, working_path: folder, question: "Right?" })));
	ask(mac, folder, "alpha-3", "landing", `Land it? See ${join(demos, "sub", "land.mp4")}`);
	ask(mac, folder, "alpha-4", "landing", `Land it? See ${join(demos, "never-made.mp4")}`);
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual(["alpha-1", "alpha-2", "alpha-3", "alpha-4"].map((id) => [askOn(data, "alpha", id)?.video, askOn(data, "alpha", id)?.video_gone]), [
		["demos/gate-1.mp4", false], [null, true], ["demos/sub/land.mp4", false], [null, true],
	]);
	assert.equal((await page.ask("/demos/sub/land.mp4")).body, "video");
	const part = await page.ask("/demos/gate-1.mp4", { headers: { Range: "bytes=2-5" } });
	assert.deepEqual([part.status, part.body, part.headers["content-range"]], [206, "2345", "bytes 2-5/10"]);
	assert.equal((await page.ask("/demos/gate-1.mp4", { headers: { Range: "bytes=-4" } })).body, "6789");
	assert.equal((await page.ask("/demos/gate-1.mp4", { headers: { Range: "bytes=20-" } })).status, 416);

	for (const path of ["/demos/../secret.mp4", "/demos/%2e%2e/secret.mp4", "/demos/", "/demos/none.mp4"]) {assert.equal((await page.ask(path)).status, 404, path);}
});

void test("a demo slideshow is addressed from the demos folder beside the video, and a missing demo is gone", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2"), epic("alpha-3"), epic("alpha-4")] });
	const demos = join(mac.factory, "demos");
	mkdirSync(join(demos, "sub"), { recursive: true });
	writeFileSync(join(demos, "gate-1.html"), "<html>slides</html>");
	writeFileSync(join(demos, "sub", "show.html"), "<html>shown</html>");
	mac.runs(["1", "2"].map((n) => run(`gate-${n}`, "alpha", { status: "paused", user_message: `pm-alpha · alpha-${n}`, working_path: folder, question: "Right?" })));
	ask(mac, folder, "alpha-3", "landing", `Land it? See ${join(demos, "sub", "show.html")}`);
	ask(mac, folder, "alpha-4", "landing", `Land it? See ${join(demos, "never-made.html")}`);
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual(["alpha-1", "alpha-2", "alpha-3", "alpha-4"].map((id) => [askOn(data, "alpha", id)?.slideshow, askOn(data, "alpha", id)?.slideshow_gone, askOn(data, "alpha", id)?.video, askOn(data, "alpha", id)?.video_gone]), [
		["demos/gate-1.html", false, null, false], [null, true, null, true], ["demos/sub/show.html", false, null, false], [null, true, null, false],
	]);
	const shown = await page.ask("/demos/gate-1.html");
	assert.deepEqual([shown.status, shown.body], [200, "<html>slides</html>"], "the slideshow file is served whole");
	assert.match(shown.headers["content-type"] ?? "", /^text\/html/);
	assert.equal(shown.headers["content-security-policy"], "sandbox allow-scripts", "a slideshow is held apart even opened alone, on this server's own origin");
});

void test("a demo that could not be read is said to be unread, never gone", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	mac.profile(`${PROFILE_ENDING_DEMOS_LINK}\n`);
	mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Right?" })]);
	const page = await servePage(mac);
	const shown = askOn(await page.data(), "alpha", "alpha-1");
	assert.deepEqual([shown?.demo_unread, shown?.slideshow_gone, shown?.video_gone], [true, false, false]);
});

void test("a slideshow named by its published link is gone when its file is gone, and an unrelated address is no slideshow", async () => {
	const mac = factoryHome();
	mac.profile("DEMOS_URL=https://mac.example-tailnet.ts.net/demos\n");
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2"), epic("alpha-3")] });
	mkdirSync(join(mac.factory, "demos"), { recursive: true });
	writeFileSync(join(mac.factory, "demos", "present.html"), "<html>slides</html>");
	ask(mac, folder, "alpha-1", "landing", "Land it? See https://mac.example-tailnet.ts.net/demos/present.html");
	ask(mac, folder, "alpha-2", "landing", "Land it? See https://mac.example-tailnet.ts.net/demos/deleted.html");
	ask(mac, folder, "alpha-3", "landing", "Land it? The report is at https://example.com/docs/index.html");
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual(["alpha-1", "alpha-2", "alpha-3"].map((id) => [askOn(data, "alpha", id)?.slideshow, askOn(data, "alpha", id)?.slideshow_gone]), [
		["https://mac.example-tailnet.ts.net/demos/present.html", false], [null, true], [null, false],
	], "a published link stands only while its file stands, and a web page named in passing is no demo");
});

void test("a server whose files an install has changed starts again on them, once they stand still", async () => {
	const place = scratchDir("factory-page-files-");
	const folder = join(place, "in-use");
	const ran = join(place, "ran");
	const server = join(place, "hub-serve");
	mkdirSync(join(place, "1.0"));
	writeFileSync(join(place, "1.0", "screen.py"), "one\n");
	symlinkSync("1.0", folder);
	writeFileSync(server, `#!/usr/bin/env python3
import sys
sys.path.insert(0, ${JSON.stringify(join(root, "bin"))})
from factory_core.page.server import start_again_when_replaced
print("up", file=open(${JSON.stringify(ran)}, "a"))
start_again_when_replaced(${JSON.stringify(folder)}, 0.2)
`, { mode: 0o755 });
	const up = spawn(server, ["8000"], { stdio: "ignore" });
	after(() => { up.kill("SIGKILL"); });
	const times = (): number => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").length : 0);

	const reaches = async (wanted: number): Promise<void> => {
		for (let tries = 0; times() < wanted; tries++) {
			assert.ok(tries < 100, `it started ${times()} times, not ${wanted}`);
			await pause(0.1);
		}
	};

	await reaches(1);
	await pause(0.8);
	assert.equal(times(), 1, "nothing changed, so it stays");
	writeFileSync(join(folder, "screen.py"), "another\n");
	await reaches(2);

	// A version whose page is the same is still another folder, and the first will be deleted one day.
	cpSync(join(place, "1.0"), join(place, "1.1"), { recursive: true, preserveTimestamps: true });
	symlinkSync("1.1", join(place, "new"));
	renameSync(join(place, "new"), folder);
	await reaches(3);
	assert.equal(up.exitCode, null, "in the same process, which its login job goes on watching");
});

void test("a linked checkout listed beside its main checkout shows the main checkout's gate", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	const linked = join(mac.home, "projects", "alpha-linked");
	mac.git(folder, "worktree", "add", "-q", "--detach", linked);
	mac.listed([folder, linked]);
	mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Right?" })]);
	const data = await (await servePage(mac)).data();
	assert.deepEqual(data.projects.flatMap((each) => asksOf(data, each.project).map((one) => one.question)).slice(0, 1), ["Right?"]);
});

void test("the page is served on this Mac alone, each screen with the one stylesheet, and names no other host", async () => {
	const mac = factoryHome();
	mac.profile('PARTS="memory-page usage-page"\n');
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);

	for (const path of ["/", "/runs/", "/memory/", "/usage/"]) {
		const shown = await page.ask(path);
		assert.equal(shown.status, 200, path);
		const sheet = /<link rel="stylesheet" href="([^"]+)"/.exec(shown.body)?.[1];
		assert.ok(sheet, `${path} links a stylesheet`);
		assert.equal((await page.ask(new URL(sheet, `http://x${path}`).pathname)).status, 200, `${path} finds it at ${sheet}`);
		assert.doesNotMatch(shown.body, /<style|(?:src|href)="https?:/, `${path} asks nothing of another host`);
		assert.doesNotMatch(shown.body, /__[A-Z_]+__/, `${path} has every place filled in`);
	}

	const bare = await page.ask("/runs?project=alpha");
	assert.deepEqual([bare.status, bare.headers.location], [301, "runs/?project=alpha"], "a relative address, so it also holds under Tailscale's /hub/");
	const other = Object.values(networkInterfaces()).flat().find((each) => each !== undefined && each.family === "IPv4" && !each.internal);

	if (other !== undefined) {
		const reached = await new Promise<boolean>((resolve) => {
			const socket = connect({ host: other.address, port: page.port, timeout: 1000 }, () => { resolve(true); socket.destroy(); });
			socket.on("error", () => { resolve(false); });
			socket.on("timeout", () => { resolve(false); socket.destroy(); });
		});

		assert.equal(reached, false);
	}

	rmSync(join(mac.home, ".config", "factory", "projects"));
	assert.equal((await page.ask("/")).status, 200);
});
