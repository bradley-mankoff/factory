/**
 * The main page is compact at phone size (fac-as77.144.3), in a real browser at 375 by 812:
 * Menu and the page's title share one line, the GM's line stands under the priority floor
 * with the two limits, the folded providers panel stands under the counts (fac-as77.183.1),
 * and the first project's heading begins within 265 pixels of the top — the 230 it stood
 * within before that one folded line was added above it, and no more — and
 * stands whole on one line for a name as long as "archon-bar" with a red waiting number,
 * and no information icon's drawn box is larger than 30 pixels either way. A folded build
 * with a long title and a second-round step stands short at this width, and its opened
 * going step carries the Runs page's colour and time. It also checks
 * that a model to tap carries a shadow plainly deeper than Menu's in light and in dark
 * (fac-as77.183.2). Layout is
 * Chrome's to show; what the lines say is tested in tests/page-view.test.ts, and what the
 * server sends in tests/page.test.ts.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launch, openPage, until } from "./fixtures/chrome.ts";
import type { Box, BrowserContext, Page } from "./fixtures/chrome.ts";
import { factoryHome, loopStep } from "./fixtures/factory-home.ts";
import type { Bead, Home } from "./fixtures/factory-home.ts";
import { pause, servePage } from "./fixtures/page-server.ts";

const epic = (id: string, shortName: string, priority: number): Bead => ({ id, title: `Epic ${id}`, issue_type: "epic", parent: `${id.split("-")[0]}-root`, priority, metadata: { short_name: shortName } });
const task = (id: string, parent: string): Bead => ({ id, title: `Bead ${id}`, issue_type: "task", parent });

/** A Manager that runs and has answered, on the login, model and thinking level the record names. */
const answered = (mac: Home, label: string, folder: string, role: string, epicId: string, login: string, model: string, thinking: string): void => {
	const at = new Date().toISOString();
	const manager = mac.manager(label, { role, folder, epic: epicId || undefined, state: "idle" });
	assert.equal(mac.run("record", ["manager-state", String(manager.pid), "idle", `${label}-session`, ""]).status, 0);
	assert.equal(mac.run("record", ["session", `${label}-session`, "manager", label, folder, role, epicId, "", "", "", "", login, model, thinking, String(manager.pid), "x", at, at, at, ""]).status, 0);
};

type Compact = {
	scrollWidth: number;
	menu: Box | null;
	title: Box | null;
	firstHeading: Box | null;
	headingParts: Array<{ tag: string; text: string; box: Box }>;
	icons: Array<Box>;
	gmLine: string | null;
	/** Where each small control stands, for the clicks the test then makes like a person: at its centre and just past its sides. */
	controls: {
		summarySelect: Box | null;
		summaryGo: Box | null;
		floorSelect: Box | null;
		limitInputs: Array<Box>;
		icon: Box | null;
	};
	/** Pixels between the priority text's right edge and the chevron's left tip in a heading's choice, and the select's shadow. */
	chevronGap: number | null;
	selectShadow: string;
	menuShadow: string;
	goShadow: string;
};

/** Where the top of the main page stands: menu and title, the first heading and its parts, every information icon, the GM's line, each small control, and the priority chevron's clearance. */
const compact = async (page: Page): Promise<Compact> => page.evaluate(async (_before: string) => {
	// The first project's heading summary, not the providers panel's folded summary above the projects.
	const heading = document.querySelector("#projects summary");
	const summarySelect = heading?.querySelector("select") ?? null;
	const summaryGo = heading?.querySelector("button") ?? null;
	const floorSelect = document.querySelector("#global select") ?? null;
	const menu = document.querySelector("#menu-button");

	const parts = heading ? [...heading.children].flatMap((each) => {
		const rect = each.getBoundingClientRect();

		return rect.width > 0 ? [{ tag: each.tagName, text: each.textContent ?? "", box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }] : [];
	}) : [];

	const icons = [...document.querySelectorAll(".epics-info-icon")].flatMap((each) => {
		const rect = each.getBoundingClientRect();

		return [{ x: rect.x, y: rect.y, width: rect.width, height: rect.height }];
	});

	const menuRect = menu?.getBoundingClientRect();
	const titleRect = document.querySelector("h1")?.getBoundingClientRect();
	const headingRect = heading?.getBoundingClientRect();

	const summarySelectRect = summarySelect?.getBoundingClientRect();
	const summaryGoRect = summaryGo?.getBoundingClientRect();
	const floorSelectRect = floorSelect?.getBoundingClientRect();
	const iconRect = heading?.querySelector(".epics-info-icon")?.getBoundingClientRect();

	const controls = {
		summarySelect: summarySelectRect ? { x: summarySelectRect.x, y: summarySelectRect.y, width: summarySelectRect.width, height: summarySelectRect.height } : null,
		summaryGo: summaryGoRect ? { x: summaryGoRect.x, y: summaryGoRect.y, width: summaryGoRect.width, height: summaryGoRect.height } : null,
		floorSelect: floorSelectRect ? { x: floorSelectRect.x, y: floorSelectRect.y, width: floorSelectRect.width, height: floorSelectRect.height } : null,
		limitInputs: [...document.querySelectorAll("#global .global-limit input")].flatMap((each) => {
			const rect = each.getBoundingClientRect();

			return [{ x: rect.x, y: rect.y, width: rect.width, height: rect.height }];
		}),
		icon: iconRect ? { x: iconRect.x, y: iconRect.y, width: iconRect.width, height: iconRect.height } : null,
	};

	// The priority text measured as the browser measures it, against the chevron image
	// the choice draws: the gap between the text's right edge and the chevron's left tip.
	const selectStyle = summarySelect ? getComputedStyle(summarySelect) : null;
	const selectRect = summarySelect?.getBoundingClientRect();
	const chevronImage = selectStyle?.backgroundImage.match(/url\("([^"]+)"\)/)?.[1] ?? "";

	const chevronWidth = await new Promise<number>((resolve) => {
		const image = new Image();

		image.onload = () => resolve(image.naturalWidth);
		image.onerror = () => resolve(0);
		image.src = chevronImage;
	});

	let textWidth = 0;

	const canvas = document.createElement("canvas").getContext("2d");

	if (canvas && summarySelect && selectStyle) {
		canvas.font = selectStyle.font;
		textWidth = canvas.measureText(summarySelect.options[summarySelect.selectedIndex]?.text ?? "").width;
	}

	const textRight = selectRect && selectStyle ? selectRect.x + Number.parseFloat(selectStyle.borderLeftWidth) + Number.parseFloat(selectStyle.paddingLeft) + textWidth : 0;
	const offsetRight = Number.parseFloat(selectStyle?.backgroundPosition.match(/calc\(100% - ([0-9.]+)px\)/)?.[1] ?? "0");
	const chevronLeft = selectRect ? selectRect.right - offsetRight - chevronWidth : 0;

	return {
		scrollWidth: document.documentElement.scrollWidth,
		menu: menuRect ? { x: menuRect.x, y: menuRect.y, width: menuRect.width, height: menuRect.height } : null,
		title: titleRect ? { x: titleRect.x, y: titleRect.y, width: titleRect.width, height: titleRect.height } : null,
		firstHeading: headingRect ? { x: headingRect.x, y: headingRect.y, width: headingRect.width, height: headingRect.height } : null,
		headingParts: parts,
		icons,
		gmLine: document.querySelector("#global .manager-facts")?.textContent ?? null,
		controls,
		chevronGap: selectRect ? chevronLeft - textRight : null,
		selectShadow: selectStyle?.boxShadow ?? "",
		menuShadow: menu ? getComputedStyle(menu).boxShadow : "",
		goShadow: summaryGo ? getComputedStyle(summaryGo).boxShadow : "",
	};
}, "");

const centre = (box: Box): [number, number] => [box.x + box.width / 2, box.y + box.height / 2];

/** The layers a computed box shadow carries: each layer's colour and strength. */
const layersOf = (shadow: string) => [...shadow.matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g)].map(([, red, green, blue, alpha]) => ({ rgb: [Number(red), Number(green), Number(blue)], alpha: alpha === undefined ? 1 : Number(alpha) }));

/** How light a colour reads, its channels averaged. */
const lightnessOf = (rgb: Array<number>): number => rgb.reduce((total, each) => total + each, 0) / rgb.length;

void test("at 375 by 812 the top is compact: Menu shares the title's line, the GM's line stands under the floor, and the first project's whole heading is one line under 265 pixels with no icon box over 30 pixels", async (t) => {
	const mac = factoryHome();
	const resting = Array.from({ length: 11 }, (_each, place) => epic(`archon-bar-${place + 2}`, `resting ${place + 2}`, 2));
	const folder = mac.project("archon-bar", { priority: 0, beads: [epic("archon-bar-1", "the chains page", 1), task("archon-bar-1.1", "archon-bar-1"), ...resting] });
	mac.project("factory", { priority: 1, beads: [epic("factory-1", "memory re-spec", 1), task("factory-1.1", "factory-1")] });
	answered(mac, "gm", mac.home, "gm", "", "opencode-go", "muse-ember-1.1", "xhigh");
	answered(mac, "pm-archon-bar", folder, "pm", "", "claude-bridge", "claude-opus-5-6", "high");
	mac.runs([
		{ id: "gate-archon-bar-1", status: "paused", workflow_name: "factory-build", codebase_name: "someone/archon-bar", user_message: "pm-archon-bar · archon-bar-1.1", working_path: folder, question: "Is the short list enough?" },
	]);
	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return;}

	const page = opened.page;

	await until("the GM's line and the first heading", async () => {
		const shown = await compact(page);

		return shown.gmLine && shown.firstHeading ? shown : false;
	});
	await pause(0.4);
	const shown = await compact(page);

	assert.ok(shown.menu && shown.title, `Menu and the title stand on the page: ${JSON.stringify({ menu: shown.menu, title: shown.title })}`);
	assert.ok(Math.abs(shown.menu.y - shown.title.y) <= 2, `Menu and the page's title share one line: Menu at ${Math.round(shown.menu.y)}, title at ${Math.round(shown.title.y)}`);
	assert.match(shown.gmLine ?? "", /^GM muse-ember-1\.1\/xhigh$/, "the GM's line stands at the top, starting with GM, showing only its model and thinking level");
	assert.ok(shown.firstHeading && shown.firstHeading.y < 265, `the first project's heading begins within 265 pixels of the top, the providers panel's folded line included: ${JSON.stringify(shown.firstHeading)}`);
	assert.ok(shown.firstHeading && shown.firstHeading.height <= 48, `the whole heading stands on one line for "archon-bar" with its red number: height ${shown.firstHeading?.height}, parts ${JSON.stringify(shown.headingParts.map((each) => [each.text, Math.round(each.box.y), Math.round(each.box.height)]))}`);
	assert.deepEqual(shown.headingParts.map((each) => /^P\d/.test(each.text) ? "SELECT" : each.text), ["archon-bar ·", "1", "SELECT", "go", "12 Epics · 1 Run", "ⓘ"], "name, red number, priority, go, counts and the information icon all stand in the heading");
	assert.ok(shown.icons.length >= 2 && shown.icons.every((each) => each.width <= 30 && each.height <= 30), `no information icon's box is higher or wider than 30 pixels: ${JSON.stringify(shown.icons)}`);
	assert.ok(shown.chevronGap !== null && shown.chevronGap >= 1, `the heading priority's chevron stands clear of its digit, not over it: gap ${shown.chevronGap}px`);
	assert.deepEqual([shown.selectShadow !== "none" && shown.selectShadow !== "", shown.goShadow !== "none" && shown.goShadow !== "", shown.menuShadow !== "none" && shown.menuShadow !== ""], [true, true, true], "the heading's priority choice and go and Menu carry the drop shadow every tappable thing here carries");

	// Clicks like a person's, at each small control's centre and just past its sides:
	// the control takes the focus (or acts), and the section it stands in does not fold.
	const focused = async (selector: string, index = 0): Promise<boolean> => page.evaluate((where: string) => {
		const [what, place] = where.split("\0");

		return document.activeElement === document.querySelectorAll(what)[Number(place)];
	}, selector + "\0" + String(index));

	const sectionOpen = async (): Promise<boolean> => page.evaluate((_where: string) => {
		const parent = document.querySelector("#projects summary")?.parentElement;

		return parent?.tagName === "DETAILS" ? parent.hasAttribute("open") : false;
	}, "");

	const click = async (x: number, y: number): Promise<void> => {
		await page.mouse.click(x, y);
		await pause(0.3);
	};

	const { summarySelect, summaryGo, floorSelect, limitInputs, icon } = shown.controls;

	assert.ok(summarySelect && summaryGo && floorSelect && limitInputs[0] && limitInputs[1] && icon, `every small control stands where the clicks below aim: ${JSON.stringify(shown.controls)}`);

	const hits = async (x: number, y: number): Promise<string> => page.evaluate((where: string) => {
		const [across, down] = where.split(":").map(Number);
		const hit = document.elementFromPoint(across, down);

		return hit?.id || hit?.tagName || "";
	}, `${x}:${y}`);

	for (const control of [summarySelect, floorSelect]) {assert.equal(await hits(...centre(control)), "SELECT", "a press at a choice's centre lands on the choice, not on its label");}

	// A message held at the top stands over every control that scrolls under it.
	await page.evaluate((_where: string) => {
		const message = document.querySelector("#answer-message");

		if (message) {message.textContent = "Your answer to the question about the chains page was not recorded, because the question is no longer open.";}

		document.body.style.minHeight = "2000px";
	}, "");

	for (const selector of ["summary select", "#global select", "#global .global-limit input"]) {
		await page.evaluate((what: string) => {
			const control = document.querySelector(what);

			if (control) {window.scrollTo(0, window.scrollY + control.getBoundingClientRect().top - 12);}
		}, selector);
		const under = await page.locator(selector).first().boundingBox();

		assert.ok(under && under.y < 20, `${selector} is scrolled under the message: ${JSON.stringify(under)}`);
		assert.equal(await hits(...centre(under)), "answer-message", `a tap on the message reaches the message, not the ${selector} under it`);
	}

	await page.evaluate((_where: string) => {
		const message = document.querySelector("#answer-message");

		if (message) {message.textContent = "";}

		document.body.style.minHeight = "";
		window.scrollTo(0, 0);
	}, "");
	await click(...centre(summarySelect));
	assert.ok(await focused("summary select"), "a click at the heading priority choice's centre focuses the choice itself, not the layer drawn over it for its reach");
	assert.equal(await sectionOpen(), false, "and does not fold or unfold the project");
	await page.keyboard.press("Escape");
	await click(summarySelect.x + summarySelect.width / 2, summarySelect.y + summarySelect.height + 2);
	assert.ok(await focused("summary select"), "a click just below the heading priority choice reaches the choice through its tappable area");
	assert.equal(await sectionOpen(), false, "and still does not fold or unfold the project");
	await page.keyboard.press("Escape");
	await click(...centre(summaryGo));
	assert.ok(await focused("summary button"), "a click at the heading go's centre focuses the go button");
	assert.equal(await sectionOpen(), false, "and does not fold or unfold the project");
	await click(summaryGo.x + summaryGo.width + 2, summaryGo.y + summaryGo.height / 2);
	assert.ok(await focused("summary button"), "a click just right of the heading go reaches it through its tappable area");
	assert.equal(await sectionOpen(), false, "and still does not fold or unfold the project");
	await click(...centre(floorSelect));
	assert.ok(await focused("#global select"), "a click at the priority floor choice's centre focuses the choice itself");
	await page.keyboard.press("Escape");
	await click(floorSelect.x + floorSelect.width / 2, floorSelect.y + floorSelect.height + 2);
	assert.ok(await focused("#global select"), "a click just below the floor choice reaches it through its tappable area");
	await page.keyboard.press("Escape");
	await click(...centre(limitInputs[0]));
	assert.ok(await focused("#global .global-limit input", 0), "a click at the first limit box's centre focuses the box itself");
	await click(limitInputs[0].x + limitInputs[0].width / 2, limitInputs[0].y - 2);
	assert.ok(await focused("#global .global-limit input", 0), "a click just above the first limit box reaches it through its tappable area");
	await click(...centre(limitInputs[1]));
	assert.ok(await focused("#global .global-limit input", 1), "a click at the second limit box's centre focuses the box itself");
	const menuProbes = await compact(page);
	const menuBox = menuProbes.menu;

	assert.ok(menuBox, "Menu stands where its clicks aim");
	await click(menuBox.x + menuBox.width / 2, menuBox.y - 2);
	assert.equal(await page.evaluate((_where: string) => document.querySelector("#sidebar")?.className ?? "", ""), "open", "a click just above Menu reaches it and opens the pages");
	const reopened = await compact(page);
	const shiftedMenu = reopened.menu;

	assert.ok(shiftedMenu, "Menu still stands with the pages open");
	assert.deepEqual(shiftedMenu, menuBox, "and has not moved, so a second tap in the same place closes them");
	const pages = await page.locator("#sidebar").boundingBox();

	assert.ok(pages && pages.y >= menuBox.y + menuBox.height, `the pages open below Menu: ${JSON.stringify(pages)}`);
	await click(shiftedMenu.x - 2, shiftedMenu.y + shiftedMenu.height / 2);
	assert.equal(await page.evaluate((_where: string) => document.querySelector("#sidebar")?.className ?? "", ""), "", "a click just left of Menu reaches it and closes the pages again");
	const settled = await compact(page);
	const iconBox = settled.controls.icon;

	assert.ok(iconBox, "the heading's information icon stands where its click aims");
	await click(iconBox.x + iconBox.width / 2, iconBox.y + iconBox.height + 2);
	await pause(0.5);
	assert.match(page.url(), /\/epics\/#archon-bar$/, "a click just below the information icon reaches it and opens the Epics page on its project");
	assert.ok(shown.scrollWidth <= 375, `nothing is wider than the screen: scroll width ${shown.scrollWidth}`);
});

void test("a model to tap carries a shadow plainly deeper than Menu's in light and in dark, and visible in dark against the page ground", async (t) => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { priority: 2, beads: [epic("alpha-1", "the page", 1), task("alpha-1.1", "alpha-1")] });
	answered(mac, "gm", mac.home, "gm", "", "opencode-go", "muse-ember-1.1", "xhigh");
	answered(mac, "pm-alpha", folder, "pm", "", "claude-bridge", "claude-opus-5-6", "high");
	const server = await servePage(mac);
	const browser = await launch(t);

	if (browser === null) {return;}

	t.after(() => browser.close());

	for (const scheme of ["light", "dark"] as const) {
		const context: BrowserContext = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, colorScheme: scheme });
		const page: Page = await context.newPage();

		await page.goto(`http://127.0.0.1:${server.port}/`);
		await until(`a model to tap in ${scheme}`, async () => (await page.locator(".on-link").count()) > 0);

		const shown = await page.evaluate((_where: string) => {
			const link = document.querySelector(".on-link");
			const menu = document.querySelector("#menu-button");

			return {
				linkShadow: link ? getComputedStyle(link).boxShadow : "",
				menuShadow: menu ? getComputedStyle(menu).boxShadow : "",
				ground: getComputedStyle(document.body).backgroundColor,
			};
		}, "");

		const link = layersOf(shown.linkShadow);
		const menu = layersOf(shown.menuShadow);
		const ground = layersOf(shown.ground)[0];

		assert.ok(link.length > 0 && link.length === menu.length, `${scheme}: a model to tap and Menu carry shadows of the same layers: ${JSON.stringify({ link, menu })}`);
		assert.ok(link.every((each, place) => each.alpha > (menu[place]?.alpha ?? 1)), `${scheme}: every layer of a model to tap's shadow is stronger than Menu's --shadow-2, as the Human asked for more shadow: ${JSON.stringify({ link, menu })}`);

		if (scheme === "dark") {
			assert.ok(ground && link.every((each) => lightnessOf(each.rgb) > lightnessOf(ground.rgb) + 20), `dark: a model to tap's shadow colour stands plainly lighter than the page ground it falls on, so the shadow can be seen there: ${JSON.stringify({ link, ground })}`);
		}
	}
});

void test("on an app's page with settings the opened pages leave Menu free, so a second tap in the same place closes them", async (t) => {
	const mac = factoryHome();
	mac.profile('PARTS="usage-page"\n');
	const bin = join(mac.home, ".local", "bin");
	mkdirSync(bin, { recursive: true });

	for (const [name, fixture] of [["usage-bar-snapshot", "usage-bar"], ["usage-bar-config", "usage-bar-settings"]]) {
		writeFileSync(join(bin, name), `#!/bin/sh\ncat "${join(import.meta.dirname, "fixtures", "bar-snapshots", `${fixture}.json`)}"\n`, { mode: 0o755 });
	}

	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/usage/`);

	if (opened === null) {return;}

	const page = opened.page;
	const boxOf = async (selector: string): Promise<Box | null> => page.locator(selector).first().boundingBox();
	const menu = await until("Menu with the pages to open", async () => ((await page.evaluate((_what: string) => document.querySelectorAll("#sidebar a").length, "")) ? boxOf("#menu-button") : null));
	const settings = await boxOf("#settings-button");

	assert.ok(settings && Math.abs(settings.y - menu.y) <= 2, `the settings button shares Menu's line: ${JSON.stringify({ settings, menu })}`);

	const tapMenu = async (): Promise<string> => {
		await page.mouse.click(...centre(menu));
		await pause(0.3);

		return page.evaluate((_what: string) => document.querySelector("#sidebar")?.className ?? "", "");
	};

	assert.equal(await tapMenu(), "open");
	const pages = await boxOf("#sidebar");

	assert.ok(pages && pages.y >= menu.y + menu.height, `the pages open below Menu: ${JSON.stringify({ pages, menu })}`);
	assert.equal(await tapMenu(), "", "a second tap in the same place closes them and stays on the page");
});

void test("a folded build with a long title and a second-round step stands short at phone width, and its opened going step carries the Runs page's colour and time", async (t) => {
	const mac = factoryHome();

	const folder = mac.project("alpha", {
		priority: 2,
		beads: [
			epic("alpha-1", "main page", 1),
			{ id: "alpha-1.1", title: "On the main page a piece being built opens to its build, and a project's icon opens its Epics", issue_type: "task", parent: "alpha-1" },
		],
	});

	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });

	const started = new Date(Date.now() - 7 * 3_600_000 - 46 * 60_000).toISOString();
	mac.runs([{
		id: "run-1", status: "running", workflow_name: "factory-build", codebase_name: "x/alpha", working_path: folder, started_at: "2026-12-25T10:00:00Z",
		user_message: "em-alpha-alpha-1 · alpha-1.1", active_nodes: ["rounds", "rounds.work-finished"],
		nodes: [loopStep("work", 2), loopStep("work-finished", 2, "running", started), loopStep("spec", 1)],
		metadata: { terminal_graph: { node_ids: ["bead", "prompts", "rounds", "standards", "land"] }, workflow_source: { root: mac.capturedWorkflow() }, dispatch: { source: "global", pack: "factory", pack_workflow: "factory-build" } },
	}]);
	const session = (node: string, model: string) => mac.run("record", ["session", `s-${node}`, "run-step", "", "alpha", "work", "", "alpha-1.1", "run-1", "factory-build", node, "codex-a", model, "high", "1", "x", started, "", "", ""]);
	assert.equal(session("rounds.work", "gpt-6.1-lumen").status, 0);
	assert.equal(session("rounds.work-finished", "claude-sonnet-5-6").status, 0);
	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return;}

	const page = opened.page;

	await until("the folded build", async () => (await page.locator(".run-line-head").count()) > 0);
	await page.locator("summary").filter({ hasText: "alpha" }).first().click();
	await page.locator("summary").filter({ hasText: "main page" }).first().click();

	const folded = await page.evaluate((_what: string) => {
		const line = document.querySelector(".run-line");
		const head = line?.querySelector(".run-line-head");
		const title = head?.querySelector(".run-line-title");

		return { lineHeight: line?.getBoundingClientRect().height ?? 0, headHeight: head?.getBoundingClientRect().height ?? 0, titleWidth: title?.getBoundingClientRect().width ?? 0 };
	}, "");

	assert.ok(folded.titleWidth > 250 && folded.headHeight < 140 && folded.lineHeight < 200, `the folded line gives the long title the phone's width and stays short: ${JSON.stringify(folded)}`);
	await page.locator(".run-line-head").first().click();

	const now = await page.evaluate((_what: string) => {
		const name = document.querySelector(".step-now .step-name");

		return { color: name ? getComputedStyle(name).color : "", time: name?.closest(".step")?.querySelector(".run-time")?.textContent ?? "" };
	}, "");

	assert.equal(now.color, "rgb(43, 138, 62)", "the step going now carries the building colour it has on the Runs page, not the ink of the finished steps");
	assert.match(now.time, /^\d+h\d+m$/, `and the time it has taken, as the Runs page shows it: ${now.time}`);
});
