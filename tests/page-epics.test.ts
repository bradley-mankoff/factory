/**
 * The Epics page (fac-as77.214.3): `epics.html`, `epics.js` and `epics_screen.py` in
 * `bin/factory_core/page/`. The Human puts one project's Epics in order by holding a row and
 * dragging it between the bars P0 to P4; letting go saves at once through `place_epic`, the one
 * function `factory place` also calls, so the level lands in Beads and the place in the
 * `epic_order` on the project's root Bead. What the server reads and refuses is tested over
 * HTTP against the stand-in bd, what the page draws and sends in the stand-in browser, and what
 * only a real browser can show — the hold, the drag, the swipe, the edge scroll and the phone
 * height — in the installed Chrome.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Bead, Home, Json } from "./fixtures/factory-home.ts";
import { all, keyIn, openScreen, seen, the, withClass } from "./fixtures/page-browser.ts";
import type { PageElement, Screen } from "./fixtures/page-browser.ts";
import { servePage } from "./fixtures/page-server.ts";
import type { PageServer } from "./fixtures/page-server.ts";
import { launch, until } from "./fixtures/chrome.ts";
import type { Box, BrowserContext, Page } from "./fixtures/chrome.ts";

const epic = (id: string, priority: number, title: string, extra: Partial<Bead> = {}): Bead => ({ id, title, issue_type: "epic", priority, parent: "alpha-root", ...extra });

/** Puts an order on a project's root Bead in its stand-in Beads, as the Epics the Human has placed stand there. */
const setEpicOrder = (folder: string, order: Array<string>): void => {
	const path = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<Bead>>(readFileSync(path, "utf8"));
	writeFileSync(path, JSON.stringify(beads.map((bead) => bead.labels?.includes("project-root") ? { ...bead, metadata: { ...(bead.metadata ?? {}), epic_order: order.join(",") } } : bead)));
};

/** The order as the root Bead now holds it, read back from the project's Beads. */
const orderOf = (mac: Home, name = "alpha"): Array<string> =>
	(mac.beads(name).find((bead) => bead.labels?.includes("project-root"))?.metadata?.epic_order ?? "").split(",").filter(Boolean);

/** One Bead of a project as it now stands in Beads. */
const beadOf = (mac: Home, id: string, name = "alpha"): Bead => mac.beads(name).find((bead) => bead.id === id) ?? { id };

type ShownEpic = { id: string; title: string; level: number };

type EpicsData = {
	pages: Array<{ title: string; href: string; current: boolean }>;
	projects: Array<string>;
	project: string | null;
	epics: Array<ShownEpic> | null;
	message: string | null;
};

const epicsAt = async (page: PageServer, query = ""): Promise<EpicsData> => promised<EpicsData>((await page.ask(`/epics/data.json${query}`)).body);

/** A Mac whose projects were made gamma, alpha, beta in that order — so A to Z is not the list's order. Alpha holds a P0 Epic, two placed at P1 with a deferred one among the unplaced, one at P2, and a closed one the order still names. Beta holds no Epic. */
const macWithProjects = () => {
	const mac = factoryHome();
	mac.project("gamma", { beads: [epic("gamma-one", 3, "Gamma one", { parent: "gamma-root" })] });

	const folder = mac.project("alpha", {
		beads: [
			epic("alpha-first", 0, "First at P0", { created_at: "2026-01-04T00:00:00Z" }),
			epic("alpha-deferred", 1, "Deferred but ordinary", { status: "deferred", created_at: "2026-01-03T00:00:00Z" }),
			epic("alpha-a1", 1, "Alpha one", { created_at: "2026-01-01T00:00:00Z" }),
			epic("alpha-a2", 1, "Alpha two", { created_at: "2026-01-02T00:00:00Z" }),
			epic("alpha-a3", 2, "Alpha three", { created_at: "2026-01-05T00:00:00Z" }),
			epic("alpha-gone", 1, "Closed and gone", { status: "closed", created_at: "2025-12-31T00:00:00Z" }),
		],
	});

	setEpicOrder(folder, ["alpha-a3", "alpha-a2", "alpha-gone"]);
	mac.project("beta", { beads: [] });

	return { mac, folder };
};

/** The level colours as the stylesheet defines them in one scheme: the :root block holding --level-0. */
const levelTokens = (css: string, dark: boolean): Array<string> => {
	const blocks = css.matchAll(dark ? /@media \(prefers-color-scheme: dark\) \{[^@]*?:root \{([^}]*)\}/g : /:root \{([^}]*)\}/g);

	for (const [, block] of blocks) {
		if (block.includes("--level-0")) {
			return [...block.matchAll(/--level-\d:\s*(#[0-9a-f]{6})/gi)].map(([, hex]) => hex.toLowerCase());
		}
	}

	return [];
};

/** White's contrast on one level colour, by the WCAG relative-luminance formula: the level words are small, so the usual 4.5 minimum for small text stands. */
const contrastOnWhite = (hex: string): number => {
	const channels = [0, 2, 4].map((at) => {
		const channel = Number.parseInt(hex.slice(1 + at, 3 + at), 16) / 255;

		return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
	});

	const luminance = 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);

	return 1.05 / (luminance + 0.05);
};

void test("the Epics page is served at epics/, lists every project on this Mac's list from A to Z, and a project's facts are its open Epics in the project's order by level", async () => {
	const { mac } = macWithProjects();
	const page = await servePage(mac);
	const shown = await page.ask("/epics/");
	assert.equal(shown.status, 200);
	assert.match(shown.body, /id="epic-project"/, "the page carries its project drop-down");
	assert.match(shown.body, /href="\.\.\/style\.css"/, "and the one stylesheet, named from its own address");
	const bare = await page.ask("/epics");
	assert.deepEqual([bare.status, bare.headers.location], [301, "epics/"], "the bare address redirects inside its mount, as the Runs page does");
	assert.deepEqual(await epicsAt(page), {
		pages: [
			{ title: "Main", href: "../", current: false },
			{ title: "Epics", href: "../epics/", current: true },
			{ title: "Runs", href: "../runs/", current: false },
			{ title: "Settings", href: "../settings/", current: false },
		],
		projects: ["alpha", "beta", "gamma"],
		project: null,
		epics: null,
		message: null,
	}, "opened without a project the facts name only the drop-down's projects, A to Z, and Epics stands in the menu directly after Main");
	assert.deepEqual((await page.data()).pages?.map((each) => [each.title, each.href, each.current]), [["Main", "./", true], ["Epics", "epics/", false], ["Runs", "runs/", false], ["Settings", "settings/", false]], "and the main page's menu lists Epics directly after Main too");
	const alpha = await epicsAt(page, "?project=alpha");
	assert.deepEqual(alpha.epics, [
		{ id: "alpha-first", title: "First at P0", level: 0 },
		{ id: "alpha-a2", title: "Alpha two", level: 1 },
		{ id: "alpha-a1", title: "Alpha one", level: 1 },
		{ id: "alpha-deferred", title: "Deferred but ordinary", level: 1 },
		{ id: "alpha-a3", title: "Alpha three", level: 2 },
	], "placed before unplaced within P1, the deferred Epic among them as an ordinary row, and no closed Epic");
	assert.equal(alpha.project, "alpha");
	assert.deepEqual((await epicsAt(page, "?project=beta")).epics, [], "a project with no open Epic has none, not a failure to read");
	const nobody = await epicsAt(page, "?project=nobody");
	assert.deepEqual([nobody.project, nobody.epics], [null, null]);
	assert.match(nobody.message ?? "", /No project named nobody/);
	const css = (await page.ask("/style.css")).body;
	const meaningHexes = new Set([...css.matchAll(/--(?:red|green|yellow|orange)-\d+:\s*(#[0-9a-f]{6})/gi)].map(([, hex]) => hex.toLowerCase()));

	for (const dark of [false, true]) {
		const levels = levelTokens(css, dark);
		assert.equal(levels.length, 5, `${dark ? "dark" : "light"} defines five level colours`);
		assert.equal(new Set(levels).size, 5, `${dark ? "dark" : "light"} level colours all keep apart from each other`);
		assert.deepEqual(levels.filter((hex) => meaningHexes.has(hex)), [], `${dark ? "dark" : "light"} level colours keep apart from red, green, amber and orange, which already mean something`);
		assert.ok(levels.every((hex) => contrastOnWhite(hex) >= 4.5), `${dark ? "dark" : "light"} level colours carry their white P0 to P4 words at 4.5:1 or better: ${levels.map((hex) => contrastOnWhite(hex).toFixed(2)).join(", ")}`);
	}
});

void test("letting go saves at once through the page's key, Beads then hold the new level and order, and a move without the key or from somebody else over Tailscale is refused and changes nothing", async () => {
	const { mac } = macWithProjects();
	mac.profile("HUB_TAILSCALE_LOGIN=person@example.com\nHUB_TAILSCALE_NAME=mac.tailnet.ts.net\n");
	const page = await servePage(mac);
	const move = { project: "alpha", id: "alpha-a3", level: 1, after: "alpha-a2", first: false };
	const before = mac.beads("alpha");
	assert.deepEqual([(await page.ask("/epics/place", { method: "POST", body: JSON.stringify(move), headers: { "Content-Type": "application/json" } })).status], [403], "a move with no key is refused");
	assert.match(((await page.act("/epics/place", move, { "X-Hub-Key": "a-key-of-an-older-page" })).message), /reload the page/i, "and with another key, in words");
	const otherPerson = { Host: "mac.tailnet.ts.net", "X-Forwarded-For": "100.64.0.1", "Tailscale-User-Login": "other@example.com" };
	assert.deepEqual(await page.act("/epics/place", move, otherPerson), { status: 403, message: "only the person can move an Epic from this page" }, "and by somebody else over Tailscale, with the page's own key");
	assert.deepEqual(mac.beads("alpha"), before, "none of the refusals changed a Bead");
	const saved = await page.act("/epics/place", move, { Host: "mac.tailnet.ts.net", "X-Forwarded-For": "100.64.0.1", "Tailscale-User-Login": "person@example.com" });
	assert.equal(saved.status, 200, saved.message);
	assert.match(saved.message, /Moved to P1, 2nd in its level/, "the person's own phone saves, and the answer says where it landed");
	assert.equal(beadOf(mac, "alpha-a3").priority, 1, "Beads hold the new level");
	assert.deepEqual(orderOf(mac), ["alpha-first", "alpha-a2", "alpha-a3", "alpha-a1", "alpha-deferred"], "and the new order, the closed Epic dropped from the list");
	assert.deepEqual((await epicsAt(page, "?project=alpha")).epics?.map((each) => each.id), ["alpha-first", "alpha-a2", "alpha-a3", "alpha-a1", "alpha-deferred"], "the page then reads back the order it saved");
	const unchanged = mac.beads("alpha");

	for (const [payload, status] of [
		[{ ...move, level: 5 }, 400],
		[{ ...move, level: "P1" }, 400],
		[{ ...move, after: "alpha-first" }, 409],
		[{ ...move, id: "alpha-gone" }, 409],
		[{ ...move, project: "nobody" }, 404],
	] as const) {
		assert.equal((await page.act("/epics/place", payload)).status, status, JSON.stringify(payload));
	}

	assert.deepEqual(mac.beads("alpha"), unchanged, "a refused move changes nothing in Beads");
});

/** The facts the Epics screen is drawn from in the stand-in browser. */
const facts = (epics: Array<ShownEpic> | null, more: Partial<EpicsData> = {}): EpicsData => ({
	pages: [{ title: "Main", href: "../", current: false }, { title: "Epics", href: "../epics/", current: true }],
	projects: ["alpha", "beta"],
	project: epics === null ? null : "alpha",
	epics,
	message: null,
	...more,
});

const shownEpic = (id: string, level: number, title: string): ShownEpic => ({ id, title, level });

/** The Epics screen on facts the test can change, with what its place answers. */
const openEpics = async (first: EpicsData, place: () => Json | Promise<Json>, address = "http://mac.test/epics/") => {
	let now = first;
	const screen: Screen = await openScreen("epics", { "data.json": () => now, place }, address);

	const show = async (data: EpicsData): Promise<void> => {
		now = data;
		await screen.refresh();
	};


	return { ...screen, show, factsNow: (data: EpicsData) => { now = data; } };
};

const listOf = (screen: { body: PageElement }): PageElement => the(screen.body, "the Epics list", (each) => each.attributes.get("id") === "epics-list");
const barsOf = (screen: { body: PageElement }): Array<PageElement> => listOf(screen).kids.filter((each) => each.className.split(" ").includes("epic-bar"));
const rowsOf = (screen: { body: PageElement }): Array<PageElement> => listOf(screen).kids.filter((each) => each.className.split(" ").includes("epic-row"));
const rowTitles = (screen: { body: PageElement }): Array<string> => rowsOf(screen).map((row) => row.kids[0]?.textContent ?? "");
const picker = (screen: { body: PageElement }): PageElement => the(screen.body, "the project drop-down", (each) => each.attributes.get("id") === "epic-project");
const messageOf = (screen: { body: PageElement }): PageElement => the(screen.body, "the move's message", (each) => each.attributes.get("id") === "epics-message");

const turns = async (): Promise<void> => {
	for (let turn = 0; turn < 8; turn++) {await new Promise((resolve) => { setImmediate(resolve); });}
};

/** Lifts a row with the mouse, moves it below the row named by its title, and lets go there. */
const dragRowTo = async (screen: Screen, title: string, belowTitle: string): Promise<void> => {
	const row = rowsOf(screen).find((each) => each.kids[0]?.textContent === title);
	assert.ok(row, `${title} stands on the page`);
	const below = rowsOf(screen).find((each) => each.kids[0]?.textContent === belowTitle);
	assert.ok(below, `${belowTitle} stands on the page`);
	const at = row.getBoundingClientRect();
	const list = listOf(screen);
	assert.ok(list.onmousedown, "the list takes a mouse press");
	list.onmousedown({ target: row, button: 0, clientX: 20, clientY: at.top + 5 });
	const target = below.getBoundingClientRect();
	screen.document.dispatch("mousemove", { clientX: 20, clientY: target.bottom + 2 });
	screen.document.dispatch("mouseup", { clientX: 20, clientY: target.bottom + 2 });
};

void test("opened without a project the page shows only the drop-down listing every project A to Z, choosing one loads it, and epics/#<project> opens on that project", async () => {
	const screen = await openEpics(facts(null), () => ({ message: "moved" }));
	assert.deepEqual(all(picker(screen)).filter((each) => each.tagName === "OPTION").map((each) => each.value), ["", "alpha", "beta"], "the drop-down lists every project from A to Z behind its empty choice");
	assert.equal(picker(screen).value, "");
	assert.equal(listOf(screen).kids.length, 0, "and no bars or rows stand before a project is picked");
	assert.doesNotMatch(seen(screen.body).join(" "), /P0|open Epics/);
	const alphaFacts = facts([shownEpic("alpha-a2", 1, "Alpha two")]);
	screen.factsNow(alphaFacts);
	picker(screen).value = "alpha";
	await picker(screen).onchange?.();
	await screen.settled();
	assert.ok(screen.asked.some((path) => path.includes("data.json?project=alpha")), "choosing a project asks for its facts by name");
	assert.deepEqual(rowTitles(screen), ["Alpha two"]);
	const linked = await openEpics(facts([shownEpic("beta-one", 2, "Beta one")], { project: "beta" }), () => ({ message: "moved" }), "http://mac.test/epics/#beta");
	assert.equal(picker(linked).value, "beta", "epics/#beta opens the page on beta, its drop-down showing it");
	assert.ok(linked.asked.some((path) => path.includes("data.json?project=beta")), "and it asked for beta's facts by name, as choosing it in the drop-down does");
	assert.deepEqual(rowTitles(linked), ["Beta one"]);
});

void test("a project's page shows the five bars with one full-width row between them for each open Epic in the project's order, an empty level keeping its bar and an empty project saying it has none", async () => {
	const screen = await openEpics(facts([
		shownEpic("alpha-first", 0, "First at P0"),
		shownEpic("alpha-a2", 1, "Alpha two has a long title that runs on and on and on"),
		shownEpic("alpha-deferred", 1, "Deferred but ordinary"),
		shownEpic("alpha-a3", 2, "Alpha three"),
	]), () => ({ message: "moved" }));

	assert.deepEqual(barsOf(screen).map((bar) => bar.textContent), ["P0", "P1", "P2", "P3", "P4"], "all five bars show, even P3 and P4 with nothing between them");
	assert.deepEqual(listOf(screen).kids.map((kid) => kid.className.includes("epic-bar") ? kid.textContent : kid.kids[0]?.textContent), ["P0", "First at P0", "P1", "Alpha two has a long title that runs on and on and on", "Deferred but ordinary", "P2", "Alpha three", "P3", "P4"], "between them, each Epic in the project's order under its level's bar, the deferred one like any other");
	assert.ok(rowsOf(screen).every((row) => row.kids[0] && row.kids[0].textContent), "each row carries its Epic's full title on one line");
	await screen.show(facts([], { project: "beta" }));
	assert.deepEqual(barsOf(screen).map((bar) => bar.textContent), ["P0", "P1", "P2", "P3", "P4"]);
	assert.match(seen(listOf(screen)).join(" "), /no open Epics/i, "a project with no open Epic shows its bars and says it has none");
	assert.equal(rowsOf(screen).length, 0);
});

void test("a move the server refuses puts the row back and says why in one line, with the page's key on the move it sent", async () => {
	const refusal = "alpha-a was not placed: the server refused this move, so nothing changed";

	const screen = await openEpics(facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
		shownEpic("alpha-c", 2, "Alpha C"),
	]), () => ({ status: 409, message: refusal }));

	await dragRowTo(screen, "Alpha A", "Alpha C");
	await screen.settled();
	assert.deepEqual(screen.sent, [{ path: "place", key: keyIn("epics"), body: { project: "alpha", id: "alpha-a", level: 2, after: "alpha-c", first: false } }], "the drop sent the place it landed, after Alpha C at P2, with the page's key");
	assert.deepEqual(rowTitles(screen), ["Alpha A", "Alpha B", "Alpha C"], "and the row stands back where it was");
	assert.deepEqual([messageOf(screen).textContent, messageOf(screen).className.split(" ").includes("small-message-error")], [refusal, true], "beside the list, the server's refusal in one line");
});

void test("two quick moves are sent and saved in the order they were made, and the second row does not jump back while its save is on its way", async () => {
	const releases: Array<(said: Json) => void> = [];

	const screen = await openEpics(facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
		shownEpic("alpha-c", 2, "Alpha C"),
	]), () => new Promise<Json>((resolve) => { releases.push(resolve); }));

	await dragRowTo(screen, "Alpha A", "Alpha B");
	await dragRowTo(screen, "Alpha C", "Alpha B");
	await turns();
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", id: "alpha-a", level: 1, after: "alpha-b", first: false }], "the second move waits while the first is still being saved");
	assert.equal(releases.length, 1);
	releases[0]?.({ message: "Moved." });
	await turns();
	assert.deepEqual(screen.sent.map((each) => each.body), [
		{ project: "alpha", id: "alpha-a", level: 1, after: "alpha-b", first: false },
		{ project: "alpha", id: "alpha-c", level: 1, after: "alpha-b", first: false },
	], "then the second is sent, in the order the moves were made");
	assert.deepEqual(rowTitles(screen), ["Alpha B", "Alpha C", "Alpha A"], "and while that second save is on its way, Alpha C stands where it was dropped, not back at P2: the refresh after the first save does not redraw over a move still being saved");
	assert.equal(releases.length, 2);
	releases[1]?.({ message: "Moved." });
	await screen.settled();
});

void test("a move that cannot be sent puts the row back at once and keeps its reason through polls that cannot load and one that can again", async () => {
	let down = false;
	const opening = facts([shownEpic("alpha-a", 1, "Alpha A"), shownEpic("alpha-b", 1, "Alpha B"), shownEpic("alpha-c", 2, "Alpha C")]);

	const screen: Screen = await openScreen("epics", {
		"data.json": () => (down ? Promise.reject(new Error("down")) : opening),
		place: () => Promise.reject(new Error("down")),
	}, "http://mac.test/epics/#alpha");

	await dragRowTo(screen, "Alpha A", "Alpha C");
	await screen.settled();
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", id: "alpha-a", level: 2, after: "alpha-c", first: false }], "the drop tried to send the place it landed");
	assert.deepEqual(rowTitles(screen), ["Alpha A", "Alpha B", "Alpha C"], "and the row is back where it stood, not left where it was dropped");
	assert.deepEqual([messageOf(screen).textContent, messageOf(screen).className.split(" ").includes("small-message-error")], ["The move could not be sent, so nothing was saved.", true], "saying why, in one line");
	down = true;
	await screen.refresh();
	assert.deepEqual([messageOf(screen).textContent, rowTitles(screen)], ["The move could not be sent, so nothing was saved. Could not load the Epics.", ["Alpha A", "Alpha B", "Alpha C"]], "a poll that cannot load stands beside the move's reason, hiding neither");
	down = false;
	await screen.refresh();
	assert.equal(messageOf(screen).textContent, "The move could not be sent, so nothing was saved.", "and once the page loads again he still learns that the move was lost");
});

void test("picking a project while a refresh for the old one is on its way keeps the pick", async () => {
	const alphaFacts = facts([shownEpic("alpha-a", 1, "Alpha A")]);
	const betaFacts = facts([shownEpic("beta-one", 2, "Beta one")], { project: "beta" });
	const openedScreen: Array<Screen> = [];
	let calls = 0;
	let releasePoll: ((said: EpicsData) => void) | null = null;

	const screen: Screen = await openScreen("epics", {
		"data.json": () => {
			calls++;

			if (calls === 2) {return new Promise<EpicsData>((resolve) => { releasePoll = resolve; });}

			return (openedScreen[0]?.asked.at(-1) ?? "").includes("project=beta") ? betaFacts : alphaFacts;
		},
		place: () => ({ message: "moved" }),
	}, "http://mac.test/epics/#alpha");

	openedScreen.push(screen);
	assert.deepEqual(rowTitles(screen), ["Alpha A"]);
	screen.tick();
	await turns();
	assert.equal(calls, 2, "a poll for alpha is on its way");
	picker(screen).value = "beta";
	await picker(screen).onchange?.();
	assert.ok(releasePoll);
	releasePoll(alphaFacts);
	await screen.settled();
	assert.equal(picker(screen).value, "beta", "the drop-down still says beta");
	assert.deepEqual(rowTitles(screen), ["Beta one"], "and the list shows beta's Epics, not the alpha answer that landed late");
	assert.ok(screen.asked.some((path) => path.includes("data.json?project=beta")), "and the page went on to ask for beta by name");
});

void test("a refresh during the quarter-second hold does not redraw, and the held row lifts where it stood", async () => {
	const screen = await openEpics(facts([shownEpic("alpha-a", 1, "Alpha A"), shownEpic("alpha-b", 1, "Alpha B")]), () => ({ message: "moved" }));
	const row = rowsOf(screen)[0];
	assert.ok(row);
	const list = listOf(screen);
	assert.ok(list.ontouchstart, "the list takes a finger");
	const at = row.getBoundingClientRect();
	list.ontouchstart({ target: row, touches: [{ clientX: 20, clientY: at.top + 12 }] });
	screen.factsNow(facts([shownEpic("alpha-b", 1, "Alpha B changed"), shownEpic("alpha-a", 1, "Alpha A")]));
	await screen.refresh();
	assert.deepEqual(rowTitles(screen), ["Alpha A", "Alpha B"], "the refresh that arrives while his finger is still holding the row does not redraw the list");
	assert.ok(listOf(screen).kids.includes(row), "and the pressed row still stands in the list");
	screen.pass(0.3);
	screen.document.dispatch("touchmove", { touches: [{ clientX: 20, clientY: at.top + 12 }] });
	assert.equal(withClass(screen.body, "epic-floating").length, 1, "held a quarter of a second, the row lifts from where it stood");
	screen.document.dispatch("touchend", {});
	await screen.settled();
	assert.deepEqual(screen.sent, [], "letting go where it stood sends nothing");
	assert.deepEqual(rowTitles(screen), ["Alpha A", "Alpha B"], "and the refresh that arrived during the hold was dropped, not drawn over the lift");
	await screen.refresh();
	assert.deepEqual(rowTitles(screen), ["Alpha B changed", "Alpha A"], "and the next refresh brings the order it carried");
});

void test("no refresh redraws the list during a drag, and Escape puts the lifted row back", async () => {
	const screen = await openEpics(facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
	]), () => ({ message: "moved" }));

	const row = rowsOf(screen)[0];
	assert.ok(row);
	const at = row.getBoundingClientRect();
	const list = listOf(screen);
	assert.ok(list.onmousedown, "the list takes a mouse press");
	list.onmousedown({ target: row, button: 0, clientX: 20, clientY: at.top + 5 });
	screen.document.dispatch("mousemove", { clientX: 20, clientY: at.bottom + 30 });
	assert.equal(withClass(screen.body, "epic-floating").length, 1, "the row is lifted");
	screen.factsNow(facts([shownEpic("alpha-b", 1, "Alpha B changed"), shownEpic("alpha-a", 1, "Alpha A")]));
	await screen.refresh();
	assert.deepEqual(rowTitles(screen), ["Alpha B", "Alpha A"], "the refresh that arrives mid-drag does not redraw the list: Alpha A stands only where the finger took it, under its old title, and Alpha B's new title has not replaced it");
	assert.equal(withClass(screen.body, "epic-floating").length, 1, "and the lift stands through it");
	screen.document.dispatch("keydown", { key: "Escape" });
	assert.equal(withClass(screen.body, "epic-floating").length, 0, "Escape lets go");
	assert.deepEqual(screen.sent, [], "and sends nothing");
	assert.deepEqual(rowTitles(screen), ["Alpha A", "Alpha B"], "the row is back where it stood in the known order, and the refresh that arrived during the drag was dropped");
	await screen.refresh();
	assert.deepEqual(rowTitles(screen), ["Alpha B changed", "Alpha A"], "and the next refresh brings the order it carried");
});

void test("a move that cannot be sent puts its row and the waiting row behind it back, and the waiting move is never sent", async () => {
	const rejects: Array<(why: Error) => void> = [];

	const screen = await openEpics(facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
		shownEpic("alpha-c", 1, "Alpha C"),
		shownEpic("alpha-d", 2, "Alpha D"),
		shownEpic("alpha-e", 2, "Alpha E"),
	]), () => new Promise<Json>((_resolve, reject) => { rejects.push(reject); }));

	await dragRowTo(screen, "Alpha A", "Alpha D");
	await dragRowTo(screen, "Alpha B", "Alpha E");
	await turns();
	assert.equal(screen.sent.length, 1, "the second move waits for the first");
	assert.equal(rejects.length, 1);
	rejects[0]?.(new Error("down"));
	await turns();
	assert.equal(screen.sent.length, 1, "the waiting move was aimed at an order that never came about, so it is never sent");
	assert.deepEqual(rowTitles(screen), ["Alpha A", "Alpha B", "Alpha C", "Alpha D", "Alpha E"], "both rows stand where they stood in Beads");
	assert.match(rowsOf(screen).find((row) => row.kids[0]?.textContent === "Alpha A")?.attributes.get("style") ?? "", /--level-1/, "Alpha A wearing P1's colour again, not the P2 it was dropped in");
	assert.equal(messageOf(screen).textContent, "The move could not be sent, so nothing was saved.");
	await screen.settled();
});

void test("a second quick move is sent while the page is hidden, as soon as the first move is answered", async () => {
	const opening = facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
		shownEpic("alpha-c", 2, "Alpha C"),
	]);

	const answers: Array<{ resolve: (said: Json) => void; reject: (why: Error) => void }> = [];

	const screen: Screen = await openScreen("epics", {
		"data.json": () => opening,
		place: () => new Promise<Json>((resolve, reject) => { answers.push({ resolve, reject }); }),
	}, "http://mac.test/epics/#alpha");

	await dragRowTo(screen, "Alpha A", "Alpha B");
	await dragRowTo(screen, "Alpha C", "Alpha B");
	await turns();
	assert.equal(screen.sent.length, 1, "the second move waits for the first save");
	screen.hide();
	answers[0]?.resolve({ message: "Moved." });
	await turns();
	assert.deepEqual(screen.sent.map((each) => each.body), [
		{ project: "alpha", id: "alpha-a", level: 1, after: "alpha-b", first: false },
		{ project: "alpha", id: "alpha-c", level: 1, after: "alpha-b", first: false },
	], "the second move is sent while the page is hidden, without waiting for the reload after the first save, which a hidden page does not draw");
	answers[1]?.resolve({ message: "Moved." });
	screen.show();
	await screen.settled();
});

void test("a move still waiting when another project is picked is sent under the project it was made in, and the pick ends a drag", async () => {
	const alphaFacts = facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
		shownEpic("alpha-c", 1, "Alpha C"),
		shownEpic("alpha-d", 2, "Alpha D"),
	]);

	const betaFacts = facts([shownEpic("beta-one", 1, "Beta one")], { project: "beta" });
	const openedScreen: Array<Screen> = [];
	const answers: Array<{ resolve: (said: Json) => void; reject: (why: Error) => void }> = [];

	const screen: Screen = await openScreen("epics", {
		"data.json": () => ((openedScreen[0]?.asked.at(-1) ?? "").includes("project=beta") ? betaFacts : alphaFacts),
		place: () => new Promise<Json>((resolve, reject) => { answers.push({ resolve, reject }); }),
	}, "http://mac.test/epics/#alpha");

	openedScreen.push(screen);
	await dragRowTo(screen, "Alpha A", "Alpha D");
	await dragRowTo(screen, "Alpha B", "Alpha D");
	await turns();
	assert.equal(screen.sent.length, 1, "Alpha B's move is still waiting, not yet sent, while Alpha A's save is on its way");
	const heldRow = rowsOf(screen).find((each) => each.kids[0]?.textContent === "Alpha C");
	assert.ok(heldRow, "Alpha C stands on the page");
	const list = listOf(screen);
	assert.ok(list.onmousedown, "the list takes a mouse press");
	const at = heldRow.getBoundingClientRect();
	list.onmousedown({ target: heldRow, button: 0, clientX: 20, clientY: at.top + 5 });
	screen.document.dispatch("mousemove", { clientX: 20, clientY: at.bottom + 30 });
	assert.equal(withClass(screen.body, "epic-floating").length, 1, "Alpha C is held");
	picker(screen).value = "beta";
	await picker(screen).onchange?.();
	await turns();
	assert.equal(withClass(screen.body, "epic-floating").length, 0, "picking beta puts the held row down");
	assert.deepEqual(rowTitles(screen), ["Beta one"], "and beta's Epics stand on the page");
	answers[0]?.resolve({ message: "Moved." });
	await turns();
	assert.deepEqual(screen.sent.map((each) => each.body), [
		{ project: "alpha", id: "alpha-a", level: 2, after: "alpha-d", first: false },
		{ project: "alpha", id: "alpha-b", level: 2, after: "alpha-d", first: false },
	], "the move that was still waiting at the pick is sent under alpha, the project it was made in");
	answers[1]?.resolve({ message: "Moved." });
	await screen.settled();
});

void test("picking another project while a move is being saved shows the new project at once, and its moves go out under its own name", async () => {
	const alphaFacts = facts([shownEpic("alpha-a", 1, "Alpha A"), shownEpic("alpha-b", 1, "Alpha B")]);
	const betaFacts = facts([shownEpic("beta-one", 1, "Beta one"), shownEpic("beta-two", 1, "Beta two")], { project: "beta" });
	const openedScreen: Array<Screen> = [];
	const releases: Array<(said: Json) => void> = [];

	const screen: Screen = await openScreen("epics", {
		"data.json": () => ((openedScreen[0]?.asked.at(-1) ?? "").includes("project=beta") ? betaFacts : alphaFacts),
		place: () => new Promise<Json>((resolve) => { releases.push(resolve); }),
	}, "http://mac.test/epics/#alpha");

	openedScreen.push(screen);
	await dragRowTo(screen, "Alpha A", "Alpha B");
	await turns();
	assert.deepEqual(screen.sent.map((each) => each.body), [{ project: "alpha", id: "alpha-a", level: 1, after: "alpha-b", first: false }], "Alpha A's move is on its way under alpha");
	picker(screen).value = "beta";
	await picker(screen).onchange?.();
	await turns();
	assert.equal(picker(screen).value, "beta");
	assert.deepEqual(rowTitles(screen), ["Beta one", "Beta two"], "beta's Epics stand on the page while alpha's save is still on its way, not alpha's rows under beta's name");
	await dragRowTo(screen, "Beta one", "Beta two");
	await turns();
	assert.equal(screen.sent.length, 1, "beta's move waits behind alpha's save, in the order they were made");
	releases[0]?.({ message: "Moved." });
	await turns();
	assert.deepEqual(screen.sent.map((each) => each.body), [
		{ project: "alpha", id: "alpha-a", level: 1, after: "alpha-b", first: false },
		{ project: "beta", id: "beta-one", level: 1, after: "beta-two", first: false },
	], "and beta's move goes out under beta, the project its row was drawn from");
	assert.deepEqual(rowTitles(screen), ["Beta two", "Beta one"], "standing where it was dropped while its save is on its way");
	assert.equal(releases.length, 2);
	releases[1]?.({ message: "Moved." });
	await screen.settled();
});

void test("a failed move of the old project does not discard a waiting move of the new one, and its reason names the old project", async () => {
	const alphaFacts = facts([shownEpic("alpha-a", 1, "Alpha A"), shownEpic("alpha-b", 1, "Alpha B")]);
	const betaFacts = facts([shownEpic("beta-one", 1, "Beta one"), shownEpic("beta-two", 1, "Beta two")], { project: "beta" });
	const openedScreen: Array<Screen> = [];
	const answers: Array<{ resolve: (said: Json) => void; reject: (why: Error) => void }> = [];

	const screen: Screen = await openScreen("epics", {
		"data.json": () => ((openedScreen[0]?.asked.at(-1) ?? "").includes("project=beta") ? betaFacts : alphaFacts),
		place: () => new Promise<Json>((resolve, reject) => { answers.push({ resolve, reject }); }),
	}, "http://mac.test/epics/#alpha");

	openedScreen.push(screen);
	await dragRowTo(screen, "Alpha A", "Alpha B");
	await turns();
	assert.equal(screen.sent.length, 1, "Alpha A's move is on its way under alpha");
	picker(screen).value = "beta";
	await picker(screen).onchange?.();
	await turns();
	assert.deepEqual(rowTitles(screen), ["Beta one", "Beta two"], "beta's Epics stand on the page");
	await dragRowTo(screen, "Beta one", "Beta two");
	await turns();
	assert.equal(screen.sent.length, 1, "beta's move waits behind alpha's");
	answers[0]?.reject(new Error("down"));
	await turns();
	assert.equal(messageOf(screen).textContent, "alpha: The move could not be sent, so nothing was saved.", "the line names the project the lost move was made in");
	assert.deepEqual(screen.sent.map((each) => each.body), [
		{ project: "alpha", id: "alpha-a", level: 1, after: "alpha-b", first: false },
		{ project: "beta", id: "beta-one", level: 1, after: "beta-two", first: false },
	], "and beta's waiting move is still sent under beta");
	assert.deepEqual(rowTitles(screen), ["Beta two", "Beta one"], "standing where it was dropped");
	answers[1]?.resolve({ message: "Moved." });
	await screen.settled();
	assert.equal(messageOf(screen).textContent, "", "and the reason goes when beta's move is saved");
});

void test("a saved move shows no words, and a failure to load after it is shown, not hidden behind the move", async () => {
	let down = false;
	let unreadable = false;
	const opening = facts([shownEpic("alpha-a", 1, "Alpha A"), shownEpic("alpha-b", 1, "Alpha B"), shownEpic("alpha-c", 2, "Alpha C")]);

	const screen: Screen = await openScreen("epics", {
		"data.json": () => {
			if (down) {return Promise.reject(new Error("down"));}

			return unreadable ? facts(null, { project: "alpha", message: "Alpha's Epics could not be read, so they are not shown." }) : opening;
		},
		place: () => ({ message: "Moved to P2, 2nd in its level." }),
	}, "http://mac.test/epics/#alpha");

	await dragRowTo(screen, "Alpha A", "Alpha C");
	await screen.settled();
	assert.equal(screen.sent.length, 1);
	assert.equal(messageOf(screen).textContent, "", "a saved move shows no words above the list");
	unreadable = true;
	await screen.refresh();
	assert.deepEqual([messageOf(screen).textContent, rowsOf(screen).length], ["Alpha's Epics could not be read, so they are not shown.", 0], "when the project's Beads cannot be read, that is said, not hidden behind the last move");
	down = true;
	unreadable = false;
	await screen.refresh();
	assert.equal(messageOf(screen).textContent, "Could not load the Epics.", "and when the page cannot load at all, that is said too");
});

void test("a refresh held during a save does not put a saved row back when the reload after it cannot load", async () => {
	let down = false;
	let releaseSave: ((said: Json) => void) | null = null;
	let now = facts([shownEpic("alpha-a", 1, "Alpha A"), shownEpic("alpha-b", 1, "Alpha B"), shownEpic("alpha-c", 2, "Alpha C")]);

	const screen: Screen = await openScreen("epics", {
		"data.json": () => (down ? Promise.reject(new Error("down")) : now),
		place: () => new Promise<Json>((resolve) => { releaseSave = resolve; }),
	}, "http://mac.test/epics/#alpha");

	await dragRowTo(screen, "Alpha A", "Alpha C");
	screen.tick();
	await turns();
	assert.deepEqual(rowTitles(screen), ["Alpha B", "Alpha C", "Alpha A"], "Alpha A stands where it was dropped while its save is on its way, the poll behind it held");
	down = true;
	assert.ok(releaseSave);
	releaseSave({ message: "Moved to P2, 2nd in its level." });
	await screen.settled();
	assert.deepEqual(rowTitles(screen), ["Alpha B", "Alpha C", "Alpha A"], "and when the reload after the save cannot load, the held refresh does not put it back");
	assert.equal(messageOf(screen).textContent, "Could not load the Epics.", "with the load failure said beside the silent save");
	down = false;
	now = facts([shownEpic("alpha-b", 1, "Alpha B"), shownEpic("alpha-c", 2, "Alpha C"), shownEpic("alpha-a", 2, "Alpha A")]);
	await screen.refresh();
	assert.deepEqual(rowTitles(screen), ["Alpha B", "Alpha C", "Alpha A"], "and the next load draws the order Beads hold");
	assert.equal(messageOf(screen).textContent, "", "its words gone once it loads again");
});

void test("a refused move's reason stands through loads until the same move is made again and saved", async () => {
	const refusal = "alpha-a was not placed: the server refused this move, so nothing changed";
	let releaseFirst: ((said: Json) => void) | null = null;
	let calls = 0;

	let screenRef: { factsNow: (data: EpicsData) => void } | null = null;

	const screen = await openEpics(facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
		shownEpic("alpha-c", 2, "Alpha C"),
		shownEpic("alpha-d", 2, "Alpha D"),
	]), () => {
		calls++;

		if (calls === 1) {return new Promise<Json>((resolve) => { releaseFirst = resolve; });}

		// The server Beads hold now: Alpha A at P2 after Alpha D, as the retry puts it.
		screenRef?.factsNow(facts([
			shownEpic("alpha-b", 1, "Alpha B"),
			shownEpic("alpha-c", 2, "Alpha C"),
			shownEpic("alpha-d", 2, "Alpha D"),
			shownEpic("alpha-a", 2, "Alpha A"),
		]));

		return { message: "Moved to P2, 3rd in its level." };
	});

	screenRef = screen;

	await dragRowTo(screen, "Alpha A", "Alpha C");
	await turns();
	assert.ok(releaseFirst);
	releaseFirst({ status: 409, message: refusal });
	await screen.settled();
	assert.equal(messageOf(screen).textContent, refusal, "the refusal stands once it has answered");
	await screen.refresh();
	assert.equal(messageOf(screen).textContent, refusal, "and through a load that lands, which is not a save");
	await dragRowTo(screen, "Alpha A", "Alpha C");
	await screen.settled();
	assert.equal(screen.sent.length, 2, "the retry was sent");
	assert.equal(messageOf(screen).textContent, "", "and with it saved, no words are left saying the move was lost");
	assert.deepEqual(rowTitles(screen), ["Alpha B", "Alpha C", "Alpha D", "Alpha A"], "Alpha A standing where the retry dropped it");
});

void test("a saved row stays where it was dropped when a second row is dropped before the next refresh, and stays there when that second move fails", async () => {
	const answers: Array<{ resolve: (said: Json) => void; reject: (why: Error) => void }> = [];

	const screen = await openEpics(facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
		shownEpic("alpha-c", 2, "Alpha C"),
		shownEpic("alpha-d", 2, "Alpha D"),
	]), () => new Promise<Json>((resolve, reject) => { answers.push({ resolve, reject }); }));

	await dragRowTo(screen, "Alpha A", "Alpha D");
	await dragRowTo(screen, "Alpha B", "Alpha D");
	await turns();
	assert.equal(screen.sent.length, 1, "the second move waits for the first save");
	answers[0]?.resolve({ message: "Moved to P2." });
	await turns();
	assert.deepEqual(screen.sent.map((each) => each.body), [
		{ project: "alpha", id: "alpha-a", level: 2, after: "alpha-d", first: false },
		{ project: "alpha", id: "alpha-b", level: 2, after: "alpha-d", first: false },
	], "and then the second goes out, aimed at the order the first left in Beads");
	assert.deepEqual(listOf(screen).kids.map((kid) => kid.className.includes("epic-bar") ? kid.textContent : kid.kids[0]?.textContent), ["P0", "P1", "P2", "Alpha C", "Alpha D", "Alpha B", "Alpha A", "P3", "P4"], "both rows stand at P2 where they were dropped, the saved Alpha A not back at P1");
	answers[1]?.reject(new Error("down"));
	await turns();
	assert.deepEqual(listOf(screen).kids.map((kid) => kid.className.includes("epic-bar") ? kid.textContent : kid.kids[0]?.textContent), ["P0", "P1", "Alpha B", "P2", "Alpha C", "Alpha D", "Alpha A", "P3", "P4"], "and when the second move fails, Alpha B goes back to P1 while the saved Alpha A stays at P2");
	assert.equal(messageOf(screen).textContent, "The move could not be sent, so nothing was saved.");
	await screen.settled();
});

void test("when a move fails while another waits and a third row is held, all three stand where Beads have them, the waiting one is never sent, and the reason stands until a later move is saved", async () => {
	const answers: Array<{ resolve: (said: Json) => void; reject: (why: Error) => void }> = [];

	const screen = await openEpics(facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
		shownEpic("alpha-c", 1, "Alpha C"),
		shownEpic("alpha-d", 2, "Alpha D"),
		shownEpic("alpha-e", 2, "Alpha E"),
	]), () => new Promise<Json>((resolve, reject) => { answers.push({ resolve, reject }); }));

	await dragRowTo(screen, "Alpha A", "Alpha D");
	await dragRowTo(screen, "Alpha B", "Alpha E");
	await turns();
	assert.equal(screen.sent.length, 1, "Alpha B's move waits behind Alpha A's");
	const heldRow = rowsOf(screen).find((each) => each.kids[0]?.textContent === "Alpha C");
	assert.ok(heldRow, "Alpha C stands on the page");
	const list = listOf(screen);
	assert.ok(list.onmousedown, "the list takes a mouse press");
	const at = heldRow.getBoundingClientRect();
	list.onmousedown({ target: heldRow, button: 0, clientX: 20, clientY: at.top + 5 });
	screen.document.dispatch("mousemove", { clientX: 20, clientY: at.bottom + 30 });
	assert.equal(withClass(screen.body, "epic-floating").length, 1, "Alpha C is held");
	answers[0]?.reject(new Error("down"));
	await turns();
	assert.equal(screen.sent.length, 1, "the waiting move is never sent");
	assert.equal(withClass(screen.body, "epic-floating").length, 0, "the held row is put down when the failed move lands");
	assert.deepEqual(rowTitles(screen), ["Alpha A", "Alpha B", "Alpha C", "Alpha D", "Alpha E"], "and all three stand where Beads have them");
	assert.equal(messageOf(screen).textContent, "The move could not be sent, so nothing was saved.", "with the reason standing");
	await dragRowTo(screen, "Alpha C", "Alpha E");
	await turns();
	assert.deepEqual(screen.sent.map((each) => each.body).at(-1), { project: "alpha", id: "alpha-c", level: 2, after: "alpha-e", first: false }, "a later drag is aimed at the known order and sent beside the right neighbour");
	screen.factsNow(facts([
		shownEpic("alpha-a", 1, "Alpha A"),
		shownEpic("alpha-b", 1, "Alpha B"),
		shownEpic("alpha-d", 2, "Alpha D"),
		shownEpic("alpha-e", 2, "Alpha E"),
		shownEpic("alpha-c", 2, "Alpha C"),
	]));
	answers[1]?.resolve({ message: "Moved to P2." });
	await screen.settled();
	assert.equal(messageOf(screen).textContent, "", "and the reason goes when that later move is saved");
	assert.deepEqual(rowTitles(screen), ["Alpha A", "Alpha B", "Alpha D", "Alpha E", "Alpha C"]);
});

void test("picking another project clears the old rows at once while its answer is still coming", async () => {
	const alphaFacts = facts([shownEpic("alpha-a", 1, "Alpha A")]);
	const betaFacts = facts([shownEpic("beta-one", 1, "Beta one")], { project: "beta" });
	const openedScreen: Array<Screen> = [];
	let releaseBeta: ((said: EpicsData) => void) | null = null;

	const screen: Screen = await openScreen("epics", {
		"data.json": () => ((openedScreen[0]?.asked.at(-1) ?? "").includes("project=beta") ? new Promise<EpicsData>((resolve) => { releaseBeta = resolve; }) : alphaFacts),
		place: () => ({ message: "moved" }),
	}, "http://mac.test/epics/#alpha");

	openedScreen.push(screen);
	assert.deepEqual(rowTitles(screen), ["Alpha A"]);
	picker(screen).value = "beta";
	void picker(screen).onchange?.();
	assert.deepEqual([picker(screen).value, listOf(screen).kids.length, messageOf(screen).textContent], ["beta", 0, ""], "the drop-down says beta and no alpha row stands under its name while the answer is on its way");
	assert.ok(releaseBeta);
	releaseBeta(betaFacts);
	await screen.settled();
	assert.deepEqual(rowTitles(screen), ["Beta one"], "and beta's rows stand there once its answer lands");
});

void test("on the page opened without a project, a load failure stands until a later load lands", async () => {
	let down = false;

	const screen: Screen = await openScreen("epics", {
		"data.json": () => (down ? Promise.reject(new Error("down")) : facts(null)),
		place: () => ({ message: "moved" }),
	}, "http://mac.test/epics/");

	assert.equal(messageOf(screen).textContent, "");
	down = true;
	await screen.refresh();
	assert.equal(messageOf(screen).textContent, "Could not load the Epics.");
	down = false;
	await screen.refresh();
	assert.equal(messageOf(screen).textContent, "", "and once a load lands again, its words are gone");
});

/** A project of twenty-four Epics, ten at P1, ten at P2 and four at P3, made in that order. */
const manyEpics = () => {
	const mac = factoryHome();

	const beads = Array.from({ length: 24 }, (_each, place) => {
		const number = place + 1;
		const id = `alpha-e${String(number).padStart(2, "0")}`;

		return epic(id, number <= 10 ? 1 : number <= 20 ? 2 : 3, number === 5 ? "Epic 05 with a long title that runs on past the edge of the phone screen" : `Epic ${String(number).padStart(2, "0")}`, { created_at: `2026-01-${String(number).padStart(2, "0")}T00:00:00Z` });
	});

	mac.project("alpha", { beads });

	return mac;
};

/** Chrome open on the Epics page at phone size with touch, or null where the test skipped. */
const openChromeEpics = async (t: Parameters<typeof launch>[0], page: PageServer, scheme: "light" | "dark" = "light") => {
	const browser = await launch(t);

	if (browser === null) {return null;}

	t.after(() => browser.close());
	const context: BrowserContext = await browser.newContext({ viewport: { width: 375, height: 629 }, hasTouch: true, colorScheme: scheme });
	const chromePage: Page = await context.newPage();
	await chromePage.goto(`http://127.0.0.1:${page.port}/epics/#alpha`);
	await until("the Epics rows", async () => (await chromePage.locator("#epics-list .epic-row").count()) === 24);

	return { chromePage, context, browser };
};

const rowBox = async (chromePage: Page, title: string): Promise<Box> => {
	const row = chromePage.locator("#epics-list .epic-row").filter({ hasText: title });
	await row.scrollIntoViewIfNeeded();
	const found = await row.boundingBox();
	assert.ok(found, `${title} stands on the page`);

	return found;
};

const sleep = async (ms: number): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, ms); }); };

void test("in Chrome at 375 by 629 at least eighteen rows and bars are fully in view, a long title is cut on its one line, and the five level colours differ in light and in dark", async (t) => {
	const mac = manyEpics();
	const page = await servePage(mac);
	const opened = await openChromeEpics(t, page);

	if (opened === null) {return;}

	const { chromePage } = opened;

	const seen = await chromePage.evaluate(() => {
		const items = [...document.querySelectorAll("#epics-list .epic-bar, #epics-list .epic-row")].map((element) => {
			const box = element.getBoundingClientRect();

			return { top: box.top, bottom: box.bottom, text: element.textContent ?? "" };
		});

		const long = [...document.querySelectorAll("#epics-list .epic-row-name")].find((element) => (element.textContent ?? "").includes("runs on past"));
		const longBox = long?.parentElement?.getBoundingClientRect();

		return {
			fullyInView: items.filter((item) => item.top >= 0 && item.bottom <= 629).length,
			bars: items.filter((item) => /^P[0-4]$/.test(item.text.trim())).length,
			longScrolls: long ? long.scrollWidth > long.clientWidth : false,
			longHeight: longBox ? longBox.height : 99,
			barColours: [...document.querySelectorAll("#epics-list .epic-bar")].map((bar) => getComputedStyle(bar).backgroundColor),
		};
	}, "");

	assert.ok(seen.fullyInView >= 18, `${seen.fullyInView} rows and bars fully in view at 375 by 629, at least eighteen`);
	assert.equal(seen.bars, 5, "all five bars stand on the page");
	assert.deepEqual([seen.longScrolls, seen.longHeight <= 26], [true, true], "the long title runs past its row on one line, cut at the edge, and the row stays one line high");
	assert.equal(new Set(seen.barColours).size, 5, "the five bars wear five colours that keep apart in light");
	await chromePage.evaluate(() => window.scrollTo(0, 300), "");
	await sleep(300);
	const stuckTops: Array<number> = await chromePage.evaluate(() => [...document.querySelectorAll("#epics-list .epic-bar")].map((bar) => Math.round(bar.getBoundingClientRect().top)), "");
	assert.ok(stuckTops.some((top) => top >= 0 && top <= 1), `scrolled into the list, a level bar stays at the top: bar tops at ${stuckTops.join(", ")}`);
	const dark = await (await opened.browser.newContext({ viewport: { width: 375, height: 629 }, hasTouch: true, colorScheme: "dark" })).newPage();
	await dark.goto(`http://127.0.0.1:${page.port}/epics/#alpha`);
	await until("the Epics rows in dark", async () => (await dark.locator("#epics-list .epic-row").count()) === 24);
	const darkColours: Array<string> = await dark.evaluate(() => [...document.querySelectorAll("#epics-list .epic-bar")].map((bar) => getComputedStyle(bar).backgroundColor), "");
	assert.equal(new Set(darkColours).size, 5, "and five that keep apart in dark");
	assert.notDeepEqual(darkColours, seen.barColours, "the dark colours are the dark scheme's own, not the light ones served again");
});

void test("in Chrome with simulated touch, holding a row for a quarter of a second and dragging it moves and saves it, a swipe scrolls and moves nothing, dragging to the edge scrolls and Escape puts the row back, and with the mouse a press and move drags", async (t) => {
	const mac = manyEpics();
	const page = await servePage(mac);
	const opened = await openChromeEpics(t, page);

	if (opened === null) {return;}

	const { chromePage, context } = opened;
	const session = await context.newCDPSession(chromePage);

	const touch = async (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number): Promise<void> => {
		await session.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
	};

	const places: Array<string> = [];
	chromePage.on("request", (request) => { if (request.url().includes("/epics/place")) {places.push(request.url());} });
	const serverOrder = async (): Promise<Array<ShownEpic>> => (await epicsAt(page, "?project=alpha")).epics ?? [];

	const atTop = async (): Promise<void> => {
		await chromePage.evaluate(() => window.scrollTo(0, 0), "");
		await sleep(600);
	};

	// Holding a row still lifts it; dragging it below the first P2 row lands it there at P2.
	const held = await rowBox(chromePage, "Epic 02");
	await touch("touchStart", held.x + held.width / 2, held.y + held.height / 2);
	await sleep(450);
	assert.equal(await chromePage.locator(".epic-floating").count(), 1, "held for a quarter of a second, the row is lifted");
	assert.equal(await chromePage.locator(".epic-floating-level").textContent(), "P1", "showing the level it stands in");
	const target = await rowBox(chromePage, "Epic 11");
	await touch("touchMove", held.x + held.width / 2, target.y + target.height + 8);
	await sleep(120);
	assert.equal(await chromePage.locator(".epic-floating-level").textContent(), "P2", "dragged between the P2 rows, it shows P2");
	const saved = chromePage.waitForResponse((response) => response.url().includes("/epics/place"));
	await touch("touchEnd", 0, 0);
	await saved;
	assert.equal(await chromePage.locator(".epic-floating").count(), 0, "letting go puts the lifted row down");
	assert.equal(beadOf(mac, "alpha-e02").priority, 2, "Beads hold Epic 02 at P2 with no tap beyond letting go");
	assert.deepEqual((await serverOrder()).filter((each) => each.level === 2).slice(0, 2).map((each) => each.id), ["alpha-e11", "alpha-e02"], "directly after Epic 11, the first Epic it passed on the way down");
	assert.equal(places.length, 1);

	// A swipe scrolls the page and moves nothing.
	await atTop();
	const swipe = await rowBox(chromePage, "Epic 05");
	const beforeSwipe = (await serverOrder()).map((each) => each.id);
	await touch("touchStart", swipe.x + swipe.width / 2, swipe.y + swipe.height / 2);

	for (const step of [40, 90, 140, 190, 230]) {
		await touch("touchMove", swipe.x + swipe.width / 2, swipe.y + swipe.height / 2 - step);
		await sleep(70);
	}

	await touch("touchEnd", 0, 0);
	await sleep(600);
	const scrolledTo = await chromePage.evaluate(() => window.scrollY, "");
	assert.ok(scrolledTo > 50, `the swipe scrolled the page to ${scrolledTo}`);
	assert.equal(await chromePage.locator(".epic-floating").count(), 0, "and lifted nothing");
	assert.deepEqual((await serverOrder()).map((each) => each.id), beforeSwipe, "and moved no Epic");
	assert.equal(places.length, 1, "and saved nothing");

	// Dragging to the bottom edge scrolls the list itself; Escape puts the row back.
	await atTop();
	const first = await rowBox(chromePage, "Epic 01");
	await touch("touchStart", first.x + first.width / 2, first.y + first.height / 2);
	await sleep(450);
	assert.equal(await chromePage.locator(".epic-floating").count(), 1, "Epic 01 is lifted");
	await touch("touchMove", first.x + first.width / 2, 622);
	await sleep(1400);
	const edgeScrolled = await chromePage.evaluate(() => window.scrollY, "");
	assert.ok(edgeScrolled > 100, `held at the edge, the list scrolled to ${edgeScrolled}`);
	await chromePage.keyboard.press("Escape");
	await touch("touchEnd", 0, 0);
	await sleep(300);
	assert.equal(await chromePage.locator(".epic-floating").count(), 0, "Escape lets go");
	assert.deepEqual((await serverOrder()).map((each) => each.id), beforeSwipe, "and Epic 01 stands where it stood");
	assert.equal(places.length, 1, "and nothing was saved");

	// With the mouse, pressing and moving drags: Epic 05 to the start of P1.
	await atTop();
	const fifth = await rowBox(chromePage, "Epic 05 with");
	const firstBox = await rowBox(chromePage, "Epic 01");
	const mouseSaved = chromePage.waitForResponse((response) => response.url().includes("/epics/place"));
	await chromePage.mouse.move(fifth.x + fifth.width / 2, fifth.y + fifth.height / 2);
	await chromePage.mouse.down();
	await chromePage.mouse.move(fifth.x + fifth.width / 2, firstBox.y + 4, { steps: 8 });
	assert.equal(await chromePage.locator(".epic-floating").count(), 1, "pressed and moved with the mouse, the row is lifted");
	await chromePage.mouse.up();
	await mouseSaved;
	assert.deepEqual((await serverOrder()).filter((each) => each.level === 1).slice(0, 2).map((each) => each.id), ["alpha-e05", "alpha-e01"], "Epic 05 now stands first at P1, saved on letting go");
	assert.equal(places.length, 2);
});
