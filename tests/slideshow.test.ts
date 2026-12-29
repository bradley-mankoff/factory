/**
 * The demo slideshow tool (`skills/record-demo/slideshow`): three lines and an ordered list of
 * pictures in, one self-contained HTML file out, and the pictures of a finished
 * slideshow back out as files for an agent to look at (fac-as77.170.2). The seam
 * is the tool's command-line interface and the HTML file it writes; what only a
 * real browser can show, such as a slide turned by a tap or key, every picture seen
 * with the network off and a caption's script held as text, is judged in headless
 * Chrome through the playwright-core install puts in the demo folder, driving
 * the installed Chrome, as the Epic's shared design says. Where either is
 * missing the browser tests are skipped and say so.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import type { TestContext } from "node:test";
import { launch, png } from "./fixtures/chrome.ts";
import type { Box, BrowserContext, Colour, Page, TouchPoint, Viewport } from "./fixtures/chrome.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

const tool = join(root, "skills", "record-demo", "slideshow");

/** The wide picture's columns: its left and right tenths in colours of their own, edges a crop would lose. */
const terminalColumn = (x: number): Colour => {
	if (x < 120) {return [255, 0, 255];}

	return x > 1080 ? [0, 200, 255] : [0, 180, 0];
};

/** The three lines the first slide opens on. */
const lines = {
	where: "The bottom line of pi, on your Mac.",
	now: "It names the sign-in your next message will use.",
	judge: "Is that the right amount of text in that corner?",
};

/** A caption no caption should survive unescaped: markup, a script and quotes. */
const scriptCaption = `A pane saying <script>window.__pwned = true</script> and "quoted" words`;

/** The pictures the fixture slideshow is built from, by file name. */
const pictures = {
	"before.png": png(800, 600, () => [200, 40, 40]),
	"after.png": png(800, 600, () => [40, 40, 200]),
	"terminal.png": png(1200, 400, terminalColumn),
	"pane.png": png(800, 600, () => [200, 180, 40]),
};

let dir: string;

let slideshow: string;

/** The slideshow the browser tests open: the three lines, a before/after pair in one framing, a wide terminal picture and the script caption. Five slides in all. */
before(() => {
	dir = scratchDir("factory-slideshow-");

	for (const [name, bytes] of Object.entries(pictures)) {writeFileSync(join(dir, name), bytes);}

	const spec = {
		...lines,
		slides: [
			{ image: "before.png", caption: "A new pane before its first message.", mark: "before" },
			{ image: "after.png", caption: "The same pane after an answer, now naming the sign-in the next message will use, with the model at the right and the token count at the left of the footer's second line.", mark: "after" },
			{ image: "terminal.png", caption: "A terminal, wider than a phone." },
			{ image: "pane.png", caption: scriptCaption },
		],
	};

	writeFileSync(join(dir, "spec.json"), JSON.stringify(spec));
	slideshow = join(dir, "demo.html");
	const built = spawnSync(tool, [join(dir, "spec.json"), slideshow], { encoding: "utf8" });

	assert.equal(built.status, 0, built.stderr);
});

after(() => {
	rmSync(dir, { recursive: true, force: true });
});

/** A screenshot as its pixels, four bytes each: what the browser drew, not the boxes it drew it in. */
type Drawn = { width: number; height: number; data: Buffer };

/** What the page shows inside `clip`, its screenshot decoded by the browser itself. */
const drawnIn = async (page: Page, clip: Box): Promise<Drawn> => {
	const shot = await page.screenshot({ clip });

	const { pixels, ...size } = await page.evaluate(async (encoded) => {
		const image = new Image();

		image.src = `data:image/png;base64,${encoded}`;
		await image.decode();
		const { width, height } = image;
		const canvas = Object.assign(document.createElement("canvas"), { width, height });
		const context = canvas.getContext("2d");

		if (context === null) {throw new Error("Chrome gave no canvas to read the screenshot with");}

		context.drawImage(image, 0, 0);

		// As one string, because an array of this many numbers takes seconds to hand over.
		return { width, height, pixels: Array.from(context.getImageData(0, 0, width, height).data, (byte) => String.fromCharCode(byte)).join("") };
	}, shot.toString("base64"));

	return { ...size, data: Buffer.from(pixels, "latin1") };
};

/** One drawn pixel as red, green and blue. */
const pixelAt = (image: Drawn, x: number, y: number): Array<number> => {
	const at = (y * image.width + x) * 4;

	return [...image.data.subarray(at, at + 3)];
};

type DrawnBounds = { minX: number; minY: number; maxX: number; maxY: number };

/** Where the drawn picture stands inside a screenshot of its frame: the pixels that are not the frame's white ground. */
const drawnBounds = (image: Drawn): DrawnBounds => {
	let minX = image.width;

	let minY = image.height;

	let maxX = -1;

	let maxY = -1;

	for (let y = 0; y < image.height; y++) {
		for (let x = 0; x < image.width; x++) {
			const [r, g, b] = pixelAt(image, x, y);

			if (r !== 255 || g !== 255 || b !== 255) {
				if (x < minX) {minX = x;}

				if (y < minY) {minY = y;}

				if (x > maxX) {maxX = x;}

				if (y > maxY) {maxY = y;}
			}
		}
	}

	return { minX, minY, maxX, maxY };
};

const phone: Viewport = { width: 375, height: 812 };

const laptop: Viewport = { width: 1280, height: 800 };

/** The slideshow open in headless Chrome with the network off, closed when the test ends, or null where `launch` skipped it. */
const openSlideshow = async (t: TestContext, viewport: Viewport, file: string = slideshow): Promise<{ page: Page; context: BrowserContext; requested: Array<string> } | null> => {
	const browser = await launch(t);

	if (browser === null) {return null;}

	t.after(() => browser.close());
	const context = await browser.newContext({ viewport, hasTouch: true });
	const page = await context.newPage();
	const requested: Array<string> = [];

	page.on("request", (request) => requested.push(request.url()));
	await context.setOffline(true);
	await page.goto(pathToFileURL(file).href);

	return { page, context, requested };
};

/** What the open slideshow shows: the current slide's words and the counter. */
const shown = async (page: Page): Promise<{ words: string; counter: string }> => ({
	words: (await page.locator(".slide.current").textContent()) ?? "",
	counter: (await page.locator(".counter").textContent()) ?? "",
});

/** The centre of the current slide, where a thumb lands. */
const slideCentre = async (page: Page): Promise<{ x: number; y: number }> => {
	const box = await page.locator(".slide.current").boundingBox();

	assert.ok(box, "the current slide has a box");

	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

for (const [size, viewport] of Object.entries({ phone, laptop })) {
	void test(`the slideshow opens on the three lines and says which slide of how many it is, at ${size} size`, async (t) => {
		const open = await openSlideshow(t, viewport);

		if (open === null) {return;}

		const first = await shown(open.page);

		for (const line of Object.values(lines)) {assert.ok(first.words.includes(line), `the first slide carries: ${line}`);}

		assert.equal(first.counter, "1 of 5");
		assert.equal(await open.page.locator(".controls .back").isVisible(), true, "the back control is visible");
		assert.equal(await open.page.locator(".controls .forward").isVisible(), true, "the forward control is visible");
	});

	void test(`a tap, a click, an arrow key, the buttons and a swipe each turn one slide, and back works, at ${size} size`, async (t) => {
		const open = await openSlideshow(t, viewport);

		if (open === null) {return;}

		const { page, context } = open;
		const centre = await slideCentre(page);

		await page.touchscreen.tap(centre.x, centre.y);
		assert.equal((await shown(page)).counter, "2 of 5", "a tap turns one slide");
		await page.mouse.click(centre.x, centre.y);
		assert.equal((await shown(page)).counter, "3 of 5", "a click turns one slide");
		await page.keyboard.press("ArrowRight");
		assert.equal((await shown(page)).counter, "4 of 5", "an arrow key turns one slide");
		await page.locator(".controls .forward").click();
		assert.equal((await shown(page)).counter, "5 of 5", "the forward button turns one slide");
		await page.locator(".controls .back").click();
		assert.equal((await shown(page)).counter, "4 of 5", "the back button goes back");
		await page.keyboard.press("ArrowLeft");
		assert.equal((await shown(page)).counter, "3 of 5", "the left arrow goes back");

		const session = await context.newCDPSession(page);
		const finger = (x: number): Array<TouchPoint> => [{ x, y: centre.y, id: 1 }];

		await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: finger(centre.x - 110) });
		await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: finger(centre.x + 110) });
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		assert.equal((await shown(page)).counter, "2 of 5", "a swipe to the right goes back");
	});
}

void test("before and after carry their words in the same framing, and no caption covers any of its picture", async (t) => {
	const open = await openSlideshow(t, phone);

	if (open === null) {return;}

	const { page } = open;
	await page.keyboard.press("ArrowRight");

	const beforeSlide = page.locator(".slide.current");

	assert.match((await beforeSlide.textContent()) ?? "", /Before/);
	assert.match((await beforeSlide.textContent()) ?? "", /A new pane before its first message\./);
	const beforeBox = await beforeSlide.locator("img").boundingBox();
	const beforeCaption = await beforeSlide.locator(".caption").boundingBox();

	assert.ok(beforeBox && beforeCaption, "the before slide's picture and caption have boxes");
	assert.ok(beforeCaption.y >= beforeBox.y + beforeBox.height, "the caption stands outside and below the picture, covering none of it");
	const beforeFrame = await beforeSlide.locator(".picture").boundingBox();

	assert.ok(beforeFrame, "the before slide's picture frame has a box");
	const beforeDrawn = drawnBounds(await drawnIn(page, beforeFrame));

	assert.ok(beforeDrawn.maxX >= beforeDrawn.minX && beforeDrawn.maxY >= beforeDrawn.minY, "a picture is drawn in the before frame");

	await page.keyboard.press("ArrowRight");
	assert.match((await page.locator(".slide.current").textContent()) ?? "", /After/);
	const afterFrame = await page.locator(".slide.current .picture").boundingBox();

	assert.ok(afterFrame, "the after slide's picture frame has a box");
	const afterDrawn = drawnBounds(await drawnIn(page, afterFrame));

	assert.deepEqual(
		afterDrawn,
		beforeDrawn,
		"the drawn before and after stand in the same framing though their captions differ in length, so one tap flips between them",
	);
});

void test("at phone size a phone picture is drawn at least four fifths of its real size, a before and its after stand together whatever their captions, and a long caption scrolls in its strip", async (t) => {
	writeFileSync(join(dir, "phone-before.png"), png(375, 812, () => [220, 30, 30]));
	writeFileSync(join(dir, "phone-after.png"), png(375, 812, () => [30, 30, 220]));
	const longCaption = "The same pane after its answer, with every word of the new footer named in full here so the caption runs far past the strip left for it and has to scroll inside that strip rather than push the picture anywhere. ".repeat(4);
	writeFileSync(join(dir, "phone-spec.json"), JSON.stringify({
		...lines,
		slides: [
			{ image: "phone-before.png", caption: "Before.", mark: "before" },
			{ image: "phone-after.png", caption: longCaption, mark: "after" },
		],
	}));
	const phoneShow = join(dir, "phone.html");
	assert.equal(spawnSync(tool, [join(dir, "phone-spec.json"), phoneShow], { encoding: "utf8" }).status, 0);
	const open = await openSlideshow(t, phone, phoneShow);

	if (open === null) {return;}

	const { page } = open;
	await page.keyboard.press("ArrowRight");
	const beforeFrame = await page.locator(".slide.current .picture").boundingBox();
	assert.ok(beforeFrame, "the before slide's picture frame has a box");
	const beforeDrawn = drawnBounds(await drawnIn(page, beforeFrame));
	const drawnWidth = beforeDrawn.maxX - beforeDrawn.minX + 1;
	const drawnHeight = beforeDrawn.maxY - beforeDrawn.minY + 1;
	assert.ok(drawnWidth >= 0.8 * 375 && drawnHeight >= 0.8 * 812, `a 375 by 812 picture is drawn ${drawnWidth} by ${drawnHeight}, at least four fifths of its real size`);
	const controls = await page.locator(".controls").evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
	assert.ok(controls.scrollWidth <= controls.clientWidth, `the control row fits the frame at phone size (${controls.scrollWidth} in ${controls.clientWidth}), Forward included`);
	await page.keyboard.press("ArrowRight");
	const afterFrame = await page.locator(".slide.current .picture").boundingBox();
	assert.deepEqual(afterFrame, beforeFrame, "the after picture stands where the before stood, whatever their captions say");
	assert.deepEqual(drawnBounds(await drawnIn(page, afterFrame)), beforeDrawn, "and is drawn at the same size");
	const caption = await page.locator(".slide.current .caption").evaluate((element) => ({ scrollHeight: element.scrollHeight, clientHeight: element.clientHeight, overflowY: getComputedStyle(element).overflowY }));
	assert.deepEqual([caption.overflowY, caption.scrollHeight > caption.clientHeight], ["auto", true], "the long caption scrolls in its own strip");
});

void test("a wide terminal picture is seen whole at phone size and can be enlarged", async (t) => {
	const open = await openSlideshow(t, phone);

	if (open === null) {return;}

	const { page } = open;
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("ArrowRight");

	const picture = page.locator(".slide.current .picture");
	const image = page.locator(".slide.current img");
	const whole = await image.boundingBox();
	const frame = await picture.boundingBox();

	assert.ok(whole && frame, "the terminal picture and its frame have boxes");
	assert.ok(whole.width <= frame.width && whole.height <= frame.height, "the whole wide picture is seen inside its frame at 375 by 812");
	assert.equal((await image.evaluate((element) => ({ width: element.naturalWidth }))).width, 1200, "the picture itself is the wide one");
	const drawn = await drawnIn(page, frame);
	const midY = Math.floor(drawn.height / 2);

	assert.deepEqual(pixelAt(drawn, 3, midY), [255, 0, 255], "the picture's left edge is drawn, not cropped away");
	assert.deepEqual(pixelAt(drawn, drawn.width - 4, midY), [0, 200, 255], "the picture's right edge is drawn, not cropped away");
	assert.deepEqual(pixelAt(drawn, 3, 3), [255, 255, 255], "above the drawn picture the frame's white ground shows, so it was fitted whole, not cropped to fill");

	await page.locator(".controls .enlarge").click();

	const enlarged = await image.evaluate((element) => {
		const frameOf = element.closest(".picture");

		return {
			width: element.getBoundingClientRect().width,
			scrollWidth: frameOf?.scrollWidth ?? 0,
			clientWidth: frameOf?.clientWidth ?? 0,
		};
	});

	assert.ok(enlarged.width > frame.width || enlarged.scrollWidth > enlarged.clientWidth, "enlarged, the picture is bigger than its frame and can be panned");

	await page.locator(".controls .enlarge").click();
	const shrunk = await image.boundingBox();

	assert.ok(shrunk && shrunk.width <= frame.width, "shrunk again, the picture is whole in its frame");
	const shrunkDrawn = await drawnIn(page, frame);

	assert.deepEqual(
		pixelAt(shrunkDrawn, 3, Math.floor(shrunkDrawn.height / 2)),
		[255, 0, 255],
		"shrunk again, the picture is drawn whole, left edge included",
	);
});

void test("with the network off every picture is seen, and nothing is loaded from outside the file", async (t) => {
	const open = await openSlideshow(t, phone);

	if (open === null) {return;}

	const { page, requested } = open;

	const images = page.locator(".slide img");
	const loaded = [];

	for (let index = 0; index < (await images.count()); index++) {
		loaded.push(
			await images.nth(index).evaluate((image) => ({
				complete: image.complete,
				width: image.naturalWidth,
				src: image.getAttribute("src") ?? "",
			})),
		);
	}

	assert.equal(loaded.length, 4, "the slideshow holds the four pictures");

	for (const image of loaded) {
		assert.equal(image.complete, true, "every picture loads with the network off");
		assert.ok(image.width > 0, "every picture has its size");
		assert.ok(image.src.startsWith("data:"), "every picture is held in the file itself");
	}

	for (let slide = 0; slide < loaded.length; slide++) {
		await page.keyboard.press("ArrowRight");
		const current = page.locator(".slide.current img");

		assert.equal(await current.isVisible(), true, `picture ${slide + 1} is seen when its slide is turned to, with the network off`);
		const box = await current.boundingBox();

		assert.ok(box && box.width > 0 && box.height > 0, `picture ${slide + 1} is drawn at a size when its slide is turned to`);
	}

	assert.deepEqual(requested.filter((url) => !url.startsWith("file:") && !url.startsWith("data:")), [], "nothing was asked of the network");
});

void test("a caption holding a script and quotes is shown as text, and the script never runs", async (t) => {
	const open = await openSlideshow(t, phone);

	if (open === null) {return;}

	const { page } = open;

	for (let step = 0; step < 4; step++) {await page.keyboard.press("ArrowRight");}

	assert.equal(await page.locator(".slide.current .caption").textContent(), scriptCaption, "the caption reads word for word, as text");
	assert.equal(await page.locator(".slide.current .caption script").count(), 0, "no script element was made from the caption");
	assert.equal(await page.locator("body").evaluate(() => Object.hasOwn(window, "__pwned")), false, "the caption's script did not run");
});

void test("the tool writes the pictures of a finished slideshow back out as files, byte for byte", () => {
	const folder = join(dir, "extracted");
	const extracted = spawnSync(tool, ["--extract", slideshow, folder], { encoding: "utf8" });

	assert.equal(extracted.status, 0, extracted.stderr);
	assert.deepEqual(extracted.stdout.trim().split("\n"), ["slide-2.png", "slide-3.png", "slide-4.png", "slide-5.png"]);

	for (const [name, bytes] of Object.entries(pictures)) {
		const back = readFileSync(join(folder, `slide-${2 + Object.keys(pictures).indexOf(name)}.png`));

		assert.deepEqual(back, bytes, `${name} comes back as it went in`);
	}
});

void test("the tool refuses a spec whose slide has neither a picture nor words, and writes nothing", () => {
	const bad = join(dir, "bad.json");

	writeFileSync(bad, JSON.stringify({ ...lines, slides: [{ caption: "Nothing to show." }] }));
	const out = join(dir, "bad.html");
	const refused = spawnSync(tool, [bad, out], { encoding: "utf8" });

	assert.notEqual(refused.status, 0, refused.stderr);
	assert.match(refused.stderr, /slideshow:/);
	assert.equal(existsSync(out), false, "no half-built slideshow is left");
});
