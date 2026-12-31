/**
 * What the status page's Runs page shows, and what of it folds (runs.js on runs.html in
 * bin/factory_core/page/), opened in a stand-in browser on facts written here. The facts themselves are
 * tests/page-bars.test.ts. What fits on a phone and how it looks, a stand-in browser cannot say.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, openScreen, seen, tap, the, withClass } from "./fixtures/page-browser.ts";
import type { PageElement } from "./fixtures/page-browser.ts";
import type { RunFacts, RunsData } from "./fixtures/page-server.ts";

const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000 - 500).toISOString();

const run = (id: string, title: string, more: Partial<RunFacts> = {}): RunFacts => ({
	id, title, note: `${id} · factory-build`, state: "building", since: ago(37), step: "work", on: "codex-a/gpt-6.1-lumen/high", role: null,
	steps: [
		{ name: "bead", on: "", role: null, state: "done" }, { name: "spec", on: "codex-b/gpt-6.1-lumen/low", role: null, state: "done" }, { name: "work", on: "codex-a/gpt-6.1-lumen/high", role: null, state: "now", since: ago(5) },
		{ name: "checks", on: "", role: null, state: "next" },
	],
	...more,
});

const asks = (id: string, title: string): RunFacts => run(id, title, { state: "asks", step: "taste", on: "", steps: [] });

/** One project of one Epic with these Runs, and one Run under no Epic. */
const facts = (runs: Array<RunFacts>, more: Partial<RunsData> = {}): RunsData => ({
	pages: [], projects: [{ name: "alpha", runs: [run("alpha-2", "A Bead of its own")], epics: [{ id: "alpha-1", name: "runs page", runs }] }],
	starts: [], held_back: "", message: null, ...more,
});

const start = (place: number, title: string, epic: string) => ({ place, project: "alpha", epic, title, note: `alpha-1.${place} · factory-build` });

const none: RunsData = { ...facts([]), projects: [] };

/** The Runs page on facts the test can change, in a browser that keeps what `kept` holds. */
const open = async (first: RunsData, kept = new Map<string, string>(), address = "http://mac.test/hub/runs/") => {
	let now = first;
	const screen = await openScreen("runs", { "data.json": () => now }, address, false, kept);

	const show = async (data: RunsData): Promise<void> => {
		now = data;
		await screen.refresh();
	};

	return { ...screen, show };
};

/** The heading that folds what these words name. */
const heading = (root: PageElement, words: string): PageElement => the(root, `the heading ${words}`, (each) => each.tagName === "BUTTON" && each.textContent.startsWith(words));
const isOpen = (root: PageElement, words: string): boolean => heading(root, words).attributes.get("aria-expanded") === "true";

/** Whether an element stands inside a button, where a tap on it would work that button. */
const insideButton = (element: PageElement): boolean => {
	for (let parent = element.parentNode; parent; parent = parent.parentNode) {
		if (parent.tagName === "BUTTON") {return true;}
	}

	return false;
};

/** Whether the project, its Epic and the Run "The page folds" stand open. */
const folds = (root: PageElement): Array<boolean> => ["alpha", "runs page", "The page folds"].map((each) => isOpen(root, each));
const card = (root: PageElement, title: string): PageElement => the(root, `the card ${title}`, (each) => each.className.split(" ").includes("run") && each.textContent.startsWith(title));
const red = (root: PageElement): Array<string> => withClass(root, "waits-for-you").filter((each) => !each.hidden).map((each) => each.textContent);

void test("projects and Epics start open and Runs folded, and each keeps how he left it over a refresh and a new opening", async () => {
	const kept = new Map<string, string>();
	const data = facts([run("alpha-1.2", "The page folds")]);
	const screen = await open(data, kept);
	assert.deepEqual(folds(screen.body), [true, true, false]);

	for (const words of ["The page folds", "runs page", "alpha"]) {await tap(heading(screen.body, words));}

	assert.deepEqual(folds(screen.body), [false, false, true]);
	assert.ok(!seen(screen.body).includes("runs page"), "what a folded project holds is out of sight");
	await screen.show(facts([run("alpha-1.2", "The page folds"), run("alpha-1.3", "Another one")]));
	assert.deepEqual(folds(screen.body), [false, false, true]);
	assert.deepEqual(folds((await open(data, kept)).body), [false, false, true]);
});

void test("what is kept for a Run goes once it has ended, but not while the Runs could not be read", async () => {
	const kept = new Map<string, string>();
	const both = facts([run("alpha-1.2", "The page folds"), run("alpha-1.3", "Another one")]);
	const screen = await open(both, kept);
	await tap(heading(screen.body, "The page folds"));
	await screen.show({ ...none, projects: null, message: "Archon could not be read." });
	await screen.show(both);
	assert.equal(isOpen(screen.body, "The page folds"), true);
	await screen.show(facts([run("alpha-1.3", "Another one")]));
	await screen.show(both);
	assert.equal(isOpen(screen.body, "The page folds"), false);
});

void test("a browser that keeps nothing still folds", async () => {
	const kept = Object.assign(new Map<string, string>(), { get: () => {throw new Error("not allowed");}, set: () => {throw new Error("not allowed");} });
	const screen = await open(facts([run("alpha-1.2", "The page folds")]), kept);
	await tap(heading(screen.body, "The page folds"));
	assert.equal(isOpen(screen.body, "The page folds"), true);
});

void test("a folded Run shows its name, time, step and what that runs on, and an opened one its steps and, once, its Bead and Workflow", async () => {
	const screen = await open(facts([run("alpha-1.2", "The page folds")]));
	assert.deepEqual(seen(card(screen.body, "The page folds")), ["The page folds", "37m", "work", "codex-a/gpt-6.1-lumen/high"]);
	await tap(heading(screen.body, "The page folds"));
	const opened = card(screen.body, "The page folds");
	assert.deepEqual(seen(opened).slice(4), ["bead", "spec", "codex-b/gpt-6.1-lumen/low", "work", "5m", "checks", "alpha-1.2 · factory-build"]);
	assert.deepEqual(["step-done", "step-now", "step-next"].map((each) => withClass(opened, each).map((step) => seen(step)[0])), [["bead", "spec"], ["work"], ["checks"]]);
});

void test("a Run's model and each step's model link to their role on the Chains page, a model with no role stands plain, and a tap on either link neither folds nor opens the Run it stands in", async () => {
	const steps = [
		{ name: "spec", on: "codex-b/claude-opus-5-6/low", role: "review", state: "done" as const },
		{ name: "work", on: "codex-a/gpt-6.1-lumen/high", role: "work", state: "now" as const },
		{ name: "checks", on: "codex-a/gpt-6.1-lumen/medium", role: null, state: "next" as const },
	];

	const screen = await open(facts([run("alpha-1.2", "The page folds", { role: "work", steps })]));
	const links = () => withClass(screen.body, "on-link");
	assert.deepEqual(links().map((each) => [each.tagName, each.textContent, each.href]), [["A", "codex-a/gpt-6.1-lumen/high", "http://mac.test/hub/chains/#work"], ["A", "codex-b/claude-opus-5-6/low", "http://mac.test/hub/chains/#review"]], "the Run's own line links its model's login, model and thinking level to its step's role on the Chains page, and the done step's link stands in the folded box below it");
	assert.deepEqual(links().map(insideButton), [false, false], "neither link stands inside a heading button, where a tap would fold the Run: that, not the tap below, is what proves a tap on them folds nothing");
	const foldsNow = (): Array<boolean> => [isOpen(screen.body, "alpha"), isOpen(screen.body, "runs page"), isOpen(screen.body, "The page folds")];
	assert.deepEqual(foldsNow(), [true, true, false], "the project and its Epic start open and the Run folded");
	await tap(links()[0]);
	assert.deepEqual(foldsNow(), [true, true, false], "a tap on the Run's model link neither opens the Run nor folds its project or Epic");
	await tap(heading(screen.body, "The page folds"));
	assert.deepEqual(links().map((each) => [each.textContent, each.href]), [
		["codex-a/gpt-6.1-lumen/high", "http://mac.test/hub/chains/#work"],
		["codex-b/claude-opus-5-6/low", "http://mac.test/hub/chains/#review"],
	], "opened, the done step's model links to its own role beside the Run's own line, and the step going now is not shown twice");
	const plain = withClass(card(screen.body, "The page folds"), "step-next")[0];
	assert.deepEqual([all(plain).some((each) => each.tagName === "A"), seen(plain)], [false, ["checks", "codex-a/gpt-6.1-lumen/medium"]], "a step whose facts name no role shows its model as plain text, with no link");
	await tap(links()[1]);
	assert.deepEqual(foldsNow(), [true, true, true], "a tap on a step's model link neither folds the open Run nor its project or Epic");
	links()[1].focus();
	await screen.show(facts([run("alpha-1.2", "The page folds", { role: "work", steps, since: ago(39) })]));
	assert.equal(screen.document.activeElement, links()[1], "and a redraw with new facts gives the keyboard back to the step's model link where it stood, as it does to the Run's heading");
});

void test("red waits for him, green builds, amber is paused, grey has not started, and the step has its Run's colour", async () => {
	const runs = [run("alpha-1.1", "It builds"), run("alpha-1.2", "It is paused", { state: "paused" }), asks("run-3", "It waits for him")];
	const screen = await open(facts(runs, { starts: [start(1, "It starts later", "runs page")] }));
	assert.deepEqual(["It waits for him", "It builds", "It is paused", "It starts later"].map((each) => card(screen.body, each).className), ["run run-asks", "run run-building", "run run-paused", "run run-queued"]);
	assert.equal(seen(card(screen.body, "It is paused"))[2], "Paused");
	assert.deepEqual(runs.map((each) => withClass(card(screen.body, each.title), "run-step").map((step) => step.textContent)), [["work"], ["work"], ["taste"]]);
	assert.equal(screen.document.getElementById("counts")?.textContent, "1 waits for you · 2 building · 1 paused · 1 waiting to start");
});

void test("a Run that waits for him comes first in its Epic and links to its question while folded", async () => {
	const screen = await open(facts([run("alpha-1.1", "It builds"), asks("run-3", "It waits for him")]));
	const epic = the(screen.body, "the Epic", (each) => each.className === "runs-epic");
	assert.deepEqual(withClass(epic, "run").map((each) => seen(each)[0]), ["It waits for him", "It builds"]);
	const waiting = card(screen.body, "It waits for him");
	assert.equal(the(waiting, "its question", (each) => each.tagName === "A" && each.textContent === "Answer its question").href, "http://mac.test/hub/#ask-run-3");
	assert.deepEqual(seen(waiting), ["It waits for him", "37m", "Waits for you", "Answer its question", "taste"]);
});

void test("a folded project or Epic says in red how many Runs in it wait for him, and nothing in red when none does", async () => {
	const screen = await open(facts([asks("run-3", "It waits for him"), asks("run-4", "So does this"), run("alpha-1.1", "It builds")]));
	assert.deepEqual(red(screen.body), [], "open, the Runs themselves are red");
	await tap(heading(screen.body, "runs page"));
	assert.deepEqual(red(heading(screen.body, "runs page")), ["2 wait for you"]);
	await tap(heading(screen.body, "alpha"));
	assert.deepEqual(red(heading(screen.body, "alpha")), ["2 wait for you"]);
	await screen.show(facts([asks("run-3", "It waits for him")]));
	assert.deepEqual(red(heading(screen.body, "alpha")), ["1 waits for you"]);
	await screen.show(facts([run("alpha-1.1", "It builds")]));
	assert.deepEqual(red(screen.body), []);
});

void test("the builds waiting to start stand in one group that folds, each with its place, and why none may start", async () => {
	const screen = await open({ ...none, starts: [start(1, "First", "runs page"), start(2, "Second", ""), start(3, "Third", ""), start(11, "Later", ""), start(22, "Last", "")], held_back: "the Factory is paused: the Mac is needed" });
	const group = the(screen.body, "the group", (each) => each.className === "runs-project");
	assert.deepEqual(seen(group).slice(0, 9), ["Waiting to start", "5", "the Factory is paused: the Mac is needed", "First", "1st", "alpha · runs page", "Second", "2nd", "alpha"]);
	assert.deepEqual(["Third", "Later", "Last"].map((each) => seen(card(group, each))[1]), ["3rd", "11th", "22nd"]);
	await tap(heading(group, "First"));
	assert.equal(seen(card(screen.body, "First")).at(-1), "alpha-1.1 · factory-build");
	await tap(heading(screen.body, "Waiting to start"));
	assert.ok(!seen(screen.body).includes("First"));
});

void test("when nothing builds and nothing waits the page says so in one line, and says when it cannot know", async () => {
	const screen = await open(none);
	assert.deepEqual(seen(screen.body).slice(-1), ["Nothing is building and nothing waits."]);
	await screen.show({ ...none, projects: null, message: "Archon could not be read." });
	assert.deepEqual(seen(screen.body).slice(-1), ["Archon could not be read."]);
	const down = await openScreen("runs", { "data.json": () => Promise.reject(new Error("down")) }, "http://mac.test/runs/");
	assert.deepEqual(seen(down.body).slice(-1), ["Could not load the Runs."]);
});

void test("a refresh leaves the keyboard where it was, and leaves the page alone but for the times when nothing changed", async () => {
	const screen = await open(facts([run("alpha-1.2", "The page folds")]));
	const before = heading(screen.body, "The page folds");
	before.focus();
	await screen.refresh();
	assert.equal(heading(screen.body, "The page folds"), before);
	await screen.show(facts([run("alpha-1.2", "The page folds"), run("alpha-1.3", "Another one")]));
	assert.equal(screen.document.activeElement, heading(screen.body, "The page folds"));
});

void test("the Runs page reads no project or Epic from its address: it asks for every project's Runs and shows no filter", async () => {
	const screen = await open(facts([run("alpha-1.2", "The page folds")]), new Map(), "http://mac.test/hub/runs/?project=alpha&epic=alpha-1");
	assert.deepEqual(screen.asked, ["/hub/runs/data.json"]);
	assert.ok(!seen(screen.body).some((each) => each.includes("Showing only")));
});

void test("a Run and a step that began less than a minute ago say 0m, never seconds", async () => {
	const steps = [{ name: "work", on: "gpt high", role: null, state: "now" as const, since: ago(0) }];
	const screen = await open(facts([run("alpha-1.2", "The page folds", { steps, since: ago(0) })]));
	await tap(heading(screen.body, "The page folds"));
	const times = seen(screen.body).filter((each) => /^\d+[a-z]$/.test(each));
	assert.deepEqual(times.filter((each) => each === "0m").length, 2, `the Run's time and its step's: ${times.join(", ")}`);
	assert.ok(!times.some((each) => each.endsWith("s")), times.join(", "));
});
