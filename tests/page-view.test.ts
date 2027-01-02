/**
 * What the status page's main screen shows and sends (main.js on main.html in bin/factory_core/page/),
 * opened in a stand-in browser on facts written here, and when every screen's script asks for
 * its data. The facts themselves, and what the server does with an act, are tests/page.test.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, box, button, keyIn, openScreen, section, seen, tap, the, withClass } from "./fixtures/page-browser.ts";
import type { PageElement, Screen } from "./fixtures/page-browser.ts";
import type { Ask, Epic, ManagerFacts, PageData, Project, Run } from "./fixtures/page-server.ts";
import type { PictureFile } from "./fixtures/page-browser.ts";

const ask = (more: Partial<Ask> = {}): Ask => ({ id: "q-1", bead: "alpha-1", run: null, kind: "decision", question: "Which one?", video: null, asking_pane: "pm-alpha", ...more });
const epic = (id: string, name: string, more: Partial<Epic> = {}): Epic => ({ id, name, run_count: 0, ask_count: more.asks?.length ?? 0, asks: [], runs: [], manager: null, ...more });
const project = (name: string, more: Partial<Project> = {}): Project => ({ project: name, priority: 2, open_epics: 0, open_ask_count: (more.asks?.length ?? 0) + (more.epics ?? []).reduce((total, each) => total + (each.asks?.length ?? 0), 0), run_count: 0, asks: [], runs: [], epics: [], ...more });
const facts = (projects: Array<Project>, more: Partial<PageData> = {}): PageData => ({ counts: { projects: projects.length, epics: 0, runs: 0 }, projects, ...more });

/** A time of today, as the server writes one. */
const today = (hour: number, minute: number): string => new Date(new Date().setHours(hour, minute, 0, 0)).toISOString();
const run = (title: string, step: string, on: string, more: Partial<Run> = {}): Run => ({ id: title, waiting: false, title, step, on, role: null, steps: [], ...more });

/** One project with an Epic section, holding these questions, and those at the project's own level. */
const withAsks = (asks: Array<Ask>, below: Array<Ask> = []): PageData => facts([project("alpha", { asks, epics: [epic("alpha-1", "The page", { asks: below })] })]);
const withRuns = (runs: Array<Run>): PageData => facts([project("alpha", { epics: [epic("alpha-1", "The page", { runs })] })]);
const answeredNow = (more: Partial<ManagerFacts>): ManagerFacts => ({ pane: "pm-alpha", on: "claude-opus-5-6/high", role: null, ...more });

/** One meters item at the fraction used named, coloured as usage-bar colours it. */
const meterItem = (name: string, fraction: number, color: string) => ({ name, fraction, value: { text: `${Math.round(fraction * 100)}% used`, value: Math.round(fraction * 100), unit: "%", color }, resetsAt: "2099-01-01T00:00:00Z" });

/** The main screen on facts the test can change, with what the server answers to an act. */
const open = async (first: PageData, said: { status?: number; message: string } = { message: "done" }, address?: string) => {
	let now = first;
	const answer = () => ({ status: said.status ?? 200, message: said.message });
	const screen: Screen = await openScreen("main", { "data.json": () => now, answer, "priority": answer, "floor": answer, "go": answer, "go-all": answer, "runs-limit": answer, "project-limit": answer, "plain-words": answer }, address);

	const show = async (data: PageData): Promise<void> => {
		now = data;
		await screen.refresh();
	};

	return { ...screen, show };
};

const askOn = (screen: { body: PageElement }, question: string): PageElement => the(screen.body, `the question ${question}`, (each) => each.className === "ask" && each.textContent.includes(question));
const headings = (root: PageElement): Array<string> => root.kids.filter((each) => each.tagName === "DETAILS").map((each) => (each.kids[0]?.textContent ?? "").split(" ·")[0]);
const words = (root: PageElement): string => seen(root).join(" ");

/** Whether an element stands inside a section heading, where a tap on it would fold the section. */
const insideSummary = (element: PageElement): boolean => {
	for (let parent = element.parentNode; parent; parent = parent.parentNode) {
		if (parent.tagName === "SUMMARY") {return true;}
	}

	return false;
};

/** Whether an element stands inside a button, where a tap on it would work that button. */
const insideButton = (element: PageElement): boolean => {
	for (let parent = element.parentNode; parent; parent = parent.parentNode) {
		if (parent.tagName === "BUTTON") {return true;}
	}

	return false;
};

/** A picture file a person could pick or paste: its bytes are the least of its kind, as a real photo's would be read. */
const pictureFile = (name: string, type: string, bytes: string): PictureFile => ({ name, type, bytes });
const bigPicture = (name: string, size: number): PictureFile => ({ name, type: "image/jpeg", bytes: Buffer.alloc(size) });
const asSent = (file: PictureFile) => ({ name: file.name, data: `data:${file.type};base64,${Buffer.from(file.bytes).toString("base64")}` });
const pictureInput = (root: PageElement): PageElement => the(root, "a way to add a picture", (each) => each.tagName === "INPUT");
const previews = (root: PageElement): Array<PageElement> => all(root).filter((each) => each.tagName === "IMG");

/** Picks files in the input, as the phone's picker hands them to the page. */
const choose = async (input: PageElement, files: Array<PictureFile>): Promise<void> => {
	input.files = files;
	assert.ok(input.onchange, "the picture input answers a choice");
	await input.onchange();
};

/** Pastes files onto a box, as a browser's paste event carries them. */
const pasteInto = async (target: PageElement, files: Array<PictureFile>): Promise<void> => {
	assert.ok(target.onpaste, "the box takes a paste");
	await target.onpaste({ clipboardData: { files }, preventDefault: () => {} });
};

/** Types words into a box, through the input event a browser fires as he types. */
const typeInto = (target: PageElement, words: string): void => {
	target.value = words;
	assert.ok(target.oninput, "the box answers typing");
	target.oninput();
};

/** Two questions that can stand on the page together. */
const [first, second] = [ask(), ask({ id: "q-9", bead: "alpha-9", question: "The other?" })];

/** What the line at the top of the page says about an answer whose question is gone. */
const answerLine = (screen: Pick<Screen, "document">): string | undefined => screen.document.getElementById("answer-message")?.textContent;

/** The main screen whose answers wait until the test replies, `reply` giving the oldest one its own and `lose` losing it on the way. */
const openHeld = async (opening: PageData) => {
	let now = opening;
	const waiting: Array<{ resolve: (said: { status: number; message: string }) => void; reject: (why: Error) => void }> = [];
	const screen = await openScreen("main", { "data.json": () => now, "answer": () => new Promise<{ status: number; message: string }>((resolve, reject) => { waiting.push({ resolve, reject }); }) });

	return {
		...screen,
		show: async (data: PageData): Promise<void> => { now = data; screen.tick(); await turns(); },
		reply: async (message: string, status = 200, after = now): Promise<void> => { now = after; waiting.shift()?.resolve({ status, message }); await turns(); },
		lose: async (): Promise<void> => { waiting.shift()?.reject(new Error("the line is down")); await turns(); },
	};
};

/** Lets everything run that waits for no answer to a tap. */
const turns = async (): Promise<void> => {
	for (let turn = 0; turn < 5; turn++) {await new Promise((resolve) => { setImmediate(resolve); });}
};

/** Alpha's priority changed to P0 on a screen answering `said`, and the message beside that priority. */
const priorityMessageAfterChange = async (said: { status?: number; message: string }): Promise<PageElement> => {
	const screen = await open(facts([project("alpha", { priority: 2 })]), said);
	const heading = section(screen.body, "alpha ·").kids[0];
	assert.ok(heading);
	const choice = the(heading, "its priority", (each) => each.tagName === "SELECT");
	choice.value = "0";
	await choice.onchange?.();

	return withClass(heading, "priority-message")[0];
};

void test("the page counts what is going and gives each project and Epic a heading, one or many in words that agree", async () => {
	const one = epic("alpha-1", "The page", { run_count: 1, runs: [run("Every Run is named", "work", "gpt high")] });
	const screen = await open(facts([project("alpha", { open_epics: 2, run_count: 1, epics: [one] })], { counts: { projects: 1, epics: 1, runs: 1 } }));
	assert.equal(screen.document.getElementById("counts")?.textContent, "1 project · 1 Epic · 1 Run in motion");
	assert.match(section(screen.body, "alpha ·").kids[0].textContent, /2 Epics · 1 Run$/, "the project's heading counts its resting Epics too, though only one has a section");
	assert.match(section(screen.body, "The page").kids[0].textContent, /^The page · 1 Run$/);
	const two = [one, epic("alpha-2", "Two", { run_count: 1 })];
	await screen.show(facts([project("alpha", { open_epics: 3, run_count: 2, epics: two })], { counts: { projects: 2, epics: 2, runs: 2 } }));
	assert.equal(screen.document.getElementById("counts")?.textContent, "2 projects · 2 Epics · 2 Runs in motion");
	assert.match(section(screen.body, "alpha ·").kids[0].textContent, /3 Epics · 2 Runs$/);
	await screen.show(facts([project("alpha", { open_epics: null, run_count: 0, epics: two })]));
	const unknown = section(screen.body, "alpha ·").kids[0].textContent;
	assert.match(unknown, /Epics not known · 0 Runs$/, "an Epic count that is not known is said in words");
	assert.doesNotMatch(unknown, /0 Epics|null|undefined/);
	await screen.show(facts([project("alpha", { open_epics: 3, run_count: null, epics: [epic("alpha-1", "The page", { run_count: null })] })], { counts: { projects: 1, epics: 1, runs: null } }));
	const runsUnknown = section(screen.body, "alpha ·").kids[0].textContent;
	assert.equal(screen.document.getElementById("counts")?.textContent, "1 project · 1 Epic · Runs not known", "the top line says the Runs are not known and shows no 0 for them");
	assert.match(runsUnknown, /3 Epics · Runs not known$/, "and the project's heading says the same for its Runs");
	assert.match(section(screen.body, "The page").kids[0].textContent, /^The page · Runs not known$/, "and an Epic's heading does too");
	assert.doesNotMatch(runsUnknown, /0 Runs|null|undefined/);
	await screen.show(facts([project("alpha", { open_epics: 3, run_count: 1, epics: [one] })], { counts: { projects: 1, epics: 1, runs: 1 }, built_at: today(21, 55), stale: true }));
	assert.equal(screen.document.getElementById("counts")?.textContent, "1 project · 1 Epic · 1 Run in motion · as of 21:55", "a state served old says as of the time it was taken");
	await screen.show(facts([project("alpha", { open_epics: 3, run_count: 1, epics: [one] })], { counts: { projects: 1, epics: 1, runs: 1 }, built_at: "2026-12-13T21:55:00", stale: true }));
	assert.match(screen.document.getElementById("counts")?.textContent ?? "", /as of .*13.* 21:55$/, "and names the day when that was not today");
	await screen.show(facts([project("alpha", { open_epics: 3, run_count: 1, epics: [one] })], { counts: { projects: 1, epics: 1, runs: 1 }, built_at: today(22, 10), stale: false }));
	assert.equal(screen.document.getElementById("counts")?.textContent, "1 project · 1 Epic · 1 Run in motion", "and the words go once a newer one comes");
});

void test("each Run is one folded line under its Epic, a tap opens its steps there and a second tap folds it, and an opened line stays open through a refresh", async () => {
	const steps: Run["steps"] = [
		{ name: "bead", on: "", role: null, state: "done" },
		{ name: "work", on: "gpt-6.1-lumen/high", role: "work", state: "now", since: new Date(Date.now() - 330_000).toISOString() },
		{ name: "checks", on: "gpt low", role: "review", state: "next" },
	];

	const carrying = run("Every Run is named", "work", "gpt-6.1-lumen/high", { waiting: true, id: "run-1", role: "work", steps });
	const screen = await open(withRuns([carrying, run("Which feed?", "", "")]));
	const lineOf = (title: string): PageElement => the(screen.body, `the line ${title}`, (each) => each.className.split(" ").includes("run-line") && each.textContent.startsWith(title));
	const headOf = (title: string): PageElement => the(lineOf(title), `the fold ${title}`, (each) => each.tagName === "BUTTON");

	assert.deepEqual(seen(lineOf("Every Run is named")), ["Every Run is named", "work \u00b7", "gpt-6.1-lumen/high"], "folded, a line shows its name, its step and what that runs on — no Bead's id, Workflow or login beside them — and none of its steps");
	assert.deepEqual([headOf("Every Run is named").attributes.get("aria-expanded"), withClass(lineOf("Every Run is named"), "run-line-steps")[0].hidden], ["false", true], "the line starts folded");
	assert.equal(withClass(screen.body, "run-line-waiting").length, 1, "one that waits for him is marked");
	await tap(headOf("Every Run is named"));
	assert.deepEqual(seen(lineOf("Every Run is named")), ["Every Run is named", "work \u00b7", "gpt-6.1-lumen/high", "bead", "work", "5m", "checks", "gpt low"], "opened, the line shows each step with what it runs on and the time the going step has taken, as on the Runs page, and that step's model is not shown twice: it already stands on the folded line");
	assert.deepEqual([headOf("Every Run is named").attributes.get("aria-expanded"), withClass(lineOf("Every Run is named"), "run-line-steps")[0].hidden, withClass(lineOf("Every Run is named"), "step-now").map((each) => seen(each)[0])], ["true", false, ["work"]], "and the step going now is marked as it is on the Runs page");
	// A refresh with new facts redraws the line; what he opened stays open.
	await screen.show(withRuns([{ ...carrying, on: "gpt-6.1-lumen/medium" }, run("Which feed?", "", "")]));
	assert.deepEqual([headOf("Every Run is named").attributes.get("aria-expanded"), seen(lineOf("Every Run is named"))[2]], ["true", "gpt-6.1-lumen/medium"], "a line he opened stays open through a refresh, showing the new facts");
	const stepLink = withClass(lineOf("Every Run is named"), "on-link").find((each) => each.href.endsWith("chains/#review"));
	assert.ok(stepLink, "a step's model in the opened line links to its role on the Chains page");
	assert.equal(insideButton(stepLink), false, "the model link stands outside the line's fold button, where a tap on it cannot fold the line");
	await tap(stepLink);
	assert.equal(headOf("Every Run is named").attributes.get("aria-expanded"), "true", "a tap on the model in the opened line neither folds nor unfolds it");
	await tap(headOf("Every Run is named"));
	assert.deepEqual([headOf("Every Run is named").attributes.get("aria-expanded"), withClass(lineOf("Every Run is named"), "run-line-steps")[0].hidden], ["false", true], "a second tap folds it again");
	const detail = withClass(lineOf("Every Run is named"), "run-line-detail")[0];
	assert.equal(detail.onclick, null, "the row under the head, where its step and model stand, carries no tap of its own: only the head button looks tappable, and it is the fold, so a near miss on the model beside it folds nothing");
	assert.equal(headOf("Every Run is named").attributes.get("aria-expanded"), "false");
	headOf("Every Run is named").focus();
	await screen.show(withRuns([{ ...carrying, on: "gpt-6.1-lumen/low" }, run("Which feed?", "", "")]));
	assert.equal(screen.document.activeElement, headOf("Every Run is named"), "a redraw gives the keyboard back to the line's fold button where it stood");
	await tap(headOf("Every Run is named"));
	headOf("Every Run is named").focus();
	await screen.show(facts([project("alpha", { runs: [carrying], epics: [epic("alpha-1", "The page")] })]));
	assert.equal(headOf("Every Run is named").attributes.get("aria-expanded"), "true", "the opening stands when the Run moves from its Epic to the project's own level");
	assert.equal(screen.document.activeElement, headOf("Every Run is named"), "and the keyboard is given back to its fold button in the block it moved to");
	await screen.show(withRuns([carrying]));
	assert.equal(headOf("Every Run is named").attributes.get("aria-expanded"), "true", "and when it moves back under its Epic");
	await screen.show(withRuns([run("Login used up", "work", "gpt high", { paused: true }), run("Asks", "ask", "gpt high", { paused: true, waiting: true })]));
	assert.deepEqual([withClass(section(screen.body, "The page"), "run-line").map((each) => seen(each)[1]), withClass(screen.body, "run-line-waiting").length], [["paused at work \u00b7", "ask \u00b7"], 1], "one paused with nothing to answer says so and is not marked");
	await screen.show(withRuns([]));
	assert.equal(withClass(screen.body, "run-lines").length, 0);
	await screen.show(withRuns([carrying]));
	assert.equal(headOf("Every Run is named").attributes.get("aria-expanded"), "false", "a Run that ended and came back is folded again, not held open from before");
	await screen.show(facts([project("alpha", { runs: [run("Epic review", "work", "gpt high")] })]));
	assert.deepEqual(withClass(screen.body, "run-line").map((line) => seen(line)), [["Epic review", "work \u00b7", "gpt high"]], "one at the project's own level is one folded line the same way, under its project");
});

void test("a Manager's line says only its model and thinking level: no login, no time of its last answer and no usage bar, and no line where the facts hold none", async () => {
	const screen = await open(facts([project("alpha", { manager: answeredNow({}) })]));
	const row = () => withClass(screen.body, "manager-facts")[0];
	assert.deepEqual(seen(row()), ["claude-opus-5-6/high"], "the line is the model and thinking level as written, and nothing beside it");
	assert.deepEqual(row().kids.map((each) => each.className), ["manager-on"], "one item only: what it runs on");
	// Even facts still carrying the old time and usage fields show neither: the line is built from `on` alone.
	const withOldFields = { ...answeredNow({ on: "gpt-6.1-lumen/medium" }), at: new Date().toISOString(), usage: { weekly: { left: 19, resets_at: null } } };
	await screen.show(facts([project("alpha", { manager: withOldFields })]));
	assert.deepEqual(seen(row()), ["gpt-6.1-lumen/medium"], "a changed model redraws the line, still with no time and no usage bar");
	await screen.show(facts([project("alpha", { manager: null })]));
	assert.equal(row(), undefined, "a Manager with no row in the facts — none running, or none answered yet — shows no line");
});

void test("the GM's line starts with GM at the top beside the priority floor, the Project Manager's and the Epic Owner's below say only model and thinking level, and a GM that does not run leaves no line", async () => {
	const gm = answeredNow({ pane: "gm", on: "muse-ember-1.1/xhigh" });

	const withGm = facts([
		project("alpha", {
			manager: answeredNow({ on: "claude-opus-5-6/high" }),
			epics: [epic("alpha-1", "The page", { manager: answeredNow({ pane: "eo-alpha-alpha-1", on: "gpt-6.1-lumen/medium" }) })],
		}),
	], { gm });

	const screen = await open(withGm);
	const rows = () => withClass(screen.body, "manager-facts");
	assert.deepEqual(rows().map((each) => seen(each)), [["GM", "muse-ember-1.1/xhigh"], ["claude-opus-5-6/high"], ["gpt-6.1-lumen/medium"]], "the GM first at the top, its line starting with GM, then the Project Manager and the Epic Owner, each showing only its model and thinking level: no login, no time, no usage");
	const global = screen.document.getElementById("global");
	assert.ok(global);
	assert.deepEqual(global.kids.map((each) => each.className), ["", "manager-facts", "global-limit", "global-limit"], "the GM's line stands in the top section directly under the priority floor row and above the limits");
	assert.match(global.kids[0]?.textContent ?? "", /Priority floor/, "the row above the GM's is the priority floor's");
	assert.ok(rows()[0] && global.kids.includes(rows()[0]), "the first Manager line on the page is the GM's, inside the top section");
	await screen.show(facts([project("alpha", { manager: answeredNow({}) })], { gm: null }));
	assert.deepEqual(rows().map((each) => seen(each)), [["claude-opus-5-6/high"]], "a GM that does not run shows no line at the top");
});

void test("a Manager's model and a build's model link to their role on the Chains page, a model with no role stands plain, and a tap on either link neither folds nor opens the section it stands in", async () => {
	const data = facts([
		project("alpha", {
			manager: answeredNow({ role: "pm" }),
			epics: [epic("alpha-1", "The page", {
				manager: answeredNow({ pane: "eo-alpha-alpha-1", on: "gpt-6.1-lumen/medium", role: "eo" }),
				runs: [run("Builds the page", "work", "gpt-6.1-lumen/high", { role: "work" }), run("Checks the page", "checks", "gpt-6.1-lumen/low")],
			})],
		}),
	], { gm: answeredNow({ pane: "gm", on: "muse-ember-1.1/xhigh", role: "gm" }) });

	const screen = await open(data, undefined, "http://mac.test/hub/");
	const links = () => withClass(screen.body, "on-link");
	assert.deepEqual(links().map((each) => [each.tagName, each.textContent, each.href]), [
		["A", "muse-ember-1.1/xhigh", "http://mac.test/hub/chains/#gm"],
		["A", "claude-opus-5-6/high", "http://mac.test/hub/chains/#pm"],
		["A", "gpt-6.1-lumen/medium", "http://mac.test/hub/chains/#eo"],
		["A", "gpt-6.1-lumen/high", "http://mac.test/hub/chains/#work"],
	], "the GM's, the Project Manager's, the Epic Owner's and the build's models link to the Chains page at their own roles, showing only what they run on");
	const plain = withClass(section(screen.body, "The page"), "run-line")[1];
	assert.deepEqual([all(plain).some((each) => each.tagName === "A"), seen(plain)], [false, ["Checks the page", "checks \u00b7", "gpt-6.1-lumen/low"]], "a build whose facts name no role shows its model as plain text, with no link");
	assert.deepEqual(links().map(insideSummary), [false, false, false, false], "no link stands in a section heading, where a tap would fold the section");
	const opens = (): Array<boolean> => [section(screen.body, "alpha ·").open, section(screen.body, "The page").open];
	assert.deepEqual(opens(), [false, false], "both sections start folded");
	const [gmLink, pmLink, eoLink, workLink] = links();
	assert.ok(gmLink && pmLink && eoLink && workLink);
	await tap(pmLink);
	assert.deepEqual(opens(), [false, false], "a tap on the Project Manager's model link folds and opens nothing");
	section(screen.body, "alpha ·").open = true;
	section(screen.body, "The page").open = true;
	await tap(eoLink);
	await tap(workLink);
	await tap(gmLink);
	assert.deepEqual(opens(), [true, true], "and taps on the Epic Owner's, the build's and the GM's links leave every section as it stood, open");
});

void test("the providers panel stands folded under the counts on the first load and stays as left across refreshes, naming a login the snapshot does not know with its usage not known and the Runs' providers not known while Archon cannot be read", async () => {
	const unknown = { name: "Mystery", section: null };
	const screen = await open(facts([project("alpha")], { providers: { in_use: [unknown], runs_not_known: true } }));
	const panel = () => section(screen.body, "Providers in use");
	assert.equal(panel().open, false, "the panel is folded when the page first opens");
	assert.match(panel().kids[0]?.textContent ?? "", /Providers in use \u00b7 1/, "its heading says providers in use and how many");
	assert.match(panel().kids[0]?.textContent ?? "", /Runs' providers not known/, "and that the Runs' providers are not known");
	assert.deepEqual([seen(panel()).includes("Mystery"), seen(panel()).some((each) => each.includes("usage not known"))], [true, true], "a login the snapshot does not know stands with its name and usage not known");
	const counts = screen.document.getElementById("counts");
	const providersEl = screen.document.getElementById("providers");
	const global = screen.document.getElementById("global");
	assert.ok(counts && providersEl && global && screen.body.kids.indexOf(providersEl) > screen.body.kids.indexOf(counts) && screen.body.kids.indexOf(providersEl) < screen.body.kids.indexOf(global), "the panel stands under the counts and above the top section");
	panel().open = true;
	await screen.show(facts([project("alpha")], { providers: { in_use: [unknown, { name: "Claude", section: null }], runs_not_known: false } }));
	assert.equal(panel().open, true, "once opened, the panel stays open across a refresh");
	assert.match(panel().kids[0]?.textContent ?? "", /Providers in use \u00b7 2$/, "its heading follows the providers in use, and the Runs words go once Archon can say");
	panel().open = false;
	await screen.refresh();
	assert.equal(panel().open, false, "and folded again it stays folded");
});

void test("a limit with 19% left is amber in the panel and counted in its folded heading, one with 20% left is green and not counted, and nothing in the panel is red", async () => {
	const claude = { name: "Claude", section: { kind: "meters", id: "claude", title: "Claude", items: [meterItem("5 Hour", 0.81, "red"), meterItem("Weekly", 0.8, "orange")] } };
	const balance = { name: "OpenRouter", section: { kind: "meters", id: "openrouter", title: "OpenRouter", subtitle: "credits", items: [{ name: "Balance", fraction: 0.82, value: { text: "$3.60 left of $20.00", value: 3.6, color: "orange" } }] } };
	const screen = await open(facts([project("alpha")], { providers: { in_use: [claude, balance], runs_not_known: false } }));
	const panel = () => section(screen.body, "Providers in use");
	const low = withClass(panel().kids[0], "providers-runs-low")[0];
	assert.deepEqual([low?.textContent, low?.hidden], ["2 run low", false], "the folded heading says in amber words that two limits run low, the percent limit below a fifth left and the money balance below a fifth left");
	const meters = withClass(panel(), "snapshot-meter");
	assert.equal(meters.length, 3, "each limit stands as a meter, as on the Usage page");
	const coloursOf = (meterEl: typeof meters[number]) => withClass(meterEl, "snapshot-meter-fill")[0]?.className ?? "";
	const valueColoursOf = (meterEl: typeof meters[number]) => withClass(meterEl, "snapshot-meter-value")[0]?.className ?? "";
	assert.deepEqual([coloursOf(meters[0]), valueColoursOf(meters[0])], ["snapshot-meter-fill snapshot-color-yellow", "snapshot-meter-value snapshot-color-yellow"], "19% left (81% used, red on the Usage page) is amber here, in its bar and its words");
	assert.deepEqual([coloursOf(meters[1]), valueColoursOf(meters[1])], ["snapshot-meter-fill snapshot-color-green", "snapshot-meter-value snapshot-color-green"], "20% left (80% used, orange there) is green here and not counted above");
	assert.deepEqual([coloursOf(meters[2]), valueColoursOf(meters[2])], ["snapshot-meter-fill snapshot-color-yellow", "snapshot-meter-value snapshot-color-yellow"], "a money balance with 18% left (82% used, orange on the Usage page until usage-bar turns red at 85%) is amber here, as every limit below a fifth left is");
	assert.deepEqual(withClass(panel(), "snapshot-color-red"), [], "nothing in the panel is red");
	assert.ok(seen(meters[0]).some((each) => each.startsWith("resets ")), "the limit's reset time stands under it");
	assert.ok(seen(panel()).includes("Claude") && seen(panel()).includes("OpenRouter"), "each provider is named as the Usage page names it");
});

void test("usage older than ten minutes has its time said in the panel's folded heading, and newer usage does not", async () => {
	const claude = { name: "Claude", section: { kind: "meters", id: "claude", title: "Claude", items: [meterItem("5 Hour", 0.2, "green")] } };
	const taken = (minutesAgo: number, inUse: Array<unknown> = [claude]) => facts([project("alpha")], { providers: { in_use: inUse, runs_not_known: false, usage_taken_at: new Date(Date.now() - minutesAgo * 60_000).toISOString() } });
	const screen = await open(taken(1));
	const old = () => withClass(section(screen.body, "Providers in use").kids[0], "providers-usage-old")[0];
	assert.deepEqual([old()?.textContent, old()?.hidden], ["", true], "current usage needs no time");
	await screen.show(taken(11));
	assert.match(old()?.textContent ?? "", /^usage as of (?:.+ )?\d{2}:\d{2}$/, "old usage says when it was taken");
	assert.equal(old()?.hidden, false);
	await screen.show(taken(3 * 24 * 60));
	assert.match(old()?.textContent ?? "", /^usage as of .+ \d{2}:\d{2}$/, "and names the day when that was not today");
	await screen.show(taken(11, [{ name: "Mystery", section: null }]));
	assert.equal(old()?.hidden, true, "no time stands where no usage is shown");
});

void test("a folded project and an Epic inside it show in their headings how many questions they hold, the project's with its Epics', and a section where nothing waits shows none", async () => {
	const below = ask({ id: "q-2", bead: "alpha-2", question: "Below?" });
	const screen = await open(withAsks([ask()], [below]));
	const badgeOf = (what: string) => withClass(section(screen.body, what).kids[0], "waiting-count")[0];
	assert.deepEqual([[badgeOf("alpha ·").textContent, badgeOf("alpha ·").hidden], [badgeOf("The page").textContent, badgeOf("The page").hidden]], [["2", false], ["1", false]], "the project's two are its own and its Epic's together");
	assert.deepEqual([section(screen.body, "alpha ·").open, section(screen.body, "The page").open], [false, false], "both stand folded, their numbers saying what is inside");
	await screen.show(withAsks([], []));
	assert.deepEqual([[badgeOf("alpha ·").textContent, badgeOf("alpha ·").hidden], [badgeOf("The page").textContent, badgeOf("The page").hidden]], [["", true], ["", true]], "nothing waiting, no number anywhere");
});

void test("a heading whose questions could not all be read keeps the red number of those read and says more may wait, or that its questions are not known when none were read", async () => {
	const screen = await open(withAsks([ask()], [ask({ id: "q-2", bead: "alpha-2", question: "Below?" })]));
	const heading = (what: string) => section(screen.body, what).kids[0];
	const words = (what: string) => withClass(heading(what), "asks-may-wait")[0];
	assert.deepEqual([[words("alpha ·")?.textContent ?? "", words("alpha ·")?.hidden ?? true], [words("The page")?.textContent ?? "", words("The page")?.hidden ?? true]], [["", true], ["", true]], "no words stand beside a number read whole");
	await screen.show(facts([project("alpha", { open_ask_count: 1, asks_incomplete: true, asks: [ask()], epics: [epic("alpha-1", "The page", { asks: [], ask_count: 0, asks_incomplete: true })] })]));
	assert.deepEqual([withClass(heading("alpha ·"), "waiting-count")[0].textContent, words("alpha ·")?.textContent, words("The page")?.textContent], ["1", "more may wait", "questions not known"], "the number stays for what was read, and Epic with nothing read says its questions are not known");
	await screen.show(withAsks([ask()], []));
	assert.deepEqual([words("alpha ·")?.hidden ?? true, words("The page")?.hidden ?? true], [true, true], "once the reads finish the words go");
});

void test("after a question is answered on the page, both headings' numbers are one lower at the reload that follows", async () => {
	const below = ask({ id: "q-2", bead: "alpha-2", question: "Below?" });
	const screen = await openHeld(withAsks([ask()], [below]));
	const badgeOf = (what: string) => withClass(section(screen.body, what).kids[0], "waiting-count")[0];
	assert.deepEqual([badgeOf("alpha ·").textContent, badgeOf("The page").textContent], ["2", "1"]);
	void tap(button(askOn(screen, "Below?"), "Yes"));
	// The server records the answer and serves the facts without that question from then on, so the
	// numbers read here are the ones at the reload the answer itself causes — no poll in between.
	await screen.reply("done", 200, withAsks([ask()], []));
	assert.deepEqual([[badgeOf("alpha ·").textContent, badgeOf("alpha ·").hidden], [badgeOf("The page").textContent, badgeOf("The page").hidden]], [["1", false], ["", true]]);
});

void test("sections stay folded on the first load and when a question arrives, and stay as the person left them, at any level", async () => {
	const below = ask({ id: "q-2", bead: "alpha-2", question: "Below?" });
	const screen = await open(withAsks([ask()], [below]));
	const [outer, inner] = [section(screen.body, "alpha ·"), section(screen.body, "The page")];
	assert.deepEqual([outer.open, inner.open], [false, false], "the first load with questions waiting leaves every section folded");
	outer.open = true;
	await screen.refresh();
	assert.equal(section(screen.body, "alpha ·"), outer, "the section itself is kept");
	assert.equal(outer.open, true, "what he opened stays open");
	outer.open = false;
	inner.open = true;
	await screen.show(withAsks([ask()], [below, ask({ id: "q-3", bead: "alpha-3", question: "New below?" })]));
	assert.deepEqual([outer.open, inner.open], [false, true], "a new question does not open the section he folded, nor fold the one he opened");
	await screen.show(withAsks([ask(), ask({ id: "q-9", bead: "alpha-9", question: "Its own?" })], [below, ask({ id: "q-3", bead: "alpha-3", question: "New below?" })]));
	assert.deepEqual([outer.open, inner.open], [false, true], "a new question at the project's own level leaves both as he left them");
	assert.ok(askOn(screen, "Its own?").parentNode === outer && askOn(screen, "Below?").parentNode === inner, "each question stands at the level it belongs to");
});

void test("sections follow the facts' order, and a box being typed in keeps its words and the keyboard", async () => {
	const two = [epic("a-1", "First"), epic("a-2", "Second")];
	const screen = await open(facts([project("alpha", { asks: [ask()], epics: two }), project("beta")]));
	const typed = box(askOn(screen, "Which one?"));
	typed.value = "half an answer";
	typed.focus();
	await screen.show(facts([project("gamma"), project("beta"), project("alpha", { asks: [ask()], epics: two.toReversed() })]));
	const projects = screen.document.getElementById("projects");
	assert.ok(projects);
	assert.deepEqual([headings(projects), headings(section(screen.body, "alpha ·"))], [["gamma", "beta", "alpha"], ["Second", "First"]]);
	assert.deepEqual([typed.value, screen.document.activeElement === typed], ["half an answer", true]);
	await screen.show(facts([project("beta")]));
	assert.deepEqual(headings(projects), ["beta"]);
});

void test("a question shows whole, and one tap or typed words answer it with the page's key", async () => {
	const question = "Which one?\n\n<b>First</b> or second";
	const screen = await open(facts([project("alpha", { asks: [ask({ question })] })]));
	const block = askOn(screen, "Which one?");
	assert.ok(seen(block).includes(question.trim()), "word for word, its markup as text");
	assert.ok(box(block).rows > 2, "a long answer has room");
	await tap(button(block, "Yes"));
	box(block).value = "  The second.\nFor now. ";
	await tap(button(block, "Answer"));
	box(block).value = "   ";
	await tap(button(block, "Answer"));
	assert.deepEqual(screen.sent, [
		{ path: "answer", key: keyIn("main"), body: { project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answer: "yes", decision: "yes" } },
		{ path: "answer", key: keyIn("main"), body: { project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answer: "The second.\nFor now.", decision: "" } },
	]);
});

void test("words typed at a gate send the work back", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask({ kind: "gate", run: "run-1", question: "Right?" })] })]));
	const block = askOn(screen, "Right?");
	box(block).value = "Make it blue";
	await tap(button(block, "Send back"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: "run-1", ask: "q-1", answer: "Make it blue", decision: "no" }]);
});

void test("a chosen picture shows small beside typed words, survives a refresh that rebuilds the box, can be taken out again, and goes with the words when the answer is sent", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask()] })]));
	const before = askOn(screen, "Which one?");
	const input = pictureInput(before);
	assert.deepEqual([input.attributes.get("type"), input.attributes.get("accept"), input.attributes.has("multiple")], ["file", "image/jpeg,image/png,image/gif,image/webp", true], "the phone is asked only for JPEG, PNG, GIF and WebP pictures, several at a time");
	await tap(button(before, "Add picture"));
	assert.equal(input.clicks, 1, "the Add picture button opens the input");
	box(before).value = "This one.";
	const jpeg = pictureFile("one.jpg", "image/jpeg", "jpeg-bytes");
	await choose(input, [jpeg]);
	assert.deepEqual(previews(before).map((each) => each.src.startsWith("data:image/jpeg;base64,")), [true], "the chosen picture shows small before it is sent");
	await screen.refresh();
	assert.deepEqual([previews(before).length, box(before).value], [1, "This one."], "a refresh keeps the picture and the words");
	await screen.show(facts([project("alpha", { asks: [ask({ question: "Which one, then?" })] })]));
	const block = askOn(screen, "Which one, then?");
	assert.deepEqual([previews(block).length, box(block).value], [1, "This one."], "and a refresh that rebuilds the box keeps both");
	await tap(button(block, "Remove"));
	assert.deepEqual(previews(block), [], "the picture can be taken out again");
	assert.equal(screen.document.activeElement === button(block, "Add picture"), true, "and the tap lands back on Add picture");
	const png = pictureFile("two.png", "image/png", "png-bytes");
	const gif = pictureFile("three.gif", "image/gif", "gif-bytes");
	await choose(pictureInput(block), [png, gif]);
	assert.equal(previews(block).length, 2);
	screen.pass(2);
	await tap(button(block, "Answer"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answer: "This one.", decision: "", pictures: [asSent(png), asSent(gif)] }]);
});

void test("a pasted picture alone is an answer, and a plain yes carries the picture beside it", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask()] })]));
	const block = askOn(screen, "Which one?");
	const jpeg = pictureFile("pasted.jpg", "image/jpeg", "pasted-bytes");
	await pasteInto(box(block), [jpeg]);
	assert.equal(previews(block).length, 1, "the pasted picture shows before it is sent");
	await tap(button(block, "Yes"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answer: "yes", decision: "yes", pictures: [asSent(jpeg)] }]);
});

void test("a demo's yes with a picture chosen sends nothing and says to use Send back, and the picture goes with Send back alone", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask({ kind: "gate", run: "run-1", question: "Right?" })] })]));
	const block = askOn(screen, "Right?");
	const jpeg = pictureFile("shot.jpg", "image/jpeg", "shot-bytes");
	await choose(pictureInput(block), [jpeg]);
	await tap(button(block, "Yes"));
	assert.deepEqual(screen.sent, [], "nothing was sent");
	assert.match(words(block), /Use Send back/, "it says to use Send back");
	await tap(button(block, "Send back"));
	assert.deepEqual([screen.sent.length, screen.sent[0].body], [1, { project: "alpha", bead: "alpha-1", run: "run-1", ask: "q-1", answer: "", decision: "no", pictures: [asSent(jpeg)] }], "the picture goes with Send back, with no words beside it");
});

void test("a picture over 20 MB together is added when chosen and refused only when he sends, with nothing sent", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask()] })]));
	const block = askOn(screen, "Which one?");
	box(block).value = "This one.";
	await choose(pictureInput(block), [bigPicture("huge.jpg", 20 * 1024 * 1024 + 1)]);
	assert.equal(previews(block).length, 1, "choosing a picture is never refused for size");
	await tap(button(block, "Answer"));
	assert.deepEqual(screen.sent, [], "nothing was sent");
	assert.match(words(block), /more than 20 MB together, so nothing was sent/);
	assert.equal(box(block).value, "This one.", "its words stay in the box");
});

void test("a send tapped while its picture is still being read sends nothing when another question has taken that place by the time the read ends", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask({ question: "Delete the old data?" })] })]));
	const before = askOn(screen, "Delete the old data?");
	const slow: PictureFile = { name: "slow.jpg", type: "image/jpeg", bytes: "slow-bytes", delayMs: 500 };
	const choosing = choose(pictureInput(before), [slow]);
	const answering = tap(button(before, "Yes"));
	await screen.show(facts([project("alpha", { asks: [ask({ id: "q-2", question: "Land it on main?" })] })]));
	screen.pass(3);
	await answering;
	await choosing;
	assert.deepEqual(screen.sent, [], "nothing was sent to the question he never saw");
	assert.match(words(askOn(screen, "Land it on main?")), /question changed just before your tap, so nothing was sent/);
});

void test("a picture chosen for one question does not ride on the answer to another that takes its place, and the typed words stay", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask({ question: "Which one?" })] })]));
	const before = askOn(screen, "Which one?");
	box(before).value = "This one.";
	await choose(pictureInput(before), [pictureFile("old.jpg", "image/jpeg", "old-bytes")]);
	await screen.show(facts([project("alpha", { asks: [ask({ id: "q-2", question: "Land it on main?" })] })]));
	const plain = askOn(screen, "Land it on main?");
	assert.deepEqual([previews(plain).length, box(plain).value], [0, "This one."]);

	const { screen: rounds, block, cards } = await grilling();
	await choose(pictureInput(cards[0]), [pictureFile("old.jpg", "image/jpeg", "old-bytes")]);
	await rounds.show(facts([project("alpha", { asks: [ask({ id: "q-2", kind: "grilling", question: "Round 2 again", round: roundParts })] })]));
	assert.deepEqual(withClass(block, "grilling-question").map((card) => previews(card).length), [0, 0, 0], "nor on a round's card that keeps its number");
});

void test("a picture still being read when the box is redrawn under the same question stands in the new box once read", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask()] })]));
	const before = askOn(screen, "Which one?");
	box(before).value = "This one.";
	const slow: PictureFile = { name: "slow.jpg", type: "image/jpeg", bytes: "slow-bytes", delayMs: 500 };
	const choosing = choose(pictureInput(before), [slow]);
	await screen.show(facts([project("alpha", { asks: [ask({ question: "Which one, then?" })] })]));
	await choosing;
	const block = askOn(screen, "Which one, then?");
	assert.deepEqual([previews(block).length, box(block).value], [1, "This one."], "the read picture and the typed words both stand in the redrawn box");
});

void test("a send tapped while its picture is still being read stops and says so when that picture cannot be read", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask()] })]));
	const block = askOn(screen, "Which one?");
	box(block).value = "See picture";
	const failing: PictureFile = { name: "broken.jpg", type: "image/jpeg", bytes: "broken-bytes", delayMs: 500, failRead: true };
	const choosing = choose(pictureInput(block), [failing]);
	await tap(button(block, "Answer"));
	await choosing;
	assert.deepEqual(screen.sent, [], "the words were not sent without the picture he chose");
	assert.match(words(block), /could not be read.*Nothing was sent/);
	assert.doesNotMatch(words(block), /Sending/);
	assert.equal(button(block, "Answer").disabled, false, "its buttons are back on");
	assert.equal(box(block).value, "See picture", "its words stay in the box");
});

void test("a send tapped while its batch is still being read stops when an earlier file in that batch could not be read", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask()] })]));
	const block = askOn(screen, "Which one?");
	box(block).value = "See both";
	const failing: PictureFile = { name: "broken.jpg", type: "image/jpeg", bytes: "broken-bytes", failRead: true };
	const slow: PictureFile = { name: "slow.jpg", type: "image/jpeg", bytes: "slow-bytes", delayMs: 500 };
	const choosing = choose(pictureInput(block), [failing, slow]);
	await turns();
	const answering = tap(button(block, "Answer"));
	await answering;
	await choosing;
	assert.deepEqual(screen.sent, [], "the words were not sent without every picture he chose");
	assert.match(words(block), /could not be read.*Nothing was sent/);
	assert.equal(box(block).value, "See both", "its words stay in the box");
});

void test("a round's pictures over 20 MB together are refused when he sends, with nothing sent", async () => {
	const { screen, block, cards } = await grilling();
	await choose(pictureInput(cards[0]), [bigPicture("one.jpg", 11 * 1024 * 1024)]);
	await choose(pictureInput(cards[1]), [bigPicture("two.jpg", 11 * 1024 * 1024)]);
	assert.deepEqual(cards.map((card) => previews(card).length), [1, 1, 0], "choosing is never refused for size, however the cards add up");
	await tap(button(block, "Submit answers"));
	assert.deepEqual(screen.sent, [], "nothing was sent");
	assert.match(words(block), /more than 20 MB together, so nothing was sent/);
});

void test("a round replaced after a large picture was chosen on it counts only the pictures standing on the new round", async () => {
	const { screen, block, cards } = await grilling();
	await choose(pictureInput(cards[0]), [bigPicture("gone.jpg", 15 * 1024 * 1024)]);
	const next = { heading: "Round 3", questions: roundParts.questions.map((each) => ({ ...each, number: each.number + 3 })) };
	await screen.show(facts([project("alpha", { asks: [ask({ id: "q-2", kind: "grilling", question: "Round 3", round: next })] })]));
	const again = withClass(block, "grilling-question");
	assert.deepEqual(again.map((card) => previews(card).length), [0, 0, 0], "no picture stands on the round that replaced it");
	const small = bigPicture("small.jpg", 6 * 1024 * 1024);
	await choose(pictureInput(again[0]), [small]);
	assert.equal(previews(again[0]).length, 1, "the large picture of the round that went is not counted against it");
	screen.pass(2);
	await tap(button(block, "Submit answers"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: null, ask: "q-2", answers: [{ number: 4, pictures: [asSent(small)] }] }], "only the new round's picture, at its number, was sent");
});

void test("a refused answer says why beside its question and keeps the words, and so does a question whose own words change", async () => {
	const screen = await open(withAsks([ask()]), { status: 403, message: "only the person can answer" });
	const block = askOn(screen, "Which one?");
	box(block).value = "This one";
	box(block).focus();
	await tap(button(block, "Answer"));
	await screen.refresh();
	assert.ok(seen(block).includes("only the person can answer"));
	assert.deepEqual([box(block).value, screen.document.activeElement === box(block)], ["This one", true]);
	await screen.show(withAsks([ask({ question: "Which one, then?" })]));
	assert.equal(box(askOn(screen, "Which one, then?")).value, "This one");
	await screen.show(facts([project("alpha")]));
	assert.equal(withClass(screen.body, "ask").length, 0, "an answered question leaves");
});

void test("a demo video plays under its question, is not started again by a refresh, and says when it is gone", async () => {
	const gate = ask({ kind: "gate", run: "run-1", question: "Right?" });
	const screen = await open(withAsks([{ ...gate, video: "demos/run-1.mp4" }]));
	const block = askOn(screen, "Right?");
	const player = the(block, "a player", (each) => each.tagName === "VIDEO");
	assert.deepEqual([player.src, player.controls, player.playsInline, player.attributes.has("playsinline"), player.autoplay], ["http://mac.test/demos/run-1.mp4", true, true, true, false]);
	assert.equal(the(block, "its link", (each) => each.tagName === "A").href, player.src);
	assert.deepEqual(all(block).filter((each) => ["P", "VIDEO", "TEXTAREA"].includes(each.tagName) && !each.className).map((each) => each.tagName), ["P", "VIDEO", "TEXTAREA"], "the question, then the video, then the answer");
	await screen.refresh();
	assert.equal(player.loads, 1);
	assert.doesNotMatch(words(block), /gone/);
	player.onerror?.();
	await screen.refresh();
	assert.match(words(block), /This demo video is gone\./);
	const gone = await open(withAsks([{ ...gate, video_gone: true }]));
	assert.match(words(askOn(gone, "Right?")), /This demo video is gone\./);
	assert.ok(the(gone.body, "the player", (each) => each.tagName === "VIDEO").hidden);
});

void test("a demo slideshow plays under its question in a frame held apart from the page, is not started again by a refresh, and says when it is gone", async () => {
	const gate = ask({ kind: "gate", run: "run-1", question: "Right?" });
	const screen = await open(withAsks([{ ...gate, slideshow: "demos/run-1.html" }]));
	const block = askOn(screen, "Right?");
	const frame = the(block, "its slideshow frame", (each) => each.tagName === "IFRAME");
	assert.equal(frame.src, "http://mac.test/demos/run-1.html");
	assert.equal(frame.attributes.get("sandbox"), "allow-scripts", "the frame may run its slides but is held apart from the page that records the answer");
	assert.equal(the(block, "its link", (each) => each.tagName === "A").href, frame.src);
	assert.deepEqual(all(block).filter((each) => ["P", "IFRAME", "TEXTAREA"].includes(each.tagName) && !each.className).map((each) => each.tagName), ["P", "IFRAME", "TEXTAREA"], "the question, then the slideshow, then the answer");
	await screen.refresh();
	assert.equal(frame.loads, 1, "a refresh does not send the slideshow back to its first slide");
	const both = await open(withAsks([{ ...gate, slideshow: "demos/run-1.html", video: "demos/run-1.mp4" }]));
	assert.deepEqual([the(both.body, "its slideshow frame", (each) => each.tagName === "IFRAME").hidden, the(both.body, "its player", (each) => each.tagName === "VIDEO").hidden], [false, true], "where both stand in the facts, the slideshow is the one shown");
	const gone = await open(withAsks([{ ...gate, slideshow_gone: true }]));
	assert.match(words(askOn(gone, "Right?")), /This demo is gone\./);
	assert.ok(the(gone.body, "the slideshow frame", (each) => each.tagName === "IFRAME").hidden);
});

void test("a demo that could not be read says so, and one already shown stays as it was", async () => {
	const gate = ask({ kind: "gate", run: "run-1", question: "Right?" });
	const unread = withAsks([{ ...gate, demo_unread: true }]);
	const never = await open(unread);
	assert.match(words(askOn(never, "Right?")), /The demo could not be read\./);
	const screen = await open(withAsks([{ ...gate, slideshow: "demos/run-1.html" }]));
	await screen.show(unread);
	const frame = the(askOn(screen, "Right?"), "its slideshow frame", (each) => each.tagName === "IFRAME");
	assert.deepEqual([frame.hidden, frame.loads], [false, 1]);
	assert.doesNotMatch(words(askOn(screen, "Right?")), /could not be read/);
});

void test("a spec-review question shows its Spec under it, the first part open and the rest a tap away", async () => {
	const spec = "## Problem\n\nIt needs **one** place, <script>.\n\n```\n## not a heading\n```\n\n## Solution\n\n- Show `it`\n- [Here](https://example.test/x)";
	const screen = await open(facts([project("alpha", { asks: [ask({ kind: "spec-review", question: "Approve?", spec })] })]));
	const block = askOn(screen, "Approve?");
	const [first, rest] = withClass(block, "spec-review")[0].kids;
	assert.match(first.innerHTML, /^<h2>Problem<\/h2><p>It needs <strong>one<\/strong> place, &lt;script&gt;\.<\/p><pre><code>## not a heading<\/code><\/pre>$/);
	assert.deepEqual([rest.tagName, rest.open], ["DETAILS", false]);
	assert.match(rest.kids[1].innerHTML, /<h2>Solution<\/h2><ul><li>Show <code>it<\/code><\/li><li><a href="https:\/\/example\.test\/x">Here<\/a><\/li><\/ul>/);
	const short = await open(facts([project("alpha", { asks: [ask({ kind: "spec-review", question: "Approve?", spec: "The Spec could not be read." })] })]));
	assert.match(words(askOn(short, "Approve?")), /could not be read/);
});

void test("a landing question shows the closed work and its change: an address as a link, a branch as text, and none given the branch read for its Bead", async () => {
	const cases: Array<[string | undefined, string, string]> = [
		["https://example.test/pull/42", "alpha-1-page", "https://example.test/pull/42"],
		["alpha-1-page", "alpha-1-page", "alpha-1-page"],
		["alpha-9-other", "alpha-1-page", "alpha-9-other"],
		[undefined, "develop", "develop"],
		[undefined, "", ""],
	];

	for (const [change, change_branch, shown] of cases) {
		const landing = ask({ kind: "landing", question: "Land it?", change, change_branch, closed_beads: [{ id: "alpha-1.1", title: "The list" }] });
		const screen = await open(facts([project("alpha", { asks: [landing] })]));
		const context = withClass(screen.body, "landing-context")[0];
		assert.deepEqual(seen(context), ["The list · alpha-1.1", ...(shown ? ["Change:", shown] : [])], `change ${change ?? "none"} on branch ${change_branch}`);
		const link = all(context).find((each) => each.tagName === "A");
		assert.equal(link?.href, shown.startsWith("https") ? shown : undefined, `change ${change ?? "none"}`);
	}

	const unread = await open(facts([project("alpha", { asks: [ask({ kind: "landing", question: "Land?", landing_context_unread: true, closed_beads: [] })] })]));
	assert.match(words(unread.body), /Its closed Beads and branch could not be read\./);
});

void test("a question of another kind shows no Spec and no closed work, whatever its facts hold", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask({ spec: "## A Spec", closed_beads: [{ id: "x", title: "Closed" }], change_branch: "alpha-1" })] })]));
	assert.doesNotMatch(words(screen.body), /A Spec|Closed|Change/);
});

const roundText = [
	"**Round 2**", "",
	"❓ **Q1** - **Which feed ships first?**", "", "The archive has `fast` set.", "", "➡️ **Ship** the archive first", "", "---", "",
	"❓ **Q2** - **What is it called?**", "", "There is room for one name.", "", "➡️ Keep the plain name", "", "---", "",
	"❓ **Q3** - **When do phones get it?**", "", "➡️ From the first day", "", "---", "",
	"**For your information**: The key arrives on Tuesday.",
].join("\n");

const roundParts = {
	heading: "Round 2",
	questions: [
		{ number: 1, title: "Which feed ships first?", text: "The archive has `fast` set.", recommended: "**Ship** the archive first" },
		{ number: 2, title: "What is it called?", text: "There is room for one name.", recommended: "Keep the plain name" },
		{ number: 3, title: "When do phones get it?", recommended: "From the first day" },
	],
};

const grilling = async () => {
	const screen = await open(facts([project("alpha", { asks: [ask({ kind: "grilling", question: roundText, round: roundParts })] })]));
	const block = withClass(screen.body, "ask")[0];

	return { screen, block, cards: withClass(block, "grilling-question") };
};

const cardWords = (cards: Array<PageElement>): Array<Array<string>> => cards.map((card) => all(card).filter((each) => each.innerHTML).map((each) => each.innerHTML));

void test("a round of questions shows one card each with its recommendation, and none of its readable text", async () => {
	const { block, cards } = await grilling();
	assert.deepEqual(cardWords(cards), [
		["<p><strong>Q1</strong> - <strong>Which feed ships first?</strong></p>", "<p>The archive has <code>fast</code> set.</p>", "<p>➡️ <strong>Ship</strong> the archive first</p>"],
		["<p><strong>Q2</strong> - <strong>What is it called?</strong></p>", "<p>There is room for one name.</p>", "<p>➡️ Keep the plain name</p>"],
		["<p><strong>Q3</strong> - <strong>When do phones get it?</strong></p>", "<p>➡️ From the first day</p>"],
	]);
	assert.match(block.textContent, /Round 2/);
	assert.doesNotMatch(block.textContent, /For your information|Tuesday/);
});

void test("a round asked with its parts shows the same cards whatever its wording", async () => {
	const { screen, block, cards } = await grilling();
	const shown = cardWords(cards);
	await screen.show(facts([project("alpha", { asks: [ask({ kind: "grilling", question: "Any words at all, laid out any way\nQ1 is not a heading here", round: roundParts })] })]));
	assert.deepEqual(cardWords(withClass(block, "grilling-question")), shown, "the cards come from the parts, not the wording");
});

void test("a round's answers go by number, a skipped question left open", async () => {
	/** What the person does on one card: taps Yes, types words, both or neither. */
	type Given = { yes?: true; words?: string };

	const cases: Array<[string, Array<Given>, unknown]> = [
		["the first accepted, the second in words, the third skipped", [{ yes: true }, { words: "use the live name" }, {}], [{ number: 1, yes: true }, { number: 2, words: "use the live name" }]],
		["every recommendation taken card by card", [{ yes: true }, { yes: true }, { yes: true }], [{ number: 1, yes: true }, { number: 2, yes: true }, { number: 3, yes: true }]],
		["words stand as typed, over a tapped yes on the same card", [{ yes: true, words: "Yes, both" }, { words: "No way, use X." }, { words: "no" }], [{ number: 1, words: "Yes, both" }, { number: 2, words: "No way, use X." }, { number: 3, words: "no" }]],
	];

	for (const [what, given, expected] of cases) {
		const { screen, block, cards } = await grilling();

		for (const [place, { yes, words: typed }] of given.entries()) {
			if (yes) {await tap(button(cards[place], "Yes"));}

			box(cards[place]).value = typed ?? "";
		}

		await tap(button(block, "Submit answers"));
		assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answers: expected }], what);
	}

	const whole = await grilling();
	await tap(button(whole.block, "Submit answers"));
	assert.match(words(whole.block), /Answer at least one question/);
	await tap(button(whole.block, "Yes to all"));
	assert.deepEqual(whole.screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answer: "yes", decision: "yes" }]);
});

void test("a round's cards take pictures, chosen and pasted, for a yes, for words and alone, they survive a refresh, and they go by number with the answers", async () => {
	const { screen, block, cards } = await grilling();
	const png = pictureFile("card.png", "image/png", "png-bytes");
	const jpeg = pictureFile("card.jpg", "image/jpeg", "jpeg-bytes");
	const gif = pictureFile("card.gif", "image/gif", "gif-bytes");
	await tap(button(cards[0], "Yes"));
	await choose(pictureInput(cards[0]), [png]);
	box(cards[1]).value = "use the live name";
	await pasteInto(box(cards[1]), [jpeg]);
	await choose(pictureInput(cards[2]), [gif]);
	assert.deepEqual(cards.map((card) => previews(card).length), [1, 1, 1], "each card shows its picture small");
	await screen.refresh();
	assert.deepEqual([cards.map((card) => previews(card).length), box(cards[1]).value], [[1, 1, 1], "use the live name"], "a refresh keeps every card's picture and words");
	await tap(button(block, "Submit answers"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answers: [{ number: 1, yes: true, pictures: [asSent(png)] }, { number: 2, words: "use the live name", pictures: [asSent(jpeg)] }, { number: 3, pictures: [asSent(gif)] }] }]);
});

void test("yes to all carries the pictures chosen on its cards at their numbers, every card yes", async () => {
	const { screen, block, cards } = await grilling();
	const png = pictureFile("card.png", "image/png", "png-bytes");
	const gif = pictureFile("card.gif", "image/gif", "gif-bytes");
	await choose(pictureInput(cards[0]), [png]);
	await choose(pictureInput(cards[2]), [gif]);
	await tap(button(block, "Yes to all"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answers: [{ number: 1, yes: true, pictures: [asSent(png)] }, { number: 2, yes: true }, { number: 3, yes: true, pictures: [asSent(gif)] }] }]);
});

void test("typing words in one question of a round switches Yes to all off at once, emptying the box or leaving only blanks switches it back on, and Submit answers can be tapped throughout", async () => {
	const { screen, block, cards } = await grilling();
	const yesToAll = () => button(block, "Yes to all");
	const submit = () => button(block, "Submit answers");
	assert.deepEqual([yesToAll().disabled, submit().disabled], [false, false], "with nothing typed, both can be tapped");
	typeInto(box(cards[1]), "use the live name");
	assert.deepEqual([yesToAll().disabled, submit().disabled], [true, false], "words in one box switch Yes to all off, and Submit answers stays on");
	await tap(yesToAll());
	assert.deepEqual(screen.sent, [], "a tap on the greyed-out Yes to all sends nothing");
	typeInto(box(cards[1]), "");
	assert.equal(yesToAll().disabled, false, "emptying the box switches it back on");
	typeInto(box(cards[1]), "   ");
	assert.deepEqual([yesToAll().disabled, submit().disabled], [false, false], "blanks alone are not words");
	typeInto(box(cards[1]), "use the live name");
	assert.equal(yesToAll().disabled, true);
	await tap(submit());
	assert.deepEqual([screen.sent.length, screen.sent[0]?.body], [1, { project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answers: [{ number: 2, words: "use the live name" }] }], "Submit answers sends the typed words throughout");
});

void test("Yes to all is off when a question holds both a chosen Yes and typed words, and on when questions hold only a chosen Yes or a chosen picture", async () => {
	const { block, cards } = await grilling();
	const yesToAll = () => button(block, "Yes to all");
	await tap(button(cards[0], "Yes"));
	await choose(pictureInput(cards[2]), [pictureFile("card.gif", "image/gif", "gif-bytes")]);
	assert.equal(yesToAll().disabled, false, "a chosen Yes, and a chosen picture on another question, switch nothing off");
	await tap(button(cards[1], "Yes"));
	typeInto(box(cards[1]), "use the live name");
	assert.equal(yesToAll().disabled, true, "words count even where Yes is also chosen on that question");
	typeInto(box(cards[1]), "");
	assert.equal(yesToAll().disabled, false, "and with the words gone, the chosen Yes and picture alone leave it on");
});

void test("Yes to all is off as soon as the round is drawn again with words kept in a box, both when the round's wording changes and when another round takes its place", async () => {
	const { screen, block, cards } = await grilling();
	typeInto(box(cards[1]), "half");
	assert.equal(button(block, "Yes to all").disabled, true);
	await screen.show(facts([project("alpha", { asks: [ask({ kind: "grilling", question: roundText.replace("Round 2", "Round 2, again"), round: roundParts })] })]));
	const reworded = withClass(block, "grilling-question");
	assert.deepEqual([box(reworded[1]).value, button(block, "Yes to all").disabled], ["half", true], "the redrawn round holds the kept words, and Yes to all is off with no typing since the redraw");
	const next = { heading: "Round 3", questions: roundParts.questions.map((each) => ({ ...each, title: `${each.title} Really?` })) };
	await screen.show(facts([project("alpha", { asks: [ask({ id: "q-2", kind: "grilling", question: "Round 3", round: next })] })]));
	const replaced = withClass(block, "grilling-question");
	assert.deepEqual([box(replaced[1]).value, button(block, "Yes to all").disabled], ["half", true], "and when another round takes its place, the words it kept switch Yes to all off from the moment it is drawn");
});

void test("after Submit answers is refused, or its reply is lost, every button of the round is back on except Yes to all and the words are still in their box", async () => {
	const round = ask({ kind: "grilling", question: roundText, round: roundParts });
	const screen = await openHeld(withAsks([round]));
	const block = withClass(screen.body, "ask")[0];
	const cards = withClass(block, "grilling-question");
	const backOnExceptYesToAll = (): boolean => all(block).filter((each) => each.tagName === "BUTTON" && each.textContent !== "Yes to all").every((each) => !each.disabled) && button(block, "Yes to all").disabled;
	typeInto(box(cards[1]), "use the live name");
	assert.equal(button(block, "Yes to all").disabled, true);
	void tap(button(block, "Submit answers"));
	await screen.reply("not now", 409);
	assert.deepEqual([seen(block).includes("not now"), backOnExceptYesToAll(), box(cards[1]).value], [true, true, "use the live name"], "refused: the end of the send does not switch Yes to all back on over typed words, and every other button is on");
	void tap(button(block, "Submit answers"));
	await screen.lose();
	assert.deepEqual([/could not be sent/.test(words(block)), backOnExceptYesToAll(), box(cards[1]).value], [true, true, "use the live name"], "and lost on the way: the same, with the words still in their box");
});

void test("words typed while Yes to all waits for a chosen picture to be read stop it, send nothing, stay in their box, and are said why in one sentence by the question", async () => {
	const { screen, block, cards } = await grilling();
	const slow: PictureFile = { name: "slow.jpg", type: "image/jpeg", bytes: "slow-bytes", delayMs: 500 };
	const choosing = choose(pictureInput(cards[0]), [slow]);
	const answering = tap(button(block, "Yes to all"));
	typeInto(box(cards[1]), "use the live name");
	await answering;
	await choosing;
	assert.deepEqual(screen.sent, [], "nothing was sent");
	assert.match(words(block), /Yes to all was not sent because words were typed while a picture was being read\./, "one plain sentence by the question says why");
	assert.doesNotMatch(words(block), /Sending/);
	assert.deepEqual([box(cards[1]).value, previews(cards[0]).length, button(block, "Yes to all").disabled, button(block, "Submit answers").disabled], ["use the live name", 1, true, false], "the words stay, the read picture stands, Yes to all is off over the words and Submit answers is on");
});

void test("a paste that also carries words is left to the browser, so its words are not lost for its picture", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask()] })]));
	const block = askOn(screen, "Which one?");
	const target = box(block);
	assert.ok(target.onpaste, "the box takes a paste");
	let prevented = false;
	const png = pictureFile("copied.png", "image/png", "png-bytes");
	await target.onpaste({ clipboardData: { files: [png], getData: (format) => (format === "text/plain" ? "copied words" : "") }, preventDefault: () => { prevented = true; } });
	assert.deepEqual([prevented, previews(block).length], [false, 0], "the paste stands as words for the browser to place, with no picture taken from it");
	await target.onpaste({ clipboardData: { files: [png], items: [{ kind: "string", type: "text/plain" }] }, preventDefault: () => { prevented = true; } });
	assert.deepEqual([prevented, previews(block).length], [false, 0], "and a paste whose items carry plain text beside the file is left alone the same way");
	await pasteInto(target, [png]);
	assert.equal(previews(block).length, 1, "a paste of a picture alone is still taken as a picture");
});

void test("a pasted file of no picture kind is not taken, and the box says which kinds can be added", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask()] })]));
	const block = askOn(screen, "Which one?");
	await pasteInto(box(block), [pictureFile("notes.pdf", "application/pdf", "pdf-bytes")]);
	assert.deepEqual(previews(block), [], "no broken preview stands for it");
	assert.match(words(block), /JPEG, PNG, GIF or WebP/, "it says which kinds can be added");
});

void test("a half-answered round survives a refresh and a change of the round's words", async () => {
	const { screen, block, cards } = await grilling();
	await tap(button(cards[0], "Yes"));
	box(cards[1]).value = "half";
	box(cards[1]).focus();
	await screen.refresh();
	assert.deepEqual([withClass(block, "grilling-question"), box(cards[1]).value, screen.document.activeElement === box(cards[1]), button(cards[0], "Yes").className], [cards, "half", true, "grilling-yes selected"]);
	await screen.show(facts([project("alpha", { asks: [ask({ kind: "grilling", question: roundText.replace("Round 2", "Round 2, again"), round: roundParts })] })]));
	const again = withClass(block, "grilling-question");
	assert.deepEqual([box(again[1]).value, button(again[0], "Yes").className], ["half", "grilling-yes selected"], "and a change of the round's words");
});

void test("a round replaced by another with the same numbers keeps the words typed and clears each Yes marked", async () => {
	const { screen, block, cards } = await grilling();
	await tap(button(cards[0], "Yes"));
	box(cards[1]).value = "half";
	const next = { heading: "Round 3", questions: roundParts.questions.map((each) => ({ ...each, title: `${each.title} Really?` })) };
	await screen.show(facts([project("alpha", { asks: [ask({ id: "q-2", kind: "grilling", question: "Round 3", round: next })] })]));
	const again = withClass(block, "grilling-question");
	assert.deepEqual([box(again[1]).value, button(again[0], "Yes").className], ["half", "grilling-yes"]);
	screen.pass(2);
	await tap(button(block, "Submit answers"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: null, ask: "q-2", answers: [{ number: 2, words: "half" }] }], "only what he can see goes, for the round he sees");
});

void test("the same round asked again clears each Yes marked", async () => {
	const { screen, block, cards } = await grilling();
	await tap(button(cards[0], "Yes"));
	await screen.show(facts([project("alpha", { asks: [ask({ id: "q-2", kind: "grilling", question: roundText, round: roundParts })] })]));
	assert.equal(button(withClass(block, "grilling-question")[0], "Yes").className, "grilling-yes");
});

void test("after a refusal the page reads its facts again and shows the question that stands there now, with the words typed", async () => {
	let now = withAsks([ask()]);

	const screen = await openScreen("main", {
		"data.json": () => now,
		answer: () => {
			now = withAsks([ask({ id: "q-2", question: "Which one, then?" })]);

			return { status: 409, message: "the question has changed" };
		},
	});

	const block = askOn(screen, "Which one?");
	box(block).value = "This one";
	await tap(button(block, "Answer"));
	assert.ok(seen(block).includes("Which one, then?"));
	assert.equal(answerLine(screen), "the question has changed");
	assert.doesNotMatch(words(block), /the question has changed/, "it is not said beside a question it is not about");
	assert.equal(box(block).value, "This one");
});

void test("a tap within a second of the questions moving sends nothing and asks for another, whichever button it is", async () => {
	const round = (id: string) => ask({ id, kind: "grilling", question: roundText, round: roundParts });

	const cases: Array<[string, Array<Ask>, Array<Ask>, string, string]> = [
		["a new question", [first], [second, first], "", "Yes"],
		["another order", [first, second], [second, first], "", "Yes"],
		["one gone", [second, first], [first], "", "Yes"],
		["another id", [first], [ask({ id: "q-2" })], "Words", "Answer"],
		["a gate", [ask({ kind: "gate", run: "run-1" })], [ask({ id: "q-2", kind: "gate", run: "run-1" })], "Words", "Send back"],
		["a whole round", [round("q-1")], [round("q-2")], "", "Yes to all"],
		["a round's answers", [round("q-1")], [round("q-2")], "Words", "Submit answers"],
	];

	for (const [what, before, after, typed, name] of cases) {
		const screen = await open(withAsks(before));
		screen.pass(60);
		await screen.show(withAsks(after));
		const block = the(screen.body, what, (each) => each.className === "ask" && !each.textContent.includes("The other?"));
		box(block).value = typed;
		screen.pass(0.9);
		await tap(button(block, name));
		assert.deepEqual(screen.sent, [], what);
		assert.match(words(block), /tap again/, what);
		screen.pass(0.2);
		await tap(button(block, name));
		assert.equal(screen.sent.length, 1, `${what}, tapped later`);
	}
});

void test("a tap goes at once after the first showing, and after a refresh that moved no question", async () => {
	const screen = await open(withAsks([ask()]));
	await tap(button(askOn(screen, "Which one?"), "Yes"));
	assert.equal(screen.sent.length, 1);
	await screen.show(facts([project("alpha", { asks: [ask()], epics: [epic("alpha-1", "Another title")] })]));
	await tap(button(askOn(screen, "Which one?"), "Yes"));
	assert.equal(screen.sent.length, 2);
});

void test("from the tap until the reply every button of that question is off, it says so, and a second tap posts nothing", async () => {
	const plain = ask();
	const gate = ask({ kind: "gate", run: "run-1" });
	const round = ask({ kind: "grilling", question: roundText, round: roundParts });

	// Each question's buttons now include its Add picture button — one per card on a round.
	const cases: Array<[string, Ask, string, number]> = [
		["a plain question's yes", plain, "Yes", 3],
		["a plain question's words", plain, "Answer", 3],
		["a gate's yes", gate, "Yes", 3],
		["a gate sent back", gate, "Send back", 3],
		["a whole round", round, "Yes to all", 8],
		["a round's answers", round, "Submit answers", 8],
	];

	for (const [what, asked, name, count] of cases) {
		const screen = await openHeld(withAsks([asked, second]));
		const block = withClass(screen.body, "ask")[0];
		const off = () => all(block).filter((each) => each.tagName === "BUTTON").map((each) => each.disabled);
		const allOff = Array<boolean>(count).fill(true);
		// Yes to all cannot be tapped while a box holds words, so its case types none; the round's answers keep their words, and Yes to all stays off over them when that send ends.
		const typed = name === "Yes to all" ? "" : "My words";
		const backOn = (): Array<boolean> => all(block).filter((each) => each.tagName === "BUTTON").map((each) => each.textContent === "Yes to all" && typed !== "");
		box(block).value = typed;
		void tap(button(block, name));
		assert.deepEqual([off(), seen(block).includes("Sending…")], [allOff, true], what);
		assert.equal(button(askOn(screen, "The other?"), "Yes").disabled, false, "another question can be answered meanwhile");
		await screen.show(withAsks([{ ...asked, spec: "Read since" }, second]));
		assert.deepEqual([off(), seen(block).includes("Sending…")], [allOff, true], `${what}, after a refresh that draws it again`);
		await tap(button(block, name));
		assert.equal(screen.sent.length, 1, what);
		await screen.reply("not now", 409);
		assert.deepEqual([off(), seen(block).includes("Sending…"), seen(block).includes("not now"), box(block).value], [backOn(), false, true, typed], `${what}, refused`);
		void tap(button(block, name));
		assert.equal(screen.sent.length, 2, `${what}, tapped again`);
		assert.doesNotMatch(words(block), /not now/);
		await screen.lose();
		assert.deepEqual([off(), /could not be sent/.test(words(block)), box(block).value], [backOn(), true, typed], `${what}, never sent`);
		assert.equal(answerLine(screen), "", "it stands with its question");
	}
});

void test("a warning about a recorded answer stands at the top once its question has left, until the next answer is sent", async () => {
	for (const [what, meanwhile] of [["before the reply", [second]], ["after it", [first, second]]] as const) {
		const screen = await openHeld(withAsks([first, second]));
		void tap(button(askOn(screen, "Which one?"), "Yes"));
		await screen.show(withAsks([...meanwhile]));
		await screen.reply("no Manager runs yet", 200, withAsks([second]));
		assert.equal(answerLine(screen), "no Manager runs yet", `the question left ${what}`);
		await screen.show(withAsks([second]));
		await screen.show(withAsks([second]));
		assert.equal(answerLine(screen), "no Manager runs yet");
		screen.pass(2);
		void tap(button(askOn(screen, "The other?"), "Yes"));
		assert.equal(answerLine(screen), "", "the next answer clears it");
		await screen.reply("", 200, withAsks([]));
		assert.deepEqual([answerLine(screen), withClass(screen.body, "ask").length], ["", 0], "a plain success shows no line");
	}
});

void test("an older answer's failure never comes to the top after a later answer was sent, whether that one was warned about or went well", async () => {
	for (const warning of ["no Manager runs yet", ""]) {
		const screen = await openHeld(withAsks([first, second]));
		void tap(button(askOn(screen, "Which one?"), "Yes"));
		await screen.lose();
		void tap(button(askOn(screen, "The other?"), "Yes"));
		await screen.reply(warning, 200, withAsks([first]));
		assert.match(words(askOn(screen, "Which one?")), /could not be sent/, "it still stands beside its own question");
		await screen.show(withAsks([]));
		assert.equal(answerLine(screen), warning);
	}
});

void test("the warnings of two answers sent before either reply stand at the top together", async () => {
	const screen = await openHeld(withAsks([first, second]));
	void tap(button(askOn(screen, "Which one?"), "Yes"));
	void tap(button(askOn(screen, "The other?"), "Yes"));
	await screen.reply("the answer waits for em-one", 200, withAsks([second]));
	await screen.reply("the answer waits for em-two", 200, withAsks([]));
	assert.equal(answerLine(screen), "the answer waits for em-one · the answer waits for em-two");
});

void test("an answer no reply came to is said to be perhaps recorded once its question has left", async () => {
	for (const [what, meanwhile] of [["before the line broke", []], ["after it", [first]]] as const) {
		const screen = await openHeld(withAsks([first]));
		void tap(button(askOn(screen, "Which one?"), "Yes"));
		await screen.show(withAsks([...meanwhile]));
		await screen.lose();
		await screen.show(withAsks([]));
		assert.match(answerLine(screen) ?? "", /may have been recorded/, what);
		assert.doesNotMatch(answerLine(screen) ?? "", /Try again/, what);
	}
});

void test("a recorded answer's buttons stay off until the page has read its facts again", async () => {
	const reads: Array<() => void> = [];
	let recorded = false;

	const screen = await openScreen("main", {
		"data.json": async () => {
			if (recorded) {await new Promise<void>((resolve) => { reads.push(resolve); });}

			return withAsks([first]);
		},
		"answer": () => {
			recorded = true;

			return { message: "" };
		},
	});

	const block = askOn(screen, "Which one?");
	const answering = tap(button(block, "Yes"));
	await turns();
	assert.deepEqual([reads.length, button(block, "Yes").disabled, seen(block).includes("Sending…")], [1, true, true]);
	reads[0]();
	await answering;
	assert.deepEqual([button(block, "Yes").disabled, seen(block).includes("Sending…")], [false, false], "a question that still stands can be answered");
});

void test("an answer whose reply comes while the page is hidden keeps its buttons off until the page is shown and has read its facts", async () => {
	const screen = await openScreen("main", { "data.json": () => withAsks([first]), "answer": () => ({ message: "" }) });
	const block = askOn(screen, "Which one?");
	const answering = tap(button(block, "Yes"));
	screen.hide();
	await screen.settled();
	assert.deepEqual([button(block, "Yes").disabled, seen(block).includes("Sending…")], [true, true]);
	screen.show();
	await answering;
	assert.deepEqual([button(block, "Yes").disabled, seen(block).includes("Sending…")], [false, false]);
});

void test("a tap that sends no answer leaves the line at the top standing", async () => {
	const screen = await openHeld(withAsks([first, second]));
	void tap(button(askOn(screen, "Which one?"), "Yes"));
	await screen.reply("no Manager runs yet", 200, withAsks([second]));
	await tap(button(askOn(screen, "The other?"), "Yes"));
	assert.deepEqual([screen.sent.length, answerLine(screen)], [1, "no Manager runs yet"]);
});

void test("a refusal whose question has left stands at the top, whenever it leaves", async () => {
	const at = await openHeld(withAsks([first]));
	void tap(button(askOn(at, "Which one?"), "Yes"));
	await at.reply("no longer open", 409, withAsks([]));
	assert.equal(answerLine(at), "no longer open");
	const later = await openHeld(withAsks([first]));
	void tap(button(askOn(later, "Which one?"), "Yes"));
	await later.reply("Beads could not be read", 409);
	assert.deepEqual([answerLine(later), seen(askOn(later, "Which one?")).includes("Beads could not be read")], ["", true]);
	await later.show(withAsks([]));
	assert.equal(answerLine(later), "Beads could not be read");
});

void test("a question that takes the place of one being answered can be answered itself, and the first one's reply stands at the top", async () => {
	const screen = await openHeld(withAsks([first]));
	void tap(button(askOn(screen, "Which one?"), "Yes"));
	await screen.show(withAsks([ask({ id: "q-2", question: "And then?" })]));
	const block = askOn(screen, "And then?");
	assert.deepEqual([button(block, "Yes").disabled, words(block).includes("Sending…")], [false, false]);
	screen.pass(2);
	void tap(button(block, "Yes"));
	await screen.reply("no Manager runs yet");
	assert.deepEqual([answerLine(screen), button(block, "Yes").disabled, words(block).includes("Sending…")], ["no Manager runs yet", true, true], "the second is still being sent");
});

void test("an Ask in the old shape, a round written as text included, shows its text with one answer box and can be answered", async () => {
	const screen = await open(facts([project("alpha", { asks: [ask({ kind: "grilling", question: roundText })] })]));
	const block = withClass(screen.body, "ask")[0];
	assert.equal(withClass(block, "grilling-question").length, 0, "no cards are read out of its text");
	assert.ok(seen(block).includes(roundText.trim()), "its text shows whole");
	box(block).value = "Ship the archive first";
	await tap(button(block, "Answer"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", bead: "alpha-1", run: null, ask: "q-1", answer: "Ship the archive first", decision: "" }]);
});

void test("the page loads one time at a time, and an act taken meanwhile loads again after it", async () => {
	const answers: Array<() => void> = [];
	let held = false;
	let now = facts([project("alpha"), project("beta")]);

	const screen = await openScreen("main", {
		"data.json": async () => {
			const then = now;

			if (held) {await new Promise<void>((resolve) => { answers.push(resolve); });}

			return then;
		},
		"go": () => {
			now = facts([project("alpha")]);

			return { message: "set going" };
		},
	});

	const loads = () => screen.asked.filter((each) => each.endsWith("data.json")).length;
	const before = loads();
	held = true;
	screen.tick();
	screen.tick();
	assert.equal(loads(), before + 1);
	const acting = tap(button(section(screen.body, "alpha ·"), "go"));
	held = false;

	while (screen.asked.at(-1) !== "/go") {await new Promise((resolve) => { setImmediate(resolve); });}

	answers.shift()?.();
	await acting;
	await screen.settled();
	assert.equal(loads(), before + 2);
	const projects = screen.document.getElementById("projects");
	assert.ok(projects);
	assert.deepEqual(headings(projects), ["alpha"], "what the act changed shows, not what the older answer held");
});

/** A screen opened behind another tab, whose every request stays unanswered until `answered` lets the oldest one go. */
const heldScreen = async (name: string, address: string, answer: () => object) => {
	const held: Array<() => void> = [];
	const screen = await openScreen(name, { "data.json": () => new Promise<object>((resolve) => { held.push(() => { resolve(answer()); }); }) }, address, true);

	const answered = async (): Promise<void> => {
		held.shift()?.();

		for (let turn = 0; turn < 5; turn++) {await new Promise((resolve) => { setImmediate(resolve); });}
	};

	return { screen, answered };
};

for (const [name, address, answer] of [["main", "http://mac.test/", facts([])], ["bar", "http://mac.test/usage/", { pages: [], snapshot: null, message: null }], ["runs", "http://mac.test/runs/", { pages: [], projects: [], starts: [], held_back: "", message: null, filter: null }]] as const) {
	void test(`the ${name} script sends no request while one is unanswered`, async () => {
		const { screen, answered } = await heldScreen(name, address, () => answer);
		screen.show();
		screen.tick();
		screen.tick();
		assert.equal(screen.asked.length, 1);
		await answered();
		assert.equal(screen.asked.length, 1, "the ticks that stood down are not made up for");
		screen.tick();
		assert.equal(screen.asked.length, 2);
		await answered();
	});

	void test(`the ${name} script asks nothing while hidden, and at once when it is shown again`, async () => {
		const { screen, answered } = await heldScreen(name, address, () => answer);
		screen.show();
		await answered();
		screen.hide();
		screen.tick();
		assert.equal(screen.asked.length, 1);
		screen.show();
		assert.equal(screen.asked.length, 2, "before its clock comes round");
		await answered();
	});

	void test(`the ${name} script shown again while a request is unanswered asks once more after it, unless hidden by then`, async () => {
		const { screen, answered } = await heldScreen(name, address, () => answer);
		screen.show();
		screen.hide();
		screen.show();
		assert.equal(screen.asked.length, 1);
		await answered();
		assert.equal(screen.asked.length, 2, "the first answer may be from before it was hidden");
		screen.show();
		screen.hide();
		await answered();
		assert.equal(screen.asked.length, 2);
	});

	void test(`the ${name} script opened in a hidden tab asks nothing until it is shown`, async () => {
		const screen = await openScreen(name, { "data.json": () => answer }, address, true);
		screen.tick();
		assert.deepEqual(screen.asked, []);
		screen.show();
		assert.equal(screen.asked.length, 1);
	});
}

void test("a project's heading changes its priority and sets it going, and the top of the page does so for all", async () => {
	const screen = await open(facts([project("alpha", { priority: 2 }), project("rootless", { priority: null })], { priority_floor: 1 }), { message: "alpha was set going" });
	const heading = section(screen.body, "alpha ·").kids[0];
	const choice = the(heading, "its priority", (each) => each.tagName === "SELECT");
	assert.deepEqual([choice.value, choice.disabled, choice.kids.map((each) => each.textContent)], ["2", false, ["P0", "P1", "P2", "P3", "P4"]]);
	choice.value = "0";
	await choice.onchange?.();
	await tap(button(heading, "go"));
	assert.ok(seen(heading).includes("alpha was set going"), "the server's words stand beside it");
	const none = the(section(screen.body, "rootless ·").kids[0], "its priority", (each) => each.tagName === "SELECT");
	assert.deepEqual([none.disabled, none.kids.map((each) => each.textContent)], [true, ["P—"]], "a project with no root Bead has none to change");
	const top = screen.document.getElementById("global");
	assert.ok(top);
	const floor = the(top, "the floor", (each) => each.tagName === "SELECT");
	assert.equal(floor.value, "1");
	floor.value = "";
	await floor.onchange?.();
	await tap(button(top, "go"));
	assert.deepEqual(screen.sent.map((each) => [each.path, each.body, each.key === keyIn("main")]), [
		["priority", { project: "alpha", priority: 0 }, true], ["go", { project: "alpha" }, true], ["floor", { floor: null }, true], ["go-all", {}, true],
	]);
	await screen.refresh();
	assert.equal(the(section(screen.body, "alpha ·").kids[0], "its priority", (each) => each.tagName === "SELECT"), choice, "a choice open in it is not taken away by a refresh");
});

void test("both limits stand beside the priority floor at the top, each with what goes now, and changing one sends it", async () => {
	const screen = await open(facts([project("alpha")], { priority_floor: 1, run_limit: 4, runs_building: 2, project_limit: 3, projects_going: 1 }));
	const top = screen.document.getElementById("global");
	assert.ok(top);
	const shown = seen(top);

	for (const words of ["Priority floor", "Runs building at once", "2 building now", "Projects going at once", "1 going now"]) {assert.ok(shown.includes(words), `${words} stands at the top`);}

	assert.ok(shown.indexOf("Runs building at once") > shown.indexOf("Priority floor") && shown.indexOf("Projects going at once") > shown.indexOf("2 building now"), "both limits stand beside the floor, each with its now count after it");
	const inputs = all(top).filter((each) => each.tagName === "INPUT");
	assert.deepEqual(inputs.map((each) => each.value), ["4", "3"], "each limit shows the number standing");
	assert.equal(all(top).filter((each) => each.tagName === "SELECT").length, 1, "beside the floor's own choice no other setting stands on the main page");
	inputs[0].value = "6";
	await inputs[0].onchange?.();
	inputs[1].value = "";
	await inputs[1].onchange?.();
	assert.deepEqual(screen.sent.map((each) => [each.path, each.body, each.key === keyIn("main")]), [
		["runs-limit", { runs: "6" }, true], ["project-limit", { projects: null }, true],
	]);
});

void test("with no project limit the box stands empty saying no limit, and the count beside it stays short", async () => {
	const screen = await open(facts([project("alpha")], { run_limit: 4, runs_building: 0, project_limit: null, projects_going: 1 }));
	const top = screen.document.getElementById("global");
	assert.ok(top);
	const inputs = all(top).filter((each) => each.tagName === "INPUT");
	assert.deepEqual(inputs.map((each) => each.value), ["4", ""], "no limit stands as an empty box");
	assert.equal(inputs[1].attributes.get("placeholder"), "no limit", "the empty box says no limit, so the count beside it need not");
	assert.ok(seen(top).includes("1 going now") && !seen(top).includes("1 going now, no limit"), "how many are going stands short, on the same line as its box");
});

void test("a limit at 0 says under its control that nothing new starts, stays through a refresh, and stops once raised", async () => {
	const screen = await open(facts([project("alpha")], { run_limit: 0, runs_building: 1, project_limit: 0, projects_going: 1 }));
	const top = screen.document.getElementById("global");
	assert.ok(top);
	const limits = withClass(top, "global-limit");
	assert.equal(limits.length, 2, "each limit stands in its own place at the top");
	const inputs = limits.map((limit) => the(limit, "a limit box", (each) => each.tagName === "INPUT"));
	assert.deepEqual(inputs.map((each) => each.value), ["0", "0"], "0 shows as 0 in each box");
	const zeroLines = (): Array<string> => limits.map((limit) => withClass(limit, "limit-zero")[0]?.textContent ?? "");
	assert.deepEqual(zeroLines(), ["No new build starts. Those going finish.", "No new project is set going. Those going carry on."], "each limit at 0 says what 0 does, in its own place");
	assert.ok(seen(limits[0]).indexOf("No new build starts. Those going finish.") > seen(limits[0]).indexOf("1 building now"), "the Run line stands under its count");
	assert.ok(seen(limits[1]).indexOf("No new project is set going. Those going carry on.") > seen(limits[1]).indexOf("1 going now"), "and the project line under its count");

	await screen.refresh();
	assert.deepEqual(zeroLines(), ["No new build starts. Those going finish.", "No new project is set going. Those going carry on."], "both lines stay through a refresh");

	await screen.show(facts([project("alpha")], { run_limit: 2, runs_building: 1, project_limit: 0, projects_going: 1 }));
	assert.deepEqual(zeroLines(), ["", "No new project is set going. Those going carry on."], "raising the Run limit takes its line away, and only its line");

	await screen.show(facts([project("alpha")], { run_limit: 2, runs_building: 1, project_limit: null, projects_going: 1 }));
	assert.deepEqual(zeroLines(), ["", ""], "no limit at all says nothing, as a raised limit does");
});

void test("a refused limit says why inside its own place, and a poll does not take the value being typed away", async () => {
	const refused = "'-1' is not allowed for Runs building at once: it takes a whole number of at least 0";
	const screen = await open(facts([project("alpha")], { run_limit: 4, runs_building: 0, project_limit: 4, projects_going: 0 }), { status: 409, message: refused });
	const top = screen.document.getElementById("global");
	assert.ok(top);
	const limits = withClass(top, "global-limit");
	assert.equal(limits.length, 2, "each limit stands in its own place at the top");
	const runs = the(limits[0], "the Run limit", (each) => each.tagName === "INPUT");
	runs.value = "-1";
	await runs.onchange?.();
	assert.deepEqual(withClass(limits[0], "global-message").map((each) => each.textContent), [refused], "the reason stands inside the Run limit's place");
	assert.deepEqual(withClass(limits[1], "global-message").map((each) => each.textContent), [""], "and not beside the project limit");
	runs.focus();
	runs.value = "12";
	await screen.show(facts([project("alpha")], { run_limit: 4, runs_building: 1, project_limit: 4, projects_going: 0 }));
	assert.equal(runs.value, "12", "a poll does not overwrite the box being typed in");
	assert.ok(seen(top).includes("1 building now"), "while the now count follows the facts");
});

void test("a mistyped project limit sends the words typed, refused in its own place, never no limit", async () => {
	const refused = "'5-' is not allowed for Projects going at once: it takes a whole number of at least 0, or none";
	const screen = await open(facts([project("alpha")], { run_limit: 4, runs_building: 0, project_limit: 3, projects_going: 0 }), { status: 409, message: refused });
	const top = screen.document.getElementById("global");
	assert.ok(top);
	const limits = withClass(top, "global-limit");
	const projects = the(limits[1], "the project limit", (each) => each.tagName === "INPUT");
	assert.deepEqual([projects.attributes.get("type"), projects.attributes.get("inputmode")], ["text", "numeric"], "a text box, not a number box: a browser empties a number box holding unreadable text, and an emptied project box would read as no limit");
	projects.value = "5-";
	await projects.onchange?.();
	assert.deepEqual(screen.sent.map((each) => [each.path, each.body]), [["project-limit", { projects: "5-" }]], "the typed words are sent, not an emptied box read as no limit");
	assert.deepEqual(withClass(limits[1], "global-message").map((each) => each.textContent), [refused], "the reason stands inside the project limit's place");
	assert.deepEqual(withClass(limits[0], "global-message").map((each) => each.textContent), [""], "and not beside the Run limit");
});

void test("a refused limit and a saved limit are each marked as their own kind, inside that limit's place", async () => {
	const refusedText = "'-1' is not allowed for Runs building at once: it takes a whole number of at least 0";
	const refusedScreen = await open(facts([project("alpha")], { run_limit: 4, runs_building: 0, project_limit: 4, projects_going: 0 }), { status: 409, message: refusedText });
	const refusedTop = refusedScreen.document.getElementById("global");
	assert.ok(refusedTop);
	const refusedLimits = withClass(refusedTop, "global-limit");
	const runsBox = the(refusedLimits[0], "the Run limit", (each) => each.tagName === "INPUT");
	runsBox.value = "-1";
	await runsBox.onchange?.();
	const refusedMessage = withClass(refusedLimits[0], "global-message")[0];
	assert.deepEqual([refusedMessage.textContent, refusedMessage.className.split(" ").includes("small-message"), refusedMessage.className.split(" ").includes("small-message-error"), refusedMessage.className.split(" ").includes("small-message-saved")], [refusedText, true, true, false], "a refusal at a limit is marked as a refusal");

	const savedScreen = await open(facts([project("alpha")], { run_limit: 4, runs_building: 0, project_limit: 4, projects_going: 0 }), { message: "saved" });
	const savedTop = savedScreen.document.getElementById("global");
	assert.ok(savedTop);
	const savedLimits = withClass(savedTop, "global-limit");
	const projectsBox = the(savedLimits[1], "the project limit", (each) => each.tagName === "INPUT");
	projectsBox.value = "5";
	await projectsBox.onchange?.();
	const savedMessage = withClass(savedLimits[1], "global-message")[0];
	assert.deepEqual([savedMessage.textContent, savedMessage.className.split(" ").includes("small-message"), savedMessage.className.split(" ").includes("small-message-saved"), savedMessage.className.split(" ").includes("small-message-error")], ["saved", true, true, false], "a saved limit is marked as saved, in the project limit's own place");
	assert.equal(withClass(savedLimits[0], "global-message")[0]?.textContent, "", "and not beside the Run limit");
});

void test("the plain words switch stands only where the facts give it, shows the setting standing, and one tap sends the other", async () => {
	const hidden = await open(facts([project("alpha")]));
	const hiddenTop = hidden.document.getElementById("global");
	assert.ok(hiddenTop);
	assert.equal(withClass(hiddenTop, "plain-words-switch").length, 0, "where plain words has never been on, no switch stands");

	const screen = await open(facts([project("alpha")], { plain_words: "on" }));
	const top = screen.document.getElementById("global");
	assert.ok(top);
	const row = withClass(top, "global-plain-words")[0];
	assert.ok(row, "the switch stands in its own row at the top");
	const words = withClass(top, "plain-words-switch")[0];
	assert.ok(words);
	/** What he sees in the row, and what a screen reader is told of the control in it. */
	const told = (control: typeof words) => [seen(row).slice(0, 2), control.attributes.get("role"), control.attributes.get("aria-label"), control.attributes.get("aria-checked")];
	assert.deepEqual(told(words), [["Plain words", "On"], "switch", "Plain words", "true"], "the label, the word On, and a switch named Plain words that is on");
	assert.ok(seen(top).indexOf("Plain words") < seen(top).indexOf("Priority floor"), "the switch stands above the priority floor");

	await tap(words);
	assert.deepEqual(screen.sent.map((each) => [each.path, each.body]), [["plain-words", { on: false }]], "one tap sends off");

	await screen.show(facts([project("alpha")], { plain_words: "off" }));
	const backOff = withClass(top, "plain-words-switch")[0];
	assert.ok(backOff === words, "the same switch stands after the tap, kept across the refresh");
	assert.deepEqual(told(backOff), [["Plain words", "Off"], "switch", "Plain words", "false"], "the same label, the word Off, and the switch now off");

	await tap(backOff);
	assert.deepEqual(screen.sent.map((each) => [each.path, each.body]), [["plain-words", { on: false }], ["plain-words", { on: true }]], "one tap on the standing off switch sends on again");
});

void test("a refused plain words change says why inside the switch's own row", async () => {
	const refused = "the plain words change was refused";
	const screen = await open(facts([project("alpha")], { plain_words: "on" }), { status: 409, message: refused });
	const top = screen.document.getElementById("global");
	assert.ok(top);
	const row = withClass(top, "global-plain-words")[0];
	assert.ok(row);
	await tap(withClass(row, "plain-words-switch")[0]);
	const message = withClass(row, "global-message")[0];
	assert.deepEqual([message?.textContent, message?.className.split(" ").includes("small-message-error")], [refused, true], "the refusal stands beside the switch, marked as a refusal");
});

void test("a refused priority and a saved priority are each marked as their own kind, beside the priority", async () => {
	const refused = await priorityMessageAfterChange({ status: 409, message: "the priority was refused" });
	assert.deepEqual([refused.textContent, refused.className.split(" ").includes("small-message-error"), refused.className.split(" ").includes("small-message-saved")], ["the priority was refused", true, false], "a refusal elsewhere on the main page is marked as a refusal");
	const saved = await priorityMessageAfterChange({ message: "the priority is saved" });
	assert.deepEqual([saved.textContent, saved.className.split(" ").includes("small-message-saved"), saved.className.split(" ").includes("small-message-error")], ["the priority is saved", true, false], "and a saved change elsewhere is marked as saved");
});

void test("Sending… is marked as help while an answer waits, a refusal as a refusal, and a recorded answer as saved", async () => {
	const screen = await openHeld(withAsks([ask()]));
	const block = askOn(screen, "Which one?");
	const message = (): PageElement => withClass(block, "ask-message")[0];
	const kinds = (): [boolean, boolean, boolean] => [message().className.split(" ").includes("small-message-help"), message().className.split(" ").includes("small-message-error"), message().className.split(" ").includes("small-message-saved")];

	void tap(button(block, "Yes"));
	assert.deepEqual([message().textContent, kinds()], ["Sending…", [true, false, false]], "while sending, the message is marked as help, not as a refusal or a save");

	await screen.reply("not now", 409);
	assert.deepEqual([message().textContent, kinds()], ["not now", [false, true, false]], "a refused answer is marked as a refusal");

	void tap(button(block, "Yes"));
	assert.deepEqual([message().textContent, kinds()], ["Sending…", [true, false, false]], "sending again is marked as help again");

	await screen.reply("recorded");
	assert.deepEqual([message().textContent, kinds()], ["recorded", [false, false, true]], "and a recorded answer is marked as saved");
});

void test("a project's information icon opens its Epics on the Epics page, and no icon stands beside an Epic, where this Mac has the Epics page", async () => {
	const pages = [{ title: "Main", href: "./", current: true }, { title: "Epics", href: "epics/", current: false }, { title: "Runs", href: "runs/", current: false }];
	const screen = await open({ ...withAsks([]), pages }, undefined, "http://mac.test/hub/");
	const icons = () => withClass(screen.body, "epics-info-icon");
	assert.equal(icons().length, 1, "one icon stands on the page: beside the project, none beside its Epic and none at the top beside the go");
	assert.deepEqual([icons()[0].href, icons()[0].attributes.get("aria-label"), insideSummary(icons()[0])], ["http://mac.test/hub/epics/#alpha", "Epics for alpha", true], "the project's icon opens the Epics page on that project, from inside its heading");
	assert.equal(withClass(screen.body, "runs-info-icon").length, 0, "no icon opens the Runs page any more: it stands in the menu");
	await tap(icons()[0]);
	assert.equal(section(screen.body, "alpha ·").open, false, "a tap on the icon opens the Epics page rather than folding the section it sits in");
	const sidebar = screen.document.getElementById("sidebar");
	assert.ok(sidebar);
	assert.deepEqual(sidebar.kids.map((each) => [each.textContent, each.href, each.attributes.get("aria-current")]), [["Main", "http://mac.test/hub/", "page"], ["Epics", "http://mac.test/hub/epics/", undefined], ["Runs", "http://mac.test/hub/runs/", undefined]], "the Epics page stands in the menu directly after Main, and the Runs page stays");
	assert.deepEqual([...new Set(screen.asked)], ["/hub/data.json"], "every address stays under the one the page was opened at");
	const menu = the(screen.body, "the menu button", (each) => each.attributes.get("id") === "menu-button");
	await tap(menu);
	assert.equal(sidebar.className, "open");
	await tap(menu);
	assert.equal(sidebar.className, "");
	await screen.show(withAsks([]));
	assert.equal(icons().length, 0, "where the facts name no Epics page, no icon stands");
});

void test("the page opened at a gate's own address goes to that question once it is there, and never again", async () => {
	const gate = ask({ kind: "gate", run: "run-1", question: "Right?" });
	const screen = await open(withAsks([]), undefined, "http://mac.test/#ask-run-1");
	await screen.show(withAsks([], [gate, ask({ question: "Another on the same Bead?" })]));
	const block = askOn(screen, "Right?");
	assert.deepEqual([block.scrolls, section(screen.body, "alpha ·").open, section(screen.body, "The page").open], [1, true, true]);
	await screen.refresh();
	assert.equal(block.scrolls, 1);
	assert.equal(all(screen.body).filter((each) => each.attributes.get("id") === "ask-run-1").length, 1);
});

void test("a mistyped setting warns at the top of the main page under its plain name linking to it, its sentence opening with no colon and offering a break after each slash, and goes once right", async () => {
	const warnings = [
		{ name: "Runs building at once", key: "MAX_RUNS", href: "settings/#MAX_RUNS", warning: "the Profile at ~/.config/factory/profile names 'lots', which is not allowed (it takes a whole number of at least 0); no good value was ever noted, so the default '4' is in use meanwhile" },
		{ name: "Whether a Spec waits for review", key: "SPEC_REVIEW", href: "settings/#SPEC_REVIEW", warning: "housekeeping (~/Developer/projects/housekeeping/.archon/.env) names 'slf', which is not allowed (it takes ask, self); no good value was ever noted, so the default 'ask' is in use meanwhile" },
	];

	const screen = await open(facts([project("alpha")], { setting_warnings: warnings }), undefined, "http://mac.test/hub/");
	const top = screen.document.getElementById("setting-warnings");
	assert.ok(top);
	const lines = withClass(top, "setting-warning");
	assert.deepEqual(lines.map((each) => each.textContent), [
		"Runs building at once" + warnings[0].warning,
		"Whether a Spec waits for review" + warnings[1].warning,
	], "the sentence stands with no colon after the button's name");
	assert.deepEqual(lines.map((each) => each.kids[1]?.textContent), [warnings[0].warning, warnings[1].warning], "the sentence after the button is the warning as written, opening with no colon");

	for (const [place, line] of lines.entries()) {
		const sentence = line.kids[1];
		const chunks = sentence.kids.filter((kid) => kid.tagName === "SPAN").map((kid) => kid.textContent);
		const breaks = sentence.kids.filter((kid) => kid.tagName === "WBR");
		assert.deepEqual([chunks.join(""), breaks.length, chunks.slice(0, -1).every((chunk) => chunk.endsWith("/"))], [warnings[place].warning, (warnings[place].warning.match(/\//g) ?? []).length, true], "a break stands after each slash, so a long path can go to the next line there instead of splitting a word");
	}

	assert.deepEqual(lines.map((each) => the(each, "its link to the setting", (kid) => kid.tagName === "A").href), ["http://mac.test/hub/settings/#MAX_RUNS", "http://mac.test/hub/settings/#SPEC_REVIEW"], "each warning opens the Settings page at that setting");
	assert.ok(!words(top).includes("MAX_RUNS") && !words(top).includes("SPEC_REVIEW"), "no warning on the main page names a key");
	await screen.show(facts([project("alpha")], { setting_warnings: [] }));
	assert.deepEqual([withClass(top, "setting-warning").length, top.textContent], [0, ""], "and goes away by itself once the value is right");
});

void test("facts that cannot be loaded are said to be missing, and what was shown stays", async () => {
	const answers = [facts([project("alpha")])];
	const screen = await openScreen("main", { "data.json": () => answers.shift() ?? Promise.reject(new Error("the server is down")) });
	await screen.refresh();
	assert.match(screen.document.getElementById("counts")?.textContent ?? "", /Could not load/);
	section(screen.body, "alpha ·");
});

void test("on on, a question shows his version and its Original button opens and closes what was written, at phone width", async () => {
	const screen = await open(withAsks([ask({ question: "Plain words: Which folder should stand?", original: "Which writeset should land?" })]));
	const block = withClass(screen.body, "ask")[0];
	assert.ok(block, "the question stands on the page");
	assert.ok(seen(block).includes("Plain words: Which folder should stand?"), "his version is what stands");
	assert.ok(!seen(block).includes("Which writeset should land?"), "the original stays behind its button");
	assert.ok(!words(block).includes("Not reworded"), "a reworded question carries no mark");

	const original = button(block, "Original");
	await tap(original);
	assert.ok(seen(block).includes("Which writeset should land?"), "one tap opens the original");
	await tap(original);
	assert.ok(!seen(block).includes("Which writeset should land?"), "the next tap closes it again");
});

void test("on on, a round shows his version on its cards and each card's Original button opens that card's original", async () => {
	const plainRound = {
		heading: "Plain words: Round 2",
		questions: roundParts.questions.map((one) => ({ ...one, title: `Plain words: ${one.title}`, text: one.text ? `Plain words: ${one.text}` : one.text })),
	};

	const screen = await open(withAsks([ask({ kind: "grilling", question: "Plain words, in full", round: plainRound, original: roundText, original_round: roundParts })]));
	const block = withClass(screen.body, "ask")[0];
	const cards = withClass(block, "grilling-question");

	assert.ok(words(block).includes("Plain words: Round 2"), "the heading carries his version");
	assert.ok(words(block).includes("Plain words: Which feed ships first?"), "the cards carry his version");
	assert.equal(cards.length, 3);
	assert.ok(!seen(cards[0]).includes("The archive has fast set."), "the first card's original stays behind its button until tapped");

	const firstOriginal = the(cards[0], "the first card's Original button", (each) => each.tagName === "BUTTON" && each.textContent === "Original");
	await tap(firstOriginal);
	assert.ok(seen(cards[0]).includes("The archive has fast set."), "tapping it opens what was written on that card");
	await tap(firstOriginal);
	assert.ok(!seen(cards[0]).includes("The archive has fast set."), "tapping again closes it");
	assert.ok(!seen(cards[1]).includes("There is room for one name."), "another card's original was not opened with it");
});

void test("on on, a question that could not be reworded shows the original marked Not reworded, with no Original button", async () => {
	const screen = await open(withAsks([ask({ question: "Which writeset should land?", original: "Which writeset should land?", not_reworded: true })]));
	const block = withClass(screen.body, "ask")[0];

	assert.ok(seen(block).includes("Which writeset should land?"), "the original stands");
	assert.ok(seen(block).includes("Not reworded"), "and is marked as not reworded");
	assert.equal(all(block).some((each) => each.tagName === "BUTTON" && each.textContent === "Original"), false, "nothing stands behind a button, so none is drawn");
});
