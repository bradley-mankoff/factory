/**
 * The hub page (fac-ook.1, fac-ook.3): one read-only page on the loopback address that
 * counts what is in motion and lists each active project by priority, then name, with each Epic
 * Manager's in-progress Beads inside it. The seam is the page's own interface: HTTP on one
 * side, and the Factory's own state on the other — a scratch Mac whose projects file names
 * scratch git repos with real Beads (roots, Epics, an open Ask made by the real factory
 * command), a stand-in herdr naming Epic Manager panes standing in their Epic folders, a
 * stand-in Archon answering each registered project's Runs, every Run for a folder it has
 * not registered (the way real Archon answers there), the registered projects themselves,
 * and one Run's gets, and the files a node's model is read from (a Chains file, an Archon
 * config, a Workflow definition and a pi session). A caller reads /data.json the way the
 * page does every few seconds, and / the way a browser does.
 *
 * Speed (fac-as77.102): one build reads every scratch project's Beads, Asks and Runs
 * over slow `bd` and `factory` commands, so a test that only needs the page's HTML or
 * one data build takes it from a shared server or a shared build instead of starting
 * a server and rebuilding per test. The mutations — answering, priority, go and the
 * floor — still go over HTTP to a fresh server each, because each changes the scratch
 * Mac the next test reads. Two places reach inside bin/hub-serve, both with a slow
 * stand-in build because no caller at the HTTP seam can hold a build open: the
 * cache-race fixture below, and the in-process builds the shared data tests read
 * through (tests/fixtures/hub-build.py), which prints the same JSON /data.json
 * carries.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request } from "node:http";
import { connect, createServer } from "node:net";
import type { AddressInfo, Server } from "node:net";
import { networkInterfaces } from "node:os";
import { basename, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createContext, runInContext } from "node:vm";
import { spawnHubServe } from "./fixtures/hub-serve-spawn.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = join(import.meta.dirname, "..");
const hubServe = join(repoRoot, "bin", "hub-serve");
const hubServeSpawn = join(repoRoot, "tests", "fixtures", "hub-serve-spawn.ts");
const factoryCommand = join(repoRoot, "bin", "factory");
const pmPane = join(repoRoot, "bin", "pm-pane");

type Reply = { status: number; headers: Record<string, string | Array<string> | undefined>; body: string };

type HubNode = { id: string; state: string; duration: string | null; model: string | null };

type HubBead = {
	id: string;
	title: string;
	state: string;
	description: string;
	run: { id: string; status: string; nodes: Array<HubNode> };
};

type HubAsk = {
	bead: string;
	run: string | null;
	kind: string;
	question: string;
	video: string | null;
	video_gone?: boolean;
	asking_pane: string | null;
	/** The Epic's Spec a spec-review Ask carries (fac-ook.13): its description, word for word; empty on every other kind, absent only on older fixtures. */
	spec?: string;
	/** The Epic's closed Beads a landing Ask carries (fac-ook.13), title and id each; empty on every other kind, absent only on older fixtures. */
	closed_beads?: Array<{ id: string; title: string }>;
	/** The branch the landing Ask's Epic lands from (fac-ook.13), from its epic-branch label: the change's branch where the question names no pull request address; empty when its Epic names none and on every other kind, absent only on older fixtures. */
	change_branch?: string;
};

type HubData = {
	counts: { projects: number; ems: number; runs: number };
	/** This Mac's priority floor (fac-ook.14): the lowest priority number the Factory sets going, or null when the Profile names no floor. Older page fixtures without one read as no floor. */
	priority_floor?: number | null;
	projects: Array<{
		project: string;
		priority: number | null;
		em_count: number;
		run_count: number;
		asks: Array<HubAsk>;
		epic_managers: Array<{ epic: string | null; epic_title: string | null; label: string; run_count: number; asks: Array<HubAsk>; beads: Array<HubBead> }>;
	}>;
};

/** The JSON values a parsed response body can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed body object, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the test reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed value is JSON data, as a response body holds it. */
function isJsonValue(value: unknown): value is JsonValue {
	return (
		value === null ||
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean" ||
		(Array.isArray(value) && value.every(isJsonValue)) ||
		(isRecord(value) && Object.values(value).every(isJsonValue))
	);
}

/** A guard that checks a text value parsed as JSON before the test reads it. */
function isText(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks a number value parsed as JSON before the test reads it. */
function isNumber(value: unknown): value is number {
	return typeof value === "number";
}

/** A guard that checks a text-or-nothing value parsed as JSON before the test reads it. */
function isTextOrNothing(value: unknown): value is string | null {
	return typeof value === "string" || value === null;
}

/** A guard that checks a number-or-nothing value parsed as JSON before the test reads it. */
function isNumberOrNothing(value: unknown): value is number | null {
	return typeof value === "number" || value === null;
}

/** A guard that checks one Run node in the page's data before the test reads it. */
function isHubNode(value: unknown): value is HubNode {
	return isRecord(value) && isText(value.id) && isText(value.state) && isTextOrNothing(value.duration) && isTextOrNothing(value.model);
}

/** A guard that checks one Bead in the page's data before the test reads it. */
function isHubBead(value: unknown): value is HubBead {
	return (
		isRecord(value) &&
		isText(value.id) &&
		isText(value.title) &&
		isText(value.state) &&
		isText(value.description) &&
		isRecord(value.run) &&
		isText(value.run.id) &&
		isText(value.run.status) &&
		Array.isArray(value.run.nodes) &&
		value.run.nodes.every(isHubNode)
	);
}

/** A guard that checks one Ask in the page's data before the test reads it. */
function isHubAsk(value: unknown): value is HubAsk {
	if (!isRecord(value)) {
		return false;
	}

	const closed = value.closed_beads;
	const closedOk = closed === undefined || (Array.isArray(closed) && closed.every((each) => isRecord(each) && isText(each.id) && isText(each.title)));

	return (
		isText(value.bead) &&
		(value.run === undefined || isTextOrNothing(value.run)) &&
		isText(value.kind) &&
		isText(value.question) &&
		(value.video === undefined || isTextOrNothing(value.video)) &&
		(value.asking_pane === undefined || isTextOrNothing(value.asking_pane)) &&
		(value.video_gone === undefined || typeof value.video_gone === "boolean") &&
		(value.spec === undefined || isText(value.spec)) &&
		(value.change_branch === undefined || isText(value.change_branch)) &&
		closedOk
	);
}

/** A guard that checks one Epic Manager's entry in the page's data before the test reads it. */
function isEpicManagerEntry(value: unknown): value is HubData["projects"][number]["epic_managers"][number] {
	return (
		isRecord(value) &&
		isTextOrNothing(value.epic) &&
		isTextOrNothing(value.epic_title) &&
		isText(value.label) &&
		isNumber(value.run_count) &&
		Array.isArray(value.asks) &&
		value.asks.every(isHubAsk) &&
		Array.isArray(value.beads) &&
		value.beads.every(isHubBead)
	);
}

/** A guard that checks one project in the page's data before the test reads it. */
function isHubProject(value: unknown): value is HubData["projects"][number] {
	return (
		isRecord(value) &&
		isText(value.project) &&
		isNumberOrNothing(value.priority) &&
		isNumber(value.em_count) &&
		isNumber(value.run_count) &&
		Array.isArray(value.asks) &&
		value.asks.every(isHubAsk) &&
		Array.isArray(value.epic_managers) &&
		value.epic_managers.every(isEpicManagerEntry)
	);
}

/** A guard that checks a kernel address given as text rather than as a port-bearing record. */
function isTextAddress(value: AddressInfo | string | null): value is string {
	return typeof value === "string";
}

/** A guard that checks a response header given once, as text, rather than twice or never. */
function isSingleHeader(value: string | Array<string> | undefined): value is string {
	return typeof value === "string";
}

/** A guard that checks the page's whole data body before the test reads it. */
function isHubData(value: unknown): value is HubData {
	return (
		isRecord(value) &&
		isRecord(value.counts) &&
		isNumber(value.counts.projects) &&
		isNumber(value.counts.ems) &&
		isNumber(value.counts.runs) &&
		(value.priority_floor === undefined || isNumberOrNothing(value.priority_floor)) &&
		Array.isArray(value.projects) &&
		value.projects.every(isHubProject)
	);
}

/** The hub server's data body, parsed once at the boundary the server answers on. */
const hubDataOf = (body: string): HubData => {
	const parsed: unknown = JSON.parse(body);

	if (!isHubData(parsed)) {
		throw new Error("the hub server did not answer with the page's data");
	}

	return parsed;
};

/** The answer text in a body the page sent to the hub server, parsed at that boundary. */
const answerOf = (body: string): string => {
	const parsed: unknown = JSON.parse(body);

	if (!isRecord(parsed) || !isText(parsed.answer)) {
		throw new Error("the page sent a body with no answer text");
	}

	return parsed.answer;
};

/** A guard that checks the priorities the cache race fixture prints before the test reads them. */
function isPriorityReadings(value: unknown): value is { first: { priority: number }; after_change: { priority: number }; later: { priority: number } } {
	return (
		isRecord(value) &&
		isRecord(value.first) &&
		isNumber(value.first.priority) &&
		isRecord(value.after_change) &&
		isNumber(value.after_change.priority) &&
		isRecord(value.later) &&
		isNumber(value.later.priority)
	);
}

/** A guard that checks the later priority the cache race fixture prints before the test reads it. */
function isLaterPriority(value: unknown): value is { later: { priority: number } } {
	return isRecord(value) && isRecord(value.later) && isNumber(value.later.priority);
}

/** The markdown the running Bead below carries, as bd holds it. */
const runningDescription = "# Heading\n\nSome **bold** text.\n\n- one\n- two\n\n<script>alert(1)</script>";

/** The open Asks the scratch Mac carries, word for word as each was put in. */
const gammaQuestion = "Ship the plain list first?";
const alphaAskQuestion = "Should the alpha Epic start its second Bead today?";
const gateQuestion1 = "Does the gated demo look and feel right? Reply yes to approve, or no with what to change.";
const gateQuestion2 = "Does the second gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion3 = "Does the third gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion4 = "Does the fourth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion5 = "Does the fifth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion6 = "Does the sixth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion7 = "Does the seventh gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion8 = "Does the eighth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion9 = "Does the ninth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion10 = "Does the tenth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion11 = "Does the eleventh gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion12 = "Does the twelfth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion13 = "Does the thirteenth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion14 = "Does the fourteenth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion15 = "Does the fifteenth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion16 = "Does the sixteenth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion17 = "Does the seventeenth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion18 = "Does the eighteenth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion19 = "Does the nineteenth gated demo look right? Reply yes to approve, or no with what to change.";
const gateQuestion20 = "Does the twentieth gated demo look right? Reply yes to approve, or no with what to change.";
const gateVideo = (run: string): string => `https://hub-test.example/demos/${run}.mp4`;

/** The address a browser reads back for a source set on the page: a relative address such as the hub server's own demos/<file> resolves against the page's address, exactly as HTMLMediaElement.src and an anchor's href read back absolute in a real browser. */
const pageAddress = (address: string): string => new URL(address, "http://hub.test/").href;

/** A grilling round in the format the grilling skill writes (fac-ook.11): a bold round heading, each question opening with ❓ **Qn** - **title**, its context and question, and a ➡️ recommended answer, separated by ---, and For your information last. */
const grillingRound = [
	"**Round 2**",
	"",
	"❓ **Q1** - **Which feed ships first?**",
	"",
	"The archive feed is ready today with `fast`: true set in **bold**, but the live feed still needs its key.",
	"",
	"Which feed should ship first?",
	"",
	"➡️ **Ship** the `archive` feed first",
	"",
	"---",
	"",
	"❓ **Q2** - **What is the list called?**",
	"",
	"The page header has room for one short name.",
	"",
	"Should the list keep its plain name?",
	"",
	"➡️ Keep the plain list name",
	"",
	"---",
	"",
	"❓ **Q3** - **When do phones get it?**",
	"",
	"Phones are the first screen most questions are read on.",
	"",
	"Should phones see the page from the first day?",
	"",
	"➡️ Send it to phones from the first day",
	"",
	"---",
	"",
	"**For your information**: The archive key arrives on `Tuesday`.",
	"",
	"The **alpha** feed stays dark until then.",
	""
].join("\n");

const grillingAsk: HubAsk = { bead: "fac-99", run: null, kind: "grilling", question: grillingRound, video: null, asking_pane: "pm-alpha" };

const grillingData = (ask: HubAsk): HubData => ({
	counts: { projects: 1, ems: 0, runs: 0 },
	projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [ask], epic_managers: [] }],
});

/** The text a person reads in a part of the page: plain text as written, and rendered Markdown with its tags taken away, the way a browser shows it. */
const shownText = (root: PageElement): string =>
	walkPage(root).map((each) => {
		if (each.innerHTML) {
			return each.innerHTML
				.replaceAll(/<\/?(?:p|h[1-6]|li|ul|ol|pre|div)[^>]*>/g, " ")
				.replaceAll(/<[^>]*>/g, "")
				.replaceAll('&lt;', "<")
				.replaceAll('&gt;', ">")
				.replaceAll('&quot;', '"')
				.replaceAll('&amp;', "&")
				.replaceAll(/\s+/g, " ");
		}

		if (Array.from(each.children).length === 0) {return each.textContent;}

		return "";
	}).join(" ");

/** The rendered markup a part of the page carries, as the stand-in browser holds it. */
const shownHtml = (root: PageElement): string => walkPage(root).map((each) => each.innerHTML).join("\n");

/** The Ask block in this page for the question-or-round text it carries. */
const askBlockOf = (page: Awaited<ReturnType<typeof runPage>>, text: string): PageElement => {
	const projectSection = page.sectionUnder(page.projects, "alpha \u00b7");
	const found = Array.from(projectSection.children).find((child) => child.tagName === "div" && shownText(child).includes(text));
	assert.ok(found, "the Ask block sits directly in its project section");

	return found;
};

/** Every element under a root whose class is exactly the name given. */
const withClass = (root: PageElement, name: string): Array<PageElement> =>
	walkPage(root).filter((each) => each.className === name);

/** The button with the label in a part of the page, as the stand-in browser holds it. */
const buttonIn = (root: PageElement, label: string): PageElement => {
	const found = walkPage(root).find((each) => each.tagName === "button" && each.textContent === label);
	assert.ok(found, `the part carries a ${label} button`);

	return found;
};

/** The answer box in a part of the page, as the stand-in browser holds it. */
const boxIn = (root: PageElement, message = "the part carries a box for its own answer"): PageElement => {
	const found = walkPage(root).find((each) => each.tagName === "textarea");
	assert.ok(found, message);

	return found;
};

/** The page over one grilling Ask (the round by default), and the Ask block it shows. */
const grillingPage = async (ask: HubAsk = grillingAsk) => {
	const page = await runPage(await sharedPage(), () => grillingData(ask));

	return { page, block: askBlockOf(page, "Which feed ships first?") };
};

/** The person's Tailscale login the scratch Mac's Profile records, the way install records the real one. */
const personLogin = "person@example.com";

/** This Mac's own Tailscale name, recorded beside the login the way install records both. */
const personTailscaleName = "macbook.tailnet-name.ts.net";

/**
 * A browser's HTMLCollection, as the page's script meets it: indexed by number,
 * with a length and an iterator, but no Array methods — no indexOf, find or map.
 * A stand-in offering those would let page code that a real browser refuses pass
 * here, which is exactly how a children.indexOf call once shipped unseen.
 */
type PageChildren = Iterable<PageElement> & { length: number; item: (index: number) => PageElement | null } & Record<number, PageElement>;

/**
 * One element of the stand-in browser document the page test below runs the page's own
 * script against: only the surface that script uses — children, text, taking a section
 * out, and a collapsible section's open flag, which opening a section by hand sets the
 * way a browser does.
 */
type PageElement = {
	children: PageChildren;
	tagName: string;
	className: string;
	open: boolean;
	/** A video element's source and player switches, as the page sets them. src reads back resolved against the page's address, as a browser resolves it, and srcLoads counts how many times setting it started a load. */
	src: string;
	srcLoads: number;
	controls: boolean;
	playsInline: boolean;
	autoplay: boolean;
	preload: string;
	hidden: boolean;
	onerror: (() => void) | null;
	attrs: Record<string, string>;
	setAttribute: (name: string, value: string) => void;
	/** The stand-in browser's focus marker: set by a test as a browser would focus this element, and dropped by remove() from the page, the way a browser moves focus away from a node taken out (or moved within) the document. */
	focused: boolean;
	value: string;
	/** A textarea's visible lines, as the page sets them; a browser's default for one it never sets is 2. */
	rows: number;
	href: string;
	disabled: boolean;
	onclick: (() => Promise<void>) | null;
	onchange: (() => Promise<void>) | null;
	parent: PageElement | null;
	textContent: string;
	innerHTML: string;
	appendChild: (child: PageElement) => PageElement;
	insertBefore: (child: PageElement, reference: PageElement | null) => PageElement;
	remove: () => void;
};

/** Each stand-in element's backing list, so remove() can take it out of its parent's list. */
const backingKids = new WeakMap<PageElement, Array<PageElement>>();

const pageElement = (tagName = "div"): PageElement => {
	let ownText = "";
	let rawSrc = "";
	let rawHref = "";
	let loads = 0;
	const kids: Array<PageElement> = [];

	/** Focus dropped in this subtree, as a browser drops it when the subtree is taken out of the document — appendChild moving an element within the page takes it out first, so moving a section carrying the focused box loses focus exactly here. */
	const clearFocusIn = (target: PageElement): void => {
		target.focused = false;

		for (const child of backingKids.get(target) ?? []) {clearFocusIn(child);}
	};

	// The live collection over kids, read by number and length only. The target spells out
	// length, item and iteration; the proxy handler serves numeric indexes and membership
	// over kids, the one part of PageChildren a plain object cannot spell out live.
	const childrenTarget = {
		get length(): number {
			return kids.length;
		},
		item: (index: number): PageElement | null => kids[index] ?? null,
		[Symbol.iterator]: (): IterableIterator<PageElement> => kids[Symbol.iterator](),
	};

	// SAFETY: the proxy handler below serves numeric indexes and membership over kids, which is every member of PageChildren the target does not spell out.
	const children = new Proxy(childrenTarget, {
		get(_target, prop) {
			if (prop === "length") {return kids.length;}

			if (prop === "item") {return (index: number) => kids[index] ?? null;}

			if (prop === Symbol.iterator) {return () => kids[Symbol.iterator]();}

			if (/^\d+$/.test(String(prop))) {return kids[Number(prop)];}

			return undefined;
		},
		has(_target, prop) {
			if (prop === "length") {return true;}

			return /^\d+$/.test(String(prop)) && Number(prop) < kids.length;
		},
	}) as PageChildren;

	const element: PageElement = {
		children,
		tagName,
		className: "",
		open: false,
		get src() {
			return resolvedAddress(rawSrc);
		},
		set src(value: string) {
			rawSrc = value;
			loads++;
			element.attrs["src"] = value;
		},
		get srcLoads() {
			return loads;
		},
		controls: false,
		playsInline: false,
		autoplay: false,
		preload: "",
		hidden: false,
		onerror: null,
		attrs: {},
		setAttribute(name: string, value: string) {
			element.attrs[name] = value;

			if (name === "src") {
				rawSrc = value;
				loads++;
			}

			if (name === "href") {rawHref = value;}
		},
		focused: false,
		value: "",
		rows: 2,
		get href() {
			return resolvedAddress(rawHref);
		},
		set href(value: string) {
			rawHref = value;
			element.attrs["href"] = value;
		},
		disabled: false,
		onclick: null,
		onchange: null,
		parent: null,
		innerHTML: "",
		get textContent() {
			return ownText + kids.map((child) => child.textContent).join("");
		},
		set textContent(text: string) {
			ownText = text;

			for (const child of kids) {
				clearFocusIn(child);
				child.parent = null;
			}

			kids.length = 0;
		},
		appendChild(child) {
			child.remove();
			child.parent = element;
			kids.push(child);

			return child;
		},
		insertBefore(child, reference) {
			child.remove();
			child.parent = element;
			const at = reference === null ? -1 : kids.indexOf(reference);

			if (at >= 0) {kids.splice(at, 0, child);}
			else {kids.push(child);}

			return child;
		},
		remove() {
			clearFocusIn(element);

			if (element.parent === null) {return;}

			const siblings = backingKids.get(element.parent);
			const at = siblings?.indexOf(element) ?? -1;

			if (at >= 0) {siblings?.splice(at, 1);}

			element.parent = null;
		},
	};

	backingKids.set(element, kids);

	return element;
};

type Mac = {
	home: string;
	standin: string;
	panes: string;
	env: NodeJS.ProcessEnv;
	repos: { alpha: string; gamma: string };
	alphaRoot: string;
	deltaRoot: string;
	epsilonRoot: string;
	gammaBead: string;
	/** The Bead the named gated Run's message names, as the scratch Mac built it. */
	gateBead: (run: string) => string;
	/** Every gated Run the scratch Mac built, with its question, so a test reads the one list construction used. */
	gates: Array<{ run: string; question: string }>;
	alphaEpic: string;
	archonCalls: string;
	attention: string;
};

/**
 * Run a command in a folder with the environment given, without blocking the
 * event loop, handing back its output and failing the test with the command's
 * own words when it refuses. Concurrent tests wait on slow `bd` and `factory`
 * subprocesses most of their lives; a synchronous spawn would hold every other
 * concurrent test still while one waits, which is exactly the queue this file's
 * suites exist to remove.
 */
const runAsyncEnv = (cwd: string, command: string, args: Array<string>, env: NodeJS.ProcessEnv): Promise<string> =>
	new Promise((resolve, reject) => {
		const child = spawn(command, args, { cwd, env });
		const out: Array<Buffer> = [];
		const err: Array<Buffer> = [];

		child.stdout.on("data", (chunk: Buffer) => { out.push(chunk); });
		child.stderr.on("data", (chunk: Buffer) => { err.push(chunk); });
		child.on("error", reject);
		child.on("close", (code) => {
			const stdout = Buffer.concat(out).toString("utf8");
			const stderr = Buffer.concat(err).toString("utf8");

			if (code === 0) {resolve(stdout.trim());}
			else {reject(new Error(`${command} ${args.join(" ")}: ${stderr || stdout}`));}
		});
	});

/** Run a command in a folder with this process's environment, without blocking the loop. */
const runAsync = (cwd: string, command: string, args: Array<string>): Promise<string> => runAsyncEnv(cwd, command, args, process.env);

/** Run a command in a folder, failing the test with the command's own words when it refuses. */
const runOrFail = (cwd: string, command: string, args: Array<string>): string => {
	const result = spawnSync(command, args, { cwd, encoding: "utf8" });
	assert.equal(result.status, 0, `${command} ${args.join(" ")}: ${result.stderr || result.stdout}`);

	return result.stdout.trim();
};

/** A Bead in a scratch repo, handing back its id. */
const bead = (repo: string, args: Array<string>): string =>
	runOrFail(repo, "bd", ["create", "--silent", ...args]);

/** Adds lines to the scratch Mac's Profile, handing back the restore that writes it back as installed. */
const addToProfile = (machine: Mac, lines: Array<string>): (() => void) => {
	const profilePath = join(machine.home, ".config", "factory", "profile");
	const asInstalled = readFileSync(profilePath, "utf8");
	writeFileSync(profilePath, `${asInstalled}${lines.join("\n")}\n`);

	return () => writeFileSync(profilePath, asInstalled);
};

/** Adds a repo to the scratch Mac's projects file, handing back the restore that writes it back as built. */
const addToProjects = (machine: Mac, repo: string): (() => void) => {
	const projectsPath = join(machine.home, ".config", "factory", "projects");
	const asBuilt = readFileSync(projectsPath, "utf8");
	writeFileSync(projectsPath, `${asBuilt}${repo}\n`);

	return () => writeFileSync(projectsPath, asBuilt);
};

/** The scratch Mac's projects by name, as its projects file lists them. */
const reposByName = (machine: Mac): Map<string, string> =>
	new Map(readFileSync(join(machine.home, ".config", "factory", "projects"), "utf8").split("\n").filter(Boolean).map((repo) => [basename(repo), repo]));

/** One pane row in the stand-in herdr's answer, as the pane stand-in writes it. */
type PaneRow = { label: string; agent?: string; pane_id: string; cwd: string };

/** A guard that checks one pane row before the test reads it. */
function isPaneRow(value: unknown): value is PaneRow {
	return isRecord(value) && isText(value.label) && (value.agent === undefined || isText(value.agent)) && isText(value.pane_id) && isText(value.cwd);
}

/** A guard that checks the pane stand-in's whole answer before the test reads its panes. */
function isPanesResult(value: unknown): value is { result: { panes: Array<PaneRow> } } {
	return isRecord(value) && isRecord(value.result) && Array.isArray(value.result.panes) && value.result.panes.every(isPaneRow);
}

/** Stands the named projects' Project Managers running in the pane stand-in, handing back the restore that writes the panes back as built. */
const addProjectManagerPanes = (machine: Mac, names: Array<string>): (() => void) => {
	const panesAsBuilt = readFileSync(machine.panes, "utf8");
	const repos = reposByName(machine);
	const parsedPanes: unknown = JSON.parse(panesAsBuilt);

	if (!isPanesResult(parsedPanes)) {
		throw new Error("the pane stand-in did not answer with its panes");
	}

	const panes = parsedPanes;

	for (const name of names) {
		if (!panes.result.panes.some((pane) => pane.label === `pm-${name}`)) {
			panes.result.panes.push({ label: `pm-${name}`, agent: "pi", pane_id: `w1:pm-${name}`, cwd: repos.get(name) ?? "" });
		}
	}

	writeFileSync(machine.panes, `${JSON.stringify(panes)}\n`);

	return () => writeFileSync(machine.panes, panesAsBuilt);
};

/**
 * One prepared scratch repo, built once and copied for every repo this file makes.
 * `bd init` is the slow step (seconds, mostly starting its embedded Dolt store), and
 * it is the same for every empty repo, so one template serves all of them: a copy
 * carries its own database, and a Bead made in the copy never appears in the
 * template or a sibling copy. The copy's git config names the Factory Test author
 * the real `bd init` path leaves behind either way.
 */
let repoTemplate: string | undefined;

const madeFromTemplate = (repo: string): void => {
	if (!repoTemplate) {
		const template = join(scratchDir("factory-hub-template-"), "template");
		mkdirSync(template, { recursive: true });
		execFileSync("git", ["init", "-q", "-b", "main", template]);
		execFileSync("git", ["-C", template, "config", "user.name", "Factory Test"]);
		execFileSync("git", ["-C", template, "config", "user.email", "factory-test@example.com"]);
		execFileSync("bd", ["init", "--role", "maintainer", "--quiet"], { cwd: template });
		repoTemplate = template;
	}

	cpSync(repoTemplate, repo, { recursive: true });
};

/** One scratch repo under a parent folder: a git repo with a real Beads database and no Beads in it yet. */
const scratchRepo = (parent: string, name: string): string => {
	const repo = join(parent, name);
	mkdirSync(repo, { recursive: true });
	madeFromTemplate(repo);

	return repo;
};

/** One scratch project under a parent folder: a git repo with real Beads and a root Bead at the priority given. */
const scratchProject = (parent: string, name: string, priority: number, due?: string) => {
	const repo = scratchRepo(parent, name);
	const args = ["--type=epic", `--title=${name}`, "--labels=project-root", `-p=${priority}`];

	if (due) {args.push(`--due=${due}`);}

	const rootId = bead(repo, args);
	assert.match(rootId, /^[a-zA-Z][a-zA-Z0-9-]*-[a-z0-9]+$/, "bd hands back the root Bead's id");

	return { repo, rootId };
};

/** A stand-in element address resolved against the page's address, as a browser resolves it. */
const resolvedAddress = (raw: string): string => (raw ? new URL(raw, "http://hub.test/").href : "");

/** The day, `days` days before now, as an ISO date. */
const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();

/** The hour, `hours` hours before now, as an ISO date. */
const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();

/** One Run's user message naming its pane and its Bead, as Archon records it. */
const message = (pane: string, beadId: string): string => `${pane} \u00b7 ${beadId}`;

/** One gate item in a stand-in attention file, as a gated Run's pause writes it. */
const gateItem = (run: string, question: string) => ({
	kind: "attention",
	form: "approval",
	message: question,
	pausedAt: new Date().toISOString(),
	run: { id: run, workflow: "factory-build-gated" },
});

/** A node duration in the bar's one format, in seconds. */
const durationSeconds = (text: string): number => {
	const hours = /^(\d+)h(\d+)?m?$/.exec(text);

	if (hours) {return Number(hours[1]) * 3600 + Number(hours[2] ?? 0) * 60;}

	return Number(text.replace(/[sm]$/, "")) * (text.endsWith("m") ? 60 : 1);
};

/** Five turns of the event loop, so promise-lived work settles the way a timer firing settles it. */
const tick = async (): Promise<void> => {
	for (let step = 0; step < 5; step++) {
		await new Promise((resolve) => { setTimeout(resolve, 0); });
	}
};

/** The page's data with the given count of alpha's Runs running, as the stand-in hub answers it. */
const dataOf = (alphaRuns: number): HubData => ({
	counts: { projects: 2, ems: 1, runs: alphaRuns + 1 },
	projects: [
		{ project: "beta", priority: 0, em_count: 0, run_count: 0, asks: [], epic_managers: [] },
		{ project: "alpha", priority: 2, em_count: 1, run_count: alphaRuns, asks: [], epic_managers: [] },
	],
});

/** The plain Ask block showing `question` sitting directly in `section`, failing the test when none does. */
const directAsk = (section: PageElement, question: string): PageElement => {
	const found = Array.from(section.children).find((child) => child.tagName === "div" && child.textContent.includes(question));
	assert.ok(found, `an Ask block showing ${question} sits directly in its section`);

	return found;
};

/** The header texts of the collapsible sections under a parent, as the page shows them. */
const headersOf = (parent: PageElement): Array<string> => Array.from(parent.children)
	.filter((child) => child.tagName === "details")
	.map((child) => (child.children[0]?.textContent ?? "").split(" \u00b7")[0] ?? "");

/** One project entry in the page's data, with nothing in motion under it. */
const hubProject = (name: string, priority: number): HubData["projects"][number] => ({
	project: name, priority, em_count: 0, run_count: 0, asks: [], epic_managers: [],
});

let mac: Mac | undefined;

/** The scratch Mac's build, in flight: one build for the file, however many tests arrive together. */
let macPromise: Promise<Mac> | undefined;

/** One scratch Mac, built once for the file: the projects in roadmap-relevant states. */
const buildScratchMac = async (): Promise<Mac> => {

	const root = scratchDir("factory-hub-");
	const home = join(root, "home");
	const standin = join(root, "bin");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(standin, { recursive: true });

	// The nine projects are independent empty repos: each is a copy of the one
	// prepared template and then one root Bead made in it, one project after
	// another. The template is where the time went: nine bd inits became nine copies.
	const projectSpecs: Array<{ name: string; priority: number; due?: string }> = [
		{ name: "alpha", priority: 2 },
		{ name: "beta", priority: 0, due: "2099-01-01" },
		{ name: "gamma", priority: 1, due: "2099-06-01" },
		{ name: "delta", priority: 0 },
		{ name: "epsilon", priority: 0, due: "2099-03-01" },
		{ name: "zeta", priority: 2 },
		{ name: "socratic-dialogue-facilitator", priority: 1 },
		{ name: "pi-plain-voice", priority: 1 },
		{ name: "pi-prompt-autocorrect", priority: 1 },
	];

	const projectResults = projectSpecs.map((spec) => scratchProject(root, spec.name, spec.priority, spec.due));

	// alpha (P2) is the project in motion: an EM pane is up and two of its six Runs below
	// are running or paused; the rest count for nothing in motion.
	const alpha = projectResults[0];
	// beta (P0) has an open Epic, partly done (below); gamma (P1, due) only an open Ask.
	// Both still get a section, ahead of alpha by priority.
	const beta = projectResults[1];
	const gamma = projectResults[2];
	// delta (P0) has nothing open, up or running, so it gets no section at all.
	const delta = projectResults[3];
	// epsilon (P0, due after beta) has only a Run in motion: no EM up, no open Epic, no
	// open Ask. It still gets a section, behind beta on the name tiebreak between
	// two P0 projects and ahead of every P1 project.
	const epsilon = projectResults[4];
	// zeta (P2, no due date) carries only a claimed Bead whose Run ended without
	// landing (its Run fixture is below): a loose end with the weakest roadmap
	// place of the projects the global-go test ranks, so the test can show a
	// loose end never getting a below-floor project set going. It has no
	// open Epic, Epic Manager, Run in motion or open Ask, so it gets no section.
	const zeta = projectResults[5];
	// socratic-dialogue-facilitator (P1, no due date) is in motion only because its Epic
	// Manager is up. Its 29-character name is over the line bin/pm-pane draws: the EM
	// pane name stops at 32 characters by shortening the project part and keeping the
	// Epic id whole, so the pane is named by running bin/pm-pane itself rather than by
	// joining the full project name to the Epic id.
	const socratic = projectResults[6];
	const socraticEm = execFileSync(pmPane, [socratic.repo, "fac-as77"], { encoding: "utf8" }).trim();
	assert.equal(socraticEm, "em-socratic-dialogue-fa-fac-as77", "bin/pm-pane shortens a long project part and keeps the Epic id");
	// pi-plain-voice and pi-prompt-autocorrect share the truncated label prefix
	// em-pi- : both EM panes are up, each named by running bin/pm-pane on a long
	// Epic id, and neither label alone says which project its pane leads. Their
	// working folders do: every Epic Manager starts under
	// ~/.local/share/factory/epics/<project>/<epic id>.
	const plainVoice = projectResults[7];
	const plainVoiceEm = execFileSync(pmPane, [plainVoice.repo, "pi-plain-voice-9na"], { encoding: "utf8" }).trim();
	assert.equal(plainVoiceEm, "em-pi-plain-v-pi-plain-voice-9na", "bin/pm-pane truncates this long Epic Manager label to 32 characters");
	const autocorrect = projectResults[8];
	const autocorrectEm = execFileSync(pmPane, [autocorrect.repo, "pi-prompt-autocorrect-9na"], { encoding: "utf8" }).trim();
	assert.equal(autocorrectEm, "em-pi--pi-prompt-autocorrect-9na", "and this one, sharing the em-pi- prefix");
	const emCwd = (name: string, epic: string): string => join(home, ".local", "share", "factory", "epics", name, epic);

	// Alpha's in-progress Beads under its Epic Manager (em-alpha-fac-99, already in
	// the panes below): one Running, one Paused, one whose Run failed two days ago
	// and never landed, and three that must not appear — one tried ten days ago, one
	// whose Run landed (its land node completed) beside the Bead left open, and one
	// failed two days ago whose Bead is closed.
	// Alpha's six task Beads are made in turn; the claim and close that follow
	// run together.
	const alphaTaskArgs: Array<Array<string>> = [
		["--type=task", "--title=Running bead", `--description=${runningDescription}`],
		["--type=task", "--title=Paused bead", "--description=Paused work."],
		["--type=task", "--title=Stalled bead", "--description=Stalled work."],
		["--type=task", "--title=Old bead", "--description=Old work."],
		["--type=task", "--title=Landed bead", "--description=Landed work."],
		["--type=task", "--title=Closed bead", "--description=Closed work."],
	];

	const [runningBead, pausedBead, stalledBead, oldBead, landedBead, closedBead] = alphaTaskArgs.map((args) => bead(alpha.repo, args));
	await Promise.all([
		runAsync(alpha.repo, "bd", ["update", runningBead, "--claim"]),
		runAsync(alpha.repo, "bd", ["update", pausedBead, "--claim"]),
		runAsync(alpha.repo, "bd", ["close", closedBead]),
	]);
	// Alpha's Epic Manager pane stands in this Epic's folder, so the page heads
	// its section with this Bead's title, read from alpha's Beads by the folder's
	// Epic id — never with the id itself.
	const alphaEpic = bead(alpha.repo, ["--type=epic", "--title=Alpha Epic Title", `--parent=${alpha.rootId}`]);

	const betaEpic = bead(beta.repo, ["--type=epic", "--title=Beta Epic", `--parent=${beta.rootId}`]);
	// Beta's Epic is partly done: one of its Beads is closed and one is still open.
	const betaDoneBead = bead(beta.repo, ["--type=task", "--title=Beta done bead", `--parent=${betaEpic}`]);
	runOrFail(beta.repo, "bd", ["close", betaDoneBead]);
	bead(beta.repo, ["--type=task", "--title=Beta open bead", `--parent=${betaEpic}`]);
	const closedEpic = bead(delta.repo, ["--type=epic", "--title=Delta Epic", `--parent=${delta.rootId}`]);
	runOrFail(delta.repo, "bd", ["close", closedEpic]);

	// Gamma's gated Runs and their questions, the one list the gate videos,
	// the attention queue and each Run's stand-in answers below are built from, so
	// a gate added here needs no second list written beside it.
	const gates = [
		{ run: "run-gate-1", question: gateQuestion1 },
		{ run: "run-gate-2", question: gateQuestion2 },
		{ run: "run-gate-3", question: gateQuestion3 },
		{ run: "run-gate-4", question: gateQuestion4 },
		{ run: "run-gate-5", question: gateQuestion5 },
		{ run: "run-gate-6", question: gateQuestion6, bead: "gate6" },
		{ run: "run-gate-7", question: gateQuestion7, bead: "gate7" },
		{ run: "run-gate-8", question: gateQuestion8, bead: "gate8" },
		{ run: "run-gate-9", question: gateQuestion9, bead: "gate9" },
		{ run: "run-gate-10", question: gateQuestion10, bead: "gate10" },
		{ run: "run-gate-11", question: gateQuestion11, bead: "gate11" },
		{ run: "run-gate-12", question: gateQuestion12, bead: "gate12" },
		{ run: "run-gate-13", question: gateQuestion13, bead: "gate13" },
		{ run: "run-gate-14", question: gateQuestion14, bead: "gate14" },
		{ run: "run-gate-15", question: gateQuestion15, bead: "gate15" },
		{ run: "run-gate-16", question: gateQuestion16, bead: "gate16" },
		{ run: "run-gate-17", question: gateQuestion17, bead: "gate17" },
		{ run: "run-gate-18", question: gateQuestion18, bead: "gate18" },
		{ run: "run-gate-19", question: gateQuestion19, bead: "gate19" },
		{ run: "run-gate-20", question: gateQuestion20, bead: "gate20" },
	];

	const gammaBead = bead(gamma.repo, ["--type=task", "--title=Ship the list"]);
	// One Bead of its own for every gate past run-gate-5, so a gate-answer test
	// records on a Bead no other gate test touches (fac-as77.102).
	const gateBeads = new Map<string, string>();

	for (const gate of gates) {
		if (gate.bead) {gateBeads.set(gate.run, bead(gamma.repo, ["--type=task", `--title=${gate.bead}`]));}
	}

	// Zeta's claimed Bead: its Run below ends without landing, leaving it claimed.
	const zetaBead = bead(zeta.repo, ["--type=task", "--title=Zeta stalled bead", "--description=Stalled zeta work."]);
	runOrFail(zeta.repo, "bd", ["update", zetaBead, "--claim"]);
	const allRepos = [alpha.repo, beta.repo, gamma.repo, delta.repo, epsilon.repo, socratic.repo, plainVoice.repo, autocorrect.repo, zeta.repo];
	writeFileSync(join(home, ".config", "factory", "projects"), allRepos.map((repo) => `${repo}\n`).join(""));

	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: [standin, process.env.PATH ?? ""].join(":") };
	// The stand-in herdr is written before the first factory call, so no call reaches past it to a herdr
	// further along PATH, the person's real server. It lists no panes until HUB_PANES names a file.
	writeFileSync(join(standin, "herdr"), `#!/bin/sh\ncase "$1 $2" in\n\t"pane list") [ -n "$HUB_PANES" ] && cat "$HUB_PANES"; exit 0 ;;\nesac\n`, { mode: 0o755 });

	for (const key of Object.keys(env)) {
		if (key.startsWith("HERDR_")) {delete env[key];}
	}

	delete env.FACTORY_PM_AGENT;
	// Gamma's Project Manager pane, named the way a real project's .archon/.env names it, so
	// an Ask with no recorded asker falls back to it and its answer's Notice lands there.
	mkdirSync(join(gamma.repo, ".archon"), { recursive: true });
	writeFileSync(join(gamma.repo, ".archon", ".env"), "FACTORY_PM_AGENT=pm-gamma\n");
	// The login Tailscale passes for the person, recorded at install in the Profile the
	// way install writes it (fac-ook.4), and the address gate demo videos are reached at.
	writeFileSync(
		join(home, ".config", "factory", "profile"),
		`DEMOS_URL=https://hub-test.example/demos\nHUB_TAILSCALE_LOGIN=${personLogin}\nHUB_TAILSCALE_NAME=${personTailscaleName}\n`,
	);

	// One gate video on the demo folder per gated Run in that list.
	const demosDir = join(home, ".local", "share", "factory", "demos");
	mkdirSync(demosDir, { recursive: true });

	for (const { run } of gates) {
		writeFileSync(join(demosDir, `${run}.mp4`), "video\n");
	}

	// Alpha's Epic Manager asks its own question, recorded as asked by its pane, so the
	// Ask belongs at the Epic Manager level rather than the project's.
	await runAsyncEnv(alpha.repo, factoryCommand, ["ask", alphaEpic, "decision", alphaAskQuestion], { ...env, FACTORY_PM_AGENT: "em-alpha-fac-99" });

	await runAsyncEnv(gamma.repo, factoryCommand, ["ask", gammaBead, "decision", gammaQuestion], env);

	// The stand-in herdr: alpha's, socratic-dialogue-facilitator's and both pi-*
	// projects' EMs are up with an agent in them, beta's EM pane is stopped (no
	// agent, so it counts for nothing), alpha's and beta's PM panes are no EMs at all,
	// and beta's PM is up with an agent in it, so a "go" for beta finds it running. Each
	// EM pane stands in its Epic Manager folder, epics/<project>/<epic id> under
	// the scratch home, the way bin/factory starts it.
	const panes = join(root, "panes.json");
	writeFileSync(panes, `${JSON.stringify({ result: { panes: [
		{ label: "em-alpha-fac-99", agent: "pi", pane_id: "w1:p9", cwd: emCwd("alpha", alphaEpic) },
		{ label: socraticEm, agent: "pi", pane_id: "w1:p7", cwd: emCwd("socratic-dialogue-facilitator", "fac-as77") },
		{ label: plainVoiceEm, agent: "pi", pane_id: "w1:p6", cwd: emCwd("pi-plain-voice", "pi-plain-voice-9na") },
		{ label: autocorrectEm, agent: "pi", pane_id: "w1:p5", cwd: emCwd("pi-prompt-autocorrect", "pi-prompt-autocorrect-9na") },
		{ label: "em-beta-fac-88", pane_id: "w1:p8", cwd: emCwd("beta", "fac-88") },
		{ label: "pm-alpha", agent: "pi", pane_id: "w1:p1", cwd: alpha.repo },
		{ label: "pm-beta", agent: "pi", pane_id: "w1:p2", cwd: beta.repo },
		{ label: "pm-gamma", agent: "pi", pane_id: "w1:p3", cwd: gamma.repo },
	] } })}\n`);

	// Delta's Ask has been answered and its Project Manager has not acted on
	// the answer yet: the answered label is still on its Bead, so delta is a
	// loose end with no open Ask, Epic Manager, Run in motion or open Epic.
	const deltaBead = bead(delta.repo, ["--type=task", "--title=Delta answered Ask bead"]);

	await runAsyncEnv(delta.repo, factoryCommand, ["ask", deltaBead, "decision", "Should delta start its next Epic?"], { ...env, FACTORY_PM_AGENT: "pm-delta" });

	await runAsyncEnv(delta.repo, factoryCommand, ["answer", deltaBead, "yes, start it"], env);

	const runsDir = join(root, "runs");
	mkdirSync(runsDir);

	// Each Run records the codebase it belongs to and the Archon workspace folder for
	// that codebase, the way real Archon answers: codebase_id and codebase_name name
	// the registration, output_root is that workspace folder, and working_path is the
	// Run's worktree inside it. Alpha and epsilon are the two projects this stand-in
	// Archon has registered; every other project's folder answers with all of these
	// Runs, as real Archon lists every project's Runs for a folder it has not
	// registered (fac-ook.9), so the page must tell a Run's project from the Run itself.
	const codebaseFor = (project: string) => ({
		codebase_id: `codebase-${project}`,
		codebase_name: `bradley-mankoff/${project}`,
		output_root: join(home, ".local", "share", "factory", "archon", "workspaces", "bradley-mankoff", project),
	});

	const runFor = (project: string, run: Record<string, string>) => {
		const codebase = codebaseFor(project);

		return { ...codebase, working_path: join(codebase.output_root ?? "", "worktrees", "archon", `task-${run.id}`), ...run };
	};

	const alphaRuns = [
		runFor("alpha", { id: "run-1", status: "running", user_message: message("em-alpha-fac-99", runningBead), started_at: hoursAgo(1) }),
		runFor("alpha", { id: "run-2", status: "paused", user_message: message("em-alpha-fac-99", pausedBead), started_at: hoursAgo(2) }),
		runFor("alpha", { id: "run-3", status: "completed", user_message: message("em-alpha-fac-99", landedBead), started_at: daysAgo(2), completed_at: daysAgo(1) }),
		runFor("alpha", { id: "run-stalled", status: "failed", user_message: message("em-alpha-fac-99", stalledBead), started_at: daysAgo(3), completed_at: daysAgo(2) }),
		runFor("alpha", { id: "run-old", status: "failed", user_message: message("em-alpha-fac-99", oldBead), started_at: daysAgo(11), completed_at: daysAgo(10) }),
		runFor("alpha", { id: "run-closed", status: "failed", user_message: message("em-alpha-fac-99", closedBead), started_at: daysAgo(3), completed_at: daysAgo(2) }),
	];

	const epsilonRuns = [runFor("epsilon", { id: "run-4", status: "running" })];
	const zetaRuns = [runFor("zeta", { id: "run-zeta-stalled", status: "failed", user_message: message("pm-zeta", zetaBead), started_at: daysAgo(3), completed_at: daysAgo(2) })];
	const runsByProject = { alpha: alphaRuns, epsilon: epsilonRuns, zeta: zetaRuns };
	const allRuns = [...alphaRuns, ...epsilonRuns, ...zetaRuns];

	for (const repo of allRepos) {
		const name = basename(repo);
		writeFileSync(join(runsDir, `${name}.json`), `${JSON.stringify({ runs: runsByProject[name] ?? allRuns })}\n`);
	}

	// The projects this stand-in Archon knows, as `archon project list --json` answers:
	// each registration's folder is the project's repo, and beta, gamma, delta and the
	// other scratch projects are absent because Archon has never registered them.
	const archonProjects = join(root, "archon-projects.json");
	writeFileSync(archonProjects, `${JSON.stringify({ projects: [alpha, epsilon].map(({ repo }) => {
		const project = basename(repo);

		return { id: `codebase-${project}`, name: `bradley-mankoff/${project}`, key: `bradley-mankoff/${project}`, default_cwd: repo };
	}) })}\n`);

	// The stand-in Archon, at the edge: each project's Runs from its own fixture, keyed
	// by the folder it was asked in — all Runs for a folder it has not registered, as
	// real Archon answers there; the registered projects (`project list`); one Run's
	// nodes (`workflow get`) from its fixture, keyed by Run id; and an empty attention
	// queue (no Human gates in this Mac).
	// The get fixtures: run-1's nodes as
	// archon-bar reads them (a shell bead node, a work node answered on the work
	// Chain's second seat, a running checks node, and a spec node not reached yet),
	// and run-3's, whose land node completed, so that Run landed.
	const getDir = join(root, "gets");
	mkdirSync(getDir);

	const getFor = (id: string, reply: Record<string, JsonValue>): void => {
		writeFileSync(join(getDir, `${id}.json`), `${JSON.stringify(reply)}\n`);
	};

	const startedRecently = new Date(Date.now() - 30_000).toISOString();
	getFor("run-1", {
		workflow_name: "factory-build-gated",
		working_path: alpha.repo,
		metadata: { terminal_graph: { node_ids: ["bead", "work", "checks", "spec"] } },
		nodes: [
			{ nodeId: "bead", state: "completed", durationMs: 5000 },
			{ nodeId: "work", state: "completed", durationMs: 65_000, execution: { binding: { model: { requested: "chain/work" }, sessionPreview: "sessA" } } },
			{ nodeId: "checks", state: "running", startedAt: startedRecently, execution: { binding: { model: { requested: "chain/work" } } } },
		],
	});
	getFor("run-2", {
		workflow_name: "factory-build-gated",
		working_path: alpha.repo,
		metadata: { terminal_graph: { node_ids: ["work"] } },
		nodes: [{ nodeId: "work", state: "running", startedAt: startedRecently, execution: { binding: { model: { requested: "chain/work" } } } }],
	});
	getFor("run-stalled", {
		workflow_name: "factory-build-gated",
		working_path: alpha.repo,
		metadata: { terminal_graph: { node_ids: ["work", "land"] } },
		nodes: [
			{ nodeId: "work", state: "completed", durationMs: 120_000, execution: { binding: { model: { requested: "chain/work" } } } },
			{ nodeId: "land", state: "skipped" },
		],
	});
	getFor("run-zeta-stalled", {
		workflow_name: "factory-build-gated",
		working_path: zeta.repo,
		metadata: { terminal_graph: { node_ids: ["work", "land"] } },
		nodes: [
			{ nodeId: "work", state: "completed", durationMs: 120_000, execution: { binding: { model: { requested: "chain/work" } } } },
			{ nodeId: "land", state: "skipped" },
		],
	});
	getFor("run-3", {
		workflow_name: "factory-build-gated",
		working_path: alpha.repo,
		metadata: { terminal_graph: { node_ids: ["work", "land"] } },
		nodes: [
			{ nodeId: "work", state: "completed", durationMs: 120_000, execution: { binding: { model: { requested: "chain/work" } } } },
			{ nodeId: "land", state: "completed", durationMs: 3000 },
		],
	});
	// Gamma's five paused Human gates: the attention queue for gamma's folder lists every
	// Run, and asking after one Run alone names its item, as real Archon answers each.
	// Each Run's message names gamma's Project Manager pane and the Bead it gates.
	const attentionDir = join(root, "attention");
	mkdirSync(attentionDir);


	writeFileSync(join(attentionDir, "gamma.json"), `${JSON.stringify({ ok: true, items: gates.map(({ run, question }) => gateItem(run, question)) })}\n`);

	for (const { run, question } of gates) {
		writeFileSync(join(attentionDir, `run-${run}.json`), `${JSON.stringify({ ok: true, item: gateItem(run, question) })}\n`);
	}

	for (const { run } of gates) {
		getFor(run, {
			user_message: `pm-gamma \u00b7 ${gateBeads.get(run) ?? gammaBead}`,
			working_path: gamma.repo,
			metadata: { terminal_graph: { node_ids: ["work"] } },
			nodes: [{ nodeId: "work", state: "paused" }],
		});
	}

	// Every approve or reject the stand-in accepts is written down, so a test can read
	// back which answer a gate received without reaching inside the hub server.
	// An approve or reject changes the project's one attention file under a lock
	// beside it, and replaces the file with a finished copy rather than writing
	// over it in place, so the calls the tests below run eight at a time cannot
	// undo each other and a reader never sees the file half written. The update
	// is the stand-in call's last step with nothing hiding its failure, so a
	// failed update makes the call exit nonzero instead of reporting success.
	const archonCalls = join(root, "archon-calls.log");
	writeFileSync(archonCalls, "");
	writeFileSync(
		join(standin, "archon"),
		`#!/bin/sh
case "$1 $2" in
\t"project list") cat "$HUB_PROJECTS" ;;
\t"workflow runs") cat "$HUB_RUNS/$(basename "$PWD").json" 2>/dev/null || printf '{"runs":[]}\\n' ;;
\t"workflow get") cat "$HUB_GET/$3.json" 2>/dev/null || printf '{}\\n' ;;
\t"workflow attention") case "\${3-}" in -*) cat "$HUB_ATTENTION/$(basename "$PWD").json" 2>/dev/null || printf '{"ok":true,"items":[]}\\n' ;; "") cat "$HUB_ATTENTION/$(basename "$PWD").json" 2>/dev/null || printf '{"ok":true,"items":[]}\\n' ;; *) cat "$HUB_ATTENTION/run-$3.json" 2>/dev/null || printf '{"ok":true,"item":null}\\n' ;; esac ;;
\t"workflow approve"|"workflow reject") printf '%s %s\\n' "$PWD" "$*" >> "$HUB_ARCHON_CALLS"; python3 - "$HUB_ATTENTION/$(basename "$PWD").json" "$3" <<-PYEOF
\timport fcntl, json, os, sys
\tpath, run = sys.argv[1], sys.argv[2]
\tlock = open(path + ".lock", "a+")
\tfcntl.flock(lock.fileno(), fcntl.LOCK_EX)
\ttry:
\t    with open(path) as queue:
\t        data = json.load(queue)
\t    data["items"] = [item for item in data.get("items", []) if not (isinstance(item.get("run"), dict) and item["run"].get("id") == run)]
\t    replacement = path + ".tmp" + str(os.getpid())
\t    try:
\t        with open(replacement, "w") as queue:
\t            queue.write(json.dumps(data) + chr(10))
\t            queue.flush()
\t            os.fsync(queue.fileno())
\t        os.replace(replacement, path)
\t    except BaseException:
\t        try:
\t            os.unlink(replacement)
\t        except OSError:
\t            pass
\t        raise
\tfinally:
\t    fcntl.flock(lock.fileno(), fcntl.LOCK_UN)
\t    lock.close()
\tPYEOF
\t;;
\t*) printf '{}\\n' ;;
esac
`,
		{ mode: 0o755 },
	);

	// The files archon-bar reads a node's model from, under the scratch home: the
	// Chains file (work falls back from DeepSeek to Claude Sonnet 5.6; spec-review runs
	// Claude Opus 5.6), Archon's config naming each Workflow alias's Chain, the Workflow
	// definition naming the spec node's alias, and the pi session whose last
	// assistant reply answered run-1's work node on Claude Sonnet 5.6.
	writeFileSync(join(home, ".config", "factory", "chains.json"), `${JSON.stringify({
		work: [
			{ model: "opencode-go/deepseek-v4.1-flash", thinking: "max" },
			{ model: "claude-bridge/claude-sonnet-5-6", thinking: "high" },
		],
		"spec-review": [{ model: "claude-bridge/claude-opus-5-6", thinking: "high" }],
	})}\n`);
	const archonHome = join(home, ".local", "share", "factory", "archon");
	mkdirSync(join(archonHome, "workflows", "factory", "factory-build-gated"), { recursive: true });
	writeFileSync(join(archonHome, "config.yaml"), 'aliases: {"@work": {provider: pi, model: chain/work}, "@spec-review": {provider: pi, model: chain/spec-review}}\n');
	writeFileSync(
		join(archonHome, "workflows", "factory", "factory-build-gated", "factory-build-gated.yaml"),
		'name: factory-build-gated\nnodes:\n  - id: work\n    model: "@work"\n  - id: spec\n    model: "@spec-review"\n',
	);
	const sessionFolder = join(home, ".local", "share", "factory", "pi-agent", "sessions", `--${alpha.repo.replace(/^\//, "").replaceAll("/", "-")}--`);
	mkdirSync(sessionFolder, { recursive: true });
	writeFileSync(join(sessionFolder, "2026-01-01T00-00-00_sessA1.jsonl"), `${[
		JSON.stringify({ type: "message", message: { role: "user", content: "work" } }),
		JSON.stringify({ type: "message", message: { role: "assistant", provider: "opencode-go", model: "deepseek-v4.1-flash" } }),
		JSON.stringify({ type: "message", message: { role: "assistant", provider: "claude-bridge", model: "claude-sonnet-5-6" } }),
	].join("\n")}\n`);

	mac = {
		home,
		standin,
		panes,
		repos: { alpha: alpha.repo, gamma: gamma.repo },
		alphaRoot: alpha.rootId,
		deltaRoot: delta.rootId,
		epsilonRoot: epsilon.rootId,
		gammaBead,
		gateBead: (run: string): string => gateBeads.get(run) ?? gammaBead,
		gates,
		alphaEpic,
		archonCalls,
		attention: attentionDir,
		// A one-second cache, so the cache test below can watch a stale answer turn
		// fresh without waiting out the server's own few seconds.
		env: { ...env, HUB_PANES: panes, HUB_RUNS: runsDir, HUB_PROJECTS: archonProjects, HUB_GET: getDir, HUB_ATTENTION: attentionDir, HUB_ARCHON_CALLS: archonCalls, HUB_CACHE_SECONDS: "1" },
	};

	return mac;
};

const macReady = (): Promise<Mac> => {
	macPromise ??= buildScratchMac();

	return macPromise;
};

/** A port the kernel gave a listener this test closed again. */
const freePort = (): Promise<number> =>
	new Promise((resolve, reject) => {
		const listener: Server = createServer();
		listener.on("error", reject);
		listener.listen(0, "127.0.0.1", () => {
			const address = listener.address();

			if (address === null || isTextAddress(address)) {return reject(new Error("the kernel named no port"));}

			listener.close(() => resolve(address.port));
		});
	});

/**
 * Wait until something accepts a connection on the port, for up to
 * `timeoutMs` — 120 seconds by default, because on a busy Mac a fresh server
 * under load can take far longer than 10 seconds to open its port, and a
 * start cut short there fails tests whose servers were fine. `stopped`, when
 * given, ends the wait's retrying once the caller no longer waits — `start`
 * passes its server's exit — by leaving the promise unsettled: no timer or
 * socket is left retrying behind a race the caller has already settled,
 * which at the 120-second default would outlive the test that gave up.
 */
const listening = (port: number, options: { timeoutMs?: number; stopped?: () => boolean } = {}): Promise<void> =>
	new Promise((resolve, reject) => {
		const deadline = Date.now() + (options.timeoutMs ?? 120_000);

		const attempt = () => {
			if (options.stopped?.()) {return;}

			const socket = connect({ host: "127.0.0.1", port });
			socket.on("connect", () => {
				socket.destroy();

				if (!options.stopped?.()) {resolve();}
			});
			socket.on("error", () => {
				if (options.stopped?.()) {return;}

				if (Date.now() > deadline) {reject(new Error(`nothing listened on 127.0.0.1:${port}`));}
				else {setTimeout(attempt, 25);}
			});
		};

		attempt();
	});

type StartedHub = {
	port: number;
	/** The spawned server process — through the wrapper, the wrapper itself — so a test can name the program `start` actually ran. */
	pid: number;
	ask: (path: string, method?: string, body?: string, headers?: Record<string, string>) => Promise<Reply>;
	stop: () => void;
};

/** The one read-only hub server this file shares, started once and stopped when the file ends. */
let sharedHub: Promise<StartedHub> | undefined;

/**
 * The one shared server for the tests that only read the page or its data and
 * change nothing on the scratch Mac (fac-as77.102): starting a Python server is
 * cheap, but every fresh server's first data build is the expensive part, and
 * its cache then serves that build for a second. Tests that mutate the scratch
 * Mac — an answer recorded, a priority or floor changed, a go sent — never use
 * it, and the cache test that watches a build turn stale keeps a server of its
 * own. It is stopped when the file ends.
 */
const shared = async (): Promise<StartedHub> => {
	sharedHub ??= start();

	return sharedHub;
};

// No probe on the shared server: its `listening` wait already proved the port
// accepts, and an extra GET / per call would queue on the one server every
// concurrent reader shares.

/**
 * The hub server, started on a free port over the scratch Mac, through the
 * tests/fixtures wrapper on a stdin pipe this process holds open: the pipe
 * closing is the wrapper's signal to end the server, so a test process that
 * ends for any reason — killed with SIGKILL included, when no handler in it
 * can run — leaves no page server behind, while bin/hub-serve run as the
 * live login job is untouched by the wrapper and behaves as before. The
 * spawn itself is `spawnHubServe` in tests/fixtures/hub-serve-spawn.ts, the
 * one spawn this start performs and the one the SIGKILL test's holder also
 * uses, so the two cannot drift apart. The wait for the port is `listening`'s
 * 120 seconds by default — `listenTimeoutMs` shortens it for the one test
 * whose server never listens by construction — and a server that exits
 * before listening ends the wait at once, its error output in the throw. A
 * server this start never sees listening, or that exits before listening, is
 * killed here, before the throw that reports it, so a failed start leaves
 * nothing running either.
 */
const start = async (command = hubServe, env?: NodeJS.ProcessEnv, options: { listenTimeoutMs?: number } = {}): Promise<StartedHub> => {
	const machine = await macReady();
	const port = await freePort();
	const { server, stderrText } = spawnHubServe(command, port, env ?? machine.env);

	let exited: boolean = false;

	const serverExit = new Promise<void>((resolve) => {
		server.once("close", () => { exited = true; resolve(); });
	});

	try {
		await Promise.race([
			listening(port, { timeoutMs: options.listenTimeoutMs, stopped: (): boolean => exited }),
			serverExit.then((): never => {
				const output = stderrText().trim();
				throw new Error(`the hub server exited before it listened on 127.0.0.1:${port}${output ? `: ${output}` : ""}`);
			}),
		]);
	} catch (error) {
		// SIGKILL, which no server can ignore: a scratch server has nothing to save.
		// The server was spawned unref'd, so it is ref'd again for the wait on its exit to hold this process open.
		server.ref();
		server.kill("SIGKILL");
		await serverExit;
		throw error;
	}

	return {
		port,
		pid: server.pid ?? 0,
		ask: async (path, method = "GET", body, headers = {}) => {
			// A refused connection on a fresh server under load is a cold start,
			// not an answer: that one is retried a few times before it fails the
			// test, and nothing else is.
			for (let attempt = 0; ; attempt++) {
				try {
					return await new Promise<Reply>((resolve, reject) => {
						// A browser fetch sends its body's length; this client writes it the same way.
						const sentHeaders = body === undefined ? headers : { ...headers, "Content-Length": String(Buffer.byteLength(body)) };

						const call = request({ host: "127.0.0.1", port, path, method, headers: sentHeaders }, (answer) => {
							const chunks: Array<Buffer> = [];
							answer.on("data", (chunk: Buffer) => chunks.push(chunk));
							answer.on("end", () => resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(chunks).toString("utf8") }));
						});

						call.on("error", reject);

						if (body !== undefined) {call.write(body);}

						call.end();
					});
				} catch (error) {
					// Only a refused connection is retried: the server never read the
					// request, so resending it cannot repeat an action. Any other error
					// may come after the server ran the action (a POST included), so it
					// is the answer, never a reason to send the request again.
					const refused = isRecord(error) && error.code === "ECONNREFUSED";

					if (!refused || attempt >= 3) {throw error;}

					await new Promise((resolve) => { setTimeout(resolve, 100); });
				}
			}
		},
		stop: () => server.kill(),
	};
};

/**
 * The shared server's page, fetched once and handed to every reader: the HTML
 * never changes between readers, and fetching it per test queues dozens of
 * GETs on the one server under suite concurrency.
 */
let sharedPageBody: Promise<string> | undefined;

const sharedPage = async (): Promise<string> => {
	sharedPageBody ??= (await shared()).ask("/").then((answer) => answer.body);

	return sharedPageBody;
};

/**
 * The page's data built once in-process over the scratch Mac (fac-as77.102), the
 * same JSON GET /data.json carries, so the read-only data tests share one build
 * instead of paying a build each. A test that changes what a build reads and only
 * needs the result takes its own build through `freshData`, or its own server's
 * /data.json when it is testing that an action clears the cache, and restores what
 * it changed. The read-only tests that share this build, or that only read the
 * shared server's page, run with concurrency: they touch nothing on the scratch
 * Mac, so they cannot race a test that does. A test that changes the scratch Mac
 * runs serially or, as "answering an Ask from the page" does, concurrently while
 * owning the Run, Bead and Notice it touches, so no two changes meet on one piece
 * of state. Their shared promises make the first build and the first server start
 * happen once, however many of them arrive together.
 */
let sharedDataBuild: Promise<string> | undefined;

const sharedData = (): Promise<string> => {
	sharedDataBuild ??= buildDataOnce();

	return sharedDataBuild;
};

/**
 * One fresh in-process build of the page's data, as the shared server would answer
 * it, handing back the body. Spawned without blocking the event loop, so concurrent
 * tests' builds run beside each other instead of queueing behind the first one's
 * wait: a build is mostly waiting on `bd` and `factory` subprocesses, and a
 * synchronous spawn would hold every other concurrent test still while it waits.
 */
const buildDataOnce = async (): Promise<string> => {
	const machine = await macReady();

	return new Promise<string>((resolve, reject) => {
		const child = spawn("python3", [join(repoRoot, "tests", "fixtures", "hub-build.py"), hubServe], { env: machine.env });
		const chunks: Array<Buffer> = [];
		const errors: Array<Buffer> = [];

		child.stdout.on("data", (chunk: Buffer) => { chunks.push(chunk); });
		child.stderr.on("data", (chunk: Buffer) => { errors.push(chunk); });
		child.on("error", reject);
		child.on("close", (code) => {
			if (code === 0) {
				resolve(Buffer.concat(chunks).toString("utf8").trim());
			} else {
				reject(new Error(`hub build exited ${code}: ${Buffer.concat(errors).toString("utf8")}`));
			}
		});
	});
};

/** The page's data from one fresh build, parsed once at the boundary the server answers on. */
const freshData = async (): Promise<HubData> => hubDataOf(await buildDataOnce());

/** The shared build's data, parsed once at the boundary the server answers on. */
const sharedDataParsed = async (): Promise<HubData> => hubDataOf(await sharedData());

/** The shared server, stopped when the file ends. */
after(async () => {
	if (sharedHub) {(await sharedHub).stop();}
});

/**
 * One GET through a stand-in address, following redirects the way a browser does
 * and handing back the final address. A mount that has not finished starting
 * refuses the first connections, so a refused connection is retried a few times
 * before it is an answer: under load a server's first accept can wait out the
 * caller's patience, and a refusal says nothing about the page.
 */
const getThrough = async (startUrl: URL): Promise<{ url: URL; reply: Reply }> => {
	let url = startUrl;

	for (let hop = 0; hop < 5; hop++) {
		let reply: Reply | undefined;

		for (let attempt = 0; attempt < 4 && reply === undefined; attempt++) {
			try {
				reply = await new Promise<Reply>((resolve, reject) => {
					const call = request({ host: url.hostname, port: Number(url.port), path: `${url.pathname}${url.search}`, method: "GET" }, (answer) => {
						const chunks: Array<Buffer> = [];
						answer.on("data", (chunk: Buffer) => chunks.push(chunk));
						answer.on("end", () => resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(chunks).toString("utf8") }));
					});

					call.on("error", reject);
					call.end();
				});
			} catch (error) {
				if (attempt === 3) {throw error;}

				await new Promise((resolve) => { setTimeout(resolve, 100); });
			}
		}

		assert.ok(reply, "the stand-in address answered");

		const location = reply.headers.location;

		if (reply.status >= 300 && reply.status < 400 && isSingleHeader(location)) {
			url = new URL(location, url);
			continue;
		}

		return { url, reply };
	}

	throw new Error(`too many redirects from ${startUrl.href}`);
};

/**
 * A stand-in for `tailscale serve --set-path /hub/`: the /hub/ mount only, a bare /hub
 * redirected to /hub/, and the /hub prefix stripped before proxying to the hub server,
 * as Tailscale's serve does (`http.StripPrefix` of the mount point without its trailing
 * slash). Anything outside the mount is answered 404 by the stand-in itself, so a page
 * that asks for its data by an address outside /hub/ fails here exactly as it would on
 * the phone.
 */
const startTailscaleStandin = async (hubPort: number): Promise<{ port: number; stop: () => void }> => {
	const proxy = createHttpServer((incoming, outgoing) => {
		const path = (incoming.url ?? "/").split("?")[0] ?? "/";

		if (path === "/hub") {
			outgoing.writeHead(301, { Location: "/hub/" });
			outgoing.end();

			return;
		}

		if (!path.startsWith("/hub/")) {
			outgoing.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
			outgoing.end("not found\n");

			return;
		}

		const call = request({ host: "127.0.0.1", port: hubPort, path: path.slice("/hub".length), method: incoming.method ?? "GET" }, (answer) => {
			outgoing.writeHead(answer.statusCode ?? 500, answer.headers);
			answer.pipe(outgoing);
		});

		call.on("error", () => {
			outgoing.writeHead(502);
			outgoing.end();
		});
		call.end();
	});

	await new Promise<void>((resolve) => { proxy.listen(0, "127.0.0.1", resolve); });
	const address = proxy.address();
	assert.ok(address !== null && !isTextAddress(address), "the stand-in's kernel named a port");

	return { port: address.port, stop: () => { proxy.closeAllConnections(); proxy.close(); } };
};

void describe("the page data", { concurrency: 1 }, () => {
	// The pristine reads run first, serially, so the shared build they read is
	// captured before any test below changes the Profile, the projects file or a
	// root priority — the build is then the Mac as built, whichever test asks first.
	// The hook settles that build before the first read, waiting out any Profile
	// line a neighbouring test has not yet restored: a build that reads the
	// Profile mid-restore would carry another test's floor into every read.
	void describe("reads of the page data as built", { concurrency: 1 }, () => {
		before(async () => {
			const profilePath = join((await macReady()).home, ".config", "factory", "profile");

			for (;;) {
				const profile = readFileSync(profilePath, "utf8");

				if (!profile.includes("PRIORITY_FLOOR=P")) {break;}

				await new Promise((resolve) => { setTimeout(resolve, 250); });
			}

			await sharedData();
		});
	void test("the page's data counts what is in motion and lists each active project by priority, then name A to Z", async () => {
		const data = await sharedDataParsed();
		// Alpha, epsilon, socratic-dialogue-facilitator, pi-plain-voice and
		// pi-prompt-autocorrect are in motion: alpha's EM is up with two Runs running or
		// paused, epsilon has one Run running, and the other three projects' EMs are up
		// under the truncated pane names bin/pm-pane gives them. The completed Run, the
		// stopped EM pane and the PM pane count for nothing.
		assert.deepEqual(data.counts, { projects: 5, ems: 4, runs: 3 });
		assert.equal(data.priority_floor, null, "the scratch Profile names no priority floor, so the data carries none and every project may be set going");
		// One section per project with an open Epic, an EM up, a Run in motion or an open Ask —
		// beta (open Epic), epsilon (Run in motion only), gamma (open Ask),
		// socratic-dialogue-facilitator and both pi-* projects (EM up only, under their
		// truncated pane names) and alpha (in motion) — by priority, then name A to Z
		// within the priority (beta ahead of epsilon at P0, gamma ahead of the pi-*
		// projects and socratic-dialogue-facilitator at P1), each header
		// carrying its priority and its own counts. The two pi-* EMs are told apart by
		// their folders, not their labels: each shows one EM, neither steals the other's.
		// delta has none of the four, closed Epic aside, so it gets no section.
		assert.deepEqual(
			data.projects.map((project) => ({
				project: project.project,
				priority: project.priority,
				em_count: project.em_count,
				run_count: project.run_count,
			})),
			[
				{ project: "beta", priority: 0, em_count: 0, run_count: 0 },
				{ project: "epsilon", priority: 0, em_count: 0, run_count: 1 },
				{ project: "gamma", priority: 1, em_count: 0, run_count: 0 },
				{ project: "pi-plain-voice", priority: 1, em_count: 1, run_count: 0 },
				{ project: "pi-prompt-autocorrect", priority: 1, em_count: 1, run_count: 0 },
				{ project: "socratic-dialogue-facilitator", priority: 1, em_count: 1, run_count: 0 },
				{ project: "alpha", priority: 2, em_count: 1, run_count: 2 },
			],
		);
	});

	void test("building the data sends nothing: nothing starts until the person taps a go", async () => {
		const machine = await macReady();

		await sharedData();
		assert.equal(noticeFor(machine, "pm-beta"), "", "no get-to-work Notice was left for beta's Project Manager by building the data");
	});

	void test("a Run counts once, under the project it belongs to, when Archon lists it for a project it does not know", async () => {
		const data = await sharedDataParsed();

		const runCountOf = (projectName: string): number => {
			const project = data.projects.find((each) => each.project === projectName);
			assert.ok(project, `${projectName} has a section`);

			return project.run_count;
		};

		// The stand-in Archon lists alpha's and epsilon's Runs for beta too, because it
		// has never registered beta's folder (fac-ook.9). Beta's own count stays at 0,
		// alpha and epsilon keep their own Runs, and the top count is the Runs in motion
		// themselves (alpha's two and epsilon's one), not those Runs under every project.
		assert.equal(runCountOf("beta"), 0, "beta has no Run of its own, so the Runs Archon lists for its unregistered folder count nothing there");
		assert.equal(runCountOf("alpha"), 2);
		assert.equal(runCountOf("epsilon"), 1);
		assert.equal(data.counts.runs, 3, "the top count is the three Runs in motion, counted once each");
		// Alpha's Epic Manager counts the same Runs its pane started, under alpha only.
		const alpha = data.projects.find((each) => each.project === "alpha");
		assert.deepEqual(alpha?.epic_managers.map((em) => em.run_count), [2], "alpha's Epic Manager carries alpha's two Runs in motion");
	});

	void test("inside a project, each running Epic Manager carries its in-progress Beads under it", async () => {
		const data = await sharedDataParsed();
		const project = data.projects.find((each) => each.project === "alpha");
		assert.ok(project, "alpha has a section");
		// One section for alpha's one Epic Manager whose pane is up, carrying its two
		// Runs in motion and the Beads in progress under it: the Running and Paused
		// Beads, and the Stalled Bead whose Run failed two days ago without landing
		// while the Bead is still open. The ten-day-old failure, the landed Run's Bead
		// and the closed Bead are not in progress, so none of them is listed.
		assert.deepEqual(
			project.epic_managers.map((em) => ({
				epic_title: em.epic_title,
				label: em.label,
				run_count: em.run_count,
				beads: em.beads.map((bead) => ({ title: bead.title, state: bead.state })),
			})),
			// The Epic Manager section is headed by its Epic's title, and a Bead's
			// state is in plain words, never Beads' raw value.
			[{
				epic_title: "Alpha Epic Title",
				label: "em-alpha-fac-99",
				run_count: 2,
				beads: [
					{ title: "Running bead", state: "in progress" },
					{ title: "Paused bead", state: "in progress" },
					{ title: "Stalled bead", state: "open" },
				],
			}],
		);
	});

	void test("an Epic Manager up in another project gets a section with nothing in progress under it yet", async () => {
		const data = await sharedDataParsed();
		const socratic = data.projects.find((each) => each.project === "socratic-dialogue-facilitator");
		assert.ok(socratic, "socratic-dialogue-facilitator has a section");
		assert.deepEqual(
			// No Bead with that id is in this project, so no title is read for it: the
			// page falls back to the id the pane's folder names.
			socratic.epic_managers.map((em) => ({ epic: em.epic, epic_title: em.epic_title, run_count: em.run_count, beads: em.beads.length })),
			[{ epic: "fac-as77", epic_title: null, run_count: 0, beads: 0 }],
		);
	});

	void test("an opened Bead shows its Run's node tree and the Bead's text as Markdown", async () => {
		const data = await sharedDataParsed();

		const running = data.projects
			.find((each) => each.project === "alpha")
			?.epic_managers[0]?.beads.find((bead) => bead.title === "Running bead");

		assert.ok(running, "the running Bead is listed under alpha's Epic Manager");
		// The Bead's own text rides along whole, for the page to render as Markdown.
		assert.equal(running.description, runningDescription);
		assert.equal(running.run.id, "run-1");
		assert.equal(running.run.status, "running");
		// The Run's node tree in Workflow order, each node with its state, the duration
		// archon-bar shows (a finished node's fixed time, a running node's time so
		// far, nothing for one not reached) and its model: the work node shows the
		// model that answered it (Claude Sonnet 5.6, the work Chain's second seat), the
		// running checks node shows its Chain's first choice, and the unreached spec
		// node shows its role's first choice through the Workflow's alias.
		assert.equal(running.run.nodes.length, 4);
		assert.deepEqual(running.run.nodes[0], { id: "bead", state: "completed", duration: "5s", model: null });
		assert.deepEqual(running.run.nodes[1], { id: "work", state: "completed", duration: "1m", model: "Claude Sonnet 5.6 \u00b7 high" });
		const checks = running.run.nodes[2];
		assert.equal(checks?.id, "checks");
		assert.equal(checks?.state, "running");
		assert.equal(checks?.model, "DeepSeek V4.1 Flash \u00b7 max");
		assert.match(checks?.duration ?? "", /^(\d+s|\d+m|\d+h(\d+m)?)$/, "a running node's duration is its time so far, in the bar's one format");

		assert.ok(durationSeconds(checks?.duration ?? "0s") >= 30, "and at least the thirty seconds the fixture node has been running");
		assert.deepEqual(running.run.nodes[3], { id: "spec", state: "pending", duration: null, model: "Claude Opus 5.6 \u00b7 high" });
	});
	});

	void test("the page's data carries the priority floor the Profile names, through the one reading bin/factory makes", async (t) => {
		const machine = await macReady();
		t.after(addToProfile(machine, ["PRIORITY_FLOOR=P1"]));

		const data = await freshData();
		assert.equal(data.priority_floor, 1, "a Profile naming PRIORITY_FLOOR=P1 gives the page a P1 floor");
	});

	void test("sections at the same priority stand A to Z by their letters, whatever case a name starts with", async (t) => {
		const machine = await macReady();
		// A capitalised project joins the scratch Mac for this test only: the projects
		// file gains it and is restored after, so no other test's data carries it. It
		// has an open Epic and nothing else, so it earns a section beside beta and
		// epsilon at P0 and nothing in motion.
		const zuluDir = scratchDir("factory-hub-zulu-");
		const { repo: zuluRepo, rootId: zuluRoot } = scratchProject(zuluDir, "Zulu", 0);
		bead(zuluRepo, ["--type=epic", "--title=Zulu Epic", `--parent=${zuluRoot}`]);
		t.after(addToProjects(machine, zuluRepo));

		const data = await freshData();
		assert.deepEqual(
			data.projects.filter((project) => project.priority === 0).map((project) => project.project),
			["beta", "epsilon", "Zulu"],
			"at P0 the sections run beta, epsilon, then Zulu: A to Z by letter, so a capital Z stands with the z's and not ahead of every lowercase name",
		);
	});

	void test("page order, go eligibility and the priority write pick the same root Bead: the Epic with no parent, never an earlier labelled task under another Bead", async (t) => {
		const machine = await macReady();
		t.after(addToProfile(machine, ["PRIORITY_FLOOR=P1"]));
		// Omega joins the scratch Mac for this test only. Its earliest Bead carrying the
		// project-root label is a task hanging under a holder Epic, at P0: the label
		// alone would pick it, but bin/factory's root Bead is the later Epic with no
		// parent, at P3. Page order, the floor a go is judged against and the priority
		// write must all read that one Epic, or they disagree about the project.
		const omegaDir = scratchDir("factory-hub-omega-");
		const repo = scratchRepo(omegaDir, "omega");
		const holderId = bead(repo, ["--type=epic", "--title=Omega holder"]);
		const decoyId = bead(repo, ["--type=task", "--title=Omega labelled task", `--parent=${holderId}`, "--labels=project-root", "-p=0"]);
		// bd stamps a Bead's creation to the second, so the decoy is made more than a
		// second before the true root: earliest by time, not by a tie.
		await new Promise((resolve) => { setTimeout(resolve, 1100); });
		const trueRootId = bead(repo, ["--type=epic", "--title=omega", "--labels=project-root", "-p=3"]);
		bead(repo, ["--type=epic", "--title=Omega Epic", `--parent=${trueRootId}`]);
		t.after(addToProjects(machine, repo));
		const hub = await start();
		t.after(hub.stop);

		const before = hubDataOf((await hub.ask("/data.json")).body);
		assert.equal(before.projects.find((each) => each.project === "omega")?.priority, 3, "the page shows the true root Bead's P3, not the earlier labelled task's P0");
		assert.deepEqual(
			before.projects.map((project) => project.project),
			["beta", "epsilon", "gamma", "pi-plain-voice", "pi-prompt-autocorrect", "socratic-dialogue-facilitator", "alpha", "omega"],
			"omega stands last, at the true root Bead's P3 behind alpha's P2, not first at the labelled task's P0",
		);
		// At P3 omega stands below this test's P1 floor, so its go is refused: the
		// go eligibility reads the same root Bead the page order just showed.
		await assertBelowFloorGoRefused(machine, hub, "omega");
		const page = await hub.ask("/");
		const reply = await priorityViaHub(hub, { project: "omega", priority: 1 }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(reply.status, 200, reply.body);
		assert.equal(await priorityOfRoot(repo, trueRootId), 1, "the priority write landed on the true root Bead");
		assert.equal(await priorityOfRoot(repo, decoyId), 0, "and the earlier labelled task kept its P0, written by nobody");
		const after = hubDataOf((await hub.ask("/data.json")).body);
		assert.deepEqual(
			after.projects.map((project) => project.project),
			["beta", "epsilon", "gamma", "omega", "pi-plain-voice", "pi-prompt-autocorrect", "socratic-dialogue-facilitator", "alpha"],
			"at its new P1 omega stands among the P1 projects by name, where the true root Bead's priority places it",
		);
	});

	void test("the page's data is rebuilt at most once a second, so polling every few seconds stays cheap", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const stoppedPanes = `${JSON.stringify({ result: { panes: [
			{ label: "em-alpha-fac-99", pane_id: "w1:p9", cwd: "alpha" },
			{ label: "em-socratic-dialogue-fa-fac-as77", pane_id: "w1:p7", cwd: "socratic-dialogue-facilitator" },
		] } })}\n`;

		const upPanes = readFileSync(machine.panes, "utf8");
		t.after(() => writeFileSync(machine.panes, upPanes));

		const first = hubDataOf((await hub.ask("/data.json")).body);
		assert.equal(first.counts.ems, 4, "alpha's, socratic-dialogue-facilitator's and both pi-* projects' Epic Managers are up");

		// Their panes stop. The page asks again straight away and gets the answer just
		// built, not a second rebuild: on a Mac with many projects one build reads
		// every project's Beads, Runs and Asks, and the page asks every few seconds.
		writeFileSync(machine.panes, stoppedPanes);
		const again = hubDataOf((await hub.ask("/data.json")).body);
		assert.equal(again.counts.ems, 4, "the answer just built is served again, not rebuilt");

		// Once the cache's second is out, the next ask rebuilds and the stopped panes show.
		const deadline = Date.now() + 90_000;
		let settled = again;

		while (settled.counts.ems !== 0 && Date.now() < deadline) {
			await new Promise((resolve) => { setTimeout(resolve, 250); });
			settled = hubDataOf((await hub.ask("/data.json")).body);
		}

		// Alpha's two Runs are still in motion beside epsilon's one; only the Epic Managers stopped.
		assert.deepEqual(settled.counts, { projects: 2, ems: 0, runs: 3 }, "after the cache expires the stopped Epic Managers no longer count");
	});
});


void describe("the page over HTTP", { concurrency: 6 }, () => {
	void test("the page served on the loopback address polls for its data and collapses each project", async (t) => {
		const hub = await shared();

		const answer = await hub.ask("/");
		assert.equal(answer.status, 200);
		assert.match(String(answer.headers["content-type"]), /text\/html/);
		assert.match(answer.body, /width=device-width/, "the page is phone width first");
		assert.match(answer.body, /data\.json/, "the page asks the server for its data, by a name relative to its own address");
		assert.match(answer.body, /setInterval/, "and asks again every few seconds with no model involved");
		assert.match(answer.body, /details/, "each project is a collapsible section");
	});

	void test("the page's data is served as JSON from the server", async () => {
		const hub = await shared();

		const answer = await hub.ask("/data.json");
		assert.equal(answer.status, 200);
		assert.match(String(answer.headers["content-type"]), /application\/json/, "the server names the page's data as JSON, so the page can parse it");
	});

	void test("through a Tailscale /hub/ mount that strips the prefix, the page opened at /hub/ and at a bare /hub loads its data", async (t) => {
		const hub = await shared();
		const mount = await startTailscaleStandin(hub.port);
		t.after(mount.stop);

		const outside = await getThrough(new URL(`http://127.0.0.1:${mount.port}/data.json`));
		assert.equal(outside.reply.status, 404, "the stand-in serves nothing outside /hub/, so asking there would fail on the phone too");

		// Open /hub through the mount (a bare /hub lands on /hub/), take the page's own
		// script, and run it as the phone's browser would at the address it was opened
		// at: its fetch resolves against that address and goes back through the mount,
		// which strips /hub before the hub server sees it. Asked at a bare /hub, the
		// page must still build /hub/data.json, never /data.json.
		const countsWhenOpenedAt = async (pathname: string): Promise<string> => {
			// getThrough follows the bare /hub redirect to /hub/, so a 200 here also proves that landing.
			const opened = await getThrough(new URL(`http://127.0.0.1:${mount.port}${pathname}`));
			assert.equal(opened.reply.status, 200);
			const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(opened.reply.body);
			assert.ok(scriptMatch, "the page carries its script");
			const counts = pageElement();
			const globalSection = pageElement();
			const projects = pageElement();
			const pageUrl = new URL(`http://127.0.0.1:${mount.port}${pathname}`);

			const sandbox = {
				location: { pathname, href: pageUrl.href },
				document: {
					createElement: (tag: string) => pageElement(tag),
					getElementById: (id: string) => (id === "counts" ? counts : id === "global" ? globalSection : projects),
				},
				fetch: async (asked: string) => {
					const { reply } = await getThrough(new URL(asked, pageUrl));

					return { ok: reply.status === 200, status: reply.status, json: async (): Promise<JsonValue> => {
						const parsed: unknown = JSON.parse(reply.body);

						if (!isJsonValue(parsed)) {
							throw new Error("the hub server answered with a body that is not JSON data");
						}

						return parsed;
					} };
				},
				setInterval: () => 1,
			};

			runInContext(scriptMatch[1] ?? "", createContext(sandbox));
			const deadline = Date.now() + 30_000;

			while (counts.textContent === "" && Date.now() < deadline) {
				await new Promise((resolve) => { setTimeout(resolve, 100); });
			}

			return counts.textContent;
		};

		assert.equal(await countsWhenOpenedAt("/hub/"), "5 projects \u00b7 4 Epic Managers \u00b7 3 Runs in motion", "opened at /hub/, the page loads its data through the stripped /hub prefix");
		assert.equal(await countsWhenOpenedAt("/hub"), "5 projects \u00b7 4 Epic Managers \u00b7 3 Runs in motion", "opened at a bare /hub, the page still loads its data through the /hub prefix");
	});

	void test("a write to the hub server is refused", async () => {
		const hub = await shared();

		const refused = await hub.ask("/data.json", "POST");
		assert.equal(refused.status, 405, "this first slice changes nothing: the page only reads");
	});
});


/**
 * The page's own script run against the stand-in browser document above: the two
 * elements it writes to, its fetch of the page's data handing back whatever `data`
 * holds when it asks, and its refresh interval captured so a test can fire the next poll
 * the way the phone's own timer does. `sectionUnder` finds a collapsible section
 * under a parent whose summary starts with a prefix: a project's first child, an
 * Epic Manager's first child, a Bead's first child.
 */
const runPage = async (body: string, data: () => HubData, postReply?: () => { status: number; message: string }): Promise<{
	counts: PageElement;
	globalSection: PageElement;
	projects: PageElement;
	sectionUnder: (parent: PageElement, prefix: string) => PageElement;
	refreshPage: () => Promise<void>;
	/** Every POST the page sent to be answered: its address, headers and body as text. */
	sentToServer: Array<{ path: string; headers: Record<string, string>; body: string }>;
}> => {
	const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(body);
	assert.ok(scriptMatch, "the page carries its script");
	const counts = pageElement();
	const globalSection = pageElement();
	const projects = pageElement();
	const sentToServer: Array<{ path: string; headers: Record<string, string>; body: string }> = [];
	let refresh: (() => Promise<void>) | undefined;

	const sandbox = {
		location: { pathname: "/" },
		document: {
			createElement: (tag: string) => pageElement(tag),
			getElementById: (id: string) => (id === "counts" ? counts : id === "global" ? globalSection : projects),
		},
		fetch: async (asked: string, options?: { method?: string; headers?: Record<string, string>; body?: string }) => {
			if (options?.method === "POST") {
				sentToServer.push({ path: asked, headers: options.headers ?? {}, body: options.body ?? "" });
				const replied = postReply?.();

				if (replied) {
					return { ok: replied.status >= 200 && replied.status < 300, status: replied.status, json: async () => ({ message: replied.message }) };
				}
			}

			return { ok: true, status: 200, json: async () => data() };
		},
		setInterval: (load: () => Promise<void>) => {
			refresh = load;

			return 1;
		},
	};

	runInContext(scriptMatch[1], createContext(sandbox));

	await tick();
	assert.ok(refresh, "the page refreshes on an interval");
	const captured = refresh;

	return {
		counts,
		globalSection,
		projects,
		sentToServer,
		sectionUnder: (parent, prefix) => {
			const section = Array.from(parent.children).find((child) => child.children[0]?.textContent.startsWith(prefix) ?? false);
			assert.ok(section, `a section starting ${prefix} shows under its parent`);

			return section;
		},
		refreshPage: async () => {
			await captured();
			await tick();
		},
	};
};

/** One Bead as the page tests below hand it to the page: its node tree and its Markdown text. */
const openedBead: HubBead = {
	id: "alpha-1",
	title: "Running bead",
	state: "in progress",
	description: runningDescription,
	run: {
		id: "run-1",
		status: "running",
		nodes: [
			{ id: "work", state: "completed", duration: "1m", model: "Claude Sonnet 5.6 \u00b7 high" },
			{ id: "checks", state: "running", duration: "30s", model: "DeepSeek V4.1 Flash \u00b7 max" },
		],
	},
};

const openedBeadData: HubData = {
	counts: { projects: 1, ems: 1, runs: 2 },
	projects: [{
		project: "alpha",
		priority: 2,
		em_count: 1,
		run_count: 2,
		asks: [],
		epic_managers: [{ epic: "fac-99", epic_title: "Mobile page", label: "em-alpha-fac-99", run_count: 2, asks: [], beads: [openedBead] }],
	}],
};

void describe("the page in the browser stand-in", { concurrency: 8 }, () => {
	void test("a project section the person opens stays open when the next data arrives", async (t) => {
		const answer = { body: await sharedPage() };

		// The browser a caller already is, stood in for at the edge by runPage above. The
		// second arrival below is that interval firing, exactly as on the phone.

		let data = dataOf(2);
		const page = await runPage(answer.body, () => data);
		const sectionFor = (name: string): PageElement => page.sectionUnder(page.projects, `${name} ·`);
		assert.equal(sectionFor("alpha").open, false, "a project section starts closed");

		// The person opens alpha's section, and the next data — alpha now has three Runs
		// in motion — arrives on the page's own refresh.
		sectionFor("alpha").open = true;
		data = dataOf(3);
		await page.refreshPage();
		// The header's text, as a browser reads it, carries the priority control's choices (P0 to P4) where its priority stands; the control itself shows the one chosen.
		assert.equal(sectionFor("alpha").children[0]?.textContent ?? "", "alpha · P0P1P2P3P4go · 1 EM · 3 Runs", "the header carries the project's priority control, its go button and its counts, from the next data");
		assert.equal(sectionFor("alpha").open, true, "the section the person opened stays open across the refresh");
		assert.equal(sectionFor("beta").open, false, "a section the person never opened stays closed");

		// Closing it by hand is kept the same way when the data after that arrives.
		sectionFor("alpha").open = false;
		await page.refreshPage();
		assert.equal(sectionFor("alpha").open, false, "the section the person closed stays closed across the refresh");
	});


	void test("the page shows an opened Bead's Run node tree and its text as Markdown", async () => {
		const page = await runPage(await sharedPage(), () => openedBeadData);
		const sectionUnder = page.sectionUnder;
		const projectSection = sectionUnder(page.projects, "alpha \u00b7");
		const emSection = sectionUnder(projectSection, "Mobile page \u00b7");
		assert.equal(emSection.children[0]?.textContent ?? "", "Mobile page \u00b7 2 Runs", "the Epic Manager header carries its Epic's title and its Run count");
		const beadSection = sectionUnder(emSection, "Running bead \u00b7");
		assert.equal(beadSection.children[0]?.textContent ?? "", "Running bead \u00b7 in progress", "a Bead starts collapsed to its title and state");
		assert.equal(beadSection.open, false, "a Bead starts closed");
		const treeText = Array.from(beadSection.children).map((child) => child.textContent).join("\n");
		assert.match(treeText, /work \u00b7 completed \u00b7 1m \u00b7 Claude Sonnet 5.6 \u00b7 high/, "each node shows its state, duration and model");
		assert.match(treeText, /checks \u00b7 running \u00b7 30s \u00b7 DeepSeek V4.1 Flash \u00b7 max/);
		const rendered = Array.from(beadSection.children).map((child) => child.innerHTML).join("\n");
		assert.match(rendered, /<h1>Heading<\/h1>/, "the Bead's Markdown heading renders as one");
		assert.match(rendered, /<strong>bold<\/strong>/, "its bold renders as one");
		assert.match(rendered, /<li>one<\/li>/, "its list items render as ones");
		assert.match(rendered, /&lt;script&gt;/, "markup in the Bead's text is shown as text, never run");
		assert.doesNotMatch(rendered, /<script>alert/, "no script tag from the Bead's text reaches the page as markup");
	});

	void test("each count word agrees with its number, one and two included", async (t) => {
		const answer = { body: await sharedPage() };

		const oneOfEach: HubData = {
			...openedBeadData,
			counts: { projects: 1, ems: 1, runs: 1 },
			projects: openedBeadData.projects.map((project) => ({
				...project,
				run_count: 1,
				epic_managers: project.epic_managers.map((em) => ({ ...em, run_count: 1 })),
			})),
		};

		let current = oneOfEach;
		const page = await runPage(answer.body, () => current);
		assert.equal(page.counts.textContent, "1 project \u00b7 1 Epic Manager \u00b7 1 Run in motion", "one of each reads in the singular at the top of the page");
		const projectSection = page.sectionUnder(page.projects, "alpha \u00b7");
		assert.equal(projectSection.children[0]?.textContent ?? "", "alpha \u00b7 P0P1P2P3P4go \u00b7 1 EM \u00b7 1 Run", "and in a project's header");
		const emSection = page.sectionUnder(projectSection, "Mobile page \u00b7");
		assert.equal(emSection.children[0]?.textContent ?? "", "Mobile page \u00b7 1 Run", "and in an Epic Manager's header, headed by its Epic's title");

		// Two Epic Managers up in the same project: the project's header takes the
		// plural for its EM count too, not a bare '2 EM'.
		current = {
			...oneOfEach,
			counts: { projects: 1, ems: 2, runs: 2 },
			projects: oneOfEach.projects.map((project) => ({
				...project,
				em_count: 2,
				run_count: 2,
				epic_managers: [
					...project.epic_managers,
					{ epic: "fac-98", epic_title: "Second epic", label: "em-alpha-fac-98", run_count: 1, beads: [] },
				],
			})),
		};
		await page.refreshPage();
		assert.equal(page.sectionUnder(page.projects, "alpha \u00b7").children[0]?.textContent ?? "", "alpha \u00b7 P0P1P2P3P4go \u00b7 2 EMs \u00b7 2 Runs", "and two Epic Managers read in the plural in a project's header");
	});

	void test("an opened Epic Manager and Bead stay open across a refresh", async () => {
		const page = await runPage(await sharedPage(), () => openedBeadData);
		const sectionUnder = page.sectionUnder;
		const emSection = sectionUnder(sectionUnder(page.projects, "alpha \u00b7"), "Mobile page \u00b7");
		const beadSection = sectionUnder(emSection, "Running bead \u00b7");

		// The person opens the Epic Manager and its Bead; the next data arrives.
		emSection.open = true;
		beadSection.open = true;
		await page.refreshPage();
		assert.equal(sectionUnder(sectionUnder(page.projects, "alpha \u00b7"), "Mobile page \u00b7").open, true, "the Epic Manager section stays open across the refresh");
		assert.equal(sectionUnder(sectionUnder(sectionUnder(page.projects, "alpha \u00b7"), "Mobile page \u00b7"), "Running bead \u00b7").open, true, "and so does the Bead's");
	});

	void test("the hub server answers on the loopback address only", async (t) => {
		const hub = await shared();

		const other = Object.values(networkInterfaces())
			.flat()
			.find((each) => each !== undefined && each.family === "IPv4" && !each.internal);

		if (other === undefined) {return t.skip("this Mac has no address besides the loopback one");}

		const answered = await new Promise<boolean>((resolve) => {
			const socket = connect({ host: other.address, port: hub.port });
			socket.setTimeout(2000, () => {
				socket.destroy();
				resolve(false);
			});
			socket.on("connect", () => {
				socket.destroy();
				resolve(true);
			});
			socket.on("error", () => resolve(false));
		});

		assert.equal(answered, false, `nothing answers at ${other.address}:${hub.port}`);
	});
});


/** The key the page was served with, read out of the page the way the page's own script carries it. */
const pageKey = (body: string): string => {
	const match = /const ACTION_KEY = "([^"]+)"/.exec(body);
	assert.ok(match, "the page carries the key its actions are served with");

	return match[1] ?? "";
};

/** One fresh open Ask on a fresh Bead in a scratch project, asked by the pane named when one is given. */
const freshAsk = async (machine: Mac, repo: string, question: string, askingPane?: string): Promise<string> => {
	const id = bead(repo, ["--type=task", `--title=${question}`]);

	await runAsyncEnv(repo, factoryCommand, ["ask", id, "decision", question], askingPane ? { ...machine.env, FACTORY_PM_AGENT: askingPane } : machine.env);

	return id;
};

/**
 * The stand-in Archon's calls for one Run, one line each, as its log holds them:
 * proof a gate answer reached Archon, read per Run so two gate tests running at
 * once never read each other's line as their own (fac-as77.102).
 */
const archonCallsFor = (machine: Mac, run: string): Array<string> =>
	readFileSync(machine.archonCalls, "utf8").split("\n").filter((line) => {
		const fields = line.split(" ");

		return fields.includes(run) && (fields.includes("approve") || fields.includes("reject"));
	});

/** A guard that checks one Bead row as bd reads it back before the test reads its id. */
function isIdRow(value: unknown): value is { id: string } {
	return isRecord(value) && isText(value.id);
}

/**
 * Whether the scratch project's Beads still carry the open-Ask label, read
 * through `bd` alone: the one-label read `factory asks` makes for open Asks,
 * without its gate queue and answered list. A verification that an answer
 * landed reads this (with the Bead's comments and the stand-in Archon's calls
 * log, at the edges the answer itself touched) instead of paying a full
 * `factory asks` — two labelled lists, a comments read per Ask, and the gate
 * queue — to learn one Bead's state (fac-as77.102).
 */
const stillOpenAsk = async (repo: string, beadId: string): Promise<boolean> => {
	const stdout = await runAsync(repo, "bd", ["-C", repo, "list", "--all", "--label", "waiting-on-human", "--json", "--limit", "0", "--flat", "--brief"]);

	const parsed: unknown = JSON.parse(stdout);

	if (!Array.isArray(parsed) || !parsed.every(isIdRow)) {
		throw new Error("bd did not answer with its open-Ask Beads");
	}

	return parsed.some((row) => row.id === beadId);
};

/** A guard that checks one gate row in the stand-in Archon's queue before the test reads its Run. */
function isGateRow(value: unknown): value is { run: { id: string } } {
	return isRecord(value) && isRecord(value.run) && isText(value.run.id);
}

/**
 * The stand-in Archon's queue for gamma in an attention folder, as its file
 * holds it: every row a gate row, checked at the file's boundary the way a
 * parsed body is checked.
 */
const gateRows = (attention: string): Array<{ run: { id: string } }> => {
	const parsed: unknown = JSON.parse(readFileSync(join(attention, "gamma.json"), "utf8"));

	if (!isRecord(parsed) || !Array.isArray(parsed.items) || !parsed.items.every(isGateRow)) {
		throw new Error("the stand-in Archon queue did not hold its gate rows");
	}

	return parsed.items;
};

/** Whether the stand-in Archon's queue file still waits on the Run named. */
const gateStillWaits = (machine: Mac, run: string): boolean => gateRows(machine.attention).some((row) => row.run.id === run);

/** A guard that checks one comment row as bd reads it back before the test reads its text. */
function isCommentRow(value: unknown): value is { text: string } {
	return isRecord(value) && isText(value.text);
}

/** The comments on a Bead in a scratch repo, as bd reads them back. */
const commentsOn = async (repo: string, beadId: string): Promise<Array<string>> => {
	const stdout = await runAsync(repo, "bd", ["-C", repo, "comments", beadId, "--json"]);

	const parsed: unknown = JSON.parse(stdout);

	if (!Array.isArray(parsed) || !parsed.every(isCommentRow)) {
		throw new Error("bd did not answer with the Bead's comments");
	}

	return parsed.map((comment) => comment.text);
};

/** A guard that checks one Bead row as bd reads it back before the test reads its priority. */
function isPriorityRow(value: unknown): value is { id: string; priority: number } {
	return isRecord(value) && isText(value.id) && isNumber(value.priority);
}

/** One pane's file beside its Notices, its suffix included, or nothing when no file is there. */
const noticeFileFor = (machine: Mac, pane: string, suffix: string): string => {
	try {
		return readFileSync(join(machine.home, ".local", "share", "factory", "notices", `${pane}${suffix}`), "utf8");
	} catch {
		return "";
	}
};

/** One pane's Notice file on the scratch Mac, or nothing when no Notice was left for it. */
const noticeFor = (machine: Mac, pane: string): string => noticeFileFor(machine, pane, ".md");

/** One pane's held file on the scratch Mac, or nothing when no report waits there for its next session. */
const heldFor = (machine: Mac, pane: string): string => noticeFileFor(machine, pane, ".held");

type Hub = Awaited<ReturnType<typeof start>>;

/** One answer sent to the hub server the way the page sends it, with the headers given. */
const answerViaHub = (hub: Hub, payload: Record<string, JsonValue>, headers: Record<string, string>): Promise<Reply> =>
	hub.ask("/answer", "POST", JSON.stringify(payload), { "Content-Type": "application/json", ...headers });

/** One priority change sent to the hub server the way the page sends it, with the headers given. */
const priorityViaHub = (hub: Hub, payload: Record<string, JsonValue>, headers: Record<string, string>): Promise<Reply> =>
	hub.ask("/priority", "POST", JSON.stringify(payload), { "Content-Type": "application/json", ...headers });

/** One "go" sent to the hub server the way the page sends it, with the headers given. */
const goViaHub = (hub: Hub, payload: Record<string, JsonValue>, headers: Record<string, string>): Promise<Reply> =>
	hub.ask("/go", "POST", JSON.stringify(payload), { "Content-Type": "application/json", ...headers });

/** The global "go" sent to the hub server the way the page's top section sends it, with the headers given. */
const goAllViaHub = (hub: Hub, headers: Record<string, string>): Promise<Reply> =>
	hub.ask("/go-all", "POST", "{}", { "Content-Type": "application/json", ...headers });

/** One priority-floor change sent to the hub server the way the page's global control sends it, with the headers given. */
const floorViaHub = (hub: Hub, payload: Record<string, JsonValue>, headers: Record<string, string>): Promise<Reply> =>
	hub.ask("/floor", "POST", JSON.stringify(payload), { "Content-Type": "application/json", ...headers });

/** A root Bead's priority as bd reads it back in a scratch repo. */
const priorityOfRoot = async (repo: string, rootId: string): Promise<number> => {
	const stdout = await runAsync(repo, "bd", ["-C", repo, "list", "--all", "--json", "--limit", "0"]);

	const parsed: unknown = JSON.parse(stdout);

	if (!Array.isArray(parsed) || !parsed.every(isPriorityRow)) {
		throw new Error("bd did not answer with its Beads");
	}

	const found = parsed.find((each) => each.id === rootId);
	assert.ok(found, "the root Bead is in the project's Beads");

	return found.priority;
};

/** One "go" for a project below the priority floor: refused, claiming its Project Manager was not told, and leaving its Notice and held files exactly as they were. Whether its Manager stands running is the caller's setup, told in the test's own words. */
const assertBelowFloorGoRefused = async (machine: Mac, hub: Hub, project: string): Promise<void> => {
	const page = await hub.ask("/");
	const pane = `pm-${project}`;
	const noticeBefore = noticeFor(machine, pane);
	const heldBefore = heldFor(machine, pane);

	// One go, never resent: a go the server judged at or above the floor under
	// load is fac-as77.108, a server bug this test must fail on rather than hide
	// by asking again. Its suite is serial, so no neighbour's action races it.
	const reply = await goViaHub(hub, { project }, { "X-Hub-Key": pageKey(page.body) });

	assert.equal(reply.status, 409, reply.body);
	assert.match(reply.body, /below the priority floor/, "the answer names the priority floor");
	assert.doesNotMatch(reply.body, /has the get-to-work Notice/, `the answer does not claim ${project}'s Project Manager was told`);
	assert.equal(noticeFor(machine, pane), noticeBefore, `no Notice was left for ${project}'s Project Manager`);
	assert.equal(heldFor(machine, pane), heldBefore, `no Notice was held for ${project}'s next session either: the go changed nothing`);
};

/** Every element under a root, the root included, in document order. */
const walkPage = (root: PageElement): Array<PageElement> =>
	[root, ...Array.from(root.children).flatMap((child) => walkPage(child))];

void describe("Asks and demo videos in the page data", { concurrency: 4 }, () => {
	void test("every open Ask shows in full in the data, at the project or Epic Manager it belongs to", async () => {
		const data = await sharedDataParsed();
		const gamma = data.projects.find((each) => each.project === "gamma");
		assert.ok(gamma, "gamma has a section");
		// Gamma's gates come first, then its Bead Ask, each word for word as factory asks
		// gives it, demo links included: every gated Run with its video, and the
		// decision Ask its Project Manager put in, asking pane and all. The expected
		// list is built from the same gate questions the fixture wrote, with each
		// Run's own Bead beside it, so a gate added to the fixture appears here too.

		const machine = await macReady();

		const expectedGammaAsks = [
			...machine.gates.map((gate) => ({ bead: machine.gateBead(gate.run), run: gate.run, kind: "gate", question: gate.question, video: gateVideo(gate.run), asking_pane: "pm-gamma" })),
			{ bead: machine.gammaBead, run: null, kind: "decision", question: gammaQuestion, video: null, asking_pane: "pm-gamma" },
		];

		assert.deepEqual(
			gamma.asks.map((ask) => ({ bead: ask.bead, run: ask.run, kind: ask.kind, question: ask.question, video: ask.video, asking_pane: ask.asking_pane })),
			expectedGammaAsks,
		);
		assert.deepEqual(gamma.asks.length, expectedGammaAsks.length, "no open Ask of gamma's is left out");
		// Alpha's Ask was asked by its Epic Manager pane, so it sits under that Epic
		// Manager, not at the project's level, and alpha's own level carries none.
		const alpha = data.projects.find((each) => each.project === "alpha");
		assert.ok(alpha, "alpha has a section");
		assert.deepEqual(alpha.asks, [], "alpha's Epic Manager Ask is not repeated at the project level");
		assert.deepEqual(
			alpha.epic_managers[0]?.asks.map((ask) => ({ bead: ask.bead, run: ask.run, kind: ask.kind, question: ask.question, video: ask.video, asking_pane: ask.asking_pane })),
			[{ bead: machine.alphaEpic, run: null, kind: "decision", question: alphaAskQuestion, video: null, asking_pane: "em-alpha-fac-99" }],
		);
	});

	void test("the hub server serves a demo video from the demos folder, with the range a player asks for, and refuses a path that leaves the folder", async () => {
		const hub = await shared();

		const served = await hub.ask("/demos/run-gate-1.mp4");
		assert.equal(served.status, 200, "the demo in the demos folder is fetched through the hub server");
		assert.equal(served.body, "video\n", "with the file's own bytes");
		assert.match(String(served.headers["content-type"]), /video\/mp4/, "as a video, so a player can take it");

		// Safari on iPhone plays an mp4 only from a server answering Range with 206,
		// the rule bin/demos-serve already follows for the published demos.
		const ranged = await hub.ask("/demos/run-gate-1.mp4", "GET", undefined, { Range: "bytes=0-4" });
		assert.equal(ranged.status, 206, "a Range request is answered with that part of the file");
		assert.equal(ranged.headers["content-range"], "bytes 0-4/6", "naming the bytes served");
		assert.equal(ranged.body, "video", "and only those bytes");

		// The demos folder is the whole of what this route publishes: a path climbing
		// out of it, written plainly or encoded, reaches nothing outside it.
		for (const escape of ["/demos/../profile", "/demos/%2e%2e/%2e%2e/config/factory/profile", "/demos/..%2f..%2fconfig%2ffactory%2fprofile", "/demos//etc/passwd", "/demos/a%00.mp4"]) {
			const refused = await hub.ask(escape);
			assert.equal(refused.status, 404, `${escape} is refused`);
			assert.doesNotMatch(refused.body, /DEMOS_URL|root:/, "and answers with nothing from outside the demos folder");
		}

		const missing = await hub.ask("/demos/no-such-run.mp4");
		assert.equal(missing.status, 404, "a video that is not in the folder is not found, never an error page");
	});

	void test("a gate whose video has no published address is served by the hub server itself, a landing Ask naming a video in a subfolder of the demos folder plays it from that subfolder, and a landing Ask naming a missing video shows its video gone", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);
		const profilePath = join(machine.home, ".config", "factory", "profile");
		const profileAsInstalled = readFileSync(profilePath, "utf8");
		const gammaEnvPath = join(machine.repos.gamma, ".archon", ".env");
		const gammaEnvAsInstalled = readFileSync(gammaEnvPath, "utf8");
		const demosDir = join(machine.home, ".local", "share", "factory", "demos");
		const askedBeads: Array<string> = [];

		const answerCleanup = (): void => {
			for (const id of askedBeads) {
				spawnSync(factoryCommand, ["answer", id, "yes"], { cwd: machine.repos.gamma, encoding: "utf8", env: machine.env });
			}
		};

		t.after(() => {
			writeFileSync(profilePath, profileAsInstalled);
			writeFileSync(gammaEnvPath, gammaEnvAsInstalled);
			rmSync(join(demosDir, "sub"), { recursive: true, force: true });
			answerCleanup();
		});

		// A landing Ask whose question names a video in the demos folder: the page
		// must be able to play it even though the Ask carries no published address.
		const landingOn = (name: string): string => {
			const id = bead(machine.repos.gamma, ["--type=task", `--title=${name}`]);
			askedBeads.push(id);

			const asked = spawnSync(factoryCommand, ["ask", id, "landing", `Land it? Watch the demo at ${join(demosDir, name)} first.`], {
				cwd: machine.repos.gamma,
				encoding: "utf8",
				env: machine.env,
			});

			assert.equal(asked.status, 0, asked.stderr || asked.stdout);

			return id;
		};

		mkdirSync(join(demosDir, "sub"), { recursive: true });
		writeFileSync(join(demosDir, "sub", "run-sub.mp4"), "video\n");
		const presentLanding = landingOn("run-gate-1.mp4");
		const subLanding = landingOn("sub/run-sub.mp4");
		const missingLanding = landingOn("run-gone.mp4");
		// No published address on this Mac: the Profile names no DEMOS_URL, so
		// `factory asks` gives a gate no video link, and the hub server must serve
		// the file itself for the gate's player.
		writeFileSync(profilePath, profileAsInstalled.replace(/^DEMOS_URL=.*\n/m, ""));
		assert.doesNotMatch(readFileSync(profilePath, "utf8"), /^DEMOS_URL=/m, "the Profile names no published address for the demos");
		// One demos folder serves both halves of the page: the folder the page data
		// looks in and the folder the hub server serves must be the same folder, so
		// a project naming another folder in its .env must not move either half away
		// from the Factory's demos folder both halves share.
		writeFileSync(gammaEnvPath, `${gammaEnvAsInstalled}FACTORY_DEMOS=${join(demosDir, "elsewhere")}\n`);

		// One fresh build now that the Profile and asks stand as this test put them
		// reads the same data a live server would build on its next poll, instead of
		// polling the server's cache until its background rebuild lands.
		const gammaAsks: Array<HubAsk> = (await freshData()).projects.find((each) => each.project === "gamma")?.asks ?? [];

		const gate = gammaAsks.find((ask) => ask.run === "run-gate-1");
		assert.equal(gate?.video, "demos/run-gate-1.mp4", "the gate's unpublished video is addressed through the hub server");
		assert.equal(gate?.video_gone, false, "and it is there, not gone");
		assert.equal(gammaAsks.find((ask) => ask.bead === presentLanding)?.video, "demos/run-gate-1.mp4", "a landing Ask naming a video in the folder plays it the same way, from the one demos folder even though gamma's .env names another");
		assert.equal(gammaAsks.find((ask) => ask.bead === subLanding)?.video, "demos/sub/run-sub.mp4", "a landing Ask naming a video in a subfolder keeps that subfolder in its address");
		const servedSub = await hub.ask("/demos/sub/run-sub.mp4");
		assert.equal(servedSub.status, 200, "and the hub server serves that subfolder video at the address the page offers");
		assert.equal(servedSub.body, "video\n");
		const servedGate = await hub.ask("/demos/run-gate-1.mp4");
		assert.equal(servedGate.status, 200, "and the gate video the data offers is fetched from that same folder");
		const gone = gammaAsks.find((ask) => ask.bead === missingLanding);
		assert.equal(gone?.video, null, "a landing Ask naming a video that is not in the folder carries no player source");
		assert.equal(gone?.video_gone, true, "and is marked gone, so the page says so plainly");
	});
});


/**
 * One fresh build's data and the Ask it carries on the Bead named, in the project
 * named: the Ask was put in a moment ago, so a fresh build reads it where a live
 * server's cached build might still show the moment before it (fac-as77.102).
 */
const dataWithAsk = async (project: string, beadId: string): Promise<{ data: HubData; ask: HubAsk }> => {
	const data = await freshData();
	const found = data.projects.find((each) => each.project === project)?.asks.find((ask) => ask.bead === beadId);
	assert.ok(found, `the data shows an Ask on ${beadId} in ${project}`);

	return { data, ask: found };
};

void describe("the page rendering Asks", { concurrency: 8 }, () => {
	void test("on the page an Ask shows in full and never collapsed, at its project or Epic Manager, and its controls send the answer the person gave", async (t) => {
		const answer = { body: await sharedPage() };
		assert.match(answer.body, /white-space:\s*pre-wrap/, "a long question keeps its lines on the page");
		assert.match(answer.body, /overflow-wrap:\s*anywhere/, "and wraps inside the page's width rather than running off it");
		const gateAsk: HubAsk = { bead: "alpha-1", run: "run-gate-1", kind: "gate", question: gateQuestion1, video: gateVideo("run-gate-1"), asking_pane: "pm-alpha" };
		const emAsk: HubAsk = { bead: "fac-99", run: null, kind: "decision", question: alphaAskQuestion, video: null, asking_pane: "em-alpha-fac-99" };

		const data: HubData = {
			counts: { projects: 1, ems: 1, runs: 0 },
			projects: [{
				project: "alpha",
				priority: 2,
				em_count: 1,
				run_count: 0,
				asks: [gateAsk],
				epic_managers: [{ epic: "fac-99", epic_title: "Mobile page", label: "em-alpha-fac-99", run_count: 0, asks: [emAsk], beads: [] }],
			}],
		};

		const page = await runPage(answer.body, () => data);
		const projectSection = page.sectionUnder(page.projects, "alpha \u00b7");
		const emSection = page.sectionUnder(projectSection, "Mobile page \u00b7");
		assert.equal(projectSection.open, true, "the project section holding an Ask starts open, so the question is seen on first load");
		assert.equal(emSection.open, true, "and so does the Epic Manager section holding one");

		// Each Ask is a plain block at the level it belongs to: not a collapsible
		// section of its own, so nothing about it starts shut.

		const projectAsk = directAsk(projectSection, gateQuestion1);
		assert.equal(projectAsk.tagName, "div", "a project-level Ask is a plain block, never a collapsible section");
		const emAskBlock = directAsk(emSection, alphaAskQuestion);
		assert.equal(emAskBlock.tagName, "div", "an Epic Manager Ask is a plain block too");
		assert.ok(walkPage(projectAsk).some((each) => each.textContent === gateQuestion1), "the gate's question shows word for word");
		assert.ok(walkPage(emAskBlock).some((each) => each.textContent === alphaAskQuestion), "and the Epic Manager's question shows word for word");
		const videoLink = walkPage(projectAsk).find((each) => each.tagName === "a");
		assert.ok(videoLink, "the gate's demo link is on the page");
		assert.equal(videoLink.href, gateVideo("run-gate-1"), "pointing at the gate's demo video");

		// One tap on Yes answers the gate with the word yes, carrying the key the page
		// was served with, exactly as the typed box answers the Epic Manager's Ask.
		const buttonIn = (block: PageElement, label: string): PageElement => {
			const found = walkPage(block).find((each) => each.tagName === "button" && each.textContent === label);
			assert.ok(found, `a ${label} button is in the Ask block`);

			return found;
		};

		await buttonIn(projectAsk, "Yes").onclick?.();
		assert.equal(page.sentToServer.length, 1, "tapping Yes sent one answer");
		assert.deepEqual(JSON.parse(page.sentToServer[0]?.body ?? ""), { project: "alpha", bead: "alpha-1", run: "run-gate-1", answer: "yes" });
		assert.equal(page.sentToServer[0]?.headers["X-Hub-Key"], pageKey(answer.body), "carrying the key the page was served with");
		const typed = boxIn(emAskBlock, "the Epic Manager's Ask carries a box for a typed answer");
		typed.value = "Start it Tuesday.";
		await buttonIn(emAskBlock, "Answer").onclick?.();
		assert.equal(page.sentToServer.length, 2, "answering in the box sent a second answer");
		assert.deepEqual(JSON.parse(page.sentToServer[1]?.body ?? ""), { project: "alpha", bead: "fac-99", run: null, answer: "Start it Tuesday." });
	});

	void test("on the page a plain Ask and each grilling card takes its answer in a multi-line box holding several lines", async (t) => {
		const answer = { body: await sharedPage() };
		const plainPage = await runPage(answer.body, () => grillingData({ ...grillingAsk, question: "Which feed ships first?" }));
		const plainBlock = askBlockOf(plainPage, "Which feed ships first?");
		const plainBox = boxIn(plainBlock, "the plain Ask carries its box for a typed answer");
		assert.equal(plainBox.tagName, "textarea", "the plain Ask's answer box is a multi-line textarea, not a single-line input");
		assert.ok(plainBox.rows >= 3, "and it holds several lines at once");
		assert.equal(walkPage(plainBlock).filter((each) => each.tagName === "input").length, 0, "and no single-line input remains for the typed answer");

		const { block } = await grillingPage();
		const cards = withClass(block, "grilling-question");
		assert.equal(cards.length, 3, "the round shows its three cards");

		for (const card of cards) {
			const cardBox = boxIn(card, "each grilling card carries its box for its own answer");
			assert.equal(cardBox.tagName, "textarea", "each grilling card's answer box is a multi-line textarea");
			assert.ok(cardBox.rows >= 3, "and it holds several lines at once");
		}

		assert.equal(walkPage(block).filter((each) => each.tagName === "input").length, 0, "and no single-line input remains on any card");
	});

	void test("on a wide screen the page grows beyond the phone cap, and its answer boxes grow with it", async (t) => {
		const answer = { body: await sharedPage() };
		assert.match(answer.body, /body\s*\{[^}]*max-width:\s*720px/, "a narrow screen keeps the 720px phone cap");
		const wideRule = /@media \(min-width:\s*(\d+)px\)[\s\S]*?body\s*\{[^}]*max-width:\s*(\d+)px/.exec(answer.body);
		assert.ok(wideRule, "a wide-screen rule widens the page");
		assert.ok(Number(wideRule[1]) > 720, "and it asks for a screen wider than the phone cap before it widens");
		assert.ok(Number(wideRule[2]) > 720, "and the widened page uses room beyond the 720px cap");
		assert.match(answer.body, /\.ask textarea\s*\{[^}]*width:\s*100%/, "and an answer box fills the page's width, so it grows wider with the page on a wide screen");
	});

	void test("a gate and a landing Ask each play their demo video on the page, with the link kept under the player", async (t) => {
		const answer = { body: await sharedPage() };
		const landingQuestion = "Land the Epic? The demo shows the new page.";
		const gateAsk: HubAsk = { bead: "alpha-1", run: "run-gate-1", kind: "gate", question: gateQuestion1, video: gateVideo("run-gate-1"), asking_pane: "pm-alpha" };
		const landingAsk: HubAsk = { bead: "fac-99", run: null, kind: "landing", question: landingQuestion, video: "demos/epic-demo.mp4", asking_pane: "pm-alpha" };

		const data: HubData = {
			counts: { projects: 1, ems: 0, runs: 0 },
			projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [gateAsk, landingAsk], epic_managers: [] }],
		};

		const page = await runPage(answer.body, () => data);

		for (const [ask, question] of [[gateAsk, gateQuestion1], [landingAsk, landingQuestion]] as const) {
			const block = askBlockOf(page, question);
			const player = walkPage(block).find((each) => each.tagName === "video");
			assert.ok(player, `the ${ask.kind} Ask carries a video player under its question`);
			assert.ok(ask.video, `the ${ask.kind} Ask carries a video address`);
			assert.equal(player.src, pageAddress(ask.video), "whose source is the Ask's video address, read back resolved as a browser reads it");
			assert.equal(player.controls, true, "with controls the person can tap");
			assert.equal(player.playsInline, true, "playing inline on iPhone Safari rather than taking the whole screen");
			assert.equal(player.attrs["playsinline"], "", "and the playsinline attribute Safari reads");
			assert.notEqual(player.autoplay, true, "with no autoplay");
			assert.equal(player.attrs["autoplay"], undefined, "and no autoplay attribute either");
			const link = walkPage(block).find((each) => each.tagName === "a");
			assert.ok(link, `the ${ask.kind} Ask keeps its link beside the player`);
			assert.equal(link.href, pageAddress(ask.video), "pointing at the same video, for a screen that cannot play it");
			const elements = walkPage(block);
			const questionAt = elements.findIndex((each) => each.tagName === "p" && each.textContent === question);
			assert.ok(questionAt >= 0 && questionAt < elements.indexOf(player), "the player stands under the question");
			assert.ok(elements.indexOf(player) < elements.indexOf(link), "and the link stands under the player");
			assert.ok(elements.indexOf(player) < elements.findIndex((each) => each.tagName === "textarea"), "and the player stands under the question, before the box for typed words");
		}
	});

	void test("a missing demo video shows a plain line saying it is gone, never an error", async (t) => {
		const answer = { body: await sharedPage() };
		const goneLine = "This demo video is gone.";

		const dataWith = (ask: HubAsk): HubData => ({
			counts: { projects: 1, ems: 0, runs: 0 },
			projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [ask], epic_managers: [] }],
		});

		// The data already knows the file is gone: the page says so plainly and
		// offers no player pointing at nothing.
		const goneAsk: HubAsk = { bead: "fac-99", run: null, kind: "landing", question: "Land it?", video: null, video_gone: true, asking_pane: "pm-alpha" };
		const gonePage = await runPage(answer.body, () => dataWith(goneAsk));
		const goneBlock = askBlockOf(gonePage, "Land it?");
		assert.ok(walkPage(goneBlock).some((each) => each.textContent === goneLine && each.hidden === false), "the plain line shows where the video would play");
		assert.equal(walkPage(goneBlock).some((each) => each.tagName === "video" && !each.hidden), false, "and no player is offered for a missing file");

		// The file was there when the data was built and is gone by the time the
		// player asks for it: the failed load shows the same plain line.
		const gateAsk: HubAsk = { bead: "alpha-1", run: "run-gate-1", kind: "gate", question: gateQuestion1, video: gateVideo("run-gate-1"), asking_pane: "pm-alpha" };
		const page = await runPage(answer.body, () => dataWith(gateAsk));
		const block = askBlockOf(page, gateQuestion1);
		const player = walkPage(block).find((each) => each.tagName === "video");
		assert.ok(player, "the gate Ask carries a player");
		const line = walkPage(block).find((each) => each.textContent === goneLine);
		assert.ok(line, "and carries the plain line for a video that cannot be played");
		assert.equal(line.hidden, true, "hidden while the video can play");
		assert.ok(player.onerror, "the player reports a failed load");
		player.onerror();
		assert.equal(line.hidden, false, "so the failed load shows the plain line, never an error");
	});

	void test("a refresh does not restart a demo video the page is already showing, and does not hide its gone line", async (t) => {
		const answer = { body: await sharedPage() };
		// The hub server's own address is relative, and a browser reads a video's
		// src back resolved against the page: comparing the resolved src with the
		// relative address would reload the video on every refresh.
		const landingAsk: HubAsk = { bead: "fac-99", run: null, kind: "landing", question: "Land it?", video: "demos/epic-demo.mp4", asking_pane: "pm-alpha" };

		const data: HubData = {
			counts: { projects: 1, ems: 0, runs: 0 },
			projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [landingAsk], epic_managers: [] }],
		};

		const page = await runPage(answer.body, () => data);
		const block = askBlockOf(page, "Land it?");
		const player = walkPage(block).find((each) => each.tagName === "video");
		assert.ok(player, "the landing Ask carries a player");
		const line = walkPage(block).find((each) => each.textContent === "This demo video is gone.");
		assert.ok(line, "and carries the plain line for a video that cannot be played");
		assert.equal(player.src, "http://hub.test/demos/epic-demo.mp4", "its source reads back resolved, as a browser resolves a relative address");
		assert.equal(player.srcLoads, 1, "loaded once when it first shows");
		assert.ok(player.onerror, "the player reports a failed load");
		player.onerror();
		assert.equal(line.hidden, false, "the failed load shows the plain line");
		await page.refreshPage();
		assert.equal(player.srcLoads, 1, "the refresh does not load the same video again, which would restart it");
		assert.equal(line.hidden, false, "and the refresh does not hide the gone line again");
	});


	void test("a spec-review Ask shows its Epic's Spec as Markdown under its question, collapsed to its first section with the rest behind a tap", async (t) => {
		const machine = await macReady();

		// The Spec an Epic carries in its description, in three sections the way a Spec
		// is written: a problem, a solution and how it is tested.
		const spec = [
			"## Problem Statement",
			"",
			"The page needs **one** place for what waits.",
			"",
			"## Solution",
			"",
			"Show the Spec right under the question, with `code` in it.",
			"",
			"## Testing Decisions",
			"",
			"A test drives the page the way a browser does.",
		].join("\n");

		const epic = bead(machine.repos.alpha, ["--type=epic", "--title=Spec review epic", `--parent=${machine.alphaRoot}`, `--description=${spec}`]);

		const asked = spawnSync(factoryCommand, ["ask", epic, "spec-review", "Approve this Spec?"], {
			cwd: machine.repos.alpha,
			encoding: "utf8",
			env: machine.env,
		});

		assert.equal(asked.status, 0, asked.stderr || asked.stdout);
		t.after(() => {
			spawnSync(factoryCommand, ["answer", epic, "yes"], { cwd: machine.repos.alpha, encoding: "utf8", env: machine.env });
		});

		const { data, ask } = await dataWithAsk("alpha", epic);
		assert.equal(ask.kind, "spec-review", "the Ask rides along in the page's data as a spec-review Ask");
		assert.equal(ask.spec, spec, "carrying its Epic's description whole, as the Spec it is");

		const page = await runPage(await sharedPage(), () => data);
		const block = askBlockOf(page, "Approve this Spec?");
		assert.ok(walkPage(block).some((each) => each.tagName === "p" && each.textContent === "Approve this Spec?"), "its question shows word for word above the Spec");
		const visible = shownText(block);
		assert.ok(visible.includes("Problem Statement"), "the Spec's first section shows under the question");
		assert.ok(visible.includes("The page needs one place for what waits."), "with its words showing");
		assert.doesNotMatch(visible, /\*\*/, "and its Markdown renders instead of showing asterisks");
		assert.doesNotMatch(visible, /`/, "and no backtick from its Markdown shows");
		assert.match(shownHtml(block), /<strong>one<\/strong>/, "bold in the first section renders as Markdown");
		assert.match(shownHtml(block), /<h2>Problem Statement<\/h2>/, "and its heading renders as a heading");
		const rest = walkPage(block).find((each) => each.tagName === "details");
		assert.ok(rest, "the rest of the Spec stands behind a tap of its own");
		assert.equal(rest.open, false, "collapsed, so only the first section shows until the person taps");
		const summary = Array.from(rest.children).find((each) => each.tagName === "summary");
		assert.ok(summary && shownText(summary).includes("rest"), "its summary invites the tap that opens the rest");
		assert.ok(shownText(rest).includes("Solution"), "the collapsed part holds the second section");
		assert.ok(shownText(rest).includes("Show the Spec right under the question"), "with its words");
		assert.ok(shownText(rest).includes("Testing Decisions"), "and the third section with it");
		assert.ok(shownText(rest).includes("A test drives the page the way a browser does."), "with its words too");
		assert.ok(!shownText(rest).includes("Problem Statement"), "and none of the first section is folded away with the rest");
		assert.match(shownHtml(block), /<code>code<\/code>/, "code in the rest renders as Markdown too, ready for the tap");
		buttonIn(block, "Yes");
		boxIn(block, "the spec-review Ask still carries its box for typed words");
	});

	void test("a landing Ask shows its Epic's closed Beads one line each, the change its question names, and its demo video", async (t) => {
		const machine = await macReady();
		const epic = bead(machine.repos.alpha, ["--type=epic", "--title=Landing review epic", `--parent=${machine.alphaRoot}`, "--description=The Epic being landed."]);
		const closedOne = bead(machine.repos.alpha, ["--type=task", "--title=Closed one work", `--parent=${epic}`]);
		const closedTwo = bead(machine.repos.alpha, ["--type=task", "--title=Closed two work", `--parent=${epic}`]);
		const openOne = bead(machine.repos.alpha, ["--type=task", "--title=Open landing work", `--parent=${epic}`]);
		const nestedClosed = bead(machine.repos.alpha, ["--type=task", "--title=Nested closed work", `--parent=${closedOne}`]);
		const unrelatedClosed = bead(machine.repos.alpha, ["--type=task", "--title=Unrelated closed work"]);

		for (const id of [nestedClosed, closedOne, closedTwo, unrelatedClosed]) {
			runOrFail(machine.repos.alpha, "bd", ["close", id]);
		}

		// The question as a Project Manager puts a landing: the change named in it and
		// the demo video in this Mac's demos folder, both as given there.
		const demosDir = join(machine.home, ".local", "share", "factory", "demos");
		const changeAddress = "https://example.test/pull/42";
		const question = `Land the Landing review epic? The change is ${changeAddress}. Watch the demo at ${join(demosDir, "run-gate-1.mp4")} first.`;

		const asked = spawnSync(factoryCommand, ["ask", epic, "landing", question], {
			cwd: machine.repos.alpha,
			encoding: "utf8",
			env: machine.env,
		});

		assert.equal(asked.status, 0, asked.stderr || asked.stdout);
		t.after(() => {
			spawnSync(factoryCommand, ["answer", epic, "yes"], { cwd: machine.repos.alpha, encoding: "utf8", env: machine.env });
		});

		const { data, ask } = await dataWithAsk("alpha", epic);
		assert.equal(ask.kind, "landing", "the Ask rides along in the page's data as a landing Ask");
		assert.equal(ask.spec, "", "and it carries no Spec: that context belongs to a spec-review Ask");
		assert.deepEqual(
			ask.closed_beads,
			[
				{ id: closedOne, title: "Closed one work" },
				{ id: closedTwo, title: "Closed two work" },
			],
			"carrying its Epic's closed Beads, by title with id each",
		);
		assert.equal(ask.video, "demos/run-gate-1.mp4", "and the demo its question names, addressed through the hub server the way a gate's is");

		const page = await runPage(await sharedPage(), () => data);
		const block = askBlockOf(page, "Land the Landing review epic?");
		const lines = withClass(block, "closed-beads");
		assert.equal(lines.length, 1, "the closed Beads stand together under the question");
		const shownLines = Array.from(lines[0]?.children ?? []).map((each) => each.textContent);
		assert.deepEqual(
			shownLines,
			[`Closed one work \u00b7 ${closedOne}`, `Closed two work \u00b7 ${closedTwo}`],
			"one line each, by title with its id",
		);
		assert.ok(!shownText(block).includes("Open landing work") && !shownText(block).includes(openOne), "an open Bead under the Epic is not listed as done");
		assert.ok(!shownText(block).includes("Nested closed work"), "a Bead under one of the Epic's Beads is that Bead's work, not the Epic's");
		assert.ok(!shownText(block).includes("Unrelated closed work"), "and a closed Bead elsewhere is not this Epic's to land");
		const anchors = walkPage(block).filter((each) => each.tagName === "a");
		const changeLink = anchors.find((each) => each.href === pageAddress(changeAddress));
		assert.ok(changeLink, "the address of the change, as given in the question, stands as its own link");
		assert.equal(changeLink.textContent, changeAddress, "spelling the address exactly as the question gives it");
		const player = walkPage(block).find((each) => each.tagName === "video");
		assert.ok(player, "its demo video plays under the question, the way a gate's does");
		assert.equal(player.src, pageAddress("demos/run-gate-1.mp4"), "from the address the Ask carries");
		assert.equal(player.controls, true, "with controls the person can tap");
		const elements = walkPage(block);
		assert.ok(elements.indexOf(lines[0]) < elements.indexOf(changeLink), "the closed Beads stand ahead of the change's address");
		assert.ok(elements.indexOf(changeLink) < elements.indexOf(player), "and the change's address ahead of the video");
		assert.ok(elements.indexOf(player) < elements.findIndex((each) => each.tagName === "textarea"), "and the video ahead of the box for typed words");
		buttonIn(block, "Yes");
		boxIn(block, "the landing Ask still carries its box for typed words");
	});

	void test("a landing Ask whose question names only the change's branch shows that branch as plain text under its closed Beads", async (t) => {
		const machine = await macReady();
		const epic = bead(machine.repos.alpha, ["--type=epic", "--title=Branch-only landing epic", `--parent=${machine.alphaRoot}`, "--description=The Epic being landed from its branch."]);
		// The Epic's branch, as an Epic Manager's worktree stands on it and its label names it: the change a squash landing carries, with no pull request opened for it.
		const branch = `${epic}-branch-only-landing`;
		runOrFail(machine.repos.alpha, "bd", ["update", epic, "--add-label", `epic-branch:${branch}`]);
		const closedOne = bead(machine.repos.alpha, ["--type=task", "--title=Closed branch work", `--parent=${epic}`]);
		runOrFail(machine.repos.alpha, "bd", ["close", closedOne]);
		// The question as a Project Manager puts a squash landing: the Epic's branch named in it as plain words, no address for the change, and the demo video in this Mac's demos folder.
		const demosDir = join(machine.home, ".local", "share", "factory", "demos");
		const question = `Land the Branch-only landing epic? The closed work passed every check. The change is on branch ${branch}. Watch the demo at ${join(demosDir, "run-gate-2.mp4")} first.`;

		const asked = spawnSync(factoryCommand, ["ask", epic, "landing", question], {
			cwd: machine.repos.alpha,
			encoding: "utf8",
			env: machine.env,
		});

		assert.equal(asked.status, 0, asked.stderr || asked.stdout);
		t.after(() => {
			spawnSync(factoryCommand, ["answer", epic, "yes"], { cwd: machine.repos.alpha, encoding: "utf8", env: machine.env });
		});

		const { data, ask } = await dataWithAsk("alpha", epic);
		assert.equal(ask.kind, "landing", "the Ask rides along in the page's data as a landing Ask");
		assert.equal(ask.change_branch, branch, "carrying its Epic's branch from the Epic's own label, the branch its question names");
		assert.equal(ask.video, "demos/run-gate-2.mp4", "and the demo its question names, addressed through the hub server the way a gate's is");

		const page = await runPage(await sharedPage(), () => data);
		const block = askBlockOf(page, "Land the Branch-only landing epic?");
		const lines = withClass(block, "closed-beads");
		assert.equal(lines.length, 1, "the closed Beads stand together under the question, as for a landing with a pull request");
		assert.deepEqual(
			Array.from(lines[0]?.children ?? []).map((each) => each.textContent),
			[`Closed branch work \u00b7 ${closedOne}`],
			"one line for the closed Bead, by title with its id",
		);
		const changeLines = withClass(block, "change-address");
		assert.equal(changeLines.length, 1, "the change's branch stands on its own line under the closed Beads, though the question gives it no address to link");
		assert.equal(changeLines[0]?.textContent, `Change: ${branch}`, "spelling the branch exactly as the question gives it");
		assert.equal(walkPage(changeLines[0]).some((each) => each.tagName === "a"), false, "as plain text, there being no address for it to link to");
		const player = walkPage(block).find((each) => each.tagName === "video");
		assert.ok(player, "its demo video plays under the question, the way a gate's does");
		assert.equal(player.src, pageAddress("demos/run-gate-2.mp4"), "from the address the Ask carries");
		const elements = walkPage(block);
		assert.ok(elements.indexOf(lines[0]) < elements.indexOf(changeLines[0]), "the closed Beads stand ahead of the change's branch");
		assert.ok(elements.indexOf(changeLines[0]) < elements.indexOf(player), "and the change's branch ahead of the video");
		buttonIn(block, "Yes");
		boxIn(block, "the landing Ask still carries its box for typed words");
	});

	void test("a promotion Ask shows develop as the change, though its root Bead names no branch", async (t) => {
		const machine = await macReady();
		// A promotion is a landing Ask on the project's root Bead (fac-as77.1.5): no Epic stands behind it to label a branch, and its question names the branch it promotes bare, with no word "branch" and no address for it.
		const question = "Promote develop onto main? It carries the landed Epics, and every check passed. Land it?";

		const asked = spawnSync(factoryCommand, ["ask", machine.alphaRoot, "landing", question], {
			cwd: machine.repos.alpha,
			encoding: "utf8",
			env: machine.env,
		});

		assert.equal(asked.status, 0, asked.stderr || asked.stdout);
		t.after(() => {
			spawnSync(factoryCommand, ["answer", machine.alphaRoot, "yes"], { cwd: machine.repos.alpha, encoding: "utf8", env: machine.env });
		});

		const { data, ask } = await dataWithAsk("alpha", machine.alphaRoot);
		assert.equal(ask.kind, "landing", "the Ask rides along in the page's data as a landing Ask");
		assert.equal(ask.change_branch, "develop", "carrying develop, the branch a promotion moves onto main, its root Bead naming no branch of its own");

		const page = await runPage(await sharedPage(), () => data);
		const block = askBlockOf(page, "Promote develop onto main?");
		const changeLines = withClass(block, "change-address");
		assert.equal(changeLines.length, 1, "the branch the question names stands on its own line under it, though the question gives it no address to link");
		assert.equal(changeLines[0]?.textContent, "Change: develop", "spelling the branch exactly as the question gives it");
		assert.equal(walkPage(changeLines[0]).some((each) => each.tagName === "a"), false, "as plain text, there being no address for it to link to");
		buttonIn(block, "Yes");
		boxIn(block, "the promotion Ask still carries its box for typed words");
	});

	void test("a landing Ask whose question names a branch in plain words shows it, though no label names it", async (t) => {
		const answer = { body: await sharedPage() };

		// No epic-branch label stands behind this landing Ask, so the branch it carries is empty: the branch its question names in plain words is the change it shows.
		const ask: HubAsk = {
			bead: "fac-99",
			run: null,
			kind: "landing",
			question: "Land the plain-words landing epic? The change is on branch fac-99-plain-words-landing. Land it?",
			video: null,
			asking_pane: "pm-alpha",
			spec: "",
			closed_beads: [{ id: "fac-98", title: "Closed plain-words work" }],
			change_branch: "",
		};

		const data: HubData = {
			counts: { projects: 1, ems: 0, runs: 0 },
			projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [ask], epic_managers: [] }],
		};

		const page = await runPage(answer.body, () => data);
		const block = askBlockOf(page, "Land the plain-words landing epic?");
		const changeLines = withClass(block, "change-address");
		assert.equal(changeLines.length, 1, "the branch the question names in plain words stands on its own line under it");
		assert.equal(changeLines[0]?.textContent, "Change: fac-99-plain-words-landing", "spelling the branch exactly as the question gives it");
		assert.equal(walkPage(changeLines[0]).some((each) => each.tagName === "a"), false, "as plain text, there being no address for it to link to");
		buttonIn(block, "Yes");
	});

	void test("an Ask of another kind shows as today, with no Spec and no closed Beads under it", async (t) => {
		const answer = { body: await sharedPage() };

		// A decision Ask — another kind beside spec-review and landing — even though
		// the data it rides in on carries the fields those kinds show: the page shows
		// it as it always has, by its kind, not by what fields happen to be present.
		const ask: HubAsk = {
			bead: "fac-99",
			run: null,
			kind: "decision",
			question: "Should the plain list ship first?",
			video: null,
			asking_pane: "pm-alpha",
			spec: "## Problem Statement\n\nWords only a spec-review Ask shows.",
			closed_beads: [{ id: "fac-1", title: "Closed work only a landing Ask shows" }],
		};

		const data: HubData = {
			counts: { projects: 1, ems: 0, runs: 0 },
			projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [ask], epic_managers: [] }],
		};

		const page = await runPage(answer.body, () => data);
		const block = askBlockOf(page, "Should the plain list ship first?");
		assert.ok(walkPage(block).some((each) => each.tagName === "p" && each.textContent === "Should the plain list ship first?"), "its question shows word for word, as one block");
		assert.equal(walkPage(block).some((each) => each.tagName === "details"), false, "and no Spec folds away under it");
		assert.equal(withClass(block, "spec-review").length, 0, "and no Spec renders under it");
		assert.equal(withClass(block, "closed-beads").length, 0, "and no closed Beads list under it");
		assert.equal(withClass(block, "landing-context").length, 0, "and no landing context at all");
		assert.ok(!shownText(block).includes("Words only a spec-review Ask shows"), "none of the Spec's words show");
		assert.ok(!shownText(block).includes("Closed work only a landing Ask shows"), "and none of the closed Beads' titles show");
		buttonIn(block, "Yes");
		buttonIn(block, "Answer");
		assert.equal(walkPage(block).filter((each) => each.tagName === "textarea").length, 1, "and its one box for typed words, as today");
		await buttonIn(block, "Yes").onclick?.();
		assert.equal(page.sentToServer.length, 1, "answering it sends one answer, through the same path as any Ask");
		assert.deepEqual(
			JSON.parse(page.sentToServer[0]?.body ?? ""),
			{ project: "alpha", bead: "fac-99", run: null, answer: "yes" },
			"exactly as a plain Ask has always answered",
		);
	});

	void test("a grilling round shows one card per question with its recommended answer, and no For your information part anywhere on the page", async (t) => {

		const { block } = await grillingPage();
		const visible = shownText(block);
		assert.match(visible, /Round 2/, "the round's heading shows above its cards");
		assert.doesNotMatch(visible, /\*\*/, "the heading's Markdown renders instead of showing its asterisks");
		assert.doesNotMatch(visible, /`/, "and no backtick from the round's Markdown shows either");
		const rendered = shownHtml(block);
		assert.match(rendered, /<strong>Round 2<\/strong>/, "the heading renders as Markdown");
		assert.match(rendered, /<code>fast<\/code>/, "code in a question's body renders as Markdown");
		assert.match(rendered, /<strong>bold<\/strong>/, "and bold in a question's body renders as Markdown");
		assert.match(rendered, /<strong>Ship<\/strong> the <code>archive<\/code> feed first/, "a recommended answer renders as Markdown too");
		const cards = withClass(block, "grilling-question");
		assert.equal(cards.length, 3, "one card per question in the round");

		const expectedCards: Array<[string, string, string]> = [
			["Q1", "Which feed ships first?", "Ship the archive feed first"],
			["Q2", "What is the list called?", "Keep the plain list name"],
			["Q3", "When do phones get it?", "Send it to phones from the first day"],
		];

		for (const [number, title, recommended] of expectedCards) {
			const card = cards.find((each) => shownText(each).includes(number) && shownText(each).includes(title));
			assert.ok(card, `a card for ${number} - ${title} shows`);
			assert.ok(shownText(card).includes(recommended), `the card for ${number} shows its recommended answer`);
			buttonIn(card, "Yes");
			boxIn(card, `the card for ${number} carries a box for its own answer`);
		}

		assert.doesNotMatch(visible, /For your information/, "no For your information heading shows anywhere on the page");
		assert.doesNotMatch(visible, /The archive key arrives/, "and none of its words show either");
		assert.doesNotMatch(visible, /alpha feed stays dark/, "including its second part");
		assert.doesNotMatch(shownHtml(block), /For your information|archive key arrives|alpha feed stays dark/, "the For your information part is not in the page's markup at all");
		const yesToAll = walkPage(block).filter((each) => each.tagName === "button" && each.textContent === "Yes to all");
		assert.equal(yesToAll.length, 1, "one yes-to-all button for the whole round");
	});

	void test("answering some questions in a grilling round, skipping one, records one composed answer with the skipped question absent", async (t) => {

		const { page, block } = await grillingPage();
		const cards = withClass(block, "grilling-question");
		assert.equal(cards.length, 3, "the round has its three cards");
		// Q1 takes its recommendation, Q2 answers in its own words, and Q3 is
		// skipped: neither its Yes nor its box is touched.
		await buttonIn(cards[0], "Yes").onclick?.();
		boxIn(cards[1]).value = "use the live feed name instead";
		await buttonIn(block, "Submit answers").onclick?.();
		assert.equal(page.sentToServer.length, 1, "submitting the round sent one answer, through the same path as any Ask");
		assert.deepEqual(
			JSON.parse(page.sentToServer[0]?.body ?? ""),
			{ project: "alpha", bead: "fac-99", run: null, answer: "Q1: yes. Q2: no, use the live feed name instead." },
			"the recorded answer names the answered questions and leaves the skipped Q3 out, so it stays open",
		);
	});

	void test("typed words that already open with yes or no in a grilling round are recorded as typed, and other words gain a no", async (t) => {
		const answer = { body: await sharedPage() };

		const cases: Array<[string, string]> = [
			["yes", "Q2: yes."],
			["yes, the archive one", "Q2: yes, the archive one."],
			["No way, use X", "Q2: No way, use X."],
			["no, use X", "Q2: no, use X."],
			["archive feed", "Q2: no, archive feed."],
		];

		for (const [typedWords, expected] of cases) {
			const page = await runPage(answer.body, () => grillingData(grillingAsk));
			const block = askBlockOf(page, "Which feed ships first?");
			const card = withClass(block, "grilling-question")[1];
			const box = boxIn(card, "the second card carries its box");
			box.value = typedWords;
			await buttonIn(block, "Submit answers").onclick?.();
			assert.equal(page.sentToServer.length, 1, `typing ${JSON.stringify(typedWords)} sent one answer`);
			assert.equal(answerOf(page.sentToServer[0]?.body ?? ""), expected, `typing ${JSON.stringify(typedWords)} records ${expected}`);
		}
	});

	void test("yes to all in a grilling round records yes", async (t) => {

		const { page, block } = await grillingPage();
		await buttonIn(block, "Yes to all").onclick?.();
		assert.equal(page.sentToServer.length, 1, "yes to all sent one answer");
		assert.deepEqual(
			JSON.parse(page.sentToServer[0]?.body ?? ""),
			{ project: "alpha", bead: "fac-99", run: null, answer: "yes" },
			"accepting every recommendation in one tap records the one word yes",
		);
	});

	void test("accepting every question in a grilling round and submitting records yes", async (t) => {

		const { page, block } = await grillingPage();

		for (const card of withClass(block, "grilling-question")) {
			await buttonIn(card, "Yes").onclick?.();
		}

		await buttonIn(block, "Submit answers").onclick?.();
		assert.equal(page.sentToServer.length, 1, "submitting sent one answer");
		assert.equal(answerOf(page.sentToServer[0]?.body ?? ""), "yes", "every question taking its recommendation records yes, not a list of yeses");
	});

	void test("a grilling Ask whose text is not a round shows as an ordinary Ask", async (t) => {

		const { block } = await grillingPage({ ...grillingAsk, question: "Which feed ships first?" });
		assert.ok(walkPage(block).some((each) => each.tagName === "p" && each.textContent === "Which feed ships first?"), "its text shows word for word, as one block");
		assert.equal(withClass(block, "grilling-question").length, 0, "and no question cards");
		buttonIn(block, "Yes");
		buttonIn(block, "Answer");
		assert.equal(walkPage(block).filter((each) => each.tagName === "textarea").length, 1, "and its one box");
		assert.ok(!walkPage(block).some((each) => each.textContent === "Yes to all"), "and no yes-to-all button");
	});

	void test("a grilling round the parser cannot split shows as an ordinary Ask, never as an error", async (t) => {

		// Q2 carries no recommended answer, so the round cannot be split into cards.
		const brokenRound = grillingRound.replace("➡️ Keep the plain list name\n", "");
		assert.notEqual(brokenRound, grillingRound, "the broken round really lost a recommended answer");
		const { block } = await grillingPage({ ...grillingAsk, question: brokenRound });
		assert.equal(withClass(block, "grilling-question").length, 0, "no cards are made from a round that cannot be split");
		assert.ok(walkPage(block).some((each) => each.tagName === "p" && each.textContent === brokenRound), "the whole text shows word for word instead");
		buttonIn(block, "Yes");
		assert.equal(walkPage(block).filter((each) => each.tagName === "textarea").length, 1, "and the ordinary one box");
	});

	void test("typed words and a chosen Yes in a grilling round survive a refresh", async (t) => {

		const { page, block } = await grillingPage();
		const cards = withClass(block, "grilling-question");
		await buttonIn(cards[0], "Yes").onclick?.();
		const box = boxIn(cards[1], "the second card carries its box");
		box.value = "half-typed answer";
		box.focused = true;
		await page.refreshPage();
		const refreshedCards = withClass(block, "grilling-question");
		assert.equal(refreshedCards.length, 3, "the refresh shows the same three cards, not a second set");
		const refreshedBox = boxIn(refreshedCards[1]);
		assert.equal(refreshedBox, box, "and the same box element");
		assert.equal(box.value, "half-typed answer", "with its typed words still there");
		assert.equal(box.focused, true, "and still focused, so typing carries on through the poll");
		const refreshedYes = buttonIn(refreshedCards[0], "Yes");
		assert.equal(refreshedYes?.className, "grilling-yes selected", "and the chosen Yes on the first card is still chosen");
	});

	void test("a plain Ask keeps its half-typed answer when its question text changes on a refresh", async (t) => {
		const answer = { body: await sharedPage() };
		let current = grillingData({ ...grillingAsk, question: "Which feed ships first?" });
		const page = await runPage(answer.body, () => current);
		const block = askBlockOf(page, "Which feed ships first?");
		const typed = boxIn(block, "the plain Ask carries its box");
		typed.value = "half-typed answer";
		current = grillingData({ ...grillingAsk, question: "Which feed ships tomorrow instead?" });
		await page.refreshPage();
		const changedBlock = askBlockOf(page, "Which feed ships tomorrow instead?");
		assert.equal(changedBlock, block, "the same Ask block is kept when its text changes");
		const typedAfterChange = boxIn(changedBlock, "and its box is rebuilt for the new text");
		assert.equal(typedAfterChange.value, "half-typed answer", "with the half-typed words still there");
	});

	void test("a typed answer survives a refresh with its box still focused, a refused answer shows the server's message, and the person's section choice is kept", async (t) => {
		const answer = { body: await sharedPage() };
		const gateAsk: HubAsk = { bead: "alpha-1", run: "run-gate-1", kind: "gate", question: gateQuestion1, video: gateVideo("run-gate-1"), asking_pane: "pm-alpha" };

		const data: HubData = {
			counts: { projects: 1, ems: 2, runs: 0 },
			projects: [{
				project: "alpha",
				priority: 2,
				em_count: 2,
				run_count: 0,
				asks: [gateAsk],
				epic_managers: [
					{ epic: "fac-99", epic_title: "Mobile page", label: "em-alpha-fac-99", run_count: 0, asks: [], beads: [] },
					{ epic: "fac-98", epic_title: "Second epic", label: "em-alpha-fac-98", run_count: 0, asks: [], beads: [] },
				],
			}],
		};

		const page = await runPage(answer.body, () => data, () => ({ status: 403, message: "only the person can answer from this page" }));
		const projectSection = page.sectionUnder(page.projects, "alpha \u00b7");
		assert.equal(projectSection.open, true, "the section holding the Ask starts open");
		const askBlock = Array.from(projectSection.children).find((child) => child.tagName === "div" && child.textContent.includes(gateQuestion1));
		assert.ok(askBlock, "the Ask block sits directly in the project section");
		const typed = boxIn(askBlock, "the Ask carries a box for typed words");
		typed.value = "half-typed answer";
		// The person is typing in the box: the stand-in browser's focus marker sits on it,
		// as the phone's keyboard focus would.
		typed.focused = true;
		// The person closes the section by hand; the next refresh keeps both that
		// choice and the words already typed, in the same element.
		projectSection.open = false;
		await page.refreshPage();
		assert.equal(projectSection.open, false, "the person's own closed choice is kept after the first load");
		const askBlockAfterRefresh = Array.from(projectSection.children).find((child) => child.tagName === "div" && child.textContent.includes(gateQuestion1));
		assert.equal(askBlockAfterRefresh, askBlock, "the Ask block itself is kept across the refresh, not rebuilt");
		const typedAfterRefresh = boxIn(askBlock, "the Ask block still carries its typed box after the refresh");
		assert.equal(typedAfterRefresh, typed, "and so is its typed box");
		assert.equal(typed.value, "half-typed answer", "the typed words are still there");
		assert.equal(typed.focused, true, "and the box still has focus after the refresh, so typing carries on without tapping back in — a refresh that moves the section drops it");
		// The project's Ask stays ahead of the Epic Manager sections after a refresh.
		assert.equal(projectSection.children[1], askBlock, "the project Ask still comes before the Epic Manager sections");
		assert.equal(projectSection.children[2]?.children[0]?.textContent.startsWith("Mobile page"), true, "with the Epic Manager sections following it");
		// A refused answer shows the server's message where the person is looking,
		// and the words stay in the box through the refresh that follows.
		const answerButton = walkPage(askBlock).find((each) => each.tagName === "button" && each.textContent === "Answer");
		assert.ok(answerButton?.onclick, "the Ask carries an Answer button");
		await answerButton.onclick();
		assert.ok(walkPage(askBlock).some((each) => each.textContent === "only the person can answer from this page"), "the refusal's message shows on the Ask instead of failing silently");
		await page.refreshPage();
		assert.equal(typed.value, "half-typed answer", "the words are still in the box after the refusal and the refresh");
		assert.equal(typed.focused, true, "and the box still has focus, so the person can correct the refused answer at once");
		assert.ok(walkPage(askBlock).some((each) => each.textContent === "only the person can answer from this page"), "and the refusal's message is still shown");
	});

	void test("an Ask that arrives on a later refresh opens its project and Epic Manager sections, which were closed by default and never chosen closed", async (t) => {
		const answer = { body: await sharedPage() };
		const gateAsk: HubAsk = { bead: "alpha-1", run: "run-gate-1", kind: "gate", question: gateQuestion1, video: gateVideo("run-gate-1"), asking_pane: "pm-alpha" };
		const emAsk: HubAsk = { bead: "fac-99", run: null, kind: "decision", question: alphaAskQuestion, video: null, asking_pane: "em-alpha-fac-99" };

		const dataWith = (projectAsks: Array<HubAsk>, emAsks: Array<HubAsk>): HubData => ({
			counts: { projects: 1, ems: 1, runs: 0 },
			projects: [{
				project: "alpha",
				priority: 2,
				em_count: 1,
				run_count: 0,
				asks: projectAsks,
				epic_managers: [{ epic: "fac-99", epic_title: "Mobile page", label: "em-alpha-fac-99", run_count: 0, asks: emAsks, beads: [] }],
			}],
		});

		let data = dataWith([], []);
		const page = await runPage(answer.body, () => data);
		const projectSection = page.sectionUnder(page.projects, "alpha \u00b7");
		const emSection = page.sectionUnder(projectSection, "Mobile page \u00b7");
		assert.equal(projectSection.open, false, "with nothing waiting, the project section starts closed by default");
		assert.equal(emSection.open, false, "and so does the Epic Manager section under it — nobody has chosen either closed");

		// While the page stays open, an Epic Manager Ask arrives on a later refresh, in
		// a section already on the page. Both its section and the project section
		// around it open for it, so it does not wait hidden inside a closed project.
		data = dataWith([], [emAsk]);
		await page.refreshPage();
		assert.equal(emSection.open, true, "the Epic Manager section opens when its Ask arrives, though it was already on the page closed by default");
		assert.equal(projectSection.open, true, "and the project section opens for an Ask new anywhere under it, not only at its own level");
		assert.ok(Array.from(emSection.children).some((child) => child.tagName === "div" && child.textContent.includes(alphaAskQuestion)), "the new Epic Manager Ask block is directly in the open Epic Manager section");

		// The person closes the project section by hand. The Ask already shown is not
		// new on the next refresh, so that choice is kept rather than overridden.
		projectSection.open = false;
		await page.refreshPage();
		assert.equal(projectSection.open, false, "the section the person closed stays closed while the same Ask is merely shown again");

		// A further Ask, new to the project, arrives at the project's own level. The
		// section opens for the new question, as it did for the first.
		data = dataWith([gateAsk], [emAsk]);
		await page.refreshPage();
		assert.equal(projectSection.open, true, "the project section opens again when a new Ask arrives at its own level");
		assert.ok(Array.from(projectSection.children).some((child) => child.tagName === "div" && child.textContent.includes(gateQuestion1)), "and the new project Ask block is directly in the open project section");
	});

	void test("projects follow the data's priority order on a refresh while the page is open, a new project takes its place, and a typed box in a section that kept its place keeps focus", async (t) => {
		const answer = { body: await sharedPage() };
		const gateAsk: HubAsk = { bead: "alpha-1", run: "run-gate-1", kind: "gate", question: gateQuestion1, video: gateVideo("run-gate-1"), asking_pane: "pm-alpha" };
		const beadA: HubBead = { ...openedBead, id: "alpha-1", title: "Alpha bead" };
		const beadB: HubBead = { ...openedBead, id: "alpha-2", title: "Beta bead" };
		const em = (epic: string, title: string, label: string, beads: Array<HubBead>) => ({ epic, epic_title: title, label, run_count: 0, asks: [], beads });
		const mobile = (beads: Array<HubBead>) => em("fac-99", "Mobile page", "em-alpha-fac-99", beads);
		const second = () => em("fac-98", "Second epic", "em-alpha-fac-98", []);
		const project = (name: string, priority: number, asks: Array<HubAsk>, epicManagers: Array<ReturnType<typeof em>>) => ({ project: name, priority, em_count: epicManagers.length, run_count: 0, asks, epic_managers: epicManagers });

		// First data: alpha ahead of beta, its Epic Managers and Beads in this order.
		let data: HubData = {
			counts: { projects: 2, ems: 2, runs: 0 },
			projects: [
				project("alpha", 1, [gateAsk], [mobile([beadA, beadB]), second()]),
				project("beta", 2, [], []),
			],
		};

		const page = await runPage(answer.body, () => data);
		const alphaSection = page.sectionUnder(page.projects, "alpha \u00b7");
		const askBlock = Array.from(alphaSection.children).find((child) => child.tagName === "div" && child.textContent.includes(gateQuestion1));
		assert.ok(askBlock, "alpha's Ask block sits directly in its section");
		const typed = boxIn(askBlock, "alpha's Ask carries a box for typed words");
		typed.value = "half-typed answer";
		typed.focused = true;

		// The next poll, while the page stays open: gamma arrives at P0, beta rises
		// to P1 and alpha falls to P2, and alpha's Epic Managers and Beads swap
		// places too. Every section takes the place the new data gives it.
		data = {
			counts: { projects: 3, ems: 2, runs: 0 },
			projects: [
				project("gamma", 0, [], []),
				project("beta", 1, [], []),
				project("alpha", 2, [gateAsk], [second(), mobile([beadB, beadA])]),
			],
		};
		await page.refreshPage();

		assert.deepEqual(
			Array.from(page.projects.children).map((child) => (child.children[0]?.textContent ?? "").split(" \u00b7")[0]),
			["gamma", "beta", "alpha"],
			"the projects stand in the new order the data gives them, the new arrival at its priority's place rather than at the bottom",
		);
		assert.deepEqual(headersOf(alphaSection), ["Second epic", "Mobile page"], "alpha's Epic Manager sections stand in their new order too");
		const mobileSection = page.sectionUnder(alphaSection, "Mobile page \u00b7");
		assert.deepEqual(headersOf(mobileSection), ["Beta bead", "Alpha bead"], "and so do the Bead sections under an Epic Manager");
		// Alpha's section ends where beta's move leaves it: it was never itself
		// moved, so the person typing in it keeps the keyboard through the reorder.
		assert.equal(typed.focused, true, "the typed box in the section that kept its place still has focus after the reordering refresh");
		assert.equal(typed.value, "half-typed answer", "and its words are still there");
	});
});


/**
 * A stand-in Archon attention queue of its own, in a scratch folder apart from
 * the scratch Mac's gamma queue: a test that races many approve and reject
 * calls against it, and resets it round after round, never takes a gate the
 * tests below are still waiting on. The queue file is gamma.json because the
 * stand-in names a project's queue from the folder it was asked in, and the
 * calls in these tests are asked in gamma's repo.
 */
const scratchAttentionQueue = async () => {
	const machine = await macReady();
	const root = scratchDir("factory-hub-attention-");
	const attention = join(root, "attention");
	mkdirSync(attention);
	const archonCalls = join(root, "archon-calls.log");
	writeFileSync(archonCalls, "");

	const file = join(attention, "gamma.json");

	const runs = ["run-race-1", "run-race-2", "run-race-3", "run-race-4", "run-race-5", "run-race-6", "run-race-7", "run-race-8"];
	const env = { ...machine.env, HUB_ATTENTION: attention, HUB_ARCHON_CALLS: archonCalls };

	/** Put all eight gates back to waiting. */
	const reset = (): void => {
		writeFileSync(file, `${JSON.stringify({ ok: true, items: runs.map((run) => gateItem(run, gateQuestion1)) })}\n`);
	};

	const waiting = (): Array<string> => gateRows(attention).map((row) => row.run.id);

	/** One `archon workflow ...` call to the stand-in, in gamma's repo, over this queue. */
	const workflow = (...args: Array<string>): Promise<string> => runAsyncEnv(machine.repos.gamma, join(machine.standin, "archon"), ["workflow", ...args], env);

	/** Answer the first four gates at once, approvals and rejections alternating. */
	const answerFourAtOnce = (): Promise<Array<string>> =>
		Promise.all(runs.slice(0, 4).map((run, index) => index % 2 === 0 ? workflow("approve", run) : workflow("reject", run, "--reason", "Not yet.")));

	reset();

	return { file, waiting, reset, workflow, answerFourAtOnce };
};

void test("many approve and reject calls at once to the stand-in Archon each remove their own gate and leave every other gate waiting, round after round", async () => {
	const queue = await scratchAttentionQueue();

	for (let round = 1; round <= 20; round++) {
		queue.reset();
		await queue.answerFourAtOnce();
		assert.deepEqual(queue.waiting(), ["run-race-5", "run-race-6", "run-race-7", "run-race-8"], `round ${round}: each call removed its own gate and left every other gate waiting`);
	}
});

void test("a reader of the stand-in Archon's attention file gets whole JSON while many calls change it at once", async () => {
	const queue = await scratchAttentionQueue();
	let settled = false;

	const calls = (async (): Promise<Array<string>> => {
		try {
			return await queue.answerFourAtOnce();
		} finally {
			settled = true;
		}
	})();

	let reads = 0;

	while (!settled) {
		reads++;

		try {
			JSON.parse(readFileSync(queue.file, "utf8"));
		} catch (error) {
			void calls.catch(() => {});
			assert.fail(`read ${reads} of the attention file while calls were changing it was not whole JSON: ${String(error)}`);
		}

		await new Promise((resolve) => { setTimeout(resolve, 1); });
	}

	await calls;
	assert.ok(reads > 0, "the attention file was read while the calls were changing it");
});

void test("a stand-in Archon update that cannot read the attention file makes its call exit nonzero", async () => {
	const queue = await scratchAttentionQueue();
	writeFileSync(queue.file, "not json\n");

	await assert.rejects(queue.workflow("approve", "run-race-1"), /workflow approve run-race-1/, "the failed update is the call's answer, not hidden behind a successful exit");
});

void describe("answering an Ask from the page", { concurrency: 8 }, () => {
	void test("a grilling Ask answered from the page records the composed answer on its Bead, as factory answer does", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const id = bead(machine.repos.alpha, ["--type=epic", "--title=Grilling round epic"]);

		await runAsyncEnv(machine.repos.alpha, factoryCommand, ["ask", id, "grilling", grillingRound], { ...machine.env, FACTORY_PM_AGENT: "em-alpha-fac-99" });
		const data = await freshData();

		const shown = data.projects
			.find((each) => each.project === "alpha")
			?.epic_managers[0]?.asks.find((ask) => ask.bead === id);

		assert.ok(shown, "the grilling Ask rides along in the page's data, under the Epic Manager that asked it");
		assert.equal(shown.kind, "grilling", "as a grilling Ask");
		assert.equal(shown.question, grillingRound, "with the round word for word");
		const page = await hub.ask("/");
		const composed = "Q1: yes. Q2: no, use the live feed name instead.";
		const reply = await answerViaHub(hub, { project: "alpha", bead: id, run: null, answer: composed }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(reply.status, 200, reply.body);
		assert.equal(await stillOpenAsk(machine.repos.alpha, id), false, "the Ask is no longer open");
		assert.ok(
			(await commentsOn(machine.repos.alpha, id)).some((text) => new RegExp(`^The Human's answer, \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}: ${composed.replaceAll(".", String.raw`\.`)}$`).test(text)),
			"the Bead carries the dated composed answer, exactly as the words were sent",
		);
		assert.match(noticeFor(machine, "em-alpha-fac-99"), new RegExp(`The Human answered Ask ${id} in alpha: Q1: yes\\. Q2: no, use the live feed name instead\\.`), "the asking Epic Manager gets its Notice with the composed answer");
	});

	void test("answering from the page with typed words records the answer exactly as factory answer does, and the asking Epic Manager gets its Notice", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const id = await freshAsk(machine, machine.repos.alpha, "Answer me from the page?", "em-alpha-fac-99");
		const page = await hub.ask("/");
		const reply = await answerViaHub(hub, { project: "alpha", bead: id, run: null, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(reply.status, 200, reply.body);
		assert.equal(await stillOpenAsk(machine.repos.alpha, id), false, "the Ask is no longer open");
		assert.ok(
			(await commentsOn(machine.repos.alpha, id)).some((text) => /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: Yes, from the page\.$/.test(text)),
			"the Bead carries the dated answer, as factory answer writes it",
		);
		assert.match(
			noticeFor(machine, "em-alpha-fac-99"),
			new RegExp(`The Human answered Ask ${id} in alpha: Yes, from the page\\.`),
			"the Epic Manager that asked gets its Notice",
		);
	});

	void test("a multi-line answer typed into the page's box reaches factory answer whole, on its Bead and in the asking Manager's Notice", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const question = "Answer me from the page in several lines?";
		const id = await freshAsk(machine, machine.repos.alpha, question, "em-alpha-fac-99");
		const pageBody = await hub.ask("/");

		const data: HubData = {
			counts: { projects: 1, ems: 0, runs: 0 },
			projects: [{
				project: "alpha",
				priority: 2,
				em_count: 0,
				run_count: 0,
				asks: [{ bead: id, run: null, kind: "decision", question, video: null, asking_pane: "em-alpha-fac-99" }],
				epic_managers: [],
			}],
		};

		const page = await runPage(pageBody.body, () => data);
		const block = askBlockOf(page, question);
		const typed = boxIn(block, "the Ask carries its box for a typed answer");
		assert.equal(typed.tagName, "textarea", "the answer is typed into a multi-line textarea");
		assert.ok(typed.rows >= 3, "holding several lines");
		const multiLine = "No, not yet.\nChange the Spec's second line first.\nThen it can ship on Tuesday.";
		typed.value = multiLine;
		await buttonIn(block, "Answer").onclick?.();
		assert.equal(page.sentToServer.length, 1, "answering sent one answer");
		const sent = page.sentToServer[0];
		assert.equal(answerOf(sent.body), multiLine, "with every line of the typed answer in what the page sends");
		// The exact body the page sent, carried to the hub server the way the page's own fetch carries it.
		const reply = await hub.ask("/answer", "POST", sent.body, { "Content-Type": "application/json", "X-Hub-Key": sent.headers["X-Hub-Key"] });
		assert.equal(reply.status, 200, reply.body);
		assert.equal(await stillOpenAsk(machine.repos.alpha, id), false, "the Ask is no longer open");
		assert.ok(
			(await commentsOn(machine.repos.alpha, id)).some((text) => text.includes(`: ${multiLine}`)),
			"the Bead carries the dated answer with every line whole, exactly as typed",
		);
		assert.ok(noticeFor(machine, "em-alpha-fac-99").includes("Then it can ship on Tuesday."), "the asking Epic Manager's Notice carries the answer's last line too");
	});

	void test("answering a gate with 'Yes, looks good' from the page approves it in Archon, records it on its Bead and tells the asking pane", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");

		const reply = await answerViaHub(
			hub,
			{ project: "gamma", bead: machine.gammaBead, run: "run-gate-1", answer: "Yes, looks good." },
			{ "X-Hub-Key": pageKey(page.body) },
		);

		assert.equal(reply.status, 200, reply.body);
		assert.equal(archonCallsFor(machine, "run-gate-1").length, 1, "Archon was told to approve the gate, as factory answer approves it");
		assert.match(archonCallsFor(machine, "run-gate-1")[0] ?? "", /workflow approve run-gate-1/, "Archon was told to approve the gate, as factory answer approves it");
		assert.equal(gateStillWaits(machine, "run-gate-1"), false, "the gate no longer waits");
		assert.ok((await commentsOn(machine.repos.gamma, machine.gammaBead)).some((text) => text.includes("approved gate Run run-gate-1")), "the Bead records the approval");
		assert.match(noticeFor(machine, "pm-gamma"), /approved gate Run run-gate-1/, "the asking pane gets its Notice");
	});

	for (const [run, answer] of [["run-gate-3", "Yes, no changes needed."], ["run-gate-4", "lgtm, nothing to rework"]] as const) {
		void test(`answering a gate with '${answer}' from the page approves it, though the words carry a no`, async (t) => {
			const machine = await macReady();
			const hub = await start();
			t.after(hub.stop);

			const page = await hub.ask("/");

			const reply = await answerViaHub(
				hub,
				{ project: "gamma", bead: machine.gammaBead, run, answer },
				{ "X-Hub-Key": pageKey(page.body) },
			);

			assert.equal(reply.status, 200, reply.body);
			assert.equal(archonCallsFor(machine, run).length, 1, "Archon was told to approve the gate, as factory answer approves it");
			assert.match(archonCallsFor(machine, run)[0] ?? "", new RegExp(`workflow approve ${run}`), "Archon was told to approve the gate, as factory answer approves it");
			assert.equal(gateStillWaits(machine, run), false, "the gate no longer waits");
			assert.ok((await commentsOn(machine.repos.gamma, machine.gammaBead)).some((text) => text.includes(`approved gate Run ${run}`)), "the Bead records the approval");
			assert.match(noticeFor(machine, "pm-gamma"), new RegExp(`approved gate Run ${run}`), "the asking pane gets its Notice");
		});
	}

	void test("typed words on a gate that read as neither yes nor no are refused, and the gate still waits", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");

		const reply = await answerViaHub(
			hub,
			{ project: "gamma", bead: machine.gammaBead, run: "run-gate-2", answer: "Tighten the gap." },
			{ "X-Hub-Key": pageKey(page.body) },
		);

		assert.equal(reply.status, 400, reply.body);
		assert.match(reply.body, /yes/, "the refusal asks for a yes");
		assert.match(reply.body, /no/, "or a no with what to change");
		assert.equal(gateStillWaits(machine, "run-gate-2"), true, "the gate still waits, neither approved nor rejected by mistake");
		assert.equal(archonCallsFor(machine, "run-gate-2").length, 0, "Archon was told nothing about the gate");
	});

	void test("answering a gate with typed words from the page rejects it with those words as the reason", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");

		const reply = await answerViaHub(
			hub,
			{ project: "gamma", bead: machine.gateBead("run-gate-20"), run: "run-gate-20", answer: "Not yet: tighten the gap." },
			{ "X-Hub-Key": pageKey(page.body) },
		);

		assert.equal(reply.status, 200, reply.body);
		assert.equal(archonCallsFor(machine, "run-gate-20").length, 1, "Archon was told to reject the gate with the person's words, as factory answer rejects it");
		assert.match(archonCallsFor(machine, "run-gate-20")[0] ?? "", /workflow reject run-gate-20 --reason Not yet: tighten the gap\./, "Archon was told to reject the gate with the person's words, as factory answer rejects it");
		assert.ok((await commentsOn(machine.repos.gamma, machine.gateBead("run-gate-20"))).some((text) => text.includes("rejected gate Run run-gate-20: Not yet: tighten the gap.")), "the Bead records the rejection and its reason");
	});

	for (const [run, answer] of [["run-gate-6", "i approve the landing, but not yet"], ["run-gate-7", "i approve, but fix the heading first"], ["run-gate-8", "i have no objection to landing it"], ["run-gate-9", "why not land it?"], ["run-gate-10", "i approve, not without changes"], ["run-gate-11", "i approve, no fix yet"], ["run-gate-12", "i approve, nothing was fixed"], ["run-gate-13", "i approve, not fixed at all"], ["run-gate-14", "reworked version looks good, land it"], ["run-gate-15", "rework isn't needed, approve"], ["run-gate-16", "rework: looks good, land it"], ["run-gate-17", "rework approved"], ["run-gate-18", "i approve 👎"], ["run-gate-19", "i approve 🚫"]] as const) {
		void test(`answering a gate with '${answer}' from the page is refused as neither yes nor no, and the gate still waits`, async (t) => {
			const machine = await macReady();
			const hub = await start();
			t.after(hub.stop);

			const page = await hub.ask("/");

			const reply = await answerViaHub(
				hub,
				{ project: "gamma", bead: machine.gateBead(run), run, answer },
				{ "X-Hub-Key": pageKey(page.body) },
			);

			assert.equal(reply.status, 400, reply.body);
			assert.match(reply.body, /yes/, "the refusal asks for a yes");
			assert.equal(gateStillWaits(machine, run), true, "the gate still waits, neither approved nor rejected by mistake");
			assert.equal(archonCallsFor(machine, run).length, 0, "Archon was told nothing about the gate");
		});
	}

	void test("answering a gate with 'i can't approve this' from the page rejects it with those words as the reason", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");

		const reply = await answerViaHub(
			hub,
			{ project: "gamma", bead: machine.gammaBead, run: "run-gate-5", answer: "i can't approve this" },
			{ "X-Hub-Key": pageKey(page.body) },
		);

		assert.equal(reply.status, 200, reply.body);
		assert.equal(archonCallsFor(machine, "run-gate-5").length, 1, "Archon was told to reject the gate, because the words negate the approval itself");
		assert.match(archonCallsFor(machine, "run-gate-5")[0] ?? "", /workflow reject run-gate-5 --reason i can't approve this/, "Archon was told to reject the gate, because the words negate the approval itself");
		assert.ok((await commentsOn(machine.repos.gamma, machine.gammaBead)).some((text) => text.includes("rejected gate Run run-gate-5: i can't approve this")), "the Bead records the rejection and its reason");
	});

	void test("an answer missing the key, the recorded login or the right Host changes nothing", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const id = await freshAsk(machine, machine.repos.gamma, "Refuse me, says the stranger?");
		const page = await hub.ask("/");
		const payload = { project: "gamma", bead: id, run: null, answer: "Yes, from a stranger." };

		for (const headers of [
			{},
			{ "X-Hub-Key": "not-the-page-key" },
			// Another identity on the tailnet, even carrying the page's own key, is not the person.
			{ "X-Hub-Key": pageKey(page.body), "Tailscale-User-Login": "other@example.com" },
			// The person's own login over Tailscale but without the page's key: a login is
			// an email address, not a secret, and any website can cause the person's
			// browser to send a plain cross-origin request Serve stamps that login on.
			// Every answer needs the key, with no exception for the Tailscale path.
			{ "Tailscale-User-Login": personLogin, Host: `${personTailscaleName}:${hub.port}` },
			// A headerless request through Tailscale Serve, as a tagged tailnet device sends
			// it: the Mac's Tailscale name as Host, the page's key read off the page, and no
			// identity header at all. On the Tailscale name the key needs the login too.
			{ "X-Hub-Key": pageKey(page.body), Host: `${personTailscaleName}:${hub.port}` },
			// Another identity on the Tailscale name, carrying the key.
			{ "X-Hub-Key": pageKey(page.body), "Tailscale-User-Login": "other@example.com", Host: `${personTailscaleName}:${hub.port}` },
			// A rebound website: its own name as Host at this server's port, carrying the
			// key — and even claiming the person's login, which a rebound page can simply
			// write into a header of its own request to the loopback address.
			{ "X-Hub-Key": pageKey(page.body), Host: `evil.example.com:${hub.port}` },
			{ "X-Hub-Key": pageKey(page.body), "Tailscale-User-Login": personLogin, Host: `evil.example.com:${hub.port}` },
			// Even the loopback name at another port is not this page's address.
			{ "X-Hub-Key": pageKey(page.body), Host: "127.0.0.1:1" },
			// A tagged tailnet device spoofing the loopback name through Tailscale Serve:
			// Serve copies the client's Host unchanged and routes by the TLS name, and
			// always stamps X-Forwarded-For and X-Forwarded-Host, while sending a tagged
			// device no identity header at all. The page's key read off the page and the
			// loopback Host therefore prove nothing once the request arrived forwarded.
			{ "X-Hub-Key": pageKey(page.body), Host: `127.0.0.1:${hub.port}`, "X-Forwarded-For": "203.0.113.9" },
			{ "X-Hub-Key": pageKey(page.body), Host: `127.0.0.1:${hub.port}`, "X-Forwarded-Host": `${personTailscaleName}:443` },
			// Forwarded, with the person's login, but under a loopback Host rather than
			// this Mac's Tailscale name: a forwarded request is the Tailscale path, and
			// only the recorded name with the recorded login answers there.
			{ "X-Hub-Key": pageKey(page.body), "Tailscale-User-Login": personLogin, Host: `127.0.0.1:${hub.port}`, "X-Forwarded-For": "198.51.100.7" },
		]) {
			const reply = await answerViaHub(hub, payload, headers);
			assert.equal(reply.status, 403, `refused with headers ${JSON.stringify(headers)}`);
		}

		assert.equal(await stillOpenAsk(machine.repos.gamma, id), true, "the Ask is still open, answered by nobody");
		assert.ok(!(await commentsOn(machine.repos.gamma, id)).some((text) => text.includes("from a stranger")), "no answer was recorded on the Bead");
		assert.ok(!noticeFor(machine, "pm-gamma").includes(`Ask ${id}`), "no Notice was left for the asking pane");
		// Put the scratch Mac back as it was: the person answers this one in the pane instead.
		const settled = spawnSync(factoryCommand, ["answer", id, "Answered in the pane instead."], { cwd: machine.repos.gamma, encoding: "utf8", env: machine.env });
		assert.equal(settled.status, 0, settled.stderr || settled.stdout);
	});

	void test("an answer over Tailscale with the recorded login and the page's key answers", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const id = await freshAsk(machine, machine.repos.gamma, "Answer me over Tailscale?");
		const page = await hub.ask("/");

		const reply = await answerViaHub(
			hub,
			{ project: "gamma", bead: id, run: null, answer: "yes" },
			{ "X-Hub-Key": pageKey(page.body), "Tailscale-User-Login": personLogin, Host: `${personTailscaleName}:${hub.port}` },
		);

		assert.equal(reply.status, 200, reply.body);
		assert.equal(await stillOpenAsk(machine.repos.gamma, id), false, "the Ask is no longer open");
		assert.ok((await commentsOn(machine.repos.gamma, id)).some((text) => /: yes$/.test(text)), "the Bead carries the person's yes");
		assert.match(noticeFor(machine, "pm-gamma"), new RegExp(`The Human answered Ask ${id} in gamma: yes`), "the asking pane gets its Notice");
	});
});


void test("changing a project's priority on the page updates its root Bead and moves its section to its new priority-and-name place", async (t) => {
	const machine = await macReady();
	const hub = await start();
	t.after(hub.stop);

	const page = await hub.ask("/");
	const reply = await priorityViaHub(hub, { project: "alpha", priority: 0 }, { "X-Hub-Key": pageKey(page.body) });
	assert.equal(reply.status, 200, reply.body);
	assert.equal(await priorityOfRoot(machine.repos.alpha, machine.alphaRoot), 0, "alpha's root Bead, the one record of its priority, now reads P0");
	// Alpha at P0 stands first among the P0 projects by name (ahead of beta and
	// epsilon) and ahead of every P1 project in the very next data the page polls.
	const data = await freshData();
	assert.deepEqual(
		data.projects.map((project) => project.project),
		["alpha", "beta", "epsilon", "gamma", "pi-plain-voice", "pi-prompt-autocorrect", "socratic-dialogue-facilitator"],
		"alpha's section moved to its new place: P0 first, then name A to Z within each priority",
	);
	assert.equal(data.projects.find((each) => each.project === "alpha")?.priority, 0, "and its header priority is the new one");
	// Put the scratch Mac's alpha back where the other tests on it expect it.
	runOrFail(machine.repos.alpha, "bd", ["update", machine.alphaRoot, "-p=2"]);
});

void describe("priority changes the server refuses, and the header control that asks", { concurrency: 1 }, () => {
	void test("a priority change without the page's key or from another Tailscale identity is refused and changes nothing", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");

		for (const headers of [
			{},
			{ "X-Hub-Key": "not-the-page-key" },
			{ "Tailscale-User-Login": personLogin, Host: `${personTailscaleName}:${hub.port}` },
			{ "X-Hub-Key": pageKey(page.body), "Tailscale-User-Login": "other@example.com", Host: `${personTailscaleName}:${hub.port}` },
		]) {
			const reply = await priorityViaHub(hub, { project: "alpha", priority: 0 }, headers);
			assert.equal(reply.status, 403, `refused with headers ${JSON.stringify(headers)}`);
		}

		assert.equal(await priorityOfRoot(machine.repos.alpha, machine.alphaRoot), 2, "alpha's root Bead kept its priority, changed by nobody");
	});

	void test("a priority that is not P0 to P4, or a project with no place on this Mac, is refused and the root Bead keeps its priority", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");
		const headers = { "X-Hub-Key": pageKey(page.body) };

		for (const priority of [5, -1, 1.5, "0", true, null]) {
			const reply = await priorityViaHub(hub, { project: "alpha", priority }, headers);
			assert.equal(reply.status, 400, `priority ${JSON.stringify(priority)} refused`);
		}

		const unknown = await priorityViaHub(hub, { project: "no-such-project", priority: 0 }, headers);
		assert.equal(unknown.status, 404, "a project not on this Mac's project list is refused");
		assert.equal(await priorityOfRoot(machine.repos.alpha, machine.alphaRoot), 2, "alpha's root Bead kept its priority");
	});

	void test("in a project header the person changes the priority with the control there, and the page redraws in the new order", async (t) => {
		const answer = { body: await sharedPage() };

		const before: HubData = { counts: { projects: 2, ems: 0, runs: 0 }, projects: [hubProject("alpha", 2), hubProject("beta", 1)] };
		const after: HubData = { counts: { projects: 2, ems: 0, runs: 0 }, projects: [hubProject("beta", 1), hubProject("alpha", 4)] };
		let sent = false;
		const page = await runPage(answer.body, () => sent ? after : before);
		const alphaSection = page.sectionUnder(page.projects, "alpha ·");
		const control = walkPage(alphaSection.children[0]).find((each) => each.tagName === "select");
		assert.ok(control, "alpha's header carries a priority control");
		assert.deepEqual(
			Array.from(control.children).map((option) => option.textContent),
			["P0", "P1", "P2", "P3", "P4"],
			"the control offers P0 to P4",
		);
		assert.equal(control.value, "2", "showing the priority alpha has now");
		control.value = "4";
		sent = true;
		await control.onchange?.();
		assert.equal(page.sentToServer.length, 1, "changing the control sent one request");
		assert.equal(page.sentToServer[0]?.path, "/priority", "to the priority endpoint, at the page's own address");
		assert.deepEqual(JSON.parse(page.sentToServer[0]?.body ?? ""), { project: "alpha", priority: 4 });
		assert.equal(page.sentToServer[0]?.headers["X-Hub-Key"], pageKey(answer.body), "carrying the key the page was served with");
		assert.deepEqual(
			Array.from(page.projects.children).map((child) => (child.children[0]?.textContent ?? "").split(" \u00b7")[0]),
			["beta", "alpha"],
			"the sections stand in the new order",
		);
		const moved = walkPage(page.sectionUnder(page.projects, "alpha ·").children[0]).find((each) => each.tagName === "select");
		assert.equal(moved?.value, "4", "and alpha's control shows its new priority");
	});
});


void test("a background rebuild that started before a priority change does not write the old priority back over the new one", () => {
	const output = execFileSync("python3", [join(repoRoot, "tests", "fixtures", "hub-cache-race.py"), hubServe], { encoding: "utf8" });

	const parsedResult: unknown = JSON.parse(output.trim().split("\n").at(-1) ?? "");

	if (!isPriorityReadings(parsedResult)) {
		throw new Error("the cache race fixture did not print its readings");
	}

	const result = parsedResult;

	assert.equal(result.first.priority, 2, "the build before the change read P2");
	assert.equal(result.after_change.priority, 0, "the poll after the change built fresh and read P0");
	assert.equal(result.later.priority, 0, "a later poll still reads P0, not the old rebuild's P2 written back over it");
});

/** A scratch copy of this repo's bin folder, so a bytecode cache beside the copy shows without dirtying this repo's bin folder. */
const copiedBin = (): string => {
	const binCopy = join(scratchDir("factory-hub-bin-"), "bin");
	mkdirSync(binCopy, { recursive: true });

	for (const name of readdirSync(join(repoRoot, "bin"))) {
		const from = join(repoRoot, "bin", name);

		if (!statSync(from).isFile()) {continue;}

		const to = join(binCopy, name);
		copyFileSync(from, to);
		chmodSync(to, 0o755);
	}

	return binCopy;
};

/** The scratch Mac's server environment with no inherited bytecode flag: a runner that sets PYTHONDONTWRITEBYTECODE would hide a bytecode cache the server writes itself. */
const envWithoutBytecodeFlag = async (): Promise<NodeJS.ProcessEnv> => {
	const env = { ...(await macReady()).env };
	delete env.PYTHONDONTWRITEBYTECODE;

	return env;
};

void test("starting the page server writes no __pycache__ beside the bin/factory it loads", async (t) => {
	const binCopy = copiedBin();
	const hub = await start(join(binCopy, "hub-serve"), await envWithoutBytecodeFlag());
	t.after(hub.stop);

	const answer = await hub.ask("/data.json");
	assert.equal(answer.status, 200, "the copied server answers the page's data");
	assert.equal(existsSync(join(binCopy, "__pycache__")), false, "loading bin/factory as a module writes no bytecode cache beside the copy");
});

void test("start kills a server that never listens before start throws", async () => {
	const machine = await macReady();
	const root = scratchDir("factory-hub-never-listens-");
	const server = join(root, "never-listens.py");
	// The sleeper runs 600 seconds, far longer than this test waits. A shorter
	// one would end by itself, and a start that never killed it would still
	// throw and leave nothing for ps to find.
	writeFileSync(server, [
		"#!/usr/bin/env python3",
		"import time",
		"time.sleep(600)",
	].join("\n") + "\n", { mode: 0o755 });

	// This server never listens, so a 2-second listen wait replaces the
	// 120-second default. A start whose kill is missing waits on the sleeper's
	// exit, so the race below bounds it at 120 seconds. That bound begins after
	// macReady(), not as a whole-test timeout: building the scratch Mac can take
	// over a minute on a busy Mac.
	const started = start(server, machine.env, { listenTimeoutMs: 2000 });

	// When the timer wins, start is still pending and rejects only once the
	// clean-up below kills its server. Handling that rejection here, before the
	// race, stops it failing the test process as unhandled.
	void started.catch(() => {});

	let timerWon = false;
	let deadlineTimer: NodeJS.Timeout | undefined;
	const deadline = new Promise<void>((resolve) => { deadlineTimer = setTimeout(() => { timerWon = true; resolve(); }, 120_000); });
	let startError: unknown;

	try {
		await Promise.race([started, deadline]);
	} catch (error) {
		startError = error;
	} finally {
		if (deadlineTimer !== undefined) {clearTimeout(deadlineTimer);}
	}

	// Read ps for this script's path in the wrapper's command line, not a pid
	// file the server writes: on a busy Mac Python may not have started when
	// start kills it, while the command line names the script from the spawn.
	// The clean-up runs before any assertion, so a failing test leaves no
	// sleeper behind.
	const processes = execFileSync("/bin/ps", ["-wwax", "-o", "pid=,command="], { encoding: "utf8" });
	const leftRunning = processes.split("\n").filter((line) => line.includes(server));

	for (const line of leftRunning) {
		const pid = Number(/^\s*(\d+)\s+/.exec(line)?.[1] ?? "");

		if (pid > 0) {try { process.kill(pid, "SIGKILL"); } catch { /* the process is already gone */ }}
	}

	assert.equal(timerWon, false, "start killed the server it never saw listening and threw within 120 seconds of being asked to start it; the 120-second timer won while start was still waiting for its 600-second server to end, so start had not killed it before throwing");
	assert.match(startError instanceof Error ? startError.message : String(startError ?? ""), /nothing listened/, "a server start never sees listening is its failure to report");
	assert.deepEqual(leftRunning, [], "no process naming the server start never saw listening was left running when start threw: start killed it before reporting the failure, not left it sleeping");
});

void test("start fails at once with the server's error output when the server exits before listening", async () => {
	const machine = await macReady();
	const root = scratchDir("factory-hub-exits-early-");
	const server = join(root, "exits-early.py");
	writeFileSync(server, [
		"#!/usr/bin/env python3",
		"import sys",
		String.raw`sys.stderr.write("hub server boomed on purpose\n")`,
		"sys.stderr.flush()",
		"sys.exit(3)",
	].join("\n") + "\n", { mode: 0o755 });

	const startedAt = Date.now();

	await assert.rejects(start(server, machine.env), /hub server boomed on purpose/, "the failure shows the exited server's error output");
	const elapsed = Date.now() - startedAt;
	// The bound is the whole 120-second listen wait, not a shorter allowance for Python to start and exit: a busy Mac can take longer than a shorter bound to do that, and a start that waited the whole wait would fail the rejection check above instead, its error carrying no server output.
	assert.ok(elapsed < 120_000, `start gave up at once, in ${elapsed}ms, not after its whole wait for a listen`);
});

void test("start runs the page server through the wrapper", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	assert.ok(hub.pid > 0, "start names the server process it spawned");
	const commandLine = execFileSync("/bin/ps", ["-ww", "-o", "command=", "-p", String(hub.pid)], { encoding: "utf8" }).trim();
	assert.match(commandLine, /hub-serve-wrapper\.py/, "the process start spawned is the wrapper, whose stdin pipe ends the server with this process; a direct spawn of bin/hub-serve would leave a server a killed test process cannot end");
});

void test("killing the process that started the page server with SIGKILL leaves no page server running", async (t) => {
	const machine = await macReady();
	const root = scratchDir("factory-hub-sigkill-");
	const holder = join(root, "holder.mjs");
	const ready = join(root, "ready.json");
	const port = await freePort();

	// The holder stands in for this test process: it spawns the page server
	// through `spawnHubServe`, the shared spawn `start` itself performs —
	// imported here, not copied, so changing that spawn changes this holder
	// too and this test fails with it — writes down the wrapper it spawned,
	// by a temporary file beside ready.json renamed into place, so this
	// test, which waits only for ready.json to exist, never reads a file
	// still being filled — and then only waits. Killing it with SIGKILL
	// closes that pipe with no handler able to run, which is the death a
	// killed test process leaves its server.
	writeFileSync(holder, [
		`import { spawnHubServe } from ${JSON.stringify(pathToFileURL(hubServeSpawn).href)};`,
		'import { renameSync, writeFileSync } from "node:fs";',
		"const [command, port, ready] = process.argv.slice(2);",
		"const { server } = spawnHubServe(command, Number(port), process.env);",
		"const temporaryReady = `${ready}.tmp`;",
		"writeFileSync(temporaryReady, JSON.stringify({ port: Number(port), wrapper: server.pid }));",
		"renameSync(temporaryReady, ready);",
		"setInterval(() => {}, 1000);",
	].join("\n") + "\n");

	const holderProcess = spawn(process.execPath, [holder, hubServe, String(port), ready], { stdio: "ignore", env: machine.env });
	holderProcess.unref();

	// Registered straight after the spawn, before any wait or read below can
	// throw: killing the holder closes the wrapper's stdin pipe, which ends
	// the page server in it, so a failure in this test leaves neither the
	// holder nor its server running. The wrapper's own clean-up joins this
	// one below, once its pid is known.
	t.after(() => {
		holderProcess.kill("SIGKILL");
	});

	// 120 seconds, as listening() allows: the holder is a fresh Node process,
	// and on a busy Mac its start alone can take longer than 10 seconds.
	const readyDeadline = Date.now() + 120_000;

	while (!existsSync(ready) && Date.now() < readyDeadline) {await new Promise((resolve) => { setTimeout(resolve, 25); });}

	assert.ok(existsSync(ready), "the holder started a page server through the wrapper");
	const started: unknown = JSON.parse(readFileSync(ready, "utf8"));

	if (!isRecord(started) || !isNumber(started.port) || !isNumber(started.wrapper)) {throw new Error("the holder did not name the wrapper it spawned");}

	const wrapperPid = started.wrapper;

	t.after(() => {
		try { process.kill(wrapperPid, "SIGKILL"); } catch { /* the wrapper is already gone */ }
	});

	await listening(port);
	assert.doesNotThrow(() => { process.kill(wrapperPid, 0); }, "the wrapper, and the page server in it, is running before its starter is killed");

	holderProcess.kill("SIGKILL");

	// 60 seconds, as criterion 2 allows: on a busy Mac the wrapper can take
	// longer than a few seconds to notice its closed stdin and end, and a
	// server not tied to its starter runs for ever, so the longer bound
	// proves the same thing without failing under load.
	const goneDeadline = Date.now() + 60_000;
	let wrapperAlive = true;

	while (Date.now() < goneDeadline) {
		try { process.kill(wrapperPid, 0); } catch { wrapperAlive = false; break; }

		await new Promise((resolve) => { setTimeout(resolve, 25); });
	}

	assert.equal(wrapperAlive, false, "the page server ended within 60 seconds of its starter being killed with SIGKILL");

	await assert.rejects(listening(port, { timeoutMs: 0 }), /nothing listened/, "nothing listens on the page server's port after its starter was killed");
});

void test("loading the hub server through the cache race fixture writes no __pycache__ beside the copy it loads", async () => {
	const binCopy = copiedBin();
	const env = await envWithoutBytecodeFlag();
	const output = execFileSync("python3", [join(repoRoot, "tests", "fixtures", "hub-cache-race.py"), join(binCopy, "hub-serve")], { encoding: "utf8", env });
	const parsedResult: unknown = JSON.parse(output.trim().split("\n").at(-1) ?? "");

	if (!isLaterPriority(parsedResult)) {
		throw new Error("the cache race fixture did not print its later reading");
	}

	const result = parsedResult;
	assert.equal(result.later.priority, 0, "the fixture ran the copied server through the race");
	assert.equal(existsSync(join(binCopy, "__pycache__")), false, "loading bin/hub-serve and the bin/factory it loads writes no bytecode cache beside the copy");
});

void describe("the page header and global section controls", { concurrency: 8 }, () => {
	void test("a project with no root Bead shows a disabled P\u2014 in its header, never a made-up priority", async (t) => {
		const answer = { body: await sharedPage() };
		let priority: number | null = null;

		const data = (): HubData => ({
			counts: { projects: 1, ems: 0, runs: 0 },
			projects: [{ project: "alpha", priority, em_count: 0, run_count: 0, asks: [], epic_managers: [] }],
		});

		const page = await runPage(answer.body, data);
		const header = (): PageElement => page.sectionUnder(page.projects, "alpha \u00b7").children[0];

		const control = (): PageElement => {
			const found = walkPage(header()).find((each) => each.tagName === "select");
			assert.ok(found, "alpha's header carries a priority control");

			return found;
		};

		assert.equal(header().textContent ?? "", "alpha \u00b7 P\u2014go \u00b7 0 EMs \u00b7 0 Runs", "the header shows P\u2014 where a priority would stand, its go button beside it");
		assert.deepEqual(Array.from(control().children).map((option) => option.textContent), ["P\u2014"], "the control's only choice is P\u2014");
		assert.equal(control().disabled, true, "and the control is disabled, there being no root Bead to hold a change");
		assert.equal(control().value, "", "and no made-up priority is selected");

		priority = 1;
		await page.refreshPage();
		assert.equal(control().value, "1", "once the project has a root Bead priority, the control shows it");
		assert.equal(control().disabled, false, "and the control can be used again");
	});

	void test("the top global section holds only the priority floor control and one global go, and each sends its tap to the server", async (t) => {
		const answer = { body: await sharedPage() };
		let floor: number | null = 1;

		const current: HubData = {
			counts: { projects: 0, ems: 0, runs: 0 },
			get priority_floor() {return floor;},
			projects: [],
		};

		const page = await runPage(answer.body, () => current);
		const globalButtons = walkPage(page.globalSection).filter((each) => each.tagName === "button");
		assert.equal(globalButtons.length, 1, "the global section carries exactly one go button");
		assert.equal(globalButtons[0]?.textContent, "go", "the one global button is the go");
		assert.doesNotMatch(page.globalSection.textContent ?? "", /beta|gamma/, "no project stands in a list in the global section");
		const control = walkPage(page.globalSection).find((each) => each.tagName === "select");
		assert.ok(control, "the global section carries the priority floor control");
		assert.deepEqual(
			Array.from(control.children).map((option) => option.textContent),
			["no floor", "P0", "P1", "P2", "P3", "P4"],
			"the floor control offers no floor and P0 to P4",
		);
		assert.equal(control.value, "1", "showing the P1 floor the data carries");
		assert.equal(page.sentToServer.length, 0, "showing the global section sent nothing by itself");
		await buttonIn(page.globalSection, "go").onclick?.();
		assert.equal(page.sentToServer.length, 1, "tapping the global go sent one request");
		assert.equal(page.sentToServer[0]?.path, "/go-all", "to the global go endpoint, at the page's own address");
		assert.deepEqual(JSON.parse(page.sentToServer[0]?.body ?? ""), {}, "for every project at or above the floor, naming none");
		assert.equal(page.sentToServer[0]?.headers["X-Hub-Key"], pageKey(answer.body), "carrying the key the page was served with");
		floor = 2;
		control.value = "2";
		await control.onchange?.();
		assert.equal(page.sentToServer.length, 2, "changing the floor control sent one more request");
		assert.equal(page.sentToServer[1]?.path, "/floor", "to the floor endpoint, at the page's own address");
		assert.deepEqual(JSON.parse(page.sentToServer[1]?.body ?? ""), { floor: 2 }, "naming the new floor");
		assert.equal(page.sentToServer[1]?.headers["X-Hub-Key"], pageKey(answer.body), "carrying the key the page was served with");
		floor = null;
		await page.refreshPage();
		assert.equal(control.value, "", "with no floor in the data, the control shows no floor");
	});

	void test("a successful global go shows which projects were set going beside the button", async (t) => {
		const answer = { body: await sharedPage() };
		const current: HubData = { counts: { projects: 0, ems: 0, runs: 0 }, priority_floor: 1, projects: [] };
		const page = await runPage(answer.body, () => current, () => ({ status: 200, message: "set going: beta, gamma" }));
		const message = walkPage(page.globalSection).find((each) => each.className === "global-message");
		assert.ok(message, "the global section carries a message beside its go");
		assert.equal(message.textContent, "", "before the tap the message says nothing");
		await buttonIn(page.globalSection, "go").onclick?.();
		assert.equal(page.sentToServer[0]?.path, "/go-all", "the tap sent the global go");
		assert.equal(message.textContent, "set going: beta, gamma", "the server's own answer stands beside the button, through the reload that follows it, so the person sees which projects were set going");
	});

	void test("each project section's header carries its own go button, sending only that project's go when tapped", async (t) => {
		const answer = { body: await sharedPage() };

		const current: HubData = {
			counts: { projects: 2, ems: 0, runs: 0 },
			priority_floor: 1,
			projects: [hubProject("beta", 0), hubProject("gamma", 1)],
		};

		const page = await runPage(answer.body, () => current);
		const betaHeader = page.sectionUnder(page.projects, "beta \u00b7").children[0];
		const gammaHeader = page.sectionUnder(page.projects, "gamma \u00b7").children[0];
		buttonIn(betaHeader, "go");
		buttonIn(gammaHeader, "go");
		assert.equal(walkPage(page.globalSection).filter((each) => each.tagName === "button").length, 1, "the global section still carries only its one go, no per-project list");
		assert.equal(page.sentToServer.length, 0, "showing the sections sent nothing by itself");
		await buttonIn(betaHeader, "go").onclick?.();
		assert.equal(page.sentToServer.length, 1, "tapping beta's header go sent one request");
		assert.equal(page.sentToServer[0]?.path, "/go", "to the go endpoint, at the page's own address");
		assert.deepEqual(JSON.parse(page.sentToServer[0]?.body ?? ""), { project: "beta" }, "for the project whose header carries the tapped go");
		assert.equal(page.sentToServer[0]?.headers["X-Hub-Key"], pageKey(answer.body), "carrying the key the page was served with");
	});

	void test("a project header's go and priority messages stand on their own line below its counts, in normal weight", async (t) => {
		const answer = { body: await sharedPage() };
		let reply = { status: 409, message: "alpha is below the priority floor P1, so it was not set going and its Project Manager was not told" };

		const current: HubData = {
			counts: { projects: 1, ems: 0, runs: 0 },
			priority_floor: 1,
			projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [], epic_managers: [] }],
		};

		const page = await runPage(answer.body, () => current, () => reply);
		const header = page.sectionUnder(page.projects, "alpha \u00b7").children[0];
		const goMessage = walkPage(header).find((each) => each.className === "go-message");
		assert.ok(goMessage, "alpha's header carries a go message beside its go button");
		const priorityMessage = walkPage(header).find((each) => each.className === "priority-message");
		assert.ok(priorityMessage, "alpha's header carries a priority message beside its priority control");
		await buttonIn(header, "go").onclick?.();
		assert.equal(goMessage.textContent, reply.message, "the go's answer stands in the header's go message");
		reply = { status: 200, message: "alpha is now P4" };
		const control = walkPage(header).find((each) => each.tagName === "select");
		assert.ok(control, "alpha's header carries a priority control");
		control.value = "4";
		await control.onchange?.();
		assert.equal(priorityMessage.textContent, reply.message, "the priority change's answer stands in the header's priority message");
		assert.match(answer.body, /\.go-message[^{]*\{[^}]*display:\s*block[^}]*font-weight:\s*400[^}]*margin-top:\s*0\.25rem/, "the go message stands on its own line below the header row, in normal weight with a small top margin, so the counts read whole and the message reads as its own sentence");
		assert.match(answer.body, /\.priority-message[^{]*\{[^}]*display:\s*block[^}]*font-weight:\s*400[^}]*margin-top:\s*0\.25rem/, "the priority message stands on its own line below the header row, in normal weight with a small top margin, so the counts read whole and the message reads as its own sentence");
	});
});


// Serial: its tests share the stand-in panes file, the Profile's floor line and
// the Notice files, so two of them setting projects going at once would race
// each other's fixtures. The concurrency lives in its neighbours instead.
void describe("the page actions that set projects going and change the floor", { concurrency: 1 }, () => {
	void test("\"go\" in a project section's header leaves its Project Manager the get-to-work Notice through report-pm", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");
		const reply = await goViaHub(hub, { project: "beta" }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(reply.status, 200, reply.body);
		assert.match(
			noticeFor(machine, "pm-beta"),
			/From the hub page, on the person's word: get to work/,
			"beta's Project Manager has the get-to-work Notice report-pm left for it",
		);
	});

	void test("\"go\" without the person's key or identity is refused and leaves no Notice", async (t) => {
		const machine = await macReady();
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");
		const before = noticeFor(machine, "pm-beta");

		for (const headers of [
			{},
			{ "X-Hub-Key": "not-the-page-key" },
			{ "Tailscale-User-Login": personLogin, Host: `${personTailscaleName}:${hub.port}` },
			{ "X-Hub-Key": pageKey(page.body), "Tailscale-User-Login": "other@example.com", Host: `${personTailscaleName}:${hub.port}` },
			{ "X-Hub-Key": pageKey(page.body), Host: `evil.example.com:${hub.port}` },
		]) {
			const reply = await goViaHub(hub, { project: "beta" }, headers);
			assert.equal(reply.status, 403, `refused with headers ${JSON.stringify(headers)}`);
		}

		assert.equal(noticeFor(machine, "pm-beta"), before, "no get-to-work Notice was left for beta's Project Manager");
	});

	void test("\"go\" naming a project below the priority floor whose Project Manager is not running changes nothing and does not claim its Project Manager was told", async (t) => {
		const machine = await macReady();
		t.after(addToProfile(machine, ["PRIORITY_FLOOR=P1"]));
		const hub = await start();
		t.after(hub.stop);

		// Zeta (P2) stands below the P1 floor and its Project Manager is not running,
		// so report-pm alone would only hold the Notice for its next session: the go
		// must change nothing, hold nothing, and claim nothing.
		await assertBelowFloorGoRefused(machine, hub, "zeta");
	});

	void test("\"go\" naming a project below the priority floor whose Project Manager is running changes nothing and does not claim its Project Manager was told", async (t) => {
		const machine = await macReady();
		t.after(addToProfile(machine, ["PRIORITY_FLOOR=P1"]));
		const hub = await start();
		t.after(hub.stop);

		// Alpha (P2) also stands below the P1 floor, and report-pm alone would hand
		// its running Project Manager the Notice at once: the go must still be
		// refused before report-pm runs, leaving both files exactly as they were.
		await assertBelowFloorGoRefused(machine, hub, "alpha");
	});

	void test("the global go sets going every project at or above the priority floor, the project on the floor included, and never a project below it", async (t) => {
		const machine = await macReady();
		t.after(addToProfile(machine, ["PRIORITY_FLOOR=P1"]));
		// Every at-or-above project's Project Manager stands running for this tap, so
		// report-pm leaves each one's Notice at once instead of opening its Manager:
		// the stand-in panes gain the PM panes the shared scratch Mac leaves stopped.
		t.after(addProjectManagerPanes(machine, ["delta", "epsilon", "socratic-dialogue-facilitator", "pi-plain-voice", "pi-prompt-autocorrect"]));
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");
		const key = { "X-Hub-Key": pageKey(page.body) };
		// Zeta (P2, below the P1 floor) carries a loose end that would rank it first
		// among the projects with work to start, and alpha (P2) stands below it too:
		// the global go must leave both exactly as they were, Notices held or left
		// alike, while delta (P0) and gamma (P1, on the floor itself) are set going.
		const alphaNotice = noticeFor(machine, "pm-alpha");
		const alphaHeld = heldFor(machine, "pm-alpha");
		const zetaNotice = noticeFor(machine, "pm-zeta");
		const zetaHeld = heldFor(machine, "pm-zeta");
		const reply = await goAllViaHub(hub, key);
		assert.equal(reply.status, 200, reply.body);
		assert.match(reply.body, /set going/, "the answer says the projects at or above the floor were set going");
		assert.match(noticeFor(machine, "pm-delta"), /From the hub page, on the person's word: get to work/, "delta (P0, at or above the floor) was set going by the global go");
		assert.match(noticeFor(machine, "pm-gamma"), /From the hub page, on the person's word: get to work/, "gamma (P1, on the floor itself) was set going by the global go");
		assert.equal(noticeFor(machine, "pm-alpha"), alphaNotice, "alpha (P2, below the floor) got no Notice from the global go");
		assert.equal(heldFor(machine, "pm-alpha"), alphaHeld, "and no Notice was held for alpha either: the global go changed nothing there");
		assert.equal(noticeFor(machine, "pm-zeta"), zetaNotice, "zeta (P2, below the floor, loose end aside) got no Notice from the global go");
		assert.equal(heldFor(machine, "pm-zeta"), zetaHeld, "and no Notice was held for zeta either: the global go changed nothing there");
	});

	void test("the global go leaves a paused and a retired project untouched, even at P0 with their Project Managers running", async (t) => {
		const machine = await macReady();
		t.after(addToProfile(machine, ["PRIORITY_FLOOR=P1"]));
		const projectsByName = reposByName(machine);
		const deltaRepo = projectsByName.get("delta");
		const epsilonRepo = projectsByName.get("epsilon");
		assert.ok(deltaRepo && epsilonRepo, "delta and epsilon stand on the scratch Mac's project list");
		// Delta's root Bead is deferred (paused) and epsilon's is closed (retired) for
		// this tap only, both restored open after: at P0 both stand at or above the
		// P1 floor, so only their paused and retired states can leave them out.
		t.after(() => {
			runOrFail(deltaRepo, "bd", ["update", machine.deltaRoot, "-s", "open"]);
			runOrFail(epsilonRepo, "bd", ["update", machine.epsilonRoot, "-s", "open"]);
		});
		runOrFail(deltaRepo, "bd", ["update", machine.deltaRoot, "-s", "deferred"]);
		runOrFail(epsilonRepo, "bd", ["close", machine.epsilonRoot]);
		// Every at-or-above project's Project Manager stands running for this tap,
		// paused and retired ones included, so report-pm alone would leave each
		// one's Notice at once: the stand-in panes gain the PM panes the shared
		// scratch Mac leaves stopped.
		t.after(addProjectManagerPanes(machine, ["delta", "epsilon", "socratic-dialogue-facilitator", "pi-plain-voice", "pi-prompt-autocorrect"]));
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");
		const key = { "X-Hub-Key": pageKey(page.body) };
		const betaNotice = noticeFor(machine, "pm-beta");
		const deltaNotice = noticeFor(machine, "pm-delta");
		const deltaHeld = heldFor(machine, "pm-delta");
		const epsilonNotice = noticeFor(machine, "pm-epsilon");
		const epsilonHeld = heldFor(machine, "pm-epsilon");
		const reply = await goAllViaHub(hub, key);
		assert.equal(reply.status, 200, reply.body);
		assert.match(reply.body, /set going: beta/, "beta (P0 and active) was set going, so the tap reached the projects it should");
		assert.doesNotMatch(reply.body, /delta|epsilon/, "neither the paused nor the retired project is named among the projects set going");
		assert.notEqual(noticeFor(machine, "pm-beta"), betaNotice, "beta's Project Manager gained the get-to-work Notice from the global go");
		assert.equal(noticeFor(machine, "pm-delta"), deltaNotice, "delta (paused, deferred root) got no Notice from the global go");
		assert.equal(heldFor(machine, "pm-delta"), deltaHeld, "and no Notice was held for delta either: the global go changed nothing there");
		assert.equal(noticeFor(machine, "pm-epsilon"), epsilonNotice, "epsilon (retired, closed root) got no Notice from the global go");
		assert.equal(heldFor(machine, "pm-epsilon"), epsilonHeld, "and no Notice was held for epsilon either: the global go changed nothing there");
	});

	void test("changing the priority floor from the page writes the Profile the way factory floor does, and the next data carries the new floor", async (t) => {
		const machine = await macReady();
		const profilePath = join(machine.home, ".config", "factory", "profile");
		const profileAsBuilt = readFileSync(profilePath, "utf8");
		t.after(() => writeFileSync(profilePath, profileAsBuilt));
		const hub = await start();
		t.after(hub.stop);

		const page = await hub.ask("/");
		const key = { "X-Hub-Key": pageKey(page.body) };
		const reply = await floorViaHub(hub, { floor: 1 }, key);
		assert.equal(reply.status, 200, reply.body);
		assert.ok(readFileSync(profilePath, "utf8").split("\n").includes("PRIORITY_FLOOR=P1"), "the Profile's PRIORITY_FLOOR line now names P1, as factory floor writes it");
		const data = hubDataOf((await hub.ask("/data.json")).body);
		assert.equal(data.priority_floor, 1, "the very next data the page polls carries the new floor");
		const invalid = await floorViaHub(hub, { floor: 5 }, key);
		assert.equal(invalid.status, 400, "a floor past P4 is refused");
		assert.ok(readFileSync(profilePath, "utf8").split("\n").includes("PRIORITY_FLOOR=P1"), "and the Profile kept the floor it had");
		const refused = await floorViaHub(hub, { floor: 2 }, {});
		assert.equal(refused.status, 403, "without the person's key the floor change is refused");
		const removed = await floorViaHub(hub, { floor: null }, key);
		assert.equal(removed.status, 200, removed.body);
		assert.ok(readFileSync(profilePath, "utf8").split("\n").includes("PRIORITY_FLOOR="), "removing the floor leaves its line empty, as factory floor none does");
		const cleared = hubDataOf((await hub.ask("/data.json")).body);
		assert.equal(cleared.priority_floor, null, "and the next data carries no floor");
	});
});

