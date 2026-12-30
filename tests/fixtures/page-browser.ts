/**
 * A small stand-in browser that runs one of the status page's screens, its real HTML and scripts, on
 * facts a test hands it. It keeps to what a browser does where the page has gone wrong or could: a
 * list of children is no Array, an element taken out or moved loses the keyboard, an address reads
 * back resolved against the page's own, and an element the HTML does not hold is null.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { factoryHome, promised } from "./factory-home.ts";
import type { Json } from "./factory-home.ts";

const page = join(import.meta.dirname, "..", "..", "bin");

/** A browser's HTMLCollection: a length, numbered items and an iterator, and none of an Array's methods. */
export type Children = Iterable<PageElement> & { readonly length: number; readonly [place: number]: PageElement };

type Tapped = { stopPropagation: () => void };

/** A file a person picks or pastes, as the page reads it: its name, its claimed type and its bytes. */
export type PictureFile = { name: string; type: string; bytes: string | Uint8Array; delayMs?: number; failRead?: boolean };

/** A paste onto a box, carrying the files on the clipboard as a browser's paste event does. */
export type Pasted = { clipboardData?: { files?: Array<PictureFile>; items?: Array<{ kind?: string; type?: string; getAsFile?: () => PictureFile | null }>; getData?: (format: string) => string }; preventDefault?: () => void };

/** One pointer or key event a screen's handler is sent, as a browser holds it: what it touched and where it happened. */
export type Pointer = {
	target?: PageElement | null;
	button?: number;
	clientX?: number;
	clientY?: number;
	key?: string;
	touches?: Array<{ clientX: number; clientY: number }>;
	changedTouches?: Array<{ clientX: number; clientY: number }>;
	preventDefault?: () => void;
};

export class PageElement {
	readonly tagName: string;
	readonly attributes = new Map<string, string>();
	readonly document: PageDocument;
	parentNode: PageElement | null = null;
	className = "";
	placeholder = "";
	value = "";
	preload = "";
	rows = 2;
	open = false;
	checked = false;
	disabled = false;
	hidden = false;
	controls = false;
	playsInline = false;
	autoplay = false;
	onclick: ((event: Tapped) => Promise<void>) | null = null;
	onmousedown: ((event: Pointer) => void) | null = null;
	ontouchstart: ((event: Pointer) => void) | null = null;
	oncontextmenu: ((event: Pointer) => void) | null = null;
	onchange: (() => Promise<void>) | null = null;
	oninput: (() => void) | null = null;
	onpaste: ((event: Pasted) => Promise<void>) | null = null;
	/** The files chosen in this input, as a browser holds them until the page takes them. */
	files: Array<PictureFile> = [];
	onerror: (() => void) | null = null;
	/** How often a video's source was set, which starts it again, and how often this was scrolled to. */
	loads = 0;
	clicks = 0;
	scrolls = 0;
	#kids: Array<PageElement> = [];
	#words = "";
	#html = "";

	constructor(document: PageDocument, tagName: string) {
		this.document = document;
		this.tagName = tagName.toUpperCase();
	}

	get kids(): ReadonlyArray<PageElement> {return this.#kids;}

	get children(): Children {
		const kids = this.#kids;

		return Object.assign({ length: kids.length, [Symbol.iterator]: () => kids[Symbol.iterator]() }, kids);
	}

	get textContent(): string {return this.#html.replaceAll(/<[^>]*>/g, "") + this.#words + this.#kids.map((kid) => kid.textContent).join("");}

	set textContent(words: string) {
		for (const kid of this.#kids) {kid.remove();}

		this.#words = String(words);
		this.#html = "";
	}

	get innerHTML(): string {return this.#html;}

	set innerHTML(html: string) {
		this.textContent = "";
		this.#html = html;
	}

	append(...kids: Array<PageElement>): void {for (const kid of kids) {this.insertBefore(kid, null);}}

	insertBefore(kid: PageElement, before: PageElement | null): void {
		kid.remove();
		this.#kids.splice(before === null ? this.#kids.length : this.#kids.indexOf(before), 0, kid);
		kid.parentNode = this;
	}

	remove(): void {
		if (this.document.activeElement !== null && all(this).includes(this.document.activeElement)) {this.document.activeElement = null;}

		if (this.parentNode === null) {return;}

		this.parentNode.#kids = this.parentNode.#kids.filter((kid) => kid !== this);
		this.parentNode = null;
	}

	setAttribute(name: string, value: string): void {this.attributes.set(name, value);}

	getAttribute(name: string): string | null {return this.attributes.get(name) ?? null;}

	get href(): string {return this.document.resolved(this.attributes.get("href"));}
	set href(address: string) {this.setAttribute("href", address);}
	get src(): string {return this.document.resolved(this.attributes.get("src"));}

	set src(address: string) {
		this.setAttribute("src", address);
		this.loads++;
	}

	/** The nearest element at or above this one carrying a class selector (`.name`), or null. */
	closest(selector: string): PageElement | null {
		if (!selector.startsWith(".")) {return null;}

		for (let element: PageElement | null = this; element; element = element.parentNode) {
			if (element.className.split(" ").includes(selector.slice(1))) {return element;}
		}

		return null;
	}

	/** A synthetic box, as a browser's rect: each sibling before this one stands one row high (a level bar 17 pixels, anything else 25, the heights the Epics page draws), at a 375 pixel width, summed up through its ancestors so a row's box and its list's box stand in the same measure. A screen that reads rects only for its list's children gets the order they stand in, which is all a stand-in browser can show; real heights are Chrome's test. */
	getBoundingClientRect() {
		const heightOf = (element: PageElement): number => element.className.split(" ").includes("epic-bar") ? 17 : element.kids.length ? element.kids.reduce((sum, kid) => sum + heightOf(kid), 0) : 25;
		let top = 0;

		for (let element: PageElement | null = this; element && element.parentNode; element = element.parentNode) {
			for (const sibling of element.parentNode.kids) {
				if (sibling === element) {break;}

				top += heightOf(sibling);
			}
		}

		const height = heightOf(this);

		return { x: 0, y: top, width: 375, height, top, left: 0, bottom: top + height, right: 375 };
	}

	focus(): void {this.document.activeElement = this;}
	/** A programmatic tap, as a button opens a file input: the stand-in browser opens no picker for it. */
	click(): void {this.clicks++;}
	scrollIntoView(): void {this.scrolls++;}
}

export class PageDocument {
	activeElement: PageElement | null = null;
	/** Whether the page is out of the person's sight, in another tab or behind a locked screen. */
	hidden = false;
	readonly listeners: Array<[event: string, run: (sent: Pointer) => void]> = [];
	readonly body: PageElement;
	readonly address: URL;

	constructor(html: string, address: URL) {
		this.address = address;
		this.body = new PageElement(this, "body");

		for (const [, tag, attributes] of (html.split("<body>")[1]?.split("<script>")[0] ?? "").matchAll(/<(\w+)((?:\s[^>]*)?\sid="[^>]*)>/g)) {
			const element = this.createElement(tag);

			for (const [, name, value] of attributes.matchAll(/\s([\w-]+)="([^"]*)"/g)) {element.setAttribute(name, value);}

			element.hidden = /\shidden$/.test(attributes);
			this.body.append(element);
		}
	}

	addEventListener = (event: string, run: (sent: Pointer) => void): void => {this.listeners.push([event, run]);};
	/** Sends one event to the document's listeners, as a browser does; the event's target is the body where the sender named none. */
	dispatch = (type: string, event: Pointer = {}): Pointer => {
		event.target ??= this.body;
		event.preventDefault ??= () => {};

		for (const [named, run] of this.listeners) {
			if (named === type) {run(event);}
		}

		return event;
	};
	createElement = (tag: string): PageElement => new PageElement(this, tag);
	getElementById = (id: string): PageElement | null => all(this.body).find((each) => each.attributes.get("id") === id) ?? null;
	resolved = (address: string | undefined): string => (address === undefined ? "" : new URL(address, this.address).href);
}

/** An element and everything in it, in the order it stands on the page. */
export const all = (root: PageElement): Array<PageElement> => [root, ...root.kids.flatMap(all)];

/** Everything in an element that carries a class. */
export const withClass = (root: PageElement, name: string): Array<PageElement> => all(root).filter((each) => each.className.split(" ").includes(name));

/** The one element in a part of the page that a test describes. */
export const the = (root: PageElement, what: string, is: (element: PageElement) => boolean): PageElement => {
	const found = all(root).find(is);
	assert.ok(found, `${what} is on the page`);

	return found;
};

export const button = (root: PageElement, words: string): PageElement => the(root, `a ${words} button`, (each) => each.tagName === "BUTTON" && each.textContent === words);
export const box = (root: PageElement): PageElement => the(root, "a box to type in", (each) => each.tagName === "TEXTAREA");

/** The section whose heading opens with these words. */
export const section = (root: PageElement, words: string): PageElement => the(root, `the section ${words}`, (each) => each.tagName === "DETAILS" && (each.kids[0]?.textContent.startsWith(words) ?? false));

/** The words a person sees in a part of the page, hidden parts left out, one line for each piece of text. */
export const seen = (root: PageElement): Array<string> => {
	if (root.hidden) {return [];}

	const words = root.kids.length === 0 ? root.textContent.trim() : "";

	return [...(words ? [words] : []), ...root.kids.flatMap(seen)];
};

/** A tap, which a browser keeps from a button that is off. */
export const tap = async (element: PageElement): Promise<void> => {
	if (element.disabled) {return;}

	assert.ok(element.onclick, `${element.textContent} can be tapped`);
	await element.onclick({ stopPropagation: () => {} });
};


export type Sent = { path: string; key: string | undefined; body: Json };

export type Screen = {
	document: PageDocument;
	body: PageElement;
	/** What the page asked for and what it sent, in order. */
	asked: Array<string>;
	sent: Array<Sent>;
	/** The page's own clock comes round. */
	tick: () => void;
	/** Time goes by for the page, which otherwise stands still. */
	pass: (seconds: number) => void;
	/** The person leaves the page for another tab, or comes back to it. */
	hide: () => void;
	show: () => void;
	/** Every answer the page waits for has come and been drawn. */
	settled: () => Promise<void>;
	/** Both of these in turn. */
	refresh: () => Promise<void>;
};

const served = new Map<string, string>();

/** A screen's HTML as the server serves it, with the key kept in a home of the test's own. */
const htmlOf = (name: string): string => {
	const kept = served.get(name) ?? execFileSync("python3", ["-c", "import sys; sys.path.insert(0, sys.argv[1]); from factory_core.page.server import screen; print(screen(sys.argv[2], __BAR_TITLE__='Usage', __SETTINGS_BUTTON__='<button id=\"settings-button\">'))", page, name], { env: { ...process.env, HOME: factoryHome().home }, encoding: "utf8" });
	served.set(name, kept);

	return kept;
};

/** The key the server put in the page this test opened. */
export const keyIn = (name: string): string | undefined => /ACTION_KEY = "([^"]+)"/.exec(htmlOf(name))?.[1];

/** Opens a screen at an address. `answers` gives what each address the page asks answers with; one that takes its time holds the page up as a slow server would. A `hidden` one opens in a tab behind another. `kept` is what this browser keeps for the page, so a second opening handed the same one finds it again. */
export const openScreen = async (name: string, answers: Record<string, () => object | Promise<object>>, address = "http://mac.test/", hidden = false, kept = new Map<string, string>()): Promise<Screen> => {
	const at = new URL(address);
	const document = new PageDocument(htmlOf(name), at);
	document.hidden = hidden;
	const asked: Array<string> = [];
	const sent: Array<Sent> = [];
	let going = 0;
	const clock: Array<() => Promise<void>> = [];
	let now = 0;

	const fetch = async (path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ ok: boolean; status: number; json: () => Promise<object> }> => {
		going++;

		try {
			const asks = `${at.pathname}${at.pathname.endsWith("/") ? "" : "/"}`;
			const what = path.startsWith(asks) ? path.slice(asks.length).split("?")[0] : path;
			asked.push(path);

			if (options.method === "POST") {sent.push({ path: what, key: options.headers?.["X-Hub-Key"], body: promised<Json>(options.body ?? "") });}

			assert.ok(what in answers, `the page asked for ${path}`);
			const answer = structuredClone(await answers[what]());
			const status = "status" in answer ? Number(answer.status) : 200;

			return { ok: status < 300, status, json: async () => answer };
		} finally {
			going--;
		}
	};

	const script = /<script>([\s\S]*)<\/script>/.exec(htmlOf(name))?.[1];
	assert.ok(script, "the screen carries its script");
	const localStorage = { getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => { kept.set(name, value); } };

	// A browser's FileReader, reading the chosen file's bytes as a data URL, as it does on the phone.
	class FileReader {
		onload: (() => void) | null = null;
		onerror: (() => void) | null = null;
		result: string | null = null;
		readAsDataURL(file: PictureFile): void {
			const finish = (): void => {
				if (file.failRead) {
					this.onerror?.();

					return;
				}

				this.result = `data:${file.type || "application/octet-stream"};base64,${Buffer.from(file.bytes).toString("base64")}`;
				this.onload?.();
			};

			if (file.delayMs) {setTimeout(finish, file.delayMs);}
			else {queueMicrotask(finish);}
		}
	}

	const window = { document, fetch, localStorage, FileReader, location: { pathname: at.pathname, search: at.search, hash: at.hash }, performance: { now: () => now }, setInterval: (run: () => Promise<void>) => { clock.push(run); }, innerHeight: 629, scrollY: 0, scrollBy: () => {} };
	Object.assign(window, { window });

	const settled = async (): Promise<void> => {
		for (let quiet = 0; quiet < 3; quiet = going === 0 ? quiet + 1 : 0) {await new Promise((resolve) => { setImmediate(resolve); });}
	};

	runInContext(script, createContext(window));
	await settled();

	const tick = (): void => { for (const run of clock) {void run();} };

	const seenNow = (hides: boolean): void => {
		document.hidden = hides;

		for (const [event, run] of document.listeners) {if (event === "visibilitychange") {run({});}}
	};

	return { document, body: document.body, asked, sent, tick, pass: (seconds) => { now += seconds * 1000; }, hide: () => { seenNow(true); }, show: () => { seenNow(false); }, settled, refresh: async () => { tick(); await settled(); } };
};
