/**
 * The terminal-shot tool (`skills/record-demo/terminal-shot`): a command in a terminal of a given
 * size, keys sent between shots, a PNG picture out drawn by xterm.js in headless Chrome with
 * Ghostty's colours, size and font, no window, no HERDR_ variables for the filmed program, and
 * the program ended when the tool returns (fac-as77.170.4). The seam is the tool's command line
 * and the picture and page it writes; a test reads the text, size and colours back from the
 * terminal xterm.js drew on the page shot, and pixels back from the PNG. Where xterm.js, its
 * Unicode add-on, playwright-core or Chrome is missing the test is skipped, saying so.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { launch } from "./fixtures/chrome.ts";
import type { BrowserContext, Page } from "./fixtures/chrome.ts";
import { pause } from "./fixtures/page-server.ts";
import { scratchDir } from "./fixtures/scratch.ts";

/** The terminal the tool's page exposes on window, as xterm.js's public API shapes it for a reader. */
interface ShotTerminal {
	cols: number;
	rows: number;
	options: { fontSize: number; fontFamily: string; theme: { background: string; red: string; extendedAnsi: Array<string> } };
	buffer: {
		active: {
			length: number;
			getLine: (row: number) => {
				translateToString: () => string;
				getCell: (column: number) => { getChars: () => string; getWidth: () => number } | undefined;
			} | undefined;
		};
	};
}

declare global {
	interface Window {
		term: ShotTerminal;
		__terminalShotDone?: boolean;
		__terminalShotError?: string;
	}
}

const root = join(import.meta.dirname, "..");

const tool = join(root, "skills", "record-demo", "terminal-shot");

/** The one folder scripts/install.sh puts the demo node modules in, as the tool looks for them. */
const demoModules = join(homedir(), ".local", "share", "factory", "demo", "node_modules");

/** Whether the parts a run of this test needs are installed, checked before the tool runs so a missing part skips, never fails. */
const partsReady = async (t: TestContext, needsChrome: boolean): Promise<boolean> => {
	if (!existsSync(join(demoModules, "@xterm", "xterm", "lib", "xterm.js"))) {
		t.skip("xterm.js is not installed in ~/.local/share/factory/demo");

		return false;
	}

	if (!existsSync(join(demoModules, "@xterm", "addon-unicode11", "lib", "addon-unicode11.js"))) {
		t.skip("the xterm.js Unicode add-on is not installed in ~/.local/share/factory/demo");

		return false;
	}

	if (needsChrome) {
		if (!existsSync(join(demoModules, "playwright-core"))) {
			t.skip("playwright-core is not installed in ~/.local/share/factory/demo");

			return false;
		}

		const browser = await launch(t);

		if (browser === null) {return false;}

		await browser.close();
	}

	return true;
};

/** A python fixture program of the test's own, written into `dir` and handed back by path. */
const fixture = (dir: string, name: string, code: string): string => {
	const path = join(dir, name);

	writeFileSync(path, code);

	return path;
};

/** The tool run on `args` with `extra` over the test's environment, standing still for its answers. */
const runTool = (args: Array<string>, extra: NodeJS.ProcessEnv = {}, timeoutMs = 120_000) => {
	const env = { ...process.env };

	delete env.FACTORY_GHOSTTY_BIN;

	return spawnSync(tool, args, {
		encoding: "utf8",
		env: { ...env, ...extra },
		timeout: timeoutMs,
	});
};

/** Headless Chrome open on the page `file`, closed when the test ends, or null where `launch` skipped it. */
const openPage = async (t: TestContext, file: string): Promise<{ page: Page; context: BrowserContext } | null> => {
	const browser = await launch(t);

	if (browser === null) {return null;}

	t.after(() => browser.close());
	const context = await browser.newContext({ viewport: { width: 2500, height: 1400 } });
	const page = await context.newPage();

	await page.goto(pathToFileURL(file).href);

	for (let waited = 0; waited < 150; waited++) {
		if (await page.evaluate(async () => window.__terminalShotDone === true || window.__terminalShotError !== undefined)) {break;}

		await pause(0.2);
	}

	assert.equal(await page.evaluate(async () => window.__terminalShotError ?? ""), "", "the page drew the terminal without an error");

	return { page, context };
};

/** What the open page's terminal shows: its size, each row's words and each rendered run's colours. */
const screenOf = async (page: Page) => page.evaluate(async () => {
	const buffer = window.term.buffer.active;
	const lines: Array<string> = [];

	for (let row = 0; row < buffer.length; row++) {lines.push(buffer.getLine(row)?.translateToString() ?? "");}

	const spans = [...document.querySelectorAll(".xterm-rows span")].map((span) => ({
		text: span.textContent ?? "",
		foreground: getComputedStyle(span).color,
		background: getComputedStyle(span).backgroundColor,
	}));

	const box = document.getElementById("terminal")?.getBoundingClientRect();

	return { cols: window.term.cols, rows: window.term.rows, lines, spans, box: { width: box?.width ?? 0, height: box?.height ?? 0 } };
});

/** A PNG as its pixels, four bytes each: what the browser drew, decoded by the browser itself. */
const drawnPixels = async (page: Page, file: string) => {
	const bytes = readFileSync(file);

	const drawn = await page.evaluate(async (encoded) => {
		const image = new Image();

		image.src = `data:image/png;base64,${encoded}`;
		await image.decode();
		const { width, height } = image;
		const canvas = Object.assign(document.createElement("canvas"), { width, height });
		const context = canvas.getContext("2d");

		if (context === null) {throw new Error("the browser gave no canvas to read the picture with");}

		context.drawImage(image, 0, 0);

		return { width, height, pixels: Array.from(context.getImageData(0, 0, width, height).data, (byte) => String.fromCharCode(byte)).join("") };
	}, bytes.toString("base64"));

	const data = Buffer.from(drawn.pixels, "latin1");

	return {
		width: drawn.width,
		height: drawn.height,
		at: (x: number, y: number): Array<number> => {
			const offset = (y * drawn.width + x) * 4;

			return [...data.subarray(offset, offset + 3)];
		},
	};
};

void test("known coloured text at 160 by 45 is drawn whole, nothing wrapped or cut, in the page and the picture", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "colours.py", [
		"import sys",
		"esc = chr(27)",
		String.raw`sys.stdout.write(esc + '[41m' + ' ' * 10 + esc + '[31mREDWORD' + esc + '[0m plain' + esc + '[38;5;196mC196' + esc + '[48;5;21mBG21' + esc + '[0m\r\n')`,
		String.raw`sys.stdout.write(esc + '[48;5;21m' + ' ' * 160 + esc + '[0m\r\n')`,
		String.raw`sys.stdout.write('ENDMARKER\r\n')`,
		"sys.stdout.write(esc + '[45;1H' + 'BOTTOMROW')",
		"sys.stdout.flush()",
		"",
	].join("\n"));

	const page = join(dir, "shot.html");
	const picture = join(dir, "shot.png");
	const ran = runTool(["--size", "160x45", "--shot", page, "--shot", picture, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" });

	assert.equal(ran.status, 0, ran.stderr);

	const open = await openPage(t, page);

	if (open === null) {return;}

	const screen = await screenOf(open.page);

	assert.deepEqual([screen.cols, screen.rows], [160, 45], "the terminal xterm.js drew is 160 by 45");
	assert.equal(screen.lines[0].trimEnd(), `${" ".repeat(10)}REDWORD plainC196BG21`, "the first row reads back word for word");
	assert.equal(screen.lines[2].trimEnd(), "ENDMARKER", "a row filled to the last column wrapped nothing onto the next row");
	assert.equal(screen.lines[44].trimEnd(), "BOTTOMROW", "the last row is drawn, nothing cut at the bottom");

	const runs = screen.spans;

	assert.ok(runs.length > 3, "the coloured runs were drawn as runs");
	assert.deepEqual([runs[0]?.background, runs[0]?.text], ["rgb(204, 102, 102)", " ".repeat(10)], "ten cells in palette colour 1 as Ghostty ships it");
	assert.deepEqual([runs[1]?.foreground, runs[1]?.text], ["rgb(204, 102, 102)", "REDWORD"], "red text in palette colour 1");
	assert.ok(runs.some((run) => run.text === "C196" && run.foreground === "rgb(255, 0, 0)"), "256-colour text in colour 196");
	assert.ok(runs.some((run) => run.text === "BG21" && run.background === "rgb(0, 0, 255)"), "a 256-colour ground in colour 21");

	const pictureDrawn = await drawnPixels(open.page, picture);

	assert.deepEqual([pictureDrawn.width, pictureDrawn.height], [Math.round(screen.box.width), Math.round(screen.box.height)], "the picture is the terminal at the size xterm.js drew it");
	const cellWidth = screen.box.width / 160;
	const rowHeight = screen.box.height / 45;

	assert.deepEqual(pictureDrawn.at(Math.floor(cellWidth / 2), Math.floor(rowHeight / 2)), [204, 102, 102], "the picture's first cell is palette colour 1 to its middle");
	assert.deepEqual(pictureDrawn.at(Math.floor(159.5 * cellWidth), Math.floor(1.5 * rowHeight)), [0, 0, 255], "the filled second row reaches the picture's right edge in colour 21, nothing cut off");
});

void test("what pi and vim send at their start is drawn without an error or a stray character", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "sequences.py", [
		"import sys",
		"esc = chr(27)",
		// The keyboard-mode settings pi and vim send first, a 256-colour word, then the alternate screen and back.
		String.raw`sys.stdout.write(esc + '[>4;2m' + esc + '[>1u' + esc + '[38;5;196mMAINLINE' + esc + '[0m\r\n')`,
		"sys.stdout.write(esc + '[?1049h' + 'ALTSCREEN' + esc + '[?1049l')",
		String.raw`sys.stdout.write('BACKONMAIN\r\n')`,
		"sys.stdout.flush()",
		"",
	].join("\n"));

	const page = join(dir, "shot.html");
	const ran = runTool(["--size", "40x6", "--shot", page, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" });

	assert.equal(ran.status, 0, ran.stderr);

	const open = await openPage(t, page);

	if (open === null) {return;}

	const screen = await screenOf(open.page);

	assert.equal(screen.lines[0].trimEnd(), "MAINLINE", "the main screen kept its first line through the alternate screen");
	assert.equal(screen.lines[1].trimEnd(), "BACKONMAIN", "writing resumed on the main screen where the alternate screen began");
	assert.equal(screen.lines.join("").includes(">"), false, "no stray character from the keyboard-mode sequences");
	assert.ok(screen.spans.some((run) => run.text === "MAINLINE" && run.foreground === "rgb(255, 0, 0)"), "the 256-colour word was drawn in colour 196");
});

void test("keys sent to a running program change the next picture", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "answers.py", [
		"import sys, termios, tty",
		"tty.setraw(sys.stdin.fileno())",
		String.raw`sys.stdout.write('READY\r\n')`,
		"sys.stdout.flush()",
		"key = sys.stdin.buffer.read(1)",
		String.raw`sys.stdout.write('GOT:' + key.decode('utf-8', 'replace').upper() + '\r\n')`,
		"sys.stdout.flush()",
		"",
	].join("\n"));

	const before = join(dir, "before.html");
	const after = join(dir, "after.html");
	const ran = runTool(["--size", "40x6", "--shot", before, "--keys", "x", "--shot", after, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" });

	assert.equal(ran.status, 0, ran.stderr);

	const opened = await openPage(t, after);

	if (opened === null) {return;}

	assert.equal((await screenOf(opened.page)).lines[1].trimEnd(), "GOT:X", "the next picture shows the program answering the key");
});

void test("the filmed program has the pseudo-terminal as its controlling terminal, so Ctrl-C interrupts it", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "interruptible.py", [
		"import signal, sys, time",
		"def stop(signum, frame):",
		String.raw`    sys.stdout.write('INTERRUPTED\r\n')`,
		"    sys.stdout.flush()",
		"    raise SystemExit(0)",
		"signal.signal(signal.SIGINT, stop)",
		"try:",
		"    tty = open('/dev/tty', 'r')",
		"    ttyname = tty.name",
		"except OSError:",
		"    ttyname = 'NO-TTY'",
		String.raw`sys.stdout.write('READY ' + ttyname + '\r\n')`,
		"sys.stdout.flush()",
		"while True:",
		"    time.sleep(0.05)",
		"",
	].join("\n"));

	const after = join(dir, "after.html");
	const ran = runTool(["--size", "40x6", "--shot", join(dir, "before.html"), "--keys", String.raw`\x03`, "--shot", after, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" });

	assert.equal(ran.status, 0, ran.stderr);

	const opened = await openPage(t, after);

	if (opened === null) {return;}

	const lines = (await screenOf(opened.page)).lines;

	assert.match(lines[0].trimEnd(), /^READY \/dev\/tty/, "the program opened its controlling terminal");
	assert.equal(lines[1].trimEnd(), "^CINTERRUPTED", "Ctrl-C sent as keys interrupted the sleeping program, its echo ahead of the word the handler prints");
});

void test("a wait lets a slow screen finish drawing before its shot", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "slow.py", [
		"import sys, time",
		String.raw`sys.stdout.write('loading\r\n')`,
		"sys.stdout.flush()",
		"time.sleep(0.6)",
		String.raw`sys.stdout.write('READYSCREEN\r\n')`,
		"sys.stdout.flush()",
		"time.sleep(30)",
		"",
	].join("\n"));

	const page = join(dir, "shot.html");
	const ran = runTool(["--size", "40x6", "--wait", "1", "--shot", page, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" });

	assert.equal(ran.status, 0, ran.stderr);

	const opened = await openPage(t, page);

	if (opened === null) {return;}

	assert.equal((await screenOf(opened.page)).lines[1].trimEnd(), "READYSCREEN", "the shot waited out the slow second draw");
});

void test("a program slow to write its first byte is pictured once it has drawn, with no --wait", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "slow-start.py", [
		"import sys, time",
		"time.sleep(1)",
		String.raw`sys.stdout.write('SLOWSTART\r\n')`,
		"sys.stdout.flush()",
		"time.sleep(30)",
		"",
	].join("\n"));

	const page = join(dir, "shot.html");
	const ran = runTool(["--size", "40x6", "--shot", page, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" });

	assert.equal(ran.status, 0, ran.stderr);

	const opened = await openPage(t, page);

	if (opened === null) {return;}

	assert.equal((await screenOf(opened.page)).lines[0].trimEnd(), "SLOWSTART", "the shot waited for the first byte instead of picturing the empty screen before it");
});

void test("keys sent before any shot wait for a slow program to draw first, instead of picturing its echo", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "slow-keys-first.py", [
		"import sys, termios, tty, time",
		"time.sleep(1)",
		"tty.setraw(sys.stdin.fileno())",
		String.raw`sys.stdout.write('READY\r\n')`,
		"sys.stdout.flush()",
		"key = sys.stdin.buffer.read(1)",
		String.raw`sys.stdout.write('GOT:' + key.decode('utf-8', 'replace').upper() + '\r\n')`,
		"sys.stdout.flush()",
		"time.sleep(30)",
		"",
	].join("\n"));

	const page = join(dir, "shot.html");
	const ran = runTool(["--timeout", "5", "--size", "40x6", "--keys", "x", "--shot", page, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" }, 60_000);

	assert.equal(ran.status, 0, ran.stderr);

	const opened = await openPage(t, page);

	if (opened === null) {return;}

	const lines = (await screenOf(opened.page)).lines;

	assert.equal(lines[0].trimEnd(), "READY", "the program drew before the keys were sent, so the picture is its screen and not the terminal's echo of the keys");
	assert.equal(lines[1].trimEnd(), "GOT:X", "the keys reached the program once it was reading them");
});

void test("font, size and colours are those Ghostty's +show-config prints, and Ghostty's defaults where there is none", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const standIn = fixture(dir, "ghostty", [
		"#!/usr/bin/env python3",
		"import os, sys",
		"if '+show-face' in sys.argv:",
		"    if os.environ.get('STANDIN_FACE_FAIL'):",
		"        raise SystemExit(1)",
		"    print('U+41 \u00ab A \u00bb found in face \u201cStand-in Face\u201d.')",
		"elif '--default' in sys.argv:",
		"    print('background = #282c34')",
		"    print('foreground = #ffffff')",
		"    print('palette = 1=#cc6666')",
		"    print('palette = 4=#112233')",
		"    print('palette = 196=#ff0000')",
		"    print('font-size = 13')",
		"    print('font-family = ')",
		"else:",
		"    print('background = #102030')",
		"    print('palette = 1=#aa1122')",
		"    print('palette = 196=#00ff00')",
		"    print('font-size = 17')",
		"    if not os.environ.get('STANDIN_EMPTY_FONT'):",
		"        print('font-family = Stand-in Mono')",
		"        print('font-family = 0xProto Fallback')",
		"",
	].join("\n"));

	chmodSync(standIn, 0o755);

	const program = fixture(dir, "colours.py", [
		"import sys",
		"esc = chr(27)",
		String.raw`sys.stdout.write(esc + '[41m' + ' ' * 4 + esc + '[31mRED' + esc + '[0m\r\n')`,
		String.raw`sys.stdout.write(esc + '[38;5;196mC196' + esc + '[0m' + esc + '[1;34mBOLDBLUE' + esc + '[0m' + esc + '[34mPLAINBLUE' + esc + '[0m\r\n')`,
		"sys.stdout.flush()",
		"",
	].join("\n"));

	const named = join(dir, "named.html");
	const namedPng = join(dir, "named.png");
	const withGhostty = runTool(["--size", "40x6", "--shot", named, "--shot", namedPng, "--", "python3", program], { PATH: `${dir}:${process.env.PATH ?? ""}` });

	assert.equal(withGhostty.status, 0, withGhostty.stderr);

	const opened = await openPage(t, named);

	if (opened === null) {return;}

	const { page } = opened;

	const look = await page.evaluate(async () => {
		// The options the page handed xterm.js, read back from the terminal it drew.
		const term = window.term;
		const box = document.getElementById("terminal")?.getBoundingClientRect();

		return {
			fontSize: term.options.fontSize,
			fontFamily: term.options.fontFamily,
			background: term.options.theme.background,
			red: term.options.theme.red,
			extended196: term.options.theme.extendedAnsi[180] ?? "",
			width: box?.width ?? 0,
			height: box?.height ?? 0,
		};
	});

	assert.equal(look.background, "#102030", "the background is the stand-in's, over Ghostty's default");
	assert.equal(look.red, "#aa1122", "palette colour 1 is the stand-in's");
	assert.equal(look.fontSize, 17, "the font size is the stand-in's 17 points, unscaled");
	assert.equal(look.fontFamily, '"Stand-in Mono", "0xProto Fallback", "JetBrains Mono", monospace', "the font families are the stand-in's main and fallback, quoted so a name starting with a digit stays one name, then Ghostty's built-in face before the plain fallback");
	assert.equal(look.extended196, "#00ff00", "palette colour 196 is handed to xterm.js as an extended colour");
	const namedSpans = (await screenOf(page)).spans;

	assert.ok(namedSpans.some((run) => run.text.startsWith("RED") && run.background === "rgb(170, 17, 34)" && run.foreground === "rgb(170, 17, 34)"), "red text is drawn in the stand-in's palette colour 1");
	assert.ok(namedSpans.some((run) => run.text === "C196" && run.foreground === "rgb(0, 255, 0)"), "256-colour text is drawn in the stand-in's palette colour 196");
	assert.ok(namedSpans.some((run) => run.text === "BOLDBLUE" && run.foreground === "rgb(17, 34, 51)"), "bold blue is drawn in palette colour 4 itself, not brightened");
	assert.ok(namedSpans.some((run) => run.text === "PLAINBLUE" && run.foreground === "rgb(17, 34, 51)"), "plain blue is drawn in palette colour 4");

	const namedDrawn = await drawnPixels(page, namedPng);
	const cellWidth = look.width / 40;
	const rowHeight = look.height / 6;

	assert.deepEqual(namedDrawn.at(Math.floor(cellWidth / 2), Math.floor(rowHeight / 2)), [170, 17, 34], "the picture's first cells are the stand-in's palette colour 1");
	assert.deepEqual(namedDrawn.at(Math.floor(39.5 * cellWidth), Math.floor(5.5 * rowHeight)), [16, 32, 48], "the picture's empty corner is the stand-in's background");

	const emptyFont = join(dir, "empty-font.html");
	const withEmptyFont = runTool(["--size", "40x6", "--shot", emptyFont, "--", "python3", program], { PATH: `${dir}:${process.env.PATH ?? ""}`, STANDIN_EMPTY_FONT: "1" });

	assert.equal(withEmptyFont.status, 0, withEmptyFont.stderr);

	const emptyPage = await openPage(t, emptyFont);

	if (emptyPage === null) {return;}

	const emptyFamily = await emptyPage.page.evaluate(async () => window.term.options.fontFamily);

	assert.ok(emptyFamily.includes('"Stand-in Face"'), "with no font-family set, the face Ghostty itself shows for a letter is used");

	const plain = join(dir, "plain.html");
	const withoutGhostty = runTool(["--size", "40x6", "--shot", plain, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" });

	assert.equal(withoutGhostty.status, 0, withoutGhostty.stderr);

	const plainPage = await openPage(t, plain);

	if (plainPage === null) {return;}

	const plainLook = await plainPage.page.evaluate(async () => {
		const term = window.term;
		const box = document.getElementById("terminal")?.getBoundingClientRect();

		return {
			fontSize: term.options.fontSize,
			fontFamily: term.options.fontFamily,
			background: term.options.theme.background,
			red: term.options.theme.red,
			height: box?.height ?? 0,
		};
	});

	assert.deepEqual(
		[plainLook.background, plainLook.red, plainLook.fontSize],
		["#282c34", "#cc6666", 13],
		"with no Ghostty, Ghostty's own default colours and size are used",
	);
	assert.ok(plainLook.height < look.height, "the default 13-point terminal is drawn smaller than the stand-in's 17");
	assert.ok(plainLook.fontFamily.includes('"JetBrains Mono"'), "with no Ghostty, Ghostty's own built-in font is used");
	assert.ok((await screenOf(plainPage.page)).spans.some((run) => run.text.startsWith("RED") && run.foreground === "rgb(204, 102, 102)"), "red text is drawn in Ghostty's default palette colour 1");
});

void test("the filmed program sees no HERDR_ variable, and it has ended when the tool returns", async (t) => {
	if (!(await partsReady(t, false))) {return;}

	const dir = scratchDir("factory-terminal-shot-");
	const seen = join(dir, "seen.json");

	const program = fixture(dir, "report.py", [
		"import json, os, sys, time",
		"seen = {",
		"    'herdr': sorted(k for k in os.environ if k.startswith('HERDR_')),",
		"    'term': os.environ.get('TERM', ''),",
		"}",
		"open(sys.argv[1], 'w').write(json.dumps(seen))",
		"open(sys.argv[2], 'w').write(str(os.getpid()))",
		String.raw`sys.stdout.write('READY\r\n')`,
		"sys.stdout.flush()",
		"time.sleep(30)",
		"",
	].join("\n"));

	const ran = runTool(
		["--size", "40x6", "--shot", join(dir, "shot.html"), "--", "python3", program, seen, join(dir, "seen.pid")],
		{ FACTORY_GHOSTTY_BIN: "", HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_SOCKET_PATH: "/tmp/a-live-herdr-socket" },
	);

	assert.equal(ran.status, 0, ran.stderr);

	const parsed: unknown = JSON.parse(readFileSync(seen, "utf8"));

	assert.deepEqual(parsed, { herdr: [], term: "xterm-256color" }, "the filmed program saw none of the caller's HERDR_ variables, and was given a terminal type xterm.js draws");

	const pid = Number(readFileSync(join(dir, "seen.pid"), "utf8"));

	assert.ok(Number.isInteger(pid) && pid > 0, "the filmed program reported its pid");
	assert.throws(() => process.kill(pid, 0), "the filmed program has ended when the tool returned");
});

void test("a program that writes as it is ended is ended promptly, and has ended when the tool returns", async (t) => {
	if (!(await partsReady(t, false))) {return;}

	const dir = scratchDir("factory-terminal-shot-");
	const pidFile = join(dir, "seen.pid");

	const program = fixture(dir, "writes-on-term.py", [
		"import os, signal, sys, time",
		"def stop(signum, frame):",
		String.raw`    os.write(1, b'bye\r\n' * 20000)`,
		"    os._exit(0)",
		"signal.signal(signal.SIGTERM, stop)",
		String.raw`sys.stdout.write('READY\r\n')`,
		"sys.stdout.flush()",
		"open(sys.argv[1], 'w').write(str(os.getpid()))",
		"time.sleep(30)",
		"",
	].join("\n"));

	const started = Date.now();
	const ran = runTool(["--size", "40x6", "--shot", join(dir, "shot.html"), "--", "python3", program, pidFile], { FACTORY_GHOSTTY_BIN: "" }, 30_000);

	assert.equal(ran.status, 0, ran.stderr);
	assert.ok(Date.now() - started < 6000, "the tool kept reading while it ended the program, so the program's last write did not stall it");

	const pid = Number(readFileSync(pidFile, "utf8"));

	assert.ok(Number.isInteger(pid) && pid > 0, "the filmed program reported its pid");
	assert.throws(() => process.kill(pid, 0), "the filmed program has ended when the tool returned");
});

void test("a Ghostty that gives no answer is reported, not silently replaced by defaults", () => {
	const dir = scratchDir("factory-terminal-shot-");

	const broken = fixture(dir, "ghostty", [
		"#!/usr/bin/env python3",
		"raise SystemExit(1)",
		"",
	].join("\n"));

	chmodSync(broken, 0o755);

	for (const named of [broken, join(dir, "no-such-ghostty")]) {
		const shot = join(dir, "shot.html");
		const ran = runTool(["--size", "40x6", "--shot", shot, "--", "printf", "hi"], { FACTORY_GHOSTTY_BIN: named });

		assert.notEqual(ran.status, 0, "the tool refuses instead of drawing in invented colours");
		assert.match(ran.stderr, /terminal-shot:.*[Gg]hostty/, "the refusal says Ghostty gave no answer");
		assert.equal(ran.stderr.includes("Traceback"), false, "the refusal is a plain line, no traceback");
		assert.equal(existsSync(shot), false, "no picture is written in the wrong colours");
	}
});

void test("a shot whose folder cannot be made is a plain refusal, no traceback", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const ran = runTool(["--shot", "/nope/a.png", "--", "printf", "hi"], { FACTORY_GHOSTTY_BIN: "" });

	assert.notEqual(ran.status, 0, "the tool refuses a picture it cannot write");
	assert.match(ran.stderr, /terminal-shot: could not write/, "the refusal says the picture could not be written");
	assert.equal(ran.stderr.includes("Traceback"), false, "the refusal is a plain line, no traceback");
});

void test("many keys to a program that redraws as it reads do not hang the tool", async (t) => {
	if (!(await partsReady(t, false))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "greedy.py", [
		"import os, sys, termios, tty",
		"tty.setraw(sys.stdin.fileno())",
		"read_so_far = 0",
		"while read_so_far < 3000:",
		"    chunk = os.read(0, 1024)",
		"    if not chunk:",
		"        break",
		"    read_so_far += len(chunk)",
		String.raw`    os.write(1, b'y' * 200000 + b'\r\nREADCHUNK\r\n')`,
		String.raw`sys.stdout.write('READALL\r\n')`,
		"sys.stdout.flush()",
		"import time",
		"time.sleep(30)",
		"",
	].join("\n"));

	const page = join(dir, "shot.html");
	const started = Date.now();
	const ran = runTool(["--timeout", "5", "--size", "40x6", "--shot", join(dir, "before.html"), "--keys", "a".repeat(3000), "--shot", page, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" }, 30_000);

	assert.equal(ran.status, 0, ran.stderr);
	assert.ok(Date.now() - started < 25_000, "the long keys were sent while the program's redraws were read, and the tool returned");

	const opened = await openPage(t, page);

	if (opened === null) {return;}

	assert.ok((await screenOf(opened.page)).lines.some((line) => line.trimEnd() === "READALL"), "the program read every key");
});

void test("a program that writes without pause ends with an error naming the output limit, and no picture is written", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "endless.py", [
		"import os",
		"while True:",
		String.raw`    os.write(1, b'frame\r\n' * 10000)`,
		"",
	].join("\n"));

	const page = join(dir, "shot.html");
	const picture = join(dir, "shot.png");
	const started = Date.now();
	const ran = runTool(["--size", "160x45", "--shot", page, "--shot", picture, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" }, 60_000);

	assert.notEqual(ran.status, 0, "passing the output limit ends the tool with an error, not a picture");
	assert.match(ran.stderr, /terminal-shot: .*8 MiB/, "the error is one plain sentence naming the output limit");
	assert.equal(ran.stderr.trim().includes("\n"), false, "the error is one sentence, not a traceback");
	assert.ok(Date.now() - started < 30_000, "the endless writer was refused without waiting out every byte");
	assert.equal(existsSync(picture), false, "no picture is written for the moment the limit was passed");
	assert.equal(existsSync(page), false, "no page is written for the moment the limit was passed");
});

void test("output past the limit after a first picture ends with an error, and no later picture is written", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "floods-after-key.py", [
		"import os, sys, termios, tty",
		"tty.setraw(sys.stdin.fileno())",
		String.raw`sys.stdout.write('START\r\n')`,
		"sys.stdout.flush()",
		"sys.stdin.buffer.read(1)",
		"for _ in range(200):",
		String.raw`    os.write(1, b'y' * 65536)`,
		"import time",
		"time.sleep(30)",
		"",
	].join("\n"));

	const first = join(dir, "first.html");
	const later = join(dir, "later.html");
	const ran = runTool(["--size", "40x6", "--shot", first, "--keys", "x", "--shot", later, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" }, 60_000);

	assert.notEqual(ran.status, 0, "passing the output limit after a first picture ends the tool with an error");
	assert.match(ran.stderr, /terminal-shot: .*8 MiB/, "the error names the output limit as its cause");
	assert.equal(ran.stderr.trim().includes("\n"), false, "the error is one sentence");
	assert.equal(existsSync(first), true, "the picture taken before the limit was passed stands");
	assert.equal(existsSync(later), false, "no picture is written for a later moment from what was kept");

	const opened = await openPage(t, first);

	if (opened === null) {return;}

	assert.equal((await screenOf(opened.page)).lines[0].trimEnd(), "START", "the first picture shows the screen at its own moment");
});

void test("keys the terminal cannot take within the timeout end with an error naming the keys, and no later picture is written", async (t) => {
	if (!(await partsReady(t, false))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "deaf.py", [
		"import sys, termios, tty, time",
		"tty.setraw(sys.stdin.fileno())",
		String.raw`sys.stdout.write('READY\r\n')`,
		"sys.stdout.flush()",
		"time.sleep(30)",
		"",
	].join("\n"));

	const before = join(dir, "before.html");
	const after = join(dir, "after.html");
	const ran = runTool(["--timeout", "2", "--size", "40x6", "--shot", before, "--keys", "a".repeat(20_000), "--shot", after, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" }, 60_000);

	assert.notEqual(ran.status, 0, "keys the terminal never took end the tool with an error");
	assert.match(ran.stderr, /terminal-shot: .*did not take all the keys/, "the error names the untaken keys as its cause");
	assert.equal(ran.stderr.trim().includes("\n"), false, "the error is one sentence");
	assert.equal(existsSync(before), true, "the picture taken before the keys stands");
	assert.equal(existsSync(after), false, "no picture is written for a moment whose keys never arrived");
});

void test("in a drawn box, a row holding \u2705 and \u{1F680} has its right border in the same column as the other rows", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "box.py", [
		"import sys",
		String.raw`rows = ['\u250c' + '\u2500' * 10 + '\u2510', '\u2502 \u2705 \U0001F680    \u2502', '\u2502 plain    \u2502', '\u2514' + '\u2500' * 10 + '\u2518']`,
		"for row in rows:",
		String.raw`    sys.stdout.buffer.write(row.encode('utf-8') + b'\r\n')`,
		"sys.stdout.buffer.flush()",
		"",
	].join("\n"));

	const page = join(dir, "shot.html");
	const ran = runTool(["--size", "20x6", "--shot", page, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" });

	assert.equal(ran.status, 0, ran.stderr);

	const opened = await openPage(t, page);

	if (opened === null) {return;}

	const borders = await opened.page.evaluate(async () => {
		const buffer = window.term.buffer.active;

		return [0, 1, 2, 3].map((row) => {
			const line = buffer.getLine(row);
			let border = -1;

			for (let column = 0; column < window.term.cols; column++) {
				const chars = line?.getCell(column)?.getChars() ?? "";

				if (chars === "\u2510" || chars === "\u2502" || chars === "\u2518") {border = column;}
			}

			return border;
		});
	});

	assert.deepEqual(borders, [11, 11, 11, 11], "each emoji takes two columns, so the box's right border stands in one column on every row");
});

void test("a Ghostty that cannot name its built-in face is reported, not silently replaced", () => {
	const dir = scratchDir("factory-terminal-shot-");

	const standIn = fixture(dir, "ghostty", [
		"#!/usr/bin/env python3",
		"import sys",
		"if '+show-face' in sys.argv:",
		"    raise SystemExit(1)",
		"elif '--default' in sys.argv:",
		"    print('font-family = ')",
		"    print('background = #282c34')",
		"else:",
		"    print('background = #102030')",
		"",
	].join("\n"));

	chmodSync(standIn, 0o755);

	const shot = join(dir, "shot.html");
	const ran = runTool(["--size", "40x6", "--shot", shot, "--", "printf", "hi"], { FACTORY_GHOSTTY_BIN: standIn });

	assert.notEqual(ran.status, 0, "the tool refuses instead of inventing a font");
	assert.match(ran.stderr, /terminal-shot:.*[Gg]hostty/, "the refusal says Ghostty gave no answer");
	assert.equal(ran.stderr.includes("Traceback"), false, "the refusal is a plain line, no traceback");
	assert.equal(existsSync(shot), false, "no picture is written in an invented font");
});

void test("a program that reads one key and ends at once gives the picture after the key, ten times, with status 0", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	// The program prints nothing for the key and ends at once, so the
	// terminal goes right after it has read the key.
	const program = fixture(dir, "reads-one-and-ends.py", [
		"import os, sys, tty",
		"tty.setraw(sys.stdin.fileno())",
		String.raw`sys.stdout.write('READY\r\n')`,
		"sys.stdout.flush()",
		"os.read(0, 1)",
		"os._exit(0)",
		"",
	].join("\n"));

	for (let run = 0; run < 10; run++) {
		const before = join(dir, `before-${run}.html`);
		const after = join(dir, `after-${run}.html`);
		const ran = runTool(["--size", "40x6", "--shot", before, "--keys", "x", "--shot", after, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" }, 60_000);

		assert.equal(ran.status, 0, `run ${run + 1}: a program that ended as it took the key is no error: ${ran.stderr}`);
		assert.equal(existsSync(after), true, `run ${run + 1}: the picture after the key was written`);

		const opened = await openPage(t, after);

		if (opened === null) {return;}

		assert.equal((await screenOf(opened.page)).lines[0].trimEnd(), "READY", `run ${run + 1}: the picture after the key shows the screen the program left`);
	}
});

void test("a child that writes a file 0.15 seconds after SIGTERM has written it when the tool returns, and one that ignores SIGTERM has ended", async (t) => {
	if (!(await partsReady(t, false))) {return;}

	const dir = scratchDir("factory-terminal-shot-");
	const cleaned = join(dir, "cleaned.txt");
	const cleanupReady = join(dir, "cleanup.pid");
	const stubbornReady = join(dir, "stubborn.pid");

	const cleanupChild = fixture(dir, "cleanup-child.py", [
		"import os, signal, sys, time",
		"def stop(signum, frame):",
		"    time.sleep(0.15)",
		"    open(sys.argv[1], 'w').write('cleaned')",
		"    os._exit(0)",
		"signal.signal(signal.SIGTERM, stop)",
		"signal.signal(signal.SIGHUP, signal.SIG_IGN)",
		"open(sys.argv[2], 'w').write(str(os.getpid()))",
		"while True:",
		"    time.sleep(0.05)",
		"",
	].join("\n"));

	const stubbornChild = fixture(dir, "stubborn-child.py", [
		"import os, signal, sys, time",
		"signal.signal(signal.SIGTERM, signal.SIG_IGN)",
		"signal.signal(signal.SIGHUP, signal.SIG_IGN)",
		"open(sys.argv[1], 'w').write(str(os.getpid()))",
		"while True:",
		"    time.sleep(0.05)",
		"",
	].join("\n"));

	const program = fixture(dir, "parent.py", [
		"import os, subprocess, sys, time",
		"subprocess.Popen([sys.executable, sys.argv[1], sys.argv[3], sys.argv[4]])",
		"subprocess.Popen([sys.executable, sys.argv[2], sys.argv[5]])",
		"for ready in (sys.argv[4], sys.argv[5]):",
		"    for _ in range(500):",
		"        if os.path.exists(ready):",
		"            break",
		"        time.sleep(0.01)",
		String.raw`sys.stdout.write('READY\r\n')`,
		"sys.stdout.flush()",
		"while True:",
		"    time.sleep(0.05)",
		"",
	].join("\n"));

	const ran = runTool(
		["--size", "40x6", "--shot", join(dir, "shot.html"), "--", "python3", program, cleanupChild, stubbornChild, cleaned, cleanupReady, stubbornReady],
		{ FACTORY_GHOSTTY_BIN: "" },
		60_000,
	);

	assert.equal(ran.status, 0, ran.stderr);
	assert.equal(readFileSync(cleaned, "utf8"), "cleaned", "the child got its 0.15 seconds after SIGTERM to write its file before any SIGKILL");

	const stubbornPid = Number(readFileSync(stubbornReady, "utf8"));

	assert.ok(Number.isInteger(stubbornPid) && stubbornPid > 0, "the child that ignores SIGTERM reported its pid");
	assert.throws(() => process.kill(stubbornPid, 0), "a child that ignores SIGTERM has ended when the tool returns");
});

void test("waiting for a program's first output is done once, not once for each step", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	const program = fixture(dir, "silent-until-keys.py", [
		"import os, sys, time, tty",
		"tty.setraw(sys.stdin.fileno())",
		"first = os.read(0, 1)",
		"second = os.read(0, 1)",
		String.raw`sys.stdout.write('GOT:' + (first + second).decode('utf-8', 'replace').upper() + '\r\n')`,
		"sys.stdout.flush()",
		"time.sleep(30)",
		"",
	].join("\n"));

	const after = join(dir, "after.html");
	const started = Date.now();
	const ran = runTool(["--timeout", "3", "--size", "40x6", "--shot", join(dir, "before.html"), "--keys", "a", "--keys", "b", "--shot", after, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" }, 60_000);

	assert.equal(ran.status, 0, ran.stderr);
	assert.ok(Date.now() - started < 6000, "the first-output wait happened once for the shot and both keys, not once for each");

	const opened = await openPage(t, after);

	if (opened === null) {return;}

	assert.equal((await screenOf(opened.page)).lines[0].trimEnd(), "GOT:AB", "both keys reached the program that drew nothing until it got them");
});

void test("many keys still being sent when the program ends and its side of the terminal goes give the next picture with status 0", async (t) => {
	if (!(await partsReady(t, true))) {return;}

	const dir = scratchDir("factory-terminal-shot-");

	// The program reads one key, closes its terminal and only then ends, a
	// moment later: the terminal goes before the program can be waited for,
	// which is the order a program ending in fact follows.
	const program = fixture(dir, "closes-terminal-and-ends.py", [
		"import os, sys, time, tty",
		"tty.setraw(sys.stdin.fileno())",
		String.raw`sys.stdout.write('READY\r\n')`,
		"sys.stdout.flush()",
		"os.read(0, 1)",
		"os.close(0)",
		"os.close(1)",
		"os.close(2)",
		"time.sleep(2)",
		"",
	].join("\n"));

	const before = join(dir, "before.html");
	const after = join(dir, "after.html");
	const ran = runTool(["--timeout", "5", "--size", "40x6", "--shot", before, "--keys", "a".repeat(20_000), "--shot", after, "--", "python3", program], { FACTORY_GHOSTTY_BIN: "" }, 60_000);

	assert.equal(ran.status, 0, `the program ending while keys were still being sent is no error: ${ran.stderr}`);
	assert.equal(existsSync(after), true, "the picture after the keys was written");

	const opened = await openPage(t, after);

	if (opened === null) {return;}

	assert.equal((await screenOf(opened.page)).lines[0].trimEnd(), "READY", "the next picture shows the screen the program left");
});
