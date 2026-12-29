/**
 * The status page showing a waiting slideshow, in a real browser (fac-as77.170.3): what only
 * Chrome can show — its folded section opened by a tap on its heading, a slide turned by taps
 * under its question at phone size with the answers still in reach, the link that opens the
 * same file alone, a poll that does not send the
 * slideshow back to its first slide, and a script in the slideshow file held apart from the
 * page around it. Everything else about the page is tested in the stand-in browser
 * (tests/page-view.test.ts) and through its server (tests/page.test.ts), as the Epic's shared
 * design says.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { launch, png } from "./fixtures/chrome.ts";
import type { BrowserContext, Colour, FrameLocator, Page } from "./fixtures/chrome.ts";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { ArchonRun } from "./fixtures/factory-home.ts";
import { pause, servePage } from "./fixtures/page-server.ts";
import type { PageServer } from "./fixtures/page-server.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

const tool = join(root, "skills", "record-demo", "slideshow");

/** The three lines every fixture slideshow opens on. */
const lines = {
	where: "The status page, on your phone.",
	now: "It shows the slideshow under the question.",
	judge: "Can you turn the slides and still answer?",
};

/** A real slideshow, built by the demo tool: the three lines and three pictures, four slides in all. */
const buildSlideshow = (folder: string, name: string): void => {
	const pictures: Array<[string, Colour]> = [["one.png", [220, 30, 30]], ["two.png", [30, 220, 30]], ["three.png", [30, 30, 220]]];

	for (const [file, colour] of pictures) {writeFileSync(join(folder, file), png(800, 600, () => colour));}

	writeFileSync(join(folder, "spec.json"), JSON.stringify({ ...lines, slides: pictures.map(([image]) => ({ image, caption: `The picture ${image}.` })) }));
	const built = spawnSync(tool, [join(folder, "spec.json"), join(folder, name)], { encoding: "utf8" });

	assert.equal(built.status, 0, built.stderr);
};

/** A Run paused at a gate in project alpha, as the page tests write one. */
const gateRun = (folder: string, id = "gate-1", bead = "alpha-1"): ArchonRun => ({ id, status: "paused", workflow_name: "factory-build", codebase_name: "someone/alpha", started_at: "2026-12-25T10:00:00Z", user_message: `pm-alpha · ${bead}`, working_path: folder, question: `Does ${bead} look right?` });

/**
 * A status page over a fake Mac whose one waiting gate's demo file is written by `demo`
 * into the demos folder: the real server, serving the facts it is given.
 */
const gatePage = async (demo: (demos: string) => void): Promise<PageServer> => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [{ id: "alpha-1", title: "Bead alpha-1", issue_type: "task" }] });
	const demos = join(mac.factory, "demos");
	mkdirSync(demos, { recursive: true });
	demo(demos);
	mac.runs([gateRun(folder)]);

	return servePage(mac);
};

/** Chrome open on the page at 375 by 812, closed when the test ends, or null where `launch` skipped it. */
const openPage = async (t: TestContext, address: string): Promise<{ page: Page; context: BrowserContext } | null> => {
	const browser = await launch(t);

	if (browser === null) {return null;}

	t.after(() => browser.close());
	const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true });
	const page = await context.newPage();

	await page.goto(address);

	return { page, context };
};

/** Polls `find` until it holds something, failing with what never came. */
const until = async <Found>(what: string, find: () => Promise<Found | false | null | undefined>, seconds = 30): Promise<Found> => {
	for (const end = Date.now() + seconds * 1000; ; await pause(0.2)) {
		const found = await find();

		if (found) {return found;}

		assert.ok(Date.now() < end, `never saw ${what}`);
	}
};

/** Taps the folded project's heading, opening the section the question stands in, as he does to reach it: sections stay folded, their red number saying what waits inside. */
const openSection = async (page: Page): Promise<void> => {
	await until("the project's heading", async () => (await page.locator("summary").count()) > 0);
	await page.locator("summary span").first().click();
};

/** The slideshow frame, once the page shows it. */
const slideshowFrame = async (page: Page): Promise<FrameLocator> => {
	await until("the slideshow under the question", async () => (await page.locator("iframe").isVisible()));

	return page.frameLocator("iframe");
};

/** What slide the open slideshow shows, by its counter. */
const counter = async (frame: FrameLocator): Promise<string> => (await frame.locator(".counter").textContent()) ?? "";

/**
 * Makes `tap` on the slideshow in `frame` until it shows `place`, the slide after the one it shows.
 * Chrome drops a touch on a frame that appeared or moved within about the last half second, and a
 * busy Mac can lose a click, so a tap that turned nothing is made again.
 */
const turnTo = async (frame: FrameLocator, place: string, tap: () => Promise<void>): Promise<void> => {
	const before = await counter(frame);

	for (let attempt = 0; attempt < 5 && (await counter(frame)) === before; attempt++) {
		await tap();

		for (let waited = 0; waited < 15 && (await counter(frame)) === before; waited++) {await pause(0.2);}
	}

	assert.equal(await counter(frame), place, "the tap turned one slide");
};

/** Turns the page's one slideshow by tapping the middle of it as it stands on the page, as a thumb lands. */
const tapSlideshowTo = async (page: Page, frame: FrameLocator, place: string): Promise<void> => {
	const box = await page.locator("iframe").boundingBox();

	assert.ok(box, "the slideshow frame has a box");
	await turnTo(frame, place, () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2));
};

void test("a waiting slideshow is turned with taps under its question at phone size, its link opens it alone at full size, and the answer controls stay in reach", async (t) => {
	const built = scratchDir("factory-page-slideshow-");
	t.after(() => rmSync(built, { recursive: true, force: true }));
	buildSlideshow(built, "gate-1.html");
	const server = await gatePage((demos) => copyFileSync(join(built, "gate-1.html"), join(demos, "gate-1.html")));
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return;}

	const { page, context } = opened;
	await openSection(page);
	const frame = await slideshowFrame(page);
	const frameBox = await page.locator("iframe").boundingBox();

	assert.ok(frameBox && frameBox.width > 300 && frameBox.width <= 375, "the slideshow stands in the page's one phone column");
	const questionBox = await page.locator(".ask p").nth(0).boundingBox();

	assert.ok(questionBox && frameBox.y >= questionBox.y, "the slideshow stands under its question");
	assert.equal(await counter(frame), "1 of 4");
	await tapSlideshowTo(page, frame, "2 of 4");
	await tapSlideshowTo(page, frame, "3 of 4");
	assert.equal(page.url(), `http://127.0.0.1:${server.port}/`, "turning the slides does not leave the page");
	const controls = await frame.locator(".controls").evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
	assert.ok(controls.scrollWidth <= controls.clientWidth, `the slideshow's control row fits its frame in the page's column (${controls.scrollWidth} in ${controls.clientWidth}), Forward included`);

	const link = page.locator(".ask a").first();
	const address = await link.evaluate((element) => element.getAttribute("href") ?? "");
	const linkBox = await link.boundingBox();

	assert.ok(linkBox && frameBox && linkBox.y >= frameBox.y + frameBox.height, "the link stands under the slideshow");
	assert.equal(await link.textContent(), "Open full size");
	assert.equal(new URL(address, page.url()).href, `http://127.0.0.1:${server.port}/demos/gate-1.html`);

	const yes = page.locator(".ask button").filter({ hasText: "Yes" });
	const yesBox = await yes.boundingBox();

	assert.ok(yesBox && frameBox && yesBox.y >= frameBox.y + frameBox.height && yesBox.y - (frameBox.y + frameBox.height) < 100, "the answer controls stand directly under the slideshow, link between them, in reach");
	await yes.scrollIntoViewIfNeeded();
	const reached = await yes.boundingBox();

	assert.ok(reached && reached.y >= 0 && reached.y + reached.height <= 812, "and a short scroll brings them into the phone's viewport");
	assert.equal(await yes.isEnabled(), true);

	const alone = await context.newPage();

	await alone.goto(new URL(address, page.url()).href);
	const aloneBox = await alone.locator(".slideshow").boundingBox();

	assert.ok(aloneBox && aloneBox.height >= 800, "the link opens the slideshow alone at full size");
	assert.equal(await alone.locator(".counter").textContent(), "1 of 4");
});

void test("the page's refresh does not send the slideshow back to its first slide", async (t) => {
	const built = scratchDir("factory-page-slideshow-");
	t.after(() => rmSync(built, { recursive: true, force: true }));
	buildSlideshow(built, "gate-1.html");
	const server = await gatePage((demos) => copyFileSync(join(built, "gate-1.html"), join(demos, "gate-1.html")));
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return;}

	const { page } = opened;
	await openSection(page);
	const frame = await slideshowFrame(page);

	await tapSlideshowTo(page, frame, "2 of 4");
	await tapSlideshowTo(page, frame, "3 of 4");

	// The page polls its facts every few seconds; the next poll is its refresh.
	await page.waitForResponse((response) => response.url().includes("/data.json"), { timeout: 20_000 });
	await pause(0.5);
	assert.equal(await counter(frame), "3 of 4", "still on the third slide after the refresh");
});

void test("answering an earlier question does not send the next question's slideshow back to its first slide", async (t) => {
	const built = scratchDir("factory-page-slideshow-");
	t.after(() => rmSync(built, { recursive: true, force: true }));
	buildSlideshow(built, "gate-1.html");
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [{ id: "alpha-1", title: "Bead alpha-1", issue_type: "task" }, { id: "alpha-2", title: "Bead alpha-2", issue_type: "task" }] });
	const demos = join(mac.factory, "demos");
	mkdirSync(demos, { recursive: true });
	copyFileSync(join(built, "gate-1.html"), join(demos, "gate-1.html"));
	copyFileSync(join(built, "gate-1.html"), join(demos, "gate-2.html"));
	mac.runs([gateRun(folder, "gate-1", "alpha-1"), gateRun(folder, "gate-2", "alpha-2")]);
	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return;}

	const { page } = opened;
	await openSection(page);
	const frames = [page.frameLocator("iframe >> nth=0"), page.frameLocator("iframe >> nth=1")];

	await until("both slideshows", async () => ((await page.locator("iframe").count()) === 2));

	for (const frame of frames) { await until("a slideshow open on its first slide", async () => (await counter(frame)) === "1 of 4"); }

	for (const frame of frames) {
		for (const place of ["2 of 4", "3 of 4"]) {await turnTo(frame, place, () => frame.locator(".slide.current").click());}
	}

	// The first gate ends, as answering it does; the next poll is the refresh that used to move the second block and reload its frame.
	mac.runs([gateRun(folder, "gate-2", "alpha-2")]);
	await page.waitForResponse((response) => response.url().includes("/data.json"), { timeout: 20_000 });
	await until("the answered question gone", async () => ((await page.locator(".ask").count()) === 1));
	await pause(0.5);
	assert.equal(await counter(page.frameLocator("iframe")), "3 of 4", "the remaining slideshow is still on its third slide after the earlier question left");
});

void test("a script in the slideshow file cannot reach the status page around it", async (t) => {
	const hostile = [
		"<!doctype html><html><body><p id=\"result\">pending</p><script>",
		"function attempt(name, read) { try { return name + ':' + read(); } catch (error) { return name + ':blocked'; } }",
		"function run() {",
		"  const attempts = [",
		"    attempt('address', function () { return parent.location.href; }),",
		"    attempt('box', function () { const box = parent.document.querySelector('textarea'); return box ? box.value : 'no-box'; }),",
		"    attempt('top', function () { return top.location.href; }),",
		"  ];",
		"  try { top.location.href = 'https://example.invalid/'; } catch (error) {}",
		"  document.getElementById('result').textContent = attempts.join('|');",
		"}",
		"run(); setInterval(run, 400);",
		"</script></body></html>",
	].join("\n");

	const server = await gatePage((demos) => writeFileSync(join(demos, "gate-1.html"), hostile));
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (opened === null) {return;}

	const { page } = opened;
	await openSection(page);
	const frame = await slideshowFrame(page);
	const secret = "a secret answer";
	await page.locator(".ask textarea").fill(secret);
	// The hostile script tries again and again; give it its chances with the secret in place.
	await pause(1.5);
	const reached = (await frame.locator("#result").textContent()) ?? "";

	assert.ok(reached.includes("address:blocked"), `the page's address stayed shut: ${reached}`);
	assert.ok(reached.includes("box:blocked"), `the answer box stayed shut: ${reached}`);
	assert.ok(!reached.includes(secret), "no word of the answer reached the slideshow");
	assert.ok(!reached.includes(`127.0.0.1:${server.port}`), "no part of the page's address reached the slideshow");
	assert.equal(page.url(), `http://127.0.0.1:${server.port}/`, "the slideshow did not navigate the page away");
});
