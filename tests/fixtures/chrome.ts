/**
 * The installed Chrome, driven without a window through the playwright-core install puts in the
 * demo folder, for what only a real browser can show, and the PNG pictures such a test makes and reads.
 * A test is skipped, saying why, where either is missing. What the stand-in browser can show is
 * tested in page-browser.ts.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

/** CRC-32, as a PNG chunk asks for it. */
const crcTable = Array.from({ length: 256 }, (_, n) => {
	let c = n;

	for (let k = 0; k < 8; k++) {c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;}

	return c >>> 0;
});

const crc32 = (data: Buffer): number => {
	let c = 0xff_ff_ff_ff;

	for (const byte of data) {c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);}

	return (c ^ 0xff_ff_ff_ff) >>> 0;
};

/** One PNG chunk, its length, name and CRC included. */
const pngChunk = (type: string, body: Buffer): Buffer => {
	const head = Buffer.alloc(8);

	head.writeUInt32BE(body.length, 0);
	head.write(type, 4, "ascii");
	const crc = Buffer.alloc(4);

	crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), body])), 0);

	return Buffer.concat([head, body, crc]);
};

export type Colour = [number, number, number];

/** One PNG file's bytes, `width` by `height`, each column in the colour `colourAt` gives it. */
export const png = (width: number, height: number, colourAt: (x: number) => Colour): Buffer => {
	const ihdr = Buffer.alloc(13);

	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 2; // colour type: truecolour
	const row = Buffer.from([0, ...Array.from({ length: width }, (_, x) => colourAt(x)).flat()]);
	const idat = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));

	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
};

/** The playwright-core install puts beside the demo tools, where this Mac has it beside them. */
const playwrightPath = (): string | null => {
	const candidate = join(homedir(), ".local", "share", "factory", "demo", "node_modules", "playwright-core", "index.mjs");

	return existsSync(candidate) ? candidate : null;
};

export type Viewport = { width: number; height: number };

export type Box = { x: number; y: number; width: number; height: number };

export type TouchPoint = { x: number; y: number; id: number };

type TouchDispatch = { type: string; touchPoints: Array<TouchPoint> };

type CdpSession = { send: (method: string, event: TouchDispatch) => Promise<void> };

export type Locator = {
	locator: (selector: string) => Locator;
	click: () => Promise<void>;
	count: () => Promise<number>;
	textContent: () => Promise<string | null>;
	isVisible: () => Promise<boolean>;
	isEnabled: () => Promise<boolean>;
	boundingBox: () => Promise<Box | null>;
	nth: (index: number) => Locator;
	first: () => Locator;
	filter: (options: { hasText: string }) => Locator;
	fill: (value: string) => Promise<void>;
	selectOption: (value: string) => Promise<Array<string>>;
	scrollIntoViewIfNeeded: () => Promise<void>;
	evaluate: <T>(fn: (element: HTMLImageElement) => T) => Promise<T>;
};

export type FrameLocator = { locator: (selector: string) => Locator };

export type Page = {
	goto: (url: string) => Promise<void>;
	url: () => string;
	frameLocator: (selector: string) => FrameLocator;
	waitForResponse: (predicate: (response: { url: () => string }) => boolean, options?: { timeout: number }) => Promise<{ url: () => string }>;
	screenshot: (options: { clip: Box }) => Promise<Buffer>;
	evaluate: <T>(fn: (argument: string) => Promise<T>, argument: string) => Promise<T>;
	locator: (selector: string) => Locator;
	keyboard: { press: (key: string) => Promise<void> };
	touchscreen: { tap: (x: number, y: number) => Promise<void> };
	mouse: { click: (x: number, y: number) => Promise<void>; move: (x: number, y: number, options?: { steps?: number }) => Promise<void>; down: () => Promise<void>; up: () => Promise<void> };
	on: (event: string, handler: (request: { url: () => string }) => void) => void;
};

export type BrowserContext = {
	newPage: () => Promise<Page>;
	setOffline: (offline: boolean) => Promise<void>;
	newCDPSession: (page: Page) => Promise<CdpSession>;
};

type Browser = {
	close: () => Promise<void>;
	newContext: (options: { viewport: Viewport; hasTouch?: boolean; colorScheme?: "light" | "dark" }) => Promise<BrowserContext>;
};

type Playwright = { chromium: { launch: (options: { channel: string; headless: boolean }) => Promise<Browser> } };

/** Whether an imported module carries the chromium launch the tests drive. */
const isPlaywright = (value: unknown): value is Playwright =>
	typeof value === "object" &&
	value !== null &&
	"chromium" in value &&
	typeof value.chromium === "object" &&
	value.chromium !== null &&
	"launch" in value.chromium &&
	typeof value.chromium.launch === "function";

/**
 * Headless Chrome for one test, or null with the reason where this Mac has no
 * playwright-core or no Chrome to drive: the shared design's terms for skipping.
 */
export const launch = async (t: TestContext): Promise<Browser | null> => {
	const at = playwrightPath();

	if (at === null) {
		t.skip("playwright-core is not installed in ~/.local/share/factory/demo");

		return null;
	}

	const imported: unknown = await import(pathToFileURL(at).href);

	if (!isPlaywright(imported)) {
		t.skip("the playwright-core beside the demo tools carries no chromium launch");

		return null;
	}

	try {
		return await imported.chromium.launch({ channel: "chrome", headless: true });
	} catch (error) {
		t.skip(`the installed Chrome cannot be driven headless here: ${error instanceof Error ? error.message : String(error)}`);

		return null;
	}
};

/** Chrome open on the page at 375 by 812, closed when the test ends, or null where `launch` skipped it. */
export const openPage = async (t: TestContext, address: string): Promise<{ page: Page; context: BrowserContext } | null> => {
	const browser = await launch(t);

	if (browser === null) {return null;}

	t.after(() => browser.close());
	const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true });
	const page = await context.newPage();

	await page.goto(address);

	return { page, context };
};

/** Polls `find` until it holds something, failing with what never came. */
export const until = async <Found>(what: string, find: () => Promise<Found | false | null | undefined>, seconds = 30): Promise<Found> => {
	for (const end = Date.now() + seconds * 1000; ; await new Promise((resolve) => {setTimeout(resolve, 200);})) {
		const found = await find();

		if (found) {return found;}

		assert.ok(Date.now() < end, `never saw ${what}`);
	}
};

/** A picture as its pixels, each as red, green and blue: what the browser drew, not the boxes it drew it in. */
export type Drawn = { width: number; height: number; at: (x: number, y: number) => Array<number> };

/** The pixels of one PNG file's bytes, decoded by the browser `page` is open in. */
export const drawnPixels = async (page: Page, picture: Buffer): Promise<Drawn> => {
	const { width, height, pixels } = await page.evaluate(async (encoded) => {
		const image = new Image();

		image.src = `data:image/png;base64,${encoded}`;
		await image.decode();
		const size = { width: image.width, height: image.height };
		const context = Object.assign(document.createElement("canvas"), size).getContext("2d");

		if (context === null) {throw new Error("Chrome gave no canvas to read the picture with");}

		context.drawImage(image, 0, 0);

		// As one string, because an array of this many numbers takes seconds to hand over.
		return { ...size, pixels: Array.from(context.getImageData(0, 0, size.width, size.height).data, (byte) => String.fromCharCode(byte)).join("") };
	}, picture.toString("base64"));

	const data = Buffer.from(pixels, "latin1");

	return {
		width,
		height,
		at: (x, y) => {
			const offset = (y * width + x) * 4;

			return [...data.subarray(offset, offset + 3)];
		},
	};
};
