/**
 * The line held at the top while the Human scrolls the main page (fac-as77.24.10), in a real
 * browser at phone size: what only Chrome can show — one line and never two at any scroll
 * position, naming the project and Epic being read (or the project alone at its own level),
 * its red number, a long name cut short with the number staying in view, the message about
 * an answer whose question is gone readable above it, a tap on it bringing its section's top
 * into view and folding nothing, and a count in a project's heading never parted from its
 * word where the heading wraps. The page's own seam for this is Chrome at 375 by 812, as the
 * Epic's Testing Decisions say, and so is the place a refresh keeps (tests/page-place.test.ts);
 * everything else about the page is tested in the stand-in browser (tests/page-view.test.ts)
 * and through its server (tests/page.test.ts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, until } from "./fixtures/chrome.ts";
import type { Page } from "./fixtures/chrome.ts";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { ArchonRun, Bead } from "./fixtures/factory-home.ts";
import { pause, servePage } from "./fixtures/page-server.ts";

const epic = (id: string, shortName: string, priority: number): Bead => ({ id, title: `Epic ${id}`, issue_type: "epic", parent: `${id.split("-")[0]}-root`, priority, metadata: { short_name: shortName } });
const task = (id: string, parent: string): Bead => ({ id, title: `Bead ${id}`, issue_type: "task", parent });

/** One gate's long question, standing for an Epic section longer than the phone screen. */
const longQuestion = (marker: string): string => marker + ". " + "The question goes on with one plain sentence after another, each setting out what is being asked and what would change. ".repeat(26);

/** A Run paused at a gate on one Bead, its question `question`. */
const gate = (folder: string, project: string, id: string, bead: string, question: string): ArchonRun => ({ id, status: "paused", workflow_name: "factory-build", codebase_name: `someone/${project}`, user_message: `pm-${project} · ${bead}`, working_path: folder, question });

type Held = {
	bars: number;
	summaries: Array<{ top: number; height: number; bottom: number }>;
	count: number;
	visible: boolean;
	words: string;
	badge: string | null;
	box: { x: number; y: number; width: number; height: number };
	badgeBox: { x: number; y: number; width: number; height: number } | null;
	wordsTruncated: boolean;
	answer: { y: number; height: number; text: string };
};

/** What the held line shows and where it stands, and the answer message above it. */
const held = async (page: Page): Promise<Held> => page.evaluate((_before: string) => {
	const line = document.querySelector("#held-line");
	const answer = document.querySelector("#answer-message");
	const words = line?.querySelector(".held-words");
	const badge = line?.querySelector(".waiting-count");
	const lineRect = line?.getBoundingClientRect();
	const badgeRect = badge?.getBoundingClientRect();
	const answerRect = answer?.getBoundingClientRect();
	// Every bar actually held at the top: visible fixed or sticky elements standing in the
	// top strip, the answer message aside — a second held line stacked anywhere there counts,
	// whatever element makes it.

	const bars = [...document.querySelectorAll("*")].filter((each) => {
		const style = getComputedStyle(each);

		if (style.position !== "fixed" && style.position !== "sticky") {return false;}

		if (each.id === "answer-message") {return false;}

		const rect = each.getBoundingClientRect();

		return rect.height > 0 && rect.bottom > 0 && rect.top < 160;
	}).length;

	// Project and Epic summaries: the providers panel above them is no held section.
	const summaries = [...document.querySelectorAll("#projects summary")].map((each) => {
		const rect = each.getBoundingClientRect();
		const box = each.parentElement?.getBoundingClientRect();

		return { top: box?.top ?? 0, height: rect.height, bottom: box?.bottom ?? 0 };
	});

	return {
		bars,
		summaries,
		count: document.querySelectorAll("#held-line").length,
		visible: Boolean(lineRect && lineRect.height > 0 && line !== null && getComputedStyle(line).display !== "none"),
		words: words?.textContent ?? "",
		badge: badge && !badge.hasAttribute("hidden") ? badge.textContent : null,
		box: lineRect ? { x: lineRect.x, y: lineRect.y, width: lineRect.width, height: lineRect.height } : { x: 0, y: 0, width: 0, height: 0 },
		badgeBox: badgeRect ? { x: badgeRect.x, y: badgeRect.y, width: badgeRect.width, height: badgeRect.height } : null,
		wordsTruncated: Boolean(words && words.scrollWidth > words.clientWidth),
		answer: { y: answerRect?.y ?? 0, height: answerRect?.height ?? 0, text: answer?.textContent ?? "" },
	};
}, "");

/** Scrolls `kind` element `index` ("summary" or "ask", in page order) so its top stands at `at` pixels. */
const placeAt = async (page: Page, kind: string, index: number, at: number): Promise<void> => {
	await page.evaluate((where: string) => {
		const [what, place, top] = where.split(":");
		const elements = document.querySelectorAll(what === "summary" ? "#projects summary" : ".ask");
		const element = elements[Number(place)];

		if (!element) {throw new Error(`no ${what} at ${place}`);}

		window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - Number(top));
	}, `${kind}:${index}:${at}`);
	await pause(0.35);
};

/** Scrolls the page to `y`, then lets the scroll settle. */
const scrollTo = async (page: Page, y: number): Promise<void> => {
	await page.evaluate((where: string) => window.scrollTo(0, Number(where)), String(y));
	await pause(0.3);
};

/** Opens every section, as a tap on each heading leaves them. */
const openAll = async (page: Page): Promise<void> => {
	await until("the six headings", async () => (await page.locator("#projects summary").count()) === 6);
	await page.evaluate((_before: string) => {
		for (const section of document.querySelectorAll("details")) {section.open = true;}
	}, "");
	await pause(0.5);
};

/** The place each held label stands for, counted from the fixture's own questions: each Epic holds one, its project both. */
const heldLabels = new Map([
	["alpha", "2"],
	["alpha › mobile page", "1"],
	["alpha › status page", "1"],
	["beta", "2"],
	["beta › runs page", "1"],
	["beta › usage page", "1"],
]);

const heldOrder = [...heldLabels.keys()];

void test("while scrolling an open page it holds one line naming the project and Epic being read, or the project alone, never two and one line high", async (t) => {
	const mac = factoryHome();
	const gates: Array<ArchonRun> = [];

	const projectList: Array<[string, number, string, string]> = [["alpha", 0, "mobile page", "status page"], ["beta", 1, "runs page", "usage page"]];

	for (const [project, priority, first, second] of projectList) {
		const folder = mac.project(project, { priority, beads: [epic(`${project}-1`, first, 1), task(`${project}-1.1`, `${project}-1`), epic(`${project}-2`, second, 2), task(`${project}-2.1`, `${project}-2`)] });

		gates.push(
			gate(folder, project, `gate-${project}-1`, `${project}-1.1`, longQuestion(`${project} first epic`)),
			gate(folder, project, `gate-${project}-2`, `${project}-2.1`, longQuestion(`${project} second epic`)),
		);
	}

	mac.runs(gates);
	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return;}

	const page = opened.page;

	await openAll(page);

	// At the very top, before the first project, nothing is held.
	await scrollTo(page, 0);
	assert.equal((await held(page)).visible, false, "nothing is held before the first project");

	// The sweep: at every scroll position, measure what is really held at the top — never
	// two bars standing there, the held one line high inside the phone's width — and compare
	// its name with the section found standing under it: the last heading, in the order the
	// fixture built them, whose section box still spans the line — its top reached the
	// line's bottom and its bottom is still below it — each with its fixture
	// number. Within a couple of pixels of a heading reaching the line, either neighbour
	// is the section being read, so those positions allow both.
	const maxScroll = await page.evaluate((_before: string) => document.documentElement.scrollHeight - window.innerHeight, "");
	let furthest = -1;
	let previousWords = "";

	for (let y = 0; y <= maxScroll; y += 120) {
		await scrollTo(page, y);
		const shown = await held(page);

		assert.equal(shown.bars, shown.visible ? 1 : 0, `exactly the one held line stands at the top at scroll ${y}, never two: ${JSON.stringify(shown.bars)} bar(s)`);
		assert.ok(shown.box.height <= 56, `the held line is one line high at scroll ${y}: ${JSON.stringify(shown)}`);
		const bottom = shown.visible ? shown.box.y + shown.box.height : shown.answer.height + 40;
		let expected = -1;

		shown.summaries.forEach((summary, index) => {
			if (summary.height > 0 && summary.top <= bottom + 1 && summary.bottom > bottom) {expected = index;}
		});
		const allowed = new Set([expected]);

		shown.summaries.forEach((summary, index) => {
			if (summary.height > 0 && Math.abs(summary.top - bottom) <= 2) {
				allowed.add(index);
				allowed.add(index - 1);
			}
		});

		if (!shown.visible) {
			assert.ok(allowed.has(-1), `nothing is held only before the first heading reaches the line at scroll ${y}: headings at ${JSON.stringify(shown.summaries.map((each) => Math.round(each.top)))}`);

			continue;
		}

		const place = heldOrder.indexOf(shown.words);

		assert.ok(place >= 0 && allowed.has(place), `the held line names the section standing under it at scroll ${y}: got ${shown.words}, headings at ${JSON.stringify(shown.summaries.map((each) => Math.round(each.top)))}, line bottom ${Math.round(bottom)}`);
		assert.ok(place >= furthest, `scrolling down never brings an earlier section back at scroll ${y}: ${shown.words} after ${previousWords}`);
		assert.equal(shown.badge, heldLabels.get(shown.words), `the held line carries its section's red number at scroll ${y}`);
		assert.ok(shown.box.y >= 0 && shown.box.x >= 0 && shown.box.x + shown.box.width <= 375, `the held line stands inside the phone at scroll ${y}`);
		furthest = place;
		previousWords = shown.words;
	}

	// From one open project into the next the line never goes blank, not even for the few
	// pixels between the first one's end and the second one's heading.
	for (let at = 64; at >= 36; at -= 2) {
		await placeAt(page, "summary", 3, at);
		const shown = await held(page);

		assert.equal(shown.visible, true, `the held line stands while beta's heading passes ${at} pixels from the top`);
	}

	// At the project's own level, between its heading passing the top and its first Epic's
	// heading reaching it, the line names the project alone.
	await placeAt(page, "summary", 1, 70);
	const alphaSummaryTop = await page.locator("#projects summary").nth(0).boundingBox();
	assert.ok(alphaSummaryTop && alphaSummaryTop.y < 40, "the project's heading has passed the line's bottom, its first Epic's heading still below it");

	const atProject = await until("the held line naming alpha alone", async () => {
		const shown = await held(page);

		return shown.visible && shown.words === "alpha" ? shown : false;
	});

	assert.equal(atProject.badge, "2", "the project's red number counts its Epics' questions with its own");

	// Inside an Epic, the line names both.
	await placeAt(page, "ask", 0, -250);

	const inEpic = await until("the held line naming alpha's first Epic", async () => {
		const shown = await held(page);

		return shown.visible && shown.words === "alpha › mobile page" ? shown : false;
	});

	assert.equal(inEpic.badge, "1");

	await placeAt(page, "ask", 3, -250);

	const inLast = await until("the held line naming beta's second Epic", async () => {
		const shown = await held(page);

		return shown.visible && shown.words === "beta › usage page" ? shown : false;
	});

	assert.equal(inLast.badge, "1");

	// A tap on the held line brings that section's top into view, just below the line, and
	// folds nothing — tried in every section, because the scroll a tap makes can stop a
	// fraction of a pixel past the line's bottom, where a strict reading would hand the
	// line back to the section before or to nothing.
	const tapCases: Array<{ summary: number; label: string; kind: string; index: number; at: number }> = [
		{ summary: 0, label: "alpha", kind: "summary", index: 1, at: 70 },
		{ summary: 1, label: "alpha › mobile page", kind: "ask", index: 0, at: -250 },
		{ summary: 2, label: "alpha › status page", kind: "ask", index: 1, at: -250 },
		{ summary: 3, label: "beta", kind: "summary", index: 4, at: 70 },
		{ summary: 4, label: "beta › runs page", kind: "ask", index: 2, at: -250 },
		{ summary: 5, label: "beta › usage page", kind: "ask", index: 3, at: -250 },
	];

	for (const tapCase of tapCases) {
		await placeAt(page, tapCase.kind, tapCase.index, tapCase.at);
		await until(`the held line naming ${tapCase.label} before its tap`, async () => {
			const shown = await held(page);

			return shown.visible && shown.words === tapCase.label ? shown : false;
		});
		await page.locator("#held-line").click();
		await pause(0.5);
		const top = await page.locator("#projects summary").nth(tapCase.summary).boundingBox();
		const afterTap = await held(page);

		assert.equal(afterTap.words, tapCase.label, `a tap in ${tapCase.label} leaves the line naming that section`);
		assert.ok(top && afterTap.box.y + afterTap.box.height - 2 <= top.y && top.y <= afterTap.box.y + afterTap.box.height + 60, `the tap leaves ${tapCase.label}'s heading in view below the held line: ${JSON.stringify(top)}`);
		assert.equal(await page.evaluate((_before: string) => [...document.querySelectorAll("#projects details")].filter((each) => each.open).length, ""), 6, "the tap folds nothing");
	}

	// The message about an answer whose question is gone stays readable above the held
	// line. Its words are tested in the stand-in browser, where a lost answer sets them;
	// here only their standing together at the top is Chrome's to show, so the test sets
	// the line's words as that loss leaves them, then scrolls as he would.
	await placeAt(page, "ask", 0, -250);
	await page.evaluate((_before: string) => {
		const line = document.querySelector("#answer-message");

		if (line) {line.textContent = "No reply came to an answer whose question is gone now. It may have been recorded.";}
	}, "");
	await page.evaluate((_before: string) => window.scrollBy(0, 40), "");
	await pause(0.35);
	const withAnswer = await held(page);
	assert.match(withAnswer.answer.text, /question is gone/, "the answer's message stands on the page");
	assert.ok(withAnswer.answer.height > 0 && withAnswer.answer.y >= 0 && withAnswer.answer.y + withAnswer.answer.height <= 812, "the message is in view at the top");
	assert.equal(withAnswer.words, "alpha › mobile page");
	assert.ok(withAnswer.box.y >= withAnswer.answer.y + withAnswer.answer.height - 1, `the held line holds below the message, never over it: ${JSON.stringify(withAnswer)}`);
	assert.ok(withAnswer.box.y + withAnswer.box.height <= 812, "the held line is in view under the message");

	await page.evaluate((_before: string) => {
		const line = document.querySelector("#answer-message");

		if (line) {line.textContent = "";}
	}, "");
	await page.evaluate((_before: string) => window.scrollBy(0, 40), "");
	await pause(0.35);
	const cleared = await held(page);
	assert.ok(cleared.visible && cleared.box.y === 0, "with no message, the held line holds at the very top again");
});

void test("with long names the held line stays one line high with its red number in view, and a count in the project's heading is never parted from its word", async (t) => {
	const mac = factoryHome();
	// Long enough that its heading wraps with the Runs count at a line's end, where the count could part without .heading-count.
	const projectName = "the long project name for the phone infrastructure";
	const folder = mac.project(projectName, { priority: 0, beads: [epic(`${projectName}-1`, "a very long epic name for the phone screen", 1), task(`${projectName}-1.1`, `${projectName}-1`)] });

	assert.equal(mac.run("factory", ["ask", `${projectName}-1.1`, "decision", longQuestion("the long epic")], { cwd: folder }).status, 0);
	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return;}

	const page = opened.page;

	await until("the two headings", async () => (await page.locator("#projects summary").count()) === 2);
	await page.evaluate((_before: string) => {
		for (const section of document.querySelectorAll("details")) {section.open = true;}
	}, "");
	await pause(0.5);
	await placeAt(page, "ask", 0, -250);

	const shown = await until("the held line with the long names", async () => {
		const found = await held(page);

		return found.visible && found.words === `${projectName} › a very long epic name for the phone screen` ? found : false;
	});

	assert.ok(shown.box.height <= 56 && shown.box.height >= 30, `the held line is still one line high: ${JSON.stringify(shown.box)}`);
	assert.ok(shown.wordsTruncated, "a name too long for the line is cut short on the line");
	assert.equal(shown.badge, "1", "its red number is carried");
	assert.ok(shown.badgeBox && shown.badgeBox.x >= 0 && shown.badgeBox.x + shown.badgeBox.width <= 375 && shown.badgeBox.y >= shown.box.y && shown.badgeBox.y + shown.badgeBox.height <= shown.box.y + shown.box.height, `the red number stays in view on the one line: ${JSON.stringify(shown.badgeBox)}`);

	// The project's heading wraps over more than one line at this width, and "0 Runs" in
	// it — the count with no Runs going — is one unbroken piece of text (one client rect).
	const heading = await page.evaluate((_before: string) => {
		const summary = document.querySelector("#projects summary");

		if (summary === null) {return { height: 0, runs: [], epics: [] };}

		const phrase = (words: string) => {
			const walker = document.createTreeWalker(summary, NodeFilter.SHOW_TEXT);

			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				const at = node.textContent?.indexOf(words) ?? -1;

				if (at >= 0) {
					const range = document.createRange();
					range.setStart(node, at);
					range.setEnd(node, at + words.length);

					return [...range.getClientRects()].map((rect) => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height }));
				}
			}

			return [];
		};

		return { height: summary?.getBoundingClientRect().height ?? 0, runs: phrase("0 Runs"), epics: phrase("1 Epic") };
	}, "");

	assert.ok(heading.height > 55, `the project's heading takes more than one line at phone width, so the count could part: height ${heading.height}`);
	assert.equal(heading.runs.length, 1, `"0 Runs" never breaks between the number and its word: ${JSON.stringify(heading.runs)}`);
	assert.equal(heading.epics.length, 1, `"1 Epic" never breaks between the number and its word either: ${JSON.stringify(heading.epics)}`);
});


void test("over folded sections nothing is held, and a folded Epic inside an open project is the project's own level, not its Epic", async (t) => {
	const mac = factoryHome();
	const gates: Array<ArchonRun> = [];

	// Enough folded projects stand below the first so that its second Epic's heading can be scrolled
	// to the top of the phone: compact headings are one line high, so each takes less of the page below
	// than the taller headings this fixture was written for did (fac-as77.144.3).
	for (let n = 1; n <= 21; n++) {
		const project = `proj${n}`;
		const beads = [epic(`${project}-1`, `epic ${n}`, 1), task(`${project}-1.1`, `${project}-1`)];

		if (n === 1) {
			beads.push(epic("proj1-2", "epic 1b", 2), task("proj1-2.1", "proj1-2"));
		}

		const folder = mac.project(project, { priority: n - 1, beads });

		gates.push(gate(folder, project, `gate-${project}`, `${project}-1.1`, "Which one?"));

		if (n === 1) {
			gates.push(gate(folder, project, "gate-proj1-2", "proj1-2.1", "Which one?"));
		}
	}

	// The first project also holds a long question of its own, so its first Epic's heading
	// can be scrolled past the top while the project stands open and the Epic folded.
	const firstFolder = mac.project("proj1", { priority: 0, beads: [...mac.beads("proj1").filter((each) => each.id !== "proj1-root"), task("proj1-0", "proj1-root")] });

	assert.equal(mac.run("factory", ["ask", "proj1-0", "decision", longQuestion("proj1 own question")], { cwd: firstFolder }).status, 0);
	mac.runs(gates);
	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return;}

	const page = opened.page;

	await until("the forty-three headings", async () => (await page.locator("#projects summary").count()) === 43);
	assert.equal(await page.evaluate((_before: string) => [...document.querySelectorAll("details")].filter((each) => each.open).length, ""), 0, "every section starts folded");

	// With nothing open, scrolling past folded headings holds nothing over them.
	const foldedMax = await page.evaluate((_before: string) => document.documentElement.scrollHeight - window.innerHeight, "");

	for (let y = 0; y <= foldedMax; y += 50) {
		await scrollTo(page, y);
		const shown = await held(page);

		assert.equal(shown.bars, 0, `no bar is held over folded sections at scroll ${y}`);
		assert.equal(shown.visible, false, `the held line holds nothing over folded sections at scroll ${y}: ${shown.words}`);
	}

	// The first project open, its Epics folded: scrolling past the first Epic's heading is
	// still the project's own level, and the line names the project alone (its own
	// question and both its Epics', three waiting). The heading stands 20 pixels past the
	// top, just past the held line's bottom, where the project box still spans the line:
	// compact headings and a shorter held line (fac-as77.144.3) leave it no room at -60.
	await page.evaluate((_before: string) => {
		const sections = document.querySelectorAll("#projects details");

		sections[0].open = true;
	}, "");
	await placeAt(page, "summary", 1, -20);

	const atProject = await until("the held line naming proj1 alone over its folded Epic", async () => {
		const shown = await held(page);

		return shown.visible && shown.words === "proj1" ? shown : false;
	});

	assert.equal(atProject.badge, "3");

	// Opening that Epic makes it the section being read once its heading is scrolled back
	// to the top: opening grew the page above everything after it, and Chrome kept that
	// following content still instead.
	await page.evaluate((_before: string) => {
		const sections = document.querySelectorAll("#projects details");

		sections[1].open = true;
	}, "");
	await placeAt(page, "summary", 1, -60);

	const inEpic = await until("the held line naming proj1's Epic once it opens", async () => {
		const shown = await held(page);

		return shown.visible && shown.words === "proj1 › epic 1" ? shown : false;
	});

	assert.equal(inEpic.badge, "1");

	// Folding it again hands the line back to the project alone.
	await page.evaluate((_before: string) => {
		const sections = document.querySelectorAll("#projects details");

		sections[1].open = false;
	}, "");
	await placeAt(page, "summary", 1, -20);

	const backAtProject = await until("the held line naming proj1 alone once its Epic folds", async () => {
		const shown = await held(page);

		return shown.visible && shown.words === "proj1" ? shown : false;
	});

	assert.equal(backAtProject.badge, "3");

	// Reopening the first Epic, then scrolling past its end while the second Epic stays
	// folded: he is back at the project's own level, and the line says so, not the Epic
	// he has left.
	await page.evaluate((_before: string) => {
		const sections = document.querySelectorAll("#projects details");

		sections[1].open = true;
	}, "");
	await placeAt(page, "summary", 1, -60);
	await until("the held line naming proj1's Epic again", async () => {
		const shown = await held(page);

		return shown.visible && shown.words === "proj1 › epic 1" ? shown : false;
	});
	await placeAt(page, "summary", 2, 20);

	const pastFirstEpic = await until("the held line naming proj1 alone past its first Epic's end", async () => {
		const shown = await held(page);

		return shown.visible && shown.words === "proj1" ? shown : false;
	});

	assert.equal(pastFirstEpic.badge, "3", "past the first Epic's end he is at the project's level, with all three waiting");

	// Scrolling on past the whole open project into the folded projects after it: the
	// open project no longer spans the line, and nothing is held over the folded ones.
	await placeAt(page, "summary", 3, -100);
	await pause(0.6);
	const pastProject = await held(page);

	assert.equal(pastProject.visible, false, `nothing is held once the open project is scrolled past: ${pastProject.words}`);
	assert.equal(pastProject.bars, 0, "no bar stands at the top over the folded projects");
});

void test("a page opened at a question's own address lands with that question's first line below the held line", async (t) => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { priority: 0, beads: [epic("alpha-1", "the page", 1), task("alpha-1.1", "alpha-1"), epic("alpha-2", "second page", 2), task("alpha-2.1", "alpha-2")] });

	mac.runs([
		gate(folder, "alpha", "gate-alpha-1", "alpha-1.1", longQuestion("alpha first page")),
		gate(folder, "alpha", "gate-alpha-2", "alpha-2.1", longQuestion("alpha second page")),
	]);
	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/#ask-gate-alpha-2`);

	if (opened === null) {return;}

	const page = opened.page;

	await until("the question the address names", async () => (await page.locator("#ask-gate-alpha-2").count()) === 1);
	await pause(0.7);
	const shown = await held(page);
	const block = await page.locator("#ask-gate-alpha-2").boundingBox();
	const firstLine = await page.locator("#ask-gate-alpha-2 p").first().boundingBox();

	assert.equal(shown.words, "alpha › second page", "the held line names the Epic the address landed in");
	assert.ok(block && firstLine && shown.visible, `the question stands on the page: ${JSON.stringify(block)}`);
	assert.ok(firstLine.y >= shown.box.y + shown.box.height - 1, `the question's first line stands below the held line, not under it: first line at ${Math.round(firstLine.y)}, held line ${Math.round(shown.box.y)} to ${Math.round(shown.box.y + shown.box.height)}`);
	assert.ok(block.y >= shown.box.y + shown.box.height - 1 && block.y < shown.box.y + shown.box.height + 120, `the question's top stands in view just below the held line: ${Math.round(block.y)}`);
	assert.equal(await page.evaluate((_before: string) => [...document.querySelectorAll("details")].filter((each) => each.open).length, ""), 2, "the address opened the sections around the question");
});
