/**
 * What the Human reads on the main page stays where it is on his screen through a refresh
 * (fac-as77.236), in real Chrome at phone size: each case notes where a named thing stands,
 * changes the facts, waits for the page to draw them and measures it again. The page switches
 * Chrome's own scroll anchoring off, so what holds here is the page's own hold.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { openPage, until } from "./fixtures/chrome.ts";
import type { Page } from "./fixtures/chrome.ts";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { ArchonRun, Bead } from "./fixtures/factory-home.ts";
import { pause, servePage } from "./fixtures/page-server.ts";

const words = (marker: string, sentences: number): string => marker + ". " + "The question goes on with one plain sentence after another, setting out what would change. ".repeat(sentences);

/** A question: the Run's id, the Epic it waits in (1, 2 or 3) and how long it is. Its words start with its id. */
type Question = { id: string; epic: number; long?: number; says?: string };

const epics = ["first part", "second part", "third part"];

/** A Run building, by its Epic's number and its Bead's there, as "1.4"; a bare Epic number is its Bead 4. */
type Build = number | string;

/** The main page open over one project whose facts `show` changes: its gates' questions, and the Runs building. */
const openProject = async (t: TestContext, questions: Array<Question>, building: Array<Build> = []) => {
	const mac = factoryHome();

	const beads: Array<Bead> = epics.flatMap((name, index): Array<Bead> => [
		{ id: `alpha-${index + 1}`, title: `Epic ${name}`, issue_type: "epic", parent: "alpha-root", priority: index + 1, metadata: { short_name: name } },
		...[1, 2, 3, 4].map((n) => ({ id: `alpha-${index + 1}.${n}`, title: `Bead ${n} of the ${name}`, issue_type: "task", parent: `alpha-${index + 1}` })),
	]);

	const folder = mac.project("alpha", { priority: 0, beads });

	const show = (shown: Array<Question>, builds: Array<Build> = building): void => {
		// Each question keeps its Bead whatever leaves before it, so it stays the same Ask. A build has its Epic's fourth.
		const gates = shown.map(({ id, epic, long = 6, says }): ArchonRun => ({ id, status: "paused", workflow_name: "factory-build", codebase_name: "someone/alpha", user_message: `pm-alpha · alpha-${epic}.${Number(id.at(-1))}`, working_path: folder, question: words(says ?? id, long) }));

		mac.runs([...gates, ...builds.map((build): ArchonRun => {
			const bead = String(build).includes(".") ? build : `${build}.4`;

			return { id: `build-${bead}`, status: "running", workflow_name: "factory-build", codebase_name: "someone/alpha", user_message: `pm-alpha · alpha-${bead}`, working_path: folder };
		})]);
	};

	show(questions);
	const demos = join(mac.factory, "demos");

	mkdirSync(demos, { recursive: true });

	for (const { id } of questions) {if (id.startsWith("video")) {writeFileSync(join(demos, `${id}.mp4`), "not really a video");}}

	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return null;}

	const page = opened.page;

	await until("the questions", async () => (await page.locator(".ask").count()) === questions.length);
	await page.evaluate(async () => {
		for (const section of document.querySelectorAll("#projects details")) {section.setAttribute("open", "");}
	}, "");
	await pause(0.5);

	return { page, show, port: server.port, mac, folder };
};

/** Where the element `selector` names stands: its top on the screen, the page's scroll and what the held line says. */
const stands = async (page: Page, selector: string): Promise<{ top: number; bottom: number; scroll: number; end: number; line: number; held: string }> => page.evaluate(async (named) => {
	const element = document.querySelector(named);

	if (element === null) {throw new Error(`nothing is ${named}`);}

	const { top, bottom } = element.getBoundingClientRect();
	const held = document.querySelector<HTMLElement>("#held-line");

	if (held === null) {throw new Error("the page has no held line");}

	return { top, bottom, scroll: window.scrollY, end: document.documentElement.scrollHeight - window.innerHeight, line: held.hidden ? 32 : held.getBoundingClientRect().bottom, held: held.querySelector(".held-words")?.textContent ?? "" };
}, selector);

/** Scrolls until the element `selector` names stands `at` pixels from the screen's top. */
const placeAt = async (page: Page, selector: string, at: number): Promise<void> => {
	await page.evaluate(async (where) => {
		const [named, top] = where.split("|");
		const element = document.querySelector(named);

		if (element === null) {throw new Error(`nothing is ${named}`);}

		window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - Number(top));
	}, `${selector}|${at}`);
	await pause(0.3);
};

/** Gives the element `selector` names a new height, as a video's loading does. */
const styleHeight = async (page: Page, selector: string, pixels: number): Promise<void> => {
	await page.evaluate(async (where) => {
		const [named, height] = where.split("|");
		const element = document.querySelector<HTMLElement>(named);

		if (element === null) {throw new Error(`nothing is ${named}`);}

		element.style.height = `${height}px`;
	}, `${selector}|${pixels}`);
	await pause(0.3);
};

/** Waits until the refresh after a change of facts has drawn: `sign` is true in the page. */
const refreshed = async (page: Page, drawn: (page: Page) => Promise<boolean>): Promise<void> => {
	await page.evaluate(async () => {document.dispatchEvent(new Event("visibilitychange"));}, "");
	await until("the page to draw the changed facts", async () => drawn(page));
	await pause(0.3);
};

const gone = (id: string) => async (page: Page): Promise<boolean> => (await page.locator(`#ask-${id}`).count()) === 0;
const came = (id: string) => async (page: Page): Promise<boolean> => (await page.locator(`#ask-${id}`).count()) === 1;
const ask = (id: string): string => `#ask-${id}`;
const text = (id: string): string => `#ask-${id} p:not(.ask-message)`;

const holds = (before: { top: number }, after: { top: number }, what: string): void => {
	assert.ok(Math.abs(after.top - before.top) <= 2, `${what} stays where it stood: ${before.top} before, ${after.top} after`);
};

const above: Question = { id: "gone-1", epic: 1, long: 14 };
const read: Question = { id: "read-2", epic: 2, long: 30 };
const below: Question = { id: "next-3", epic: 3, long: 30 };

void test("the question being read stays when one above it goes and that one's Epic heading stays, and the held line names its section", async (t) => {
	const open = await openProject(t, [above, read, below], [1]);

	if (open === null) {return;}

	const { page, show, port } = open;

	await placeAt(page, ask("read-2"), 150);
	const before = await stands(page, ask("read-2"));

	assert.ok((await stands(page, await runLine(page, 4))).bottom > before.line, "the build's line is in view above the question");
	show([read, below]);
	await refreshed(page, gone("gone-1"));
	const after = await stands(page, ask("read-2"));

	holds(before, after, "the question being read");
	// The build's line is at the top, so the held line names its section, before as after.
	assert.deepEqual([before.held, after.held], ["alpha › first part", "alpha › first part"]);

	await page.goto(`http://127.0.0.1:${port}/runs/`);
	// Chrome is stopped from holding by either of the two, so both are read.
	assert.deepEqual(await page.evaluate(async () => [document.documentElement, document.body].map((each) => getComputedStyle(each).overflowAnchor), ""), ["auto", "auto"], "the other pages are not touched");
});

void test("the question being read stays when one above it goes and that one's Epic heading goes too", async (t) => {
	const open = await openProject(t, [above, read, below]);

	if (open === null) {return;}

	await placeAt(open.page, ask("read-2"), 40);
	const before = await stands(open.page, ask("read-2"));

	open.show([read, below]);
	await refreshed(open.page, gone("gone-1"));
	holds(before, await stands(open.page, ask("read-2")), "the question being read");
});

void test("what is read partway down a long question stays when a question above it goes", async (t) => {
	const open = await openProject(t, [above, read, below]);

	if (open === null) {return;}

	await placeAt(open.page, ask("read-2"), -300);
	const before = await stands(open.page, ask("read-2"));

	open.show([read, below]);
	await refreshed(open.page, gone("gone-1"));
	const after = await stands(open.page, ask("read-2"));

	holds(before, after, "the long question");
	assert.equal(after.held, "alpha › second part");
});

void test("the browser's own scroll anchoring does not act on the main page", async (t) => {
	const open = await openProject(t, [read, below]);

	if (open === null) {return;}

	// An answer form in view is what Chrome holds on to by itself. No refresh runs here.
	await placeAt(open.page, `${ask("read-2")} textarea`, 400);
	const before = await stands(open.page, `${ask("read-2")} textarea`);

	await open.page.evaluate(async () => {document.querySelector("h1")?.style.setProperty("margin-bottom", "100px");}, "");
	await pause(0.3);
	const after = await stands(open.page, `${ask("read-2")} textarea`);

	assert.equal(after.scroll, before.scroll, "nothing scrolls the page");
	assert.ok(after.top - before.top > 90, `the box moves down with what grew above it: ${before.top} before, ${after.top} after`);
});

void test("the box the keyboard is in stays where it is when a question above it goes, though something above that is also in view", async (t) => {
	const first: Question = { id: "kept-1", epic: 1, long: 1 };
	const leaving: Question = { id: "gone-2", epic: 1, long: 1 };
	const typedIn: Question = { id: "box-3", epic: 1, long: 1 };
	const open = await openProject(t, [first, leaving, typedIn, below]);

	if (open === null) {return;}

	const box = `${ask("box-3")} textarea`;

	await placeAt(open.page, box, 760);
	await open.page.evaluate(async (named) => {document.querySelector<HTMLElement>(named)?.focus({ preventScroll: true });}, box);
	const before = await stands(open.page, box);
	const kept = await stands(open.page, ask("kept-1"));

	// The first question stays put in the page, so holding it would let the box jump.
	assert.ok(kept.bottom > before.line, "a question above the leaving one is in view");
	open.show([first, typedIn, below]);
	await refreshed(open.page, gone("gone-2"));
	holds(before, await stands(open.page, box), "the box");
});

void test("what is read stays when a new question appears above it", async (t) => {
	const open = await openProject(t, [read, below], [1]);

	if (open === null) {return;}

	await placeAt(open.page, ask("read-2"), 40);
	const before = await stands(open.page, ask("read-2"));

	open.show([above, read, below]);
	await refreshed(open.page, came("gone-1"));
	const after = await stands(open.page, ask("read-2"));

	holds(before, after, "the question being read");
	assert.equal(after.held, "alpha › second part");
});

void test("a question redrawn because its words changed is held by its block", async (t) => {
	const open = await openProject(t, [above, read, below]);

	if (open === null) {return;}

	await placeAt(open.page, ask("read-2"), -200);
	const before = await stands(open.page, ask("read-2"));

	open.show([read, below].map((question) => (question === read ? { ...read, says: "rewritten" } : question)));
	await refreshed(open.page, async (page) => (await gone("gone-1")(page)) && Boolean((await page.locator("#ask-read-2").textContent())?.includes("rewritten")));
	holds(before, await stands(open.page, ask("read-2")), "the redrawn question");
});

/** The line of the Run building the first Epic's Bead `n`. */
const runLine = async (page: Page, n: number): Promise<string> => {
	const place = await page.evaluate(async (title) => String([...document.querySelectorAll(".run-line")].findIndex((line) => line.textContent?.includes(title)) + 1), `Bead ${n} of the first part`);

	assert.notEqual(place, "0", `a line stands for Bead ${n}`);

	return `.run-line:nth-child(${place})`;
};

/** Whether a line of the first Epic's Bead `n` is drawn, as `there` says it should be. */
const lineOf = (n: number, there: boolean) => async (page: Page): Promise<boolean> => (await page.evaluate(async (title) => String(document.querySelector("#projects")?.textContent?.includes(title)), `Bead ${n} of the first part`)) === String(there);

const lineChanges: Array<{ name: string; from: Array<string>; to: Array<string>; drawn: (page: Page) => Promise<boolean> }> = [
	{ name: "a Run above the line in view ends", from: ["1.2", "1.3", "1.4"], to: ["1.3", "1.4"], drawn: lineOf(2, false) },
	{ name: "a Run is added above the line in view", from: ["1.3", "1.4"], to: ["1.2", "1.3", "1.4"], drawn: lineOf(2, true) },
];

for (const { name, from, to, drawn } of lineChanges) {
	void test(`a build's line being read stays when ${name}`, async (t) => {
		const open = await openProject(t, [{ id: "kept-1", epic: 1, long: 1 }, read, below], from);

		if (open === null) {return;}

		const { page, show } = open;

		await placeAt(page, await runLine(page, 3), 30);
		const before = await stands(page, await runLine(page, 3));

		show([{ id: "kept-1", epic: 1, long: 1 }, read, below], to);
		await refreshed(page, drawn);
		holds(before, await stands(page, await runLine(page, 3)), "the build's line");
	});
}

void test("when the Run of the line in view ends, what comes after it stays", async (t) => {
	const open = await openProject(t, [read, below], ["1.3", "1.4"]);

	if (open === null) {return;}

	const { page, show } = open;

	await placeAt(page, await runLine(page, 3), 30);
	const before = await stands(page, text("read-2"));

	show([read, below], ["1.4"]);
	await refreshed(page, lineOf(3, false));
	holds(before, await stands(page, text("read-2")), "the question after the line");
});

/** One of a provider's limits, as a bar's snapshot carries it. */
const limit = (n: number) => ({ id: `limit-${n}`, name: `Limit ${n}`, fraction: 0.1, value: { text: "10% used", value: 10, unit: "%", color: "green" } });

void test("a provider's limits being read stay when the provider above them gets another limit", async (t) => {
	const open = await openProject(t, [read, below]);

	if (open === null) {return;}

	const { page, mac, folder } = open;
	const at = new Date().toISOString();

	// Two Managers, each last answered on its own account, put both providers in use.
	for (const [label, role, login, cwd] of [["gm", "gm", "claude", mac.home], ["pm-alpha", "pm", "opencode-go", folder]]) {
		const manager = mac.manager(label, { role, folder: cwd, state: "idle" });

		assert.equal(mac.run("record", ["manager-state", String(manager.pid), "idle", `${label}-session`, ""]).status, 0);
		assert.equal(mac.run("record", ["session", `${label}-session`, "manager", label, cwd, role, "", "", "", "", "", login, "a-model", "high", String(manager.pid), "x", at, at, at, ""]).status, 0);
	}

	const bars = join(mac.home, ".local", "state", "bars");

	const usage = (claude: number): void => {
		mkdirSync(bars, { recursive: true });
		writeFileSync(join(bars, "usage-bar.json"), JSON.stringify({
			schema: "bar-snapshot/1", title: "Usage", generatedAt: at, refreshSeconds: 60,
			sections: [
				{ kind: "meters", id: "claude", title: "Claude", items: Array.from({ length: claude }, (_, n) => limit(n)) },
				{ kind: "meters", id: "opencode-go", title: "OpenCode Go", items: [limit(1), limit(2), limit(3)] },
			],
		}));
	};

	const sections = async (count: number): Promise<void> => {
		await refreshed(page, async () => (await page.locator("#providers .snapshot-section").count()) === count);
	};

	usage(2);
	await sections(2);
	await page.evaluate(async () => {document.querySelector("#providers details")?.setAttribute("open", "");}, "");
	const second = "#providers .snapshot-section:nth-child(2)";

	await placeAt(page, second, 30);
	const before = await stands(page, second);

	usage(3);
	await refreshed(page, async () => Boolean((await page.locator("#providers").textContent())?.includes("Limit 0")) && await page.evaluate(async () => String(document.querySelector("#providers .snapshot-section")?.textContent?.includes("Limit 2")), "") === "true");
	holds(before, await stands(page, second), "the second provider");
});

const filling: Question = { id: "gone-1", epic: 1, long: 40 };

/** Reads inside `filling`, which covers the screen, lets it go and says where `next` then stands. */
const afterFilling = async (t: TestContext, questions: Array<Question>, building: Array<number>, next: string) => {
	const open = await openProject(t, questions, building);

	if (open === null) {return null;}

	await placeAt(open.page, ask("gone-1"), -100);
	assert.ok((await stands(open.page, ask("gone-1"))).bottom > 812, "the question fills the screen");
	open.show(questions.filter((question) => question.id !== "gone-1"));
	await refreshed(open.page, gone("gone-1"));

	return stands(open.page, next);
};

const startsBelowTheLine = (after: { top: number; line: number }, what: string): void => {
	assert.ok(Math.abs(after.top - after.line) <= 2, `${what} starts just below the held line: its top ${after.top}, the line's bottom ${after.line}`);
};

void test("when the question filling the screen goes, the next question starts just below the held line", async (t) => {
	const after = await afterFilling(t, [filling, { id: "next-2", epic: 1, long: 30 }], [], ask("next-2"));

	if (after !== null) {startsBelowTheLine(after, "the next question");}
});

void test("when the question filling the screen goes, the next heading starts just below the held line", async (t) => {
	const after = await afterFilling(t, [filling, read], [], "#projects details details summary");

	if (after !== null) {startsBelowTheLine(after, "the next heading");}
});

void test("when the question filling the screen goes, the build line after it starts just below the held line", async (t) => {
	// A second Epic's question keeps the page long enough below the build line.
	const after = await afterFilling(t, [filling, read], [1], "#projects details details .run-line");

	if (after !== null) {startsBelowTheLine(after, "the build line");}
});

void test("when the question filling the screen goes and nothing came after it, the page shows its end", async (t) => {
	const after = await afterFilling(t, [{ id: "kept-2", epic: 1, long: 30 }, { ...filling, epic: 2 }], [], "body");

	if (after !== null) {assert.ok(after.end > 0 && Math.abs(after.scroll - after.end) <= 2, `the page stands at its end: ${after.scroll} of ${after.end}`);}
});

void test("with too little left above, the page stands at its top and what was being read is in view", async (t) => {
	const open = await openProject(t, [{ ...above, long: 30 }, read, below]);

	if (open === null) {return;}

	// Read low on the screen, so the page is scrolled by less than the question above is high.
	await placeAt(open.page, ask("read-2"), 500);
	const before = await stands(open.page, ask("read-2"));

	assert.ok(before.scroll > 0);
	open.show([read, below]);
	await refreshed(open.page, gone("gone-1"));
	const after = await stands(open.page, ask("read-2"));

	assert.equal(after.scroll, 0);
	assert.ok(after.top < 812 && after.bottom > after.line, `what was read is in view: ${after.top}`);
});

void test("a page at its very top stays there through a refresh that adds a question", async (t) => {
	const open = await openProject(t, [read]);

	if (open === null) {return;}

	open.show([above, read]);
	await refreshed(open.page, came("gone-1"));
	assert.equal((await stands(open.page, "h1")).scroll, 0);
});

void test("a demo video above what is read that grows or shrinks after it was shown leaves what is read in place", async (t) => {
	const video: Question = { id: "video-1", epic: 1 };
	const open = await openProject(t, [video, read, below]);

	if (open === null) {return;}

	const { page } = open;
	await placeAt(page, text("read-2"), 100);
	const before = await stands(page, text("read-2"));

	await styleHeight(page, `${ask("video-1")} video`, 600);
	holds(before, await stands(page, text("read-2")), "what is read, as the video grows");
	await styleHeight(page, `${ask("video-1")} video`, 90);
	holds(before, await stands(page, text("read-2")), "what is read, as the video shrinks");
});

void test("a demo video that shrinks where the page is near its end leaves what is read in place", async (t) => {
	const open = await openProject(t, [{ id: "video-1", epic: 1 }, { ...read, long: 10 }]);

	if (open === null) {return;}

	const { page } = open;
	const video = `${ask("video-1")} video`;

	await styleHeight(page, video, 600);
	// The video's last pixels stand under the held line, so all of it is above what is read.
	await placeAt(page, video, 20 - 600);
	const before = await stands(page, text("read-2"));

	assert.ok(before.end >= before.scroll && before.end - before.scroll < 510, `the shrunk page is too short for where it stands now: ${before.end - before.scroll} left to scroll`);
	await styleHeight(page, video, 90);
	holds(before, await stands(page, text("read-2")), "what is read");
});

const videoBoxes: Array<{ name: string; box: string; at: number; height: number }> = [
	{ name: "its own question's box", box: "video-1", at: 300, height: 193 },
	{ name: "the next question's box", box: "read-2", at: 700, height: 193 },
	{ name: "a box the video pushes off the screen", box: "video-1", at: 700, height: 600 },
];

for (const { name, box, at, height } of videoBoxes) {
	void test(`a demo video in view above ${name} grows and leaves the box the keyboard is in where it was`, async (t) => {
		const open = await openProject(t, [{ id: "video-1", epic: 1, long: 1 }, { ...read, long: 1 }, below]);

		if (open === null) {return;}

		const typed = `${ask(box)} textarea`;

		await placeAt(open.page, typed, at);
		await open.page.evaluate(async (named) => {document.querySelector<HTMLElement>(named)?.focus({ preventScroll: true });}, typed);
		const before = await stands(open.page, typed);

		assert.ok((await stands(open.page, `${ask("video-1")} video`)).bottom > before.line, "the video is in view");
		await styleHeight(open.page, `${ask("video-1")} video`, height);
		holds(before, await stands(open.page, typed), "the box");
	});
}
