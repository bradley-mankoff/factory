/**
 * The hub page (fac-ook.1, fac-ook.3): one read-only page on the loopback address that
 * counts what is in motion and lists each active project by priority, then name, with each Epic
 * Manager's section inside it, holding its live Runs. The seam is the page's own interface: HTTP on one
 * side, and the Factory's own state on the other — a scratch Mac whose projects file names
 * scratch git repos with real Beads (roots, Epics, an open Ask made by the real factory
 * command), a stand-in herdr naming Epic Manager panes standing in their Epic folders, a
 * stand-in Archon answering only the gates' attention queue and the approvals that `factory
 * asks` and `factory answer` make, and archon-bar's snapshot file, the one source of every
 * Run the page shows (fac-as77.24.7). A caller reads /data.json the way the
 * page does every few seconds, and / the way a browser does.
 *
 * Speed (fac-as77.102): one build reads every scratch project's Beads and Asks
 * over slow `bd` and `factory` commands, so a test that only needs the page's HTML or
 * one data build takes it from a shared server or a shared build instead of starting
 * a server and rebuilding per test. The mutations — answering, priority, go and the
 * floor — still go over HTTP to a fresh server each, because each changes the scratch
 * Mac the next test reads. A test that writes its own archon-bar snapshot likewise
 * starts a fresh server over the shared Mac, with the snapshot restored after it.
 * Two places reach inside bin/hub-serve, both with a slow stand-in build because no
 * caller at the HTTP seam can hold a build open: the cache-race fixture below, and
 * the in-process builds the shared data tests read through (tests/fixtures/hub-build.py),
 * which prints the same JSON /data.json carries.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request } from "node:http";
import { connect, createServer } from "node:net";
import type { AddressInfo, Server } from "node:net";
import { homedir, networkInterfaces } from "node:os";
import { basename, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import type { TestContext } from "node:test";
import { createContext, runInContext } from "node:vm";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = join(import.meta.dirname, "..");
const hubServe = join(repoRoot, "bin", "hub-serve");
const factoryCommand = join(repoRoot, "bin", "factory");

// How long a test waits for a question it asked to show before failing: well past a
// first build whose Beads reads are cut off at the server's own limit under load.
const SHOW_LIMIT_MS = 120_000;

// A stand-in bd in `bin`: `script` runs first, then the real bd answers.
function writeStandInBd(bin: string, script: string): void {
	const realBd = execFileSync("which", ["bd"], { encoding: "utf8" }).trim();

	writeFileSync(join(bin, "bd"), `#!/bin/sh\n${script}exec ${JSON.stringify(realBd)} "$@"\n`, { mode: 0o755 });
}

const pmPane = join(repoRoot, "bin", "pm-pane");

type Reply = { status: number; headers: Record<string, string | Array<string> | undefined>; body: string };

/** One live Run under a Manager's section (fac-as77.24.7), as archon-bar's snapshot tags it: the pane that started it, whether it waits on the person, and its workflow, epic, Bead, node and model, each null when the Run lacks the tag. */
type HubRun = {
	id: string | null;
	pane: string | null;
	waiting: boolean;
	workflow: string | null;
	epic: string | null;
	bead: string | null;
	node: string | null;
	model: string | null;
	title: string;
	detail: string;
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
	/** True only on a landing Ask whose closed Beads and branch were never read for it: the Beads in hand do not name its Epic and no context was ever read to keep (fac-as77.24.14). False when they were read, however empty; absent only on older fixtures. */
	landing_context_unread?: boolean;
};

/** One entry in the sidebar the hub server lists its pages with (fac-as77.24.1): its title, the address relative to the page carrying it, and whether that page is the one open. */
type HubPageLink = { title: string; href: string; current: boolean };

/** One Manager's latest turn and its account's usage left (fac-as77.24.6): the pane, the model that answered its latest turn and when that turn was, each from the activity record, and whatever five-hour and weekly windows usage-bar reads for that model's account, each window's percent left and reset time. A Manager with no turn in the record, and a model whose account usage-bar does not read, carry less: no manager at all in the first case, and no usage in the second. Absent only on older fixtures, which the page reads as no Manager facts. */
type HubManager = {
	pane: string;
	model: string;
	at: string;
	usage?: {
		five_hour?: { left: number; resets_at: string | null };
		weekly?: { left: number; resets_at: string | null };
	};
};

type HubData = {
	counts: { projects: number; ems: number; runs: number };
	/** The sidebar's pages (fac-as77.24.1): Main, and Memory where this Mac can serve it. Absent only on older fixtures, which the page reads as Main alone. */
	pages?: Array<HubPageLink>;
	/** This Mac's priority floor (fac-ook.14): the lowest priority number the Factory sets going, or null when the Profile names no floor. Older page fixtures without one read as no floor. */
	priority_floor?: number | null;
	projects: Array<{
		project: string;
		priority: number | null;
		/** The root Bead's due date as the page data carries it, or null when the root names none; absent only on older fixtures. */
		due?: string | null;
		/** The project's open Epics as the page data carries the count, the root apart; absent only on older fixtures. */
		open_epics?: number;
		em_count: number;
		run_count: number;
		asks: Array<HubAsk>;
		/** The Runs at the project's own level: those a Project Manager started, and any whose Epic Manager pane is not up. Absent only on older fixtures. */
		runs?: Array<HubRun>;
		/** The project's Project Manager's latest turn (fac-as77.24.6), or null when the activity record names no turn for its pane. Absent only on older fixtures. */
		manager?: HubManager | null;
		epic_managers: Array<{ epic: string | null; epic_title: string | null; label: string; run_count: number; asks: Array<HubAsk>; /** The Runs that Epic Manager's pane started (fac-as77.24.7). Absent only on older fixtures. */ runs?: Array<HubRun>; /** That Epic Manager's latest turn (fac-as77.24.6), or null when the activity record names no turn for its pane. Absent only on older fixtures. */ manager?: HubManager | null }>;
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

/** A guard that checks one Run line in the page's data before the test reads it. */
function isHubRun(value: unknown): value is HubRun {
	return (
		isRecord(value) &&
		isTextOrNothing(value.id) &&
		isTextOrNothing(value.pane) &&
		typeof value.waiting === "boolean" &&
		isTextOrNothing(value.workflow) &&
		isTextOrNothing(value.epic) &&
		isTextOrNothing(value.bead) &&
		isTextOrNothing(value.node) &&
		isTextOrNothing(value.model) &&
		typeof value.title === "string" &&
		typeof value.detail === "string"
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
		(value.landing_context_unread === undefined || typeof value.landing_context_unread === "boolean") &&
		closedOk
	);
}

/** A guard that checks one usage window in a Manager's facts before the test reads it. */
function isHubManagerWindow(value: unknown): value is { left: number; resets_at: string | null } {
	return isRecord(value) && isNumber(value.left) && isTextOrNothing(value.resets_at);
}

/** A guard that checks one Manager's facts in the page's data before the test reads them. */
function isHubManager(value: unknown): value is HubManager {
	return (
		isRecord(value) &&
		isText(value.pane) &&
		isText(value.model) &&
		isText(value.at) &&
		(value.usage === undefined ||
			(isRecord(value.usage) &&
				(value.usage.five_hour === undefined || isHubManagerWindow(value.usage.five_hour)) &&
				(value.usage.weekly === undefined || isHubManagerWindow(value.usage.weekly))))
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
		Array.isArray(value.runs) &&
		value.runs.every(isHubRun) &&
		(value.manager === undefined || value.manager === null || isHubManager(value.manager))
	);
}

/** A guard that checks one project in the page's data before the test reads it. */
function isHubProject(value: unknown): value is HubData["projects"][number] {
	return (
		isRecord(value) &&
		isText(value.project) &&
		isNumberOrNothing(value.priority) &&
		(value.due === undefined || value.due === null || isText(value.due)) &&
		(value.open_epics === undefined || isNumber(value.open_epics)) &&
		isNumber(value.em_count) &&
		isNumber(value.run_count) &&
		Array.isArray(value.asks) &&
		value.asks.every(isHubAsk) &&
		Array.isArray(value.runs) &&
		value.runs.every(isHubRun) &&
		(value.manager === undefined || value.manager === null || isHubManager(value.manager)) &&
		Array.isArray(value.epic_managers) &&
		value.epic_managers.every(isEpicManagerEntry)
	);
}

/** A guard that checks one sidebar entry before the test reads it. */
function isHubPageLink(value: unknown): value is HubPageLink {
	return isRecord(value) && isText(value.title) && isText(value.href) && typeof value.current === "boolean";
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
		(value.pages === undefined || (Array.isArray(value.pages) && value.pages.every(isHubPageLink))) &&
		Array.isArray(value.projects) &&
		value.projects.every(isHubProject)
	);
}

/** Beta's project-level Asks in one page-data reading, or none when beta has no section. */
const betaAsksOf = (data: HubData): Array<HubAsk> => data.projects.find((each) => each.project === "beta")?.asks ?? [];

/** Every Ask in one named project's section, at its own level and under its Epic Managers. */
const asksOfProject = (data: HubData, project: string): Array<HubAsk> => {
	const entry = data.projects.find((each) => each.project === project);

	return [...(entry?.asks ?? []), ...(entry?.epic_managers.flatMap((manager) => manager.asks) ?? [])];
};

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
	/** A checkbox's checked state, as the page sets and reads it. */
	checked: boolean;
	/** How many times the page scrolled this element into view, as a browser's scrollIntoView goes on record here. */
	scrolls: number;
	scrollIntoView: () => void;
	onclick: (() => Promise<void>) | null;
	onchange: (() => Promise<void>) | null;
	/** A search box's handler, as the bar page sets it and a test fires it by typing. */
	oninput: (() => void) | null;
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
		scrolls: 0,
		scrollIntoView() {
			element.scrolls++;
		},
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
		checked: false,
		onclick: null,
		onchange: null,
		oninput: null,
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
	betaRoot: string;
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

/** The stand-in document's elements by id, made once per id as a browser's document holds one element per id. The entries given stand first, so a test can hold the very element a page writes to. */
const elementsById = (entries: Array<[string, PageElement]> = []): ((id: string) => PageElement) => {
	const registry = new Map<string, PageElement>(entries);

	return (id: string): PageElement => {
		const found = registry.get(id);

		if (found) {return found;}

		const made = pageElement();
		registry.set(id, made);

		return made;
	};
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

/** One gate item in a stand-in attention file, as a gated Run's pause writes it. */
const gateItem = (run: string, question: string) => ({
	kind: "attention",
	form: "approval",
	message: question,
	pausedAt: new Date().toISOString(),
	run: { id: run, workflow: "factory-build-gated" },
});

/** Five turns of the event loop, so promise-lived work settles the way a timer firing settles it. */
const tick = async (): Promise<void> => {
	for (let step = 0; step < 5; step++) {
		await new Promise((resolve) => { setTimeout(resolve, 0); });
	}
};

/**
 * Every fetch one page under test started, recorded as it started it and waited on
 * as a set, and the wait for them the harness settles on: a harness that drives a
 * page through a real hub server waits for the page's own asks to be answered,
 * then ticks, instead of counting timer turns. Five zero timers fire at once
 * while a hub answer is still on its way under load, and the page stood empty
 * when the test read what it drew.
 */
type PageFetches = {
	/** Record one fetch the page started, handing the page that same promise back. */
	record: <Answer>(fetching: Promise<Answer>) => Promise<Answer>;
	/** Wait until every recorded fetch has been answered, ticking after each round so the page can go on from an answer; a page that asks again from an answer is waited on again, until it asks no more. */
	waitUntilAnswered: () => Promise<void>;
};

const fetchesOf = (): PageFetches => {
	const started: Array<Promise<unknown>> = [];

	return {
		record: (fetching) => {
			started.push(fetching);

			return fetching;
		},
		waitUntilAnswered: async () => {
			let waitedOn = 0;

			while (waitedOn < started.length) {
				const round = started.slice(waitedOn);
				waitedOn = started.length;
				await Promise.allSettled(round);
				await tick();
			}

			await tick();
		},
	};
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

	// alpha (P2) is the project in motion: an EM pane is up, and archon-bar's snapshot,
	// where a test writes one, names its Runs.
	const alpha = projectResults[0];
	// beta (P0) has an open Epic, partly done (below); gamma (P1, due) only an open Ask.
	// Both still get a section, ahead of alpha by priority.
	const beta = projectResults[1];
	const gamma = projectResults[2];
	// delta (P0) has nothing open, up or running, so it gets no section at all.
	const delta = projectResults[3];
	// epsilon (P0, due after beta) has an open Epic and nothing else: no EM up, no
	// open Ask. It gets a section, behind beta on the name tiebreak between
	// two P0 projects and ahead of every P1 project.
	const epsilon = projectResults[4];
	// zeta (P2, no due date) has the weakest roadmap place of the projects the
	// global-go test ranks, so the test can show a below-floor project never being
	// set going. It has no open Epic, Epic Manager, Run in motion or open Ask, so
	// it gets no section.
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

	// Alpha's Epic Manager pane stands in this Epic's folder, so the page heads
	// its section with this Bead's title, read from alpha's Beads by the folder's
	// Epic id — never with the id itself.
	const alphaEpic = bead(alpha.repo, ["--type=epic", "--title=Alpha Epic Title", `--parent=${alpha.rootId}`]);

	bead(epsilon.repo, ["--type=epic", "--title=Epsilon Epic", `--parent=${epsilon.rootId}`]);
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

	// The stand-in Archon, at the edge: the attention queue (a Human gate each paused
	// Run waits at), each gate Run's own get (the pane that asked it, which `factory
	// asks` reads), and the approvals and rejections `factory answer` makes. It
	// answers no Run list, no project list and no Run's nodes: the page reads Runs
	// from archon-bar's snapshot alone (fac-as77.24.7), and a command asking for
	// them would be the page reading Archon again. Every call it takes is logged
	// with the command that made it when a test names a log, so a test can tell
	// which program asked.
	const getDir = join(root, "gets");
	mkdirSync(getDir);

	const getFor = (id: string, reply: Record<string, JsonValue>): void => {
		writeFileSync(join(getDir, `${id}.json`), `${JSON.stringify(reply)}\n`);
	};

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
	const archonCalls = join(root, "archon-calls.log");
	writeFileSync(archonCalls, "");
	writeFileSync(
		join(standin, "archon"),
		`#!/bin/sh
[ -n "$HUB_ARCHON_LOG" ] && printf '%s :: %s\\n' "$(ps -o command= -p "$PPID")" "$*" >> "$HUB_ARCHON_LOG"
case "$1 $2" in
\t"workflow get") cat "$HUB_GET/$3.json" 2>/dev/null || printf '{}\\n' ;;
\t"workflow attention") case "\${3-}" in -*) cat "$HUB_ATTENTION/$(basename "$PWD").json" 2>/dev/null || printf '{"ok":true,"items":[]}\\n' ;; "") cat "$HUB_ATTENTION/$(basename "$PWD").json" 2>/dev/null || printf '{"ok":true,"items":[]}\\n' ;; *) cat "$HUB_ATTENTION/run-$3.json" 2>/dev/null || printf '{"ok":true,"item":null}\\n' ;; esac ;;
\t"workflow approve") printf '%s %s\\n' "$PWD" "$*" >> "$HUB_ARCHON_CALLS"; python3 -c 'import json,sys; p,r=sys.argv[1],sys.argv[2]; d=json.load(open(p)); d["items"]=[i for i in d.get("items",[]) if not (isinstance(i.get("run"),dict) and i["run"].get("id")==r)]; open(p,"w").write(json.dumps(d)+"\\n")' "$HUB_ATTENTION/$(basename "$PWD").json" "$3" 2>/dev/null || true ;;
\t"workflow reject") printf '%s %s\\n' "$PWD" "$*" >> "$HUB_ARCHON_CALLS"; python3 -c 'import json,sys; p,r=sys.argv[1],sys.argv[2]; d=json.load(open(p)); d["items"]=[i for i in d.get("items",[]) if not (isinstance(i.get("run"),dict) and i["run"].get("id")==r)]; open(p,"w").write(json.dumps(d)+"\\n")' "$HUB_ATTENTION/$(basename "$PWD").json" "$3" 2>/dev/null || true ;;
\t*) printf '{}\\n' ;;
esac
`,
		{ mode: 0o755 },
	);

	mac = {
		home,
		standin,
		panes,
		repos: { alpha: alpha.repo, gamma: gamma.repo },
		alphaRoot: alpha.rootId,
		betaRoot: beta.rootId,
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
		env: { ...env, HUB_PANES: panes, HUB_GET: getDir, HUB_ATTENTION: attentionDir, HUB_ARCHON_CALLS: archonCalls, HUB_CACHE_SECONDS: "1" },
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

/** Wait until something accepts a connection on the port. */
const listening = (port: number): Promise<void> =>
	new Promise((resolve, reject) => {
		const deadline = Date.now() + 10_000;

		const attempt = () => {
			const socket = connect({ host: "127.0.0.1", port });
			socket.on("connect", () => {
				socket.destroy();
				resolve();
			});
			socket.on("error", () => {
				if (Date.now() > deadline) {reject(new Error(`nothing listened on 127.0.0.1:${port}`));}
				else {setTimeout(attempt, 25);}
			});
		};

		attempt();
	});

type StartedHub = {
	port: number;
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

/** The hub server, started on a free port over the scratch Mac. */
const start = async (command = hubServe, env?: NodeJS.ProcessEnv): Promise<StartedHub> => {
	const machine = await macReady();
	const port = await freePort();
	const server = spawn(command, [String(port)], { stdio: "ignore", env: env ?? machine.env });
	server.unref();
	await listening(port);

	return {
		port,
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

/** The address the one stylesheet link on a served page names, resolved the way a browser resolves it at the page's address. */
const stylesheetAddressOf = (hub: Awaited<ReturnType<typeof start>>, pagePath: string, body: string): URL => {
	const links: Array<string> = [];

	for (const match of body.matchAll(/<link\b[^>]*>/g)) {
		const link = match[0] ?? "";

		if (link.includes('rel="stylesheet"')) {links.push(link);}
	}

	assert.equal(links.length, 1, `${pagePath} links exactly one stylesheet`);
	const href = /href="([^"]+)"/.exec(links[0] ?? "")?.[1];
	assert.ok(href, `${pagePath}'s stylesheet link names its address`);
	const resolved = new URL(href, `http://127.0.0.1:${hub.port}${pagePath}`);
	assert.equal(resolved.origin, `http://127.0.0.1:${hub.port}`, `${pagePath}'s stylesheet stands on the hub server itself, on no other host`);

	return resolved;
};

/** The shared stylesheet a served page links, fetched from the address the page names. */
const stylesheetOf = async (hub: Awaited<ReturnType<typeof start>>, pagePath: string, body: string): Promise<Reply> => {
	const resolved = stylesheetAddressOf(hub, pagePath, body);
	const reply = await hub.ask(resolved.pathname);
	assert.equal(reply.status, 200, `the stylesheet at ${resolved.pathname} is served`);

	return reply;
};

void test("every page the hub server serves links the one shared stylesheet and carries no inline style block of its own", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const addresses = new Set<string>();

	for (const path of ["/", "/memory/", "/usage/", "/runs/"]) {
		const answer = await hub.ask(path);
		assert.equal(answer.status, 200, `${path} answers`);
		assert.doesNotMatch(answer.body, /<style[\s>]/i, `${path} carries no inline style block of its own`);
		addresses.add(stylesheetAddressOf(hub, path, answer.body).pathname);
	}

	assert.deepEqual([...addresses], ["/style.css"], "Main, Memory, Usage and Runs all link the one shared stylesheet, each address resolved at its own page");
});

void test("the hub server serves the shared stylesheet itself, built on Open Props tokens and naming no address on another host", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const sheet = await stylesheetOf(hub, "/", (await hub.ask("/")).body);
	assert.match(String(sheet.headers["content-type"]), /text\/css/, "the stylesheet is served as CSS by the hub server itself");
	assert.match(sheet.body, /--gray-1:\s*#f1f3f5/, "the stylesheet carries Open Props' gray tokens (1.7.23: --gray-1 is #f1f3f5)");
	assert.match(sheet.body, /--size-3:\s*1rem/, "and its size tokens (--size-3 is 1rem)");
	assert.match(sheet.body, /--font-size-1:\s*1rem/, "and its font-size tokens (--font-size-1 is 1rem)");
	assert.match(sheet.body, /--radius-2:\s*5px/, "and its radius tokens (--radius-2 is 5px)");
	assert.doesNotMatch(sheet.body, /https?:\/\//, "the stylesheet names no address on another host: nothing is fetched from a CDN");
	assert.doesNotMatch(sheet.body, /@import/, "and it imports nothing from anywhere else");
});

void test("the hub server serves the Open Props licence beside the shared stylesheet", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const licence = await hub.ask("/open-props-license.txt");
	assert.equal(licence.status, 200, "the Open Props licence is served by the hub server itself, beside the stylesheet");
	assert.match(licence.body, /MIT License/, "the licence served is Open Props' MIT licence");
	assert.match(licence.body, /Copyright \(c\) 2021 Adam Argyle/, "naming its copyright holder");
	assert.match(licence.body, /Permission is hereby granted/, "with the permission the licence grants");
});

void test("the shared stylesheet follows the device's light or dark setting", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const sheet = await stylesheetOf(hub, "/", (await hub.ask("/")).body);
	assert.match(sheet.body, /@media\s*\(\s*prefers-color-scheme:\s*dark\s*\)/, "the stylesheet carries a dark-scheme block keyed on the device's own setting");
	assert.match(sheet.body, /:root\s*\{[^}]*--bg:\s*var\(--gray-0\)/, "the light scheme draws the page background on Open Props' lightest gray");
	assert.match(sheet.body, /prefers-color-scheme:\s*dark\s*\)\s*\{\s*:root\s*\{[^}]*--bg:\s*var\(--gray-12\)/, "and a device set to dark draws it on Open Props' darkest gray instead");
});

/** A stand-in `bd` ahead of the scratch Mac's PATH that writes down every call it takes, then runs the real bd: a test reads the log back to count the bd calls one build made. */
const bdCallLog = (machine: Mac) => {
	const dir = scratchDir("factory-hub-bdlog-");
	const bin = join(dir, "bin");
	mkdirSync(bin, { recursive: true });
	const log = join(dir, "bd-calls.log");
	writeFileSync(log, "");
	writeStandInBd(bin, `printf '%s\\n' "$*" >> ${JSON.stringify(log)}\n`);

	return {
		env: { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}` },
		calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
	};
};

/**
 * A copy of the hub server beside stand-ins at its own edges, for the reads it makes through the
 * factory command beside it (fac-as77.24.14): the server calls that factory by the path beside
 * itself, so a PATH stand-in cannot take its place, and a copy of the server stands beside one
 * that delegates every verb to the real factory command except `asks`, which, while the failure
 * flag stands, prints the given text and exits with the given code — the shape `factory asks
 * --project` takes when a read inside it could not finish (fac-as77.141.6). Beside it, a stand-in
 * `bd` ahead of the server's PATH refuses the server's own `list` reads of alpha while its flag
 * stands, so the server takes its factory fallback for alpha's Asks. `failAsks` raises both;
 * `stopFailing` lowers both.
 */
const copiedHub = async (machine: Mac) => {
	const dir = scratchDir("factory-hub-copied-");
	const bin = join(dir, "bin");
	mkdirSync(bin, { recursive: true });
	cpSync(hubServe, join(bin, "hub-serve"));
	cpSync(join(repoRoot, "bin", "hub.css"), join(bin, "hub.css"));
	cpSync(join(repoRoot, "bin", "open-props-license.txt"), join(bin, "open-props-license.txt"));
	chmodSync(join(bin, "hub-serve"), 0o755);
	const asksFlag = join(dir, "factory-asks-fails");
	const asksStdout = join(dir, "factory-asks-stdout.txt");
	const asksExit = join(dir, "factory-asks-exit.txt");
	writeFileSync(asksStdout, "");
	writeFileSync(asksExit, "1");
	writeFileSync(join(bin, "factory"), `#!/usr/bin/env python3
import importlib.machinery, importlib.util, os, sys
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("factory_real", os.environ["HUB_TEST_REAL_FACTORY"])
spec = importlib.util.spec_from_file_location("factory_real", os.environ["HUB_TEST_REAL_FACTORY"], loader=loader)
real = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = real
loader.exec_module(real)
_is_main = __name__ == "__main__"
globals().update(real.__dict__)
if _is_main:
    if os.path.exists(os.environ["HUB_TEST_FACTORY_FLAG"]) and sys.argv[1:2] == ["asks"]:
        sys.stdout.write(open(os.environ["HUB_TEST_FACTORY_STDOUT"]).read())
        sys.exit(int(open(os.environ["HUB_TEST_FACTORY_EXIT"]).read() or "1"))
    real.main(sys.argv[1:])
`, { mode: 0o755 });
	const listFlag = join(dir, "hub-list-fails");
	const alphaRepo = machine.repos.alpha;
	writeStandInBd(bin, `if [ -f ${JSON.stringify(listFlag)} ]; then
listing=0
alpha_repo=0
parent=$(ps -ww -o command= -p "$PPID")
hub_own=0
case "$parent" in
*hub-serve*) hub_own=1 ;;
esac
prev=""
for arg in "$@"; do
if [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(alphaRepo)} ]; then
alpha_repo=1
fi
if [ "$arg" = "list" ]; then
listing=1
fi
prev="$arg"
done
if [ "$hub_own" = 1 ] && [ "$alpha_repo" = 1 ] && [ "$listing" = 1 ]; then
echo "bd: database is locked" >&2
exit 1
fi
fi
`);

	const hub = await start(join(bin, "hub-serve"), {
		...machine.env,
		PATH: `${bin}:${machine.env.PATH ?? ""}`,
		HUB_TEST_REAL_FACTORY: factoryCommand,
		HUB_TEST_FACTORY_FLAG: asksFlag,
		HUB_TEST_FACTORY_STDOUT: asksStdout,
		HUB_TEST_FACTORY_EXIT: asksExit,
	});

	return {
		hub,
		failAsks: (stdout: string, exit: number): void => {
			writeFileSync(asksStdout, stdout);
			writeFileSync(asksExit, String(exit));
			writeFileSync(asksFlag, "");
			writeFileSync(listFlag, "");
		},
		stopFailing: (): void => {
			rmSync(asksFlag, { force: true });
			rmSync(listFlag, { force: true });
		},
	};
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

	void test("the page's data counts what is in motion and lists each active project by priority, then name A to Z", async (t) => {
		withRunsSnapshot(t, await macReady());
		const hub = await start();
		t.after(hub.stop);

		const answer = await hub.ask("/data.json");
		assert.equal(answer.status, 200);
		assert.match(String(answer.headers["content-type"]), /application\/json/);

		const data = hubDataOf(answer.body);
		// Alpha, beta, gamma, socratic-dialogue-facilitator, pi-plain-voice and
		// pi-prompt-autocorrect are in motion: alpha's EM is up with three Runs in the
		// snapshot (two its own pane's, one its Project Manager's), beta and gamma
		// each have one Run, and the other three projects' EMs are up under the
		// truncated pane names bin/pm-pane gives them. The stopped EM pane and the PM
		// panes count for nothing.
		assert.deepEqual(data.counts, { projects: 6, ems: 4, runs: 5 });
		assert.equal(data.priority_floor, null, "the scratch Profile names no priority floor, so the data carries none and every project may be set going");
		// One section per project with an open Epic, an EM up, a Run in motion or an open Ask —
		// beta (open Epic and a Run), epsilon (open Epic only), gamma (open Ask and a Run),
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
				{ project: "beta", priority: 0, em_count: 0, run_count: 1 },
				{ project: "epsilon", priority: 0, em_count: 0, run_count: 0 },
				{ project: "gamma", priority: 1, em_count: 0, run_count: 1 },
				{ project: "pi-plain-voice", priority: 1, em_count: 1, run_count: 0 },
				{ project: "pi-prompt-autocorrect", priority: 1, em_count: 1, run_count: 0 },
				{ project: "socratic-dialogue-facilitator", priority: 1, em_count: 1, run_count: 0 },
				{ project: "alpha", priority: 2, em_count: 1, run_count: 3 },
			],
		);
	});

	void test("building the data sends nothing: nothing starts until the person taps a go", async () => {
		const machine = await macReady();

		await sharedData();
		assert.equal(noticeFor(machine, "pm-beta"), "", "no get-to-work Notice was left for beta's Project Manager by building the data");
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

	void test("a Run is counted under the project its tag names, and a Run naming no project or a project this Mac does not list counts nowhere", async (t) => {
		const snapshot: unknown = JSON.parse(runsSnapshotText());
		assert.ok(isRecord(snapshot) && Array.isArray(snapshot.sections), "the fixed snapshot holds sections");
		const working = snapshot.sections.find((section) => isRecord(section) && section.id === "working");
		assert.ok(isRecord(working) && Array.isArray(working.items), "its working section holds Runs");
		// Two Runs the main page can place under no section: one with no project tag at
		// all, one for a project this Mac's project list does not name.
		working.items.push(
			{ id: "run-no-project", title: "WRONG TITLE", tags: { pane: "pm-alpha", workflow: "factory-build" } },
			{ id: "run-unlisted", title: "WRONG TITLE", tags: { project: "not-on-this-mac", pane: "pm-not-on-this-mac", workflow: "factory-build" } },
		);
		withRunsSnapshot(t, await macReady(), JSON.stringify(snapshot));
		const hub = await start();
		t.after(hub.stop);

		const data = hubDataOf((await hub.ask("/data.json")).body);

		const runCountOf = (projectName: string): number => {
			const project = data.projects.find((each) => each.project === projectName);
			assert.ok(project, `${projectName} has a section`);

			return project.run_count;
		};

		assert.equal(runCountOf("alpha"), 3, "alpha's three tagged Runs count under alpha");
		assert.equal(runCountOf("beta"), 1);
		assert.equal(runCountOf("epsilon"), 0, "epsilon has no Run in the snapshot");
		assert.equal(data.counts.runs, 5, "the top count is the five Runs the listed projects own, and the two it cannot place count nowhere");
		const alpha = data.projects.find((each) => each.project === "alpha");
		assert.deepEqual(alpha?.epic_managers.map((em) => em.run_count), [2], "alpha's Epic Manager counts the two Runs its pane started");
	});

	void test("each live Run stands under the section of the Manager pane that started it, with its workflow, bead, node and model", async (t) => {
		withRunsSnapshot(t, await macReady());
		const hub = await start();
		t.after(hub.stop);

		const data = hubDataOf((await hub.ask("/data.json")).body);

		const projectNamed = (name: string) => {
			const found = data.projects.find((each) => each.project === name);
			assert.ok(found, `${name} has a section`);

			return found;
		};

		// Alpha's Epic Manager pane is up, so the two Runs it started stand under its
		// section, the one waiting on the person first. Each reads its words from its
		// snapshot tags, never from its title, which the fixed snapshot makes wrong.
		assert.deepEqual(projectNamed("alpha").epic_managers.map((em) => em.runs), [[
			{ id: "run-alpha-waiting", pane: "em-alpha-fac-99", waiting: true, workflow: "factory-build-gated", epic: "Alpha epic", bead: "fac-alpha-9", node: "ask-human", model: "Claude Opus 5.5 \u00b7 high", title: "factory-build-gated \u00b7 Alpha epic \u00b7 fac-alpha-9", detail: "ask-human \u00b7 Claude Opus 5.5 \u00b7 high" },
			{ id: "run-alpha-working", pane: "em-alpha-fac-99", waiting: false, workflow: "factory-build", epic: "Alpha epic", bead: "fac-alpha-2", node: "work", model: "Muse Spark \u00b7 max", title: "factory-build \u00b7 Alpha epic \u00b7 fac-alpha-2", detail: "work \u00b7 Muse Spark \u00b7 max" },
		]]);
		// A Project Manager's Run stands at the project's own level, ahead of no Epic Manager's.
		assert.deepEqual(projectNamed("alpha").runs, [
			{ id: "run-alpha-pm", pane: "pm-alpha", waiting: false, workflow: "factory-build", epic: null, bead: "fac-alpha-1", node: "checks", model: "DeepSeek V4.1 Flash \u00b7 high", title: "factory-build \u00b7 fac-alpha-1", detail: "checks \u00b7 DeepSeek V4.1 Flash \u00b7 high" },
		]);
		// A Run missing tags carries what it has and nothing made up.
		assert.deepEqual(projectNamed("beta").runs, [
			{ id: "run-beta-working", pane: "pm-beta", waiting: false, workflow: "factory-build", epic: null, bead: null, node: "checks", model: null, title: "factory-build", detail: "checks" },
		]);
		assert.equal(projectNamed("gamma").runs?.[0]?.id, "run-gate-1", "gamma's waiting Run stands under gamma's Project Manager");
		assert.deepEqual(projectNamed("socratic-dialogue-facilitator").epic_managers.map((em) => em.runs), [[]], "an Epic Manager that started no Run has none under its section");
	});

	void test("the page draws each Run as a line under the section of the Manager that started it", async (t) => {
		withRunsSnapshot(t, await macReady());
		const hub = await start();
		t.after(hub.stop);

		const data = hubDataOf((await hub.ask("/data.json")).body);
		const shell = await hub.ask("/");
		const page = await runPage(shell.body, () => data);
		const alphaSection = page.sectionUnder(page.projects, "alpha \u00b7");
		const emSection = page.sectionUnder(alphaSection, "Alpha Epic Title \u00b7");
		const runLines = (root: PageElement): Array<string> => withClassPart(root, "run-line").map((line) => line.textContent);
		const underEpicManager = runLines(emSection);
		assert.equal(underEpicManager.length, 2, "the Epic Manager's section lists its two Runs");
		assert.match(underEpicManager[0] ?? "", /factory-build-gated.*Alpha epic.*fac-alpha-9.*ask-human.*Claude Opus 5\.5 \u00b7 high/, "the waiting Run first, each line reading its workflow, epic, bead, node and model");
		assert.match(underEpicManager[1] ?? "", /factory-build.*Alpha epic.*fac-alpha-2.*work.*Muse Spark \u00b7 max/, "then the working one");
		// The Project Manager's Run stands in the project's section, outside the Epic
		// Manager's, and nowhere else.
		const direct = Array.from(alphaSection.children).filter((child) => child.className === "run-lines").flatMap((block) => runLines(block));
		assert.equal(direct.length, 1, "the project's own level holds the Project Manager's one Run");
		assert.match(direct[0] ?? "", /fac-alpha-1.*checks.*DeepSeek V4\.1 Flash \u00b7 high/);
		assert.equal(withClassPart(emSection, "run-line-waiting").length, 1, "and the Run waiting on the person is marked");
	});

	void test("a Mac with no archon-bar snapshot or program shows Managers and Asks with no Run lines, and no error", async (t) => {
		const machine = await macReady();
		const saved = archonBarsBackupOf(machine);
		t.after(() => restoreFiles(saved));
		restoreFiles(saved.map((file) => ({ ...file, content: null, modified: null })));
		const hub = await start();
		t.after(hub.stop);

		const answer = await hub.ask("/data.json");
		assert.equal(answer.status, 200, "the data is built without archon-bar");
		const data = hubDataOf(answer.body);
		assert.deepEqual(data.counts, { projects: 4, ems: 4, runs: 0 }, "no Run is in motion, and only the four projects with an Epic Manager up are");
		assert.ok(data.projects.length > 0, "the projects still stand");
		assert.ok(data.projects.every((project) => project.run_count === 0 && project.runs?.length === 0 && project.epic_managers.every((em) => em.run_count === 0 && em.runs?.length === 0)), "no section carries a Run");
		const gamma = data.projects.find((each) => each.project === "gamma");
		assert.ok(gamma && gamma.asks.length > 0, "and gamma's open Asks still stand");
		const shell = await hub.ask("/");
		const page = await runPage(shell.body, () => data);
		assert.equal(withClassPart(page.projects, "run-lines").length, 0, "the page draws no Run line");
		assert.ok(page.sectionUnder(page.projects, "alpha \u00b7"), "though alpha's section is drawn");
	});

	void test("a snapshot whose waiting or working section has items that are not a list still shows Managers and Asks", async (t) => {
		const snapshot: unknown = JSON.parse(runsSnapshotText());
		assert.ok(isRecord(snapshot) && Array.isArray(snapshot.sections), "the fixed snapshot holds sections");

		for (const section of snapshot.sections) {
			if (isRecord(section) && (section.id === "working" || section.id === "waiting")) {
				section.items = 5;
			}
		}

		withRunsSnapshot(t, await macReady(), JSON.stringify(snapshot));
		const hub = await start();
		t.after(hub.stop);

		const answer = await hub.ask("/data.json");
		assert.equal(answer.status, 200, "the data is built");

		const data = hubDataOf(answer.body);
		assert.equal(data.counts.runs, 0, "no Run line is read from items that are not a list");
		assert.ok(data.projects.length > 0 && data.counts.ems > 0, "and the Managers still stand");

		const gamma = data.projects.find((each) => each.project === "gamma");
		assert.ok(gamma && gamma.asks.length > 0, "and gamma's open Asks still stand");
	});

	void test("the hub server runs no archon command while building the page", async (t) => {
		const machine = await macReady();
		withRunsSnapshot(t, machine);
		const log = join(machine.home, "archon-all-calls.log");
		rmSync(log, { force: true });
		const hub = await start(hubServe, { ...machine.env, HUB_ARCHON_LOG: log });
		t.after(hub.stop);

		await hub.ask("/data.json");
		const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
		// Each call names the program that made it. `factory asks` reads each project's
		// gates from Archon's attention queue, so the log is not empty; the hub server
		// itself, the program under test, appears in none of its lines.
		assert.ok(calls.length > 0, "the stand-in Archon logged the calls the build's `factory asks` made, so its log can tell the callers apart");
		assert.deepEqual(calls.filter((call) => call.includes("hub-serve")), [], "no archon command was run by the hub server");
		assert.ok(calls.every((call) => call.includes("bin/factory")), "every archon command the build caused was run by bin/factory");
	});

	void test("one build reads no project's Asks by label, and every open Ask still shows word for word (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		withRunsSnapshot(t, machine);
		const logged = bdCallLog(machine);
		const hub = await start(hubServe, logged.env);
		t.after(hub.stop);

		await hub.ask("/data.json");
		const calls = logged.calls();
		assert.ok(calls.some((call) => call.includes("list --all")), "the stand-in bd logged the build's Beads reads, so its log can tell the calls apart");
		assert.deepEqual(calls.filter((call) => call.includes("--label")), [], "no labelled bd read: the Beads the build already read name each project's open Asks");

		const data = hubDataOf((await hub.ask("/data.json")).body);
		const gamma = data.projects.find((each) => each.project === "gamma");
		assert.ok(gamma, "gamma has a section");

		const expectedGammaAsks = [
			...machine.gates.map((gate) => ({ bead: machine.gateBead(gate.run), run: gate.run, kind: "gate", question: gate.question, video: gateVideo(gate.run), asking_pane: "pm-gamma" })),
			{ bead: machine.gammaBead, run: null, kind: "decision", question: gammaQuestion, video: null, asking_pane: "pm-gamma" },
		];

		assert.deepEqual(gamma.asks.map((ask) => ({ bead: ask.bead, run: ask.run, kind: ask.kind, question: ask.question, video: ask.video, asking_pane: ask.asking_pane })), expectedGammaAsks, "gamma's Asks read exactly as factory asks gave them");
		const alpha = data.projects.find((each) => each.project === "alpha");
		assert.ok(alpha, "alpha has a section");
		assert.deepEqual(alpha.epic_managers.flatMap((em) => em.asks).map((ask) => ({ bead: ask.bead, run: ask.run, kind: ask.kind, question: ask.question, video: ask.video, asking_pane: ask.asking_pane })), [{ bead: machine.alphaEpic, run: null, kind: "decision", question: alphaAskQuestion, video: null, asking_pane: "em-alpha-fac-99" }], "and alpha's Epic Manager Ask reads as it did");
	});

	void test("a new Ask shows within 15 seconds at the server's own cache length, not a minute later (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const env = { ...machine.env };
		delete env.HUB_CACHE_SECONDS;
		const hub = await start(hubServe, env);
		t.after(hub.stop);

		await hub.ask("/data.json");
		const betaRepo = reposByName(machine).get("beta");
		assert.ok(betaRepo, "the scratch Mac lists beta");
		const probeBead = bead(betaRepo, ["--type=task", "--title=Lag probe bead"]);
		const question = "Lag probe: does a fresh question reach the page quickly?";
		const asked = spawnSync(factoryCommand, ["ask", probeBead, "decision", question], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(asked.status, 0, asked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", probeBead, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env }));
		const askedAt = Date.now();

		let shown: HubAsk | undefined;

		while (Date.now() - askedAt < 15_000) {
			shown = betaAsksOf(hubDataOf((await hub.ask("/data.json")).body)).find((ask) => ask.bead === probeBead);

			if (shown) {break;}

			await new Promise((resolve) => { setTimeout(resolve, 250); });
		}

		assert.ok(shown, "the new Ask stands on the page within 15 seconds of factory ask returning");
		assert.equal(shown.question, question, "word for word as it was asked");
	});

	void test("a new Ask landing while a build waits on the gates read shows without waiting for that build (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		// A stand-in archon ahead of this server's PATH only: each attention read
		// (the bulk gates read's calls) writes its start and end to a log eight
		// seconds apart, so a build is plainly still waiting on the gates when
		// the log holds starts with no ends to match.
		const dir = scratchDir("factory-hub-slow-gates-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const log = join(dir, "archon-attention.log");
		writeFileSync(log, "");
		writeFileSync(join(bin, "archon"), `#!/bin/sh\nif [ "$1 $2" = "workflow attention" ]; then\nprintf 'start\\n' >> ${JSON.stringify(log)}\nsleep 8\nprintf 'end\\n' >> ${JSON.stringify(log)}\nfi\nexec ${JSON.stringify(join(machine.standin, "archon"))} "$@"\n`, { mode: 0o755 });
		const attentionEnds = (): number => readFileSync(log, "utf8").split("\n").filter((line) => line === "end").length;
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}` });
		t.after(hub.stop);
		await hub.ask("/data.json");
		const betaRepo = reposByName(machine).get("beta");
		assert.ok(betaRepo, "the scratch Mac lists beta");
		const probeBead = bead(betaRepo, ["--type=task", "--title=Mid-build probe bead"]);
		const question = "Mid-build probe: does a question asked during a build reach the page without waiting for the build?";
		// Outlast the scratch cache's one second, so the next poll starts a
		// background rebuild that then waits on the sleeping gates read.
		await new Promise((resolve) => { setTimeout(resolve, 1200); });
		const rebuilding = hubDataOf((await hub.ask("/data.json")).body);
		assert.equal(betaAsksOf(rebuilding).some((ask) => ask.bead === probeBead), false, "the poll that starts the slow rebuild still serves the warm build");
		const asked = spawnSync(factoryCommand, ["ask", probeBead, "decision", question], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(asked.status, 0, asked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", probeBead, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env }));
		const endsBefore = attentionEnds();
		let shown: HubAsk | undefined;

		while (!shown && attentionEnds() === endsBefore) {
			shown = betaAsksOf(hubDataOf((await hub.ask("/data.json")).body)).find((ask) => ask.bead === probeBead);
		}

		assert.ok(shown, "a poll after the Ask shows it though the rebuild is still waiting on the gates read");
		assert.equal(shown.question, question, "word for word as it was asked");
		assert.equal(attentionEnds(), endsBefore, "and it showed without the gates read finishing");
	});

	void test("one project's slow Beads read delays neither a poll nor another project's new Ask (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const repos = reposByName(machine);
		const betaRepo = repos.get("beta");
		const gammaRepo = repos.get("gamma");
		assert.ok(betaRepo && gammaRepo, "the scratch Mac lists beta and gamma");
		// A stand-in bd ahead of this server's PATH only: while the flag file
		// stands, every bd read of gamma sleeps eight seconds before running
		// the real bd, so gamma's re-read plainly outlasts a poll while beta's
		// stays fast. The flag is raised only after the first build and both
		// probe Asks, so neither waits on the stand-in.
		const dir = scratchDir("factory-hub-slow-bd-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const flag = join(dir, "slow-gamma");
		writeStandInBd(bin, `if [ -f ${JSON.stringify(flag)} ]; then\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(gammaRepo)} ]; then\nsleep 8\nfi\nprev="$arg"\ndone\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}` });

		t.after(hub.stop);
		t.after(() => rmSync(flag, { force: true }));
		await hub.ask("/data.json");
		const betaProbe = bead(betaRepo, ["--type=task", "--title=Fast probe bead"]);
		const gammaProbe = bead(gammaRepo, ["--type=task", "--title=Slow probe bead"]);
		const betaQuestion = "Fast probe: does a quick project's question reach the page while another project's read sleeps?";
		const gammaQuestion = "Slow probe: does a sleeping project's question still land once its read finishes?";

		for (const [repo, probe, question] of [[betaRepo, betaProbe, betaQuestion], [gammaRepo, gammaProbe, gammaQuestion]] as const) {
			const asked = spawnSync(factoryCommand, ["ask", probe, "decision", question], { cwd: repo, encoding: "utf8", env: machine.env });

			assert.equal(asked.status, 0, asked.stderr);
			t.after(() => spawnSync(factoryCommand, ["answer", probe, "yes"], { cwd: repo, encoding: "utf8", env: machine.env }));
		}

		writeFileSync(flag, "");
		const askedAt = Date.now();
		const pollStartedAt = Date.now();
		const first = hubDataOf((await hub.ask("/data.json")).body);
		const firstPollSeconds = (Date.now() - pollStartedAt) / 1000;

		assert.ok(firstPollSeconds < 6, `a poll answered in ${firstPollSeconds.toFixed(1)}s though gamma's Beads read sleeps eight seconds a call`);
		assert.equal(asksOfProject(first, "gamma").some((ask) => ask.bead === gammaProbe), false, "gamma's own new Ask is not shown by a poll its sleeping read outlasts");
		let shown = asksOfProject(first, "beta").find((ask) => ask.bead === betaProbe);

		while (!shown && Date.now() - askedAt < 15_000) {
			shown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === betaProbe);
		}

		assert.ok(shown, "beta's new Ask shows within 15 seconds though gamma's read is still sleeping");
		assert.equal(shown.question, betaQuestion, "word for word as it was asked");
	});

	void test("an Ask shown while a build waits on the gates read stays on every later poll when that build finishes (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const betaRepo = reposByName(machine).get("beta");
		assert.ok(betaRepo, "the scratch Mac lists beta");
		// Two stand-ins ahead of this server's PATH only. The archon stand-in
		// sleeps eight seconds on each attention read, so a build plainly waits
		// on the gates read, and logs each end. The bd stand-in sleeps three
		// seconds on each call for beta while its flag stands; the flag is
		// raised only after the Ask has shown, so the patch that shows it
		// reads beta quickly, while a re-read after the waiting build
		// finishes would outlast a poll's bounded wait and leave that poll
		// serving the build the waiting build stored.
		const dir = scratchDir("factory-hub-rebuild-keeps-ask-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const log = join(dir, "archon-attention.log");
		writeFileSync(log, "");
		writeFileSync(join(bin, "archon"), `#!/bin/sh\nif [ "$1 $2" = "workflow attention" ]; then\nprintf 'start\\n' >> ${JSON.stringify(log)}\nsleep 8\nprintf 'end\\n' >> ${JSON.stringify(log)}\nfi\nexec ${JSON.stringify(join(machine.standin, "archon"))} "$@"\n`, { mode: 0o755 });
		const flag = join(dir, "slow-beta");
		writeStandInBd(bin, `if [ -f ${JSON.stringify(flag)} ]; then\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(betaRepo)} ]; then\nsleep 3\nfi\nprev="$arg"\ndone\nfi\n`);
		const attentionEnds = (): number => readFileSync(log, "utf8").split("\n").filter((line) => line === "end").length;
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}` });
		t.after(hub.stop);
		t.after(() => rmSync(flag, { force: true }));
		await hub.ask("/data.json");
		const probeBead = bead(betaRepo, ["--type=task", "--title=Stays-shown probe bead"]);
		const question = "Stays-shown probe: does a question shown during a build stay while the build finishes?";
		// Outlast the scratch cache's one second, so the next poll starts a
		// background rebuild that then waits on the sleeping gates read and
		// has already read beta before the Ask lands.
		await new Promise((resolve) => { setTimeout(resolve, 1200); });
		await hub.ask("/data.json");
		const asked = spawnSync(factoryCommand, ["ask", probeBead, "decision", question], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(asked.status, 0, asked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", probeBead, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env }));
		let shown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);

		const showBy = Date.now() + SHOW_LIMIT_MS;

		while (!shown) {
			assert.ok(Date.now() < showBy, "the questions this test asked showed on the page");
			shown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);
		}

		assert.equal(shown.question, question, "word for word as it was asked");
		// The Ask has shown while the rebuild still waits. From here beta's
		// reads sleep, so a build that overwrites the patch and leaves the
		// next poll to re-read beta cannot put the Ask back within that
		// poll's bounded wait: every poll from here must show it anyway. An
		// unrelated second write lands in beta now, while the waiting build
		// still holds its earlier read: the store has moved again since the
		// patch read it, so a reapply refused for that move alone would
		// still erase the shown Ask (fac-as77.24.14).
		writeFileSync(flag, "");
		runOrFail(betaRepo, "bd", ["comments", "add", probeBead, "An unrelated note while the build waits."]);
		const endsWhenShown = attentionEnds();
		const deadline = Date.now() + 60_000;
		let gatesEndedAt: number | undefined;

		while (Date.now() < deadline) {
			const stillShown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);
			assert.ok(stillShown, "the Ask stays on every poll after it first showed, though the build that waited on the gates read has finished");

			if (gatesEndedAt === undefined && attentionEnds() > endsWhenShown) {
				gatesEndedAt = Date.now();
			}

			if (gatesEndedAt !== undefined && Date.now() > gatesEndedAt + 10_000) {break;}
		}

		assert.ok(gatesEndedAt !== undefined, "the waiting build's gates read finished while the test polled");
	});

	void test("a bd list read that outlasts the hub's Beads time limit holds no poll, and the project's Asks still show through the fallback (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const gammaRepo = reposByName(machine).get("gamma");
		assert.ok(gammaRepo, "the scratch Mac lists gamma");
		// A stand-in bd ahead of this server's PATH only: this server's own
		// list read of gamma's Beads sleeps twenty seconds before running
		// the real bd, while every other read stays fast. It sleeps only
		// when the hub server itself is the caller (its parent process
		// names hub-serve) and the read carries no label: bin/factory
		// makes its own labelled reads inside its calls, and those carry
		// bin/factory's own limits (fac-as77.141), not this server's. The
		// server's Beads time limit is shortened to two seconds here.
		const dir = scratchDir("factory-hub-bd-timeout-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		writeStandInBd(bin, `listing=0\ngamma_repo=0\nlabelled=0\nparent=$(ps -ww -o command= -p "$PPID")\nhub_own=0\ncase "$parent" in\n*hub-serve*) hub_own=1 ;;\nesac\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(gammaRepo)} ]; then\ngamma_repo=1\nfi\nif [ "$arg" = "list" ]; then\nlisting=1\nfi\nif [ "$arg" = "--label" ]; then\nlabelled=1\nfi\nprev="$arg"\ndone\nif [ "$hub_own" = 1 ] && [ "$gamma_repo" = 1 ] && [ "$listing" = 1 ] && [ "$labelled" = 0 ]; then\nsleep 20\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "2" });
		t.after(hub.stop);
		const startedAt = Date.now();
		const data = hubDataOf((await hub.ask("/data.json")).body);
		const elapsedSeconds = (Date.now() - startedAt) / 1000;
		assert.ok(elapsedSeconds < 12, `the first poll answered in ${elapsedSeconds.toFixed(1)}s though this server's bd list of gamma sleeps twenty seconds`);
		assert.ok(asksOfProject(data, "gamma").some((ask) => ask.bead === machine.gammaBead), "gamma's Ask still shows, through the fallback read taken when a project's Beads cannot be read");
	});

	void test("a bd update that outlasts the hub's Beads time limit is refused in time instead of holding the page (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const alphaRepo = reposByName(machine).get("alpha");
		assert.ok(alphaRepo, "the scratch Mac lists alpha");
		// The same stand-in shape, sleeping on alpha's update write instead:
		// the priority change reaches bd, bd does not answer, and the page
		// is owed a refusal inside the server's Beads time limit.
		const dir = scratchDir("factory-hub-bd-update-timeout-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		writeStandInBd(bin, `updating=0\nalpha_repo=0\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(alphaRepo)} ]; then\nalpha_repo=1\nfi\nif [ "$arg" = "update" ]; then\nupdating=1\nfi\nprev="$arg"\ndone\nif [ "$alpha_repo" = 1 ] && [ "$updating" = 1 ]; then\nsleep 20\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "2" });
		t.after(hub.stop);
		const page = await hub.ask("/");
		const startedAt = Date.now();
		const reply = await priorityViaHub(hub, { project: "alpha", priority: 1 }, { "X-Hub-Key": pageKey(page.body) });
		const elapsedSeconds = (Date.now() - startedAt) / 1000;
		assert.ok(elapsedSeconds < 10, `the priority change was refused in ${elapsedSeconds.toFixed(1)}s though bd's update sleeps twenty seconds`);
		assert.equal(reply.status, 502, "a bd write cut off at the time limit is refused, never left holding the page");
	});

	void test("a Beads read that outlasts the hub's time limit refuses a priority change as unread, never as no root Bead (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const alphaRepo = reposByName(machine).get("alpha");
		assert.ok(alphaRepo, "the scratch Mac lists alpha");
		// A stand-in bd ahead of this server's PATH only: alpha's list read
		// sleeps twenty seconds, past this server's two-second limit for its
		// own bd calls, so the root-Bead lookup answers nothing. Alpha has a
		// root Bead, so the refusal must say its Beads could not be read,
		// never that it has none.
		const dir = scratchDir("factory-hub-bd-list-timeout-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		writeStandInBd(bin, `listing=0\nalpha_repo=0\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(alphaRepo)} ]; then\nalpha_repo=1\nfi\nif [ "$arg" = "list" ]; then\nlisting=1\nfi\nprev="$arg"\ndone\nif [ "$alpha_repo" = 1 ] && [ "$listing" = 1 ]; then\nsleep 20\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "2" });
		t.after(hub.stop);
		const page = await hub.ask("/");
		const startedAt = Date.now();
		const reply = await priorityViaHub(hub, { project: "alpha", priority: 1 }, { "X-Hub-Key": pageKey(page.body) });
		const elapsedSeconds = (Date.now() - startedAt) / 1000;
		assert.ok(elapsedSeconds < 10, `the priority change was refused in ${elapsedSeconds.toFixed(1)}s though bd's list sleeps twenty seconds`);
		assert.equal(reply.status, 502, reply.body);
		assert.match(reply.body, /could not be read/, "the refusal says alpha's Beads could not be read");
		assert.match(reply.body, /priority was not changed/, "and that the priority was not changed");
		assert.doesNotMatch(reply.body, /no root Bead/, "and never claims alpha has no root Bead");
	});

	void test("a comments read cut off at the time limit keeps the Ask last read for that Bead (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const betaRepo = reposByName(machine).get("beta");
		assert.ok(betaRepo, "the scratch Mac lists beta");
		// A stand-in bd ahead of this server's PATH only: while the flag file
		// stands, every comments read of beta sleeps six seconds, past this
		// server's three-second limit for its own bd calls, so each such read
		// is cut off and answers nothing. The flag is raised only after the
		// Ask has shown, so the server has read it word for word once.
		const dir = scratchDir("factory-hub-slow-comments-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const flag = join(dir, "slow-comments");
		writeStandInBd(bin, `if [ -f ${JSON.stringify(flag)} ]; then\ncommenting=0\nbeta_repo=0\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(betaRepo)} ]; then\nbeta_repo=1\nfi\nif [ "$arg" = "comments" ]; then\ncommenting=1\nfi\nprev="$arg"\ndone\nif [ "$beta_repo" = 1 ] && [ "$commenting" = 1 ]; then\nsleep 6\nfi\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "3" });
		t.after(hub.stop);
		t.after(() => rmSync(flag, { force: true }));
		const probeBead = bead(betaRepo, ["--type=task", "--title=Slow-comments probe bead"]);
		const question = "Slow-comments probe: does a cut-off comments read keep the question shown?";
		const asked = spawnSync(factoryCommand, ["ask", probeBead, "decision", question], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(asked.status, 0, asked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", probeBead, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env }));
		let shown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);

		const showBy = Date.now() + SHOW_LIMIT_MS;

		while (!shown) {
			assert.ok(Date.now() < showBy, "the questions this test asked showed on the page");
			shown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);
		}

		assert.equal(shown.question, question, "word for word as it was asked");
		writeFileSync(flag, "");
		const deadline = Date.now() + 20_000;

		while (Date.now() < deadline) {
			const stillShown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);
			assert.ok(stillShown, "the Ask stays shown though every comments read is now cut off at the time limit");
			assert.equal(stillShown.question, question, "still word for word as it was asked");
		}
	});

	void test("an Ask shown through the fallback read stays shown when the next comments read is cut off, and leaves once answered (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const betaRepo = reposByName(machine).get("beta");
		assert.ok(betaRepo, "the scratch Mac lists beta");
		// A stand-in bd ahead of this server's PATH only, with two spells
		// of slowness raised by flag files: while the list flag stands,
		// this server's own unlabelled list read of beta sleeps six
		// seconds, past this server's three-second limit, so the server
		// cannot read beta's Beads and shows its Asks through the
		// bin/factory fallback instead — its own labelled reads inside
		// that call stay fast, as a factory read carries factory's own
		// limits; while the comments flag stands, every comments read
		// of beta sleeps six seconds and is cut off at the same limit.
		// The sequence is the reviewer's: the first build reads no
		// comments at all, so nothing about the Ask has been last read
		// from its comments when the cut-off spell begins.
		const dir = scratchDir("factory-hub-fallback-then-slow-comments-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const listFlag = join(dir, "slow-list");
		const commentsFlag = join(dir, "slow-comments");
		writeStandInBd(bin, `sleeping=0\nif [ -f ${JSON.stringify(listFlag)} ]; then\nlisting=0\nbeta_repo=0\nlabelled=0\nparent=$(ps -ww -o command= -p "$PPID")\nhub_own=0\ncase "$parent" in\n*hub-serve*) hub_own=1 ;;\nesac\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(betaRepo)} ]; then\nbeta_repo=1\nfi\nif [ "$arg" = "list" ]; then\nlisting=1\nfi\nif [ "$arg" = "--label" ]; then\nlabelled=1\nfi\nprev="$arg"\ndone\nif [ "$hub_own" = 1 ] && [ "$beta_repo" = 1 ] && [ "$listing" = 1 ] && [ "$labelled" = 0 ]; then\nsleeping=1\nfi\nfi\nif [ -f ${JSON.stringify(commentsFlag)} ]; then\ncommenting=0\nbeta_repo=0\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(betaRepo)} ]; then\nbeta_repo=1\nfi\nif [ "$arg" = "comments" ]; then\ncommenting=1\nfi\nprev="$arg"\ndone\nif [ "$beta_repo" = 1 ] && [ "$commenting" = 1 ]; then\nsleeping=1\nfi\nfi\nif [ "$sleeping" = 1 ]; then\nsleep 6\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "3" });
		t.after(hub.stop);
		t.after(() => rmSync(listFlag, { force: true }));
		t.after(() => rmSync(commentsFlag, { force: true }));
		const probeBead = bead(betaRepo, ["--type=task", "--title=Fallback-then-slow-comments probe bead"]);
		const question = "Fallback probe: does a question shown through the fallback read stay shown when its comments read is cut off?";
		const asked = spawnSync(factoryCommand, ["ask", probeBead, "decision", question], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(asked.status, 0, asked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", probeBead, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env }));
		writeFileSync(listFlag, "");
		let shown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);

		const showBy = Date.now() + SHOW_LIMIT_MS;

		while (!shown) {
			assert.ok(Date.now() < showBy, "the questions this test asked showed on the page");
			shown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);
		}

		assert.equal(shown.question, question, "word for word as it was asked, through the fallback read");
		rmSync(listFlag, { force: true });
		writeFileSync(commentsFlag, "");
		const deadline = Date.now() + 20_000;

		while (Date.now() < deadline) {
			const stillShown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);
			assert.ok(stillShown, "the Ask shown through the fallback stays shown though its comments reads are now cut off");
			assert.equal(stillShown.question, question, "still word for word as it was asked");
		}

		rmSync(commentsFlag, { force: true });
		const answered = spawnSync(factoryCommand, ["answer", probeBead, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(answered.status, 0, answered.stderr);
		const goneDeadline = Date.now() + 15_000;
		let stillShown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);

		while (stillShown && Date.now() < goneDeadline) {
			stillShown = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "beta").find((ask) => ask.bead === probeBead);
		}

		assert.ok(!stillShown, "the answered Ask leaves the page and is not kept back by its fallback showing");
	});

	void test("a Spec read that fails or is cut off keeps the Spec last read, and says so when none was read (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const alphaRepo = machine.repos.alpha;
		const spec = "The alpha Spec, word for word, under a question that must not offer Yes with nothing to judge.";
		const epic = bead(alphaRepo, ["--type=epic", "--title=Failed-show spec epic", `--parent=${machine.alphaRoot}`, `--description=${spec}`]);
		const question = "Approve this Spec?";
		const asked = spawnSync(factoryCommand, ["ask", epic, "spec-review", question], { cwd: alphaRepo, encoding: "utf8", env: machine.env });
		assert.equal(asked.status, 0, asked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", epic, "yes"], { cwd: alphaRepo, encoding: "utf8", env: machine.env }));
		// A stand-in bd ahead of this server's PATH only: while the refuse
		// flag stands, this server's bd show of the Epic exits 1; while the
		// slow flag stands, it sleeps six seconds, past this server's
		// three-second limit for its own bd calls, so the read is cut off.
		// Every other bd read runs the real bd.
		const dir = scratchDir("factory-hub-failed-show-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const refuseFlag = join(dir, "refuse-show");
		const slowFlag = join(dir, "slow-show");
		writeStandInBd(bin, `showing=0\nalpha_repo=0\nepic_bead=0\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(alphaRepo)} ]; then\nalpha_repo=1\nfi\nif [ "$arg" = "show" ]; then\nshowing=1\nfi\nif [ "$arg" = ${JSON.stringify(epic)} ]; then\nepic_bead=1\nfi\nprev="$arg"\ndone\nif [ "$alpha_repo" = 1 ] && [ "$showing" = 1 ] && [ "$epic_bead" = 1 ]; then\nif [ -f ${JSON.stringify(refuseFlag)} ]; then\necho "bd show refused by the stand-in" >&2\nexit 1\nfi\nif [ -f ${JSON.stringify(slowFlag)} ]; then\nsleep 6\nfi\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "3" });
		t.after(hub.stop);
		t.after(() => rmSync(refuseFlag, { force: true }));
		t.after(() => rmSync(slowFlag, { force: true }));
		writeFileSync(refuseFlag, "");
		let shownData = hubDataOf((await hub.ask("/data.json")).body);
		let shown = asksOfProject(shownData, "alpha").find((each) => each.bead === epic);
		const firstDeadline = Date.now() + 25_000;

		while (!shown && Date.now() < firstDeadline) {
			shownData = hubDataOf((await hub.ask("/data.json")).body);
			shown = asksOfProject(shownData, "alpha").find((each) => each.bead === epic);
		}

		assert.ok(shown, "the spec-review Ask shows though its Spec read is refused");
		assert.equal(shown.spec, "The Spec could not be read.", "with no Spec ever read, the data says the Spec could not be read instead of leaving it blank");
		const noticeData = shownData;
		const page = await runPage(await sharedPage(), () => noticeData);
		const block = askBlockOf(page, question);
		assert.ok(shownText(block).includes("The Spec could not be read."), "the page itself says the Spec could not be read under the question still offering Yes");
		rmSync(refuseFlag, { force: true });
		let recovered = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "alpha").find((each) => each.bead === epic);
		const recoverDeadline = Date.now() + 25_000;

		while (recovered?.spec !== spec && Date.now() < recoverDeadline) {
			recovered = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "alpha").find((each) => each.bead === epic);
		}

		assert.equal(recovered?.spec, spec, "the Spec shows word for word once the show read reads again");
		writeFileSync(slowFlag, "");
		const slowDeadline = Date.now() + 20_000;

		while (Date.now() < slowDeadline) {
			const current = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "alpha").find((each) => each.bead === epic);
			assert.equal(current?.spec, spec, "the Spec last read stays shown word for word though the show read is now cut off at the time limit");
		}

		rmSync(slowFlag, { force: true });
		writeFileSync(refuseFlag, "");
		const refuseDeadline = Date.now() + 15_000;

		while (Date.now() < refuseDeadline) {
			const current = asksOfProject(hubDataOf((await hub.ask("/data.json")).body), "alpha").find((each) => each.bead === epic);
			assert.equal(current?.spec, spec, "the Spec last read still stays shown word for word though the show read is now refused");
		}
	});

	void test("a Beads list cut off at the time limit keeps the last-read Spec, closed Beads, branch, priority, due and open Epics (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const betaRepo = reposByName(machine).get("beta");
		assert.ok(betaRepo, "the scratch Mac lists beta");
		const spec = "The beta Spec, word for word, shown before the list read is cut off.";
		const specEpic = bead(betaRepo, ["--type=epic", "--title=Cut-off list spec epic", `--parent=${machine.betaRoot}`, `--description=${spec}`]);
		const specQuestion = "Approve the beta Spec?";
		const specAsked = spawnSync(factoryCommand, ["ask", specEpic, "spec-review", specQuestion], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(specAsked.status, 0, specAsked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", specEpic, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env }));
		const landingEpic = bead(betaRepo, ["--type=epic", "--title=Cut-off list landing epic", `--parent=${machine.betaRoot}`, "--description=The Epic being landed after the list read is cut off."]);
		const branch = `${landingEpic}-cutoff-list`;
		runOrFail(betaRepo, "bd", ["update", landingEpic, "--add-label", `epic-branch:${branch}`]);
		const closedBead = bead(betaRepo, ["--type=task", "--title=Cut-off list closed work", `--parent=${landingEpic}`]);
		runOrFail(betaRepo, "bd", ["close", closedBead]);
		const landingQuestion = `Land the Cut-off list landing epic? The change is on branch ${branch}.`;
		const landingAsked = spawnSync(factoryCommand, ["ask", landingEpic, "landing", landingQuestion], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(landingAsked.status, 0, landingAsked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", landingEpic, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env }));
		// A stand-in bd ahead of this server's PATH only, with two spells:
		// while the list flag stands, this server's own unlabelled list read
		// of beta sleeps six seconds, past this server's three-second limit
		// for its own bd calls, so the server cannot read beta's Beads and
		// shows its Asks through the bin/factory fallback instead (its own
		// reads inside that call stay fast, as a factory read carries
		// factory's own limits); while the show flag stands, this server's
		// bd show of the spec Epic exits 1, so the Spec cannot be rescued by
		// a fresh read and must come from what was last read.
		const dir = scratchDir("factory-hub-cutoff-list-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const listFlag = join(dir, "slow-list");
		const showFlag = join(dir, "refuse-show");
		writeStandInBd(bin, `sleeping=0\nif [ -f ${JSON.stringify(listFlag)} ]; then\nlisting=0\nbeta_repo=0\nlabelled=0\nparent=$(ps -ww -o command= -p "$PPID")\nhub_own=0\ncase "$parent" in\n*hub-serve*) hub_own=1 ;;\nesac\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(betaRepo)} ]; then\nbeta_repo=1\nfi\nif [ "$arg" = "list" ]; then\nlisting=1\nfi\nif [ "$arg" = "--label" ]; then\nlabelled=1\nfi\nprev="$arg"\ndone\nif [ "$hub_own" = 1 ] && [ "$beta_repo" = 1 ] && [ "$listing" = 1 ] && [ "$labelled" = 0 ]; then\nsleeping=1\nfi\nfi\nif [ -f ${JSON.stringify(showFlag)} ]; then\nshowing=0\nbeta_repo=0\nepic_bead=0\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(betaRepo)} ]; then\nbeta_repo=1\nfi\nif [ "$arg" = "show" ]; then\nshowing=1\nfi\nif [ "$arg" = ${JSON.stringify(specEpic)} ]; then\nepic_bead=1\nfi\nprev="$arg"\ndone\nif [ "$beta_repo" = 1 ] && [ "$showing" = 1 ] && [ "$epic_bead" = 1 ]; then\necho "bd show refused by the stand-in" >&2\nexit 1\nfi\nfi\nif [ "$sleeping" = 1 ]; then\nsleep 6\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "3" });
		t.after(hub.stop);
		t.after(() => rmSync(listFlag, { force: true }));
		t.after(() => rmSync(showFlag, { force: true }));
		let goodData = hubDataOf((await hub.ask("/data.json")).body);
		let goodEntry = goodData.projects.find((each) => each.project === "beta");
		let goodSpecAsk = asksOfProject(goodData, "beta").find((each) => each.bead === specEpic);
		let goodLandingAsk = asksOfProject(goodData, "beta").find((each) => each.bead === landingEpic);
		const goodDeadline = Date.now() + 30_000;

		while (Date.now() < goodDeadline && !(goodSpecAsk?.spec === spec && goodLandingAsk?.change_branch === branch && goodLandingAsk.closed_beads?.length === 1)) {
			goodData = hubDataOf((await hub.ask("/data.json")).body);
			goodEntry = goodData.projects.find((each) => each.project === "beta");
			goodSpecAsk = asksOfProject(goodData, "beta").find((each) => each.bead === specEpic);
			goodLandingAsk = asksOfProject(goodData, "beta").find((each) => each.bead === landingEpic);
		}

		assert.equal(goodSpecAsk?.spec, spec, "the spec-review Ask carries its Epic's Spec word for word before the spells");
		assert.deepEqual(goodLandingAsk?.closed_beads, [{ id: closedBead, title: "Cut-off list closed work" }], "the landing Ask carries its Epic's closed Bead before the spells");
		assert.equal(goodLandingAsk?.change_branch, branch, "and the branch its Epic lands from");
		assert.ok(goodEntry, "beta has its section before the spells");
		const baseline = { priority: goodEntry.priority, due: goodEntry.due, openEpics: goodEntry.open_epics };
		assert.equal(baseline.priority, 0, "beta's root is P0 as the scratch Mac built it");
		assert.ok(baseline.due?.startsWith("2099-01-01"), "and its root due date stands as built");
		assert.ok(baseline.openEpics !== undefined && baseline.openEpics > 0, "and it has the open Epics the scratch Mac built in it");
		writeFileSync(listFlag, "");
		writeFileSync(showFlag, "");
		const spellDeadline = Date.now() + 20_000;

		while (Date.now() < spellDeadline) {
			const currentData = hubDataOf((await hub.ask("/data.json")).body);
			const currentEntry = currentData.projects.find((each) => each.project === "beta");
			const currentAsks = asksOfProject(currentData, "beta");
			assert.ok(currentEntry, "beta keeps its section though its Beads list read is cut off");
			assert.equal(currentEntry?.priority, baseline.priority, "its priority stands from the last Beads read though the list read is cut off");
			assert.equal(currentEntry?.due, baseline.due, "its due date stands from the last Beads read though the list read is cut off");
			assert.equal(currentEntry?.open_epics, baseline.openEpics, "its open-Epic count stands from the last Beads read though the list read is cut off");
			assert.equal(currentAsks.find((each) => each.bead === specEpic)?.spec, spec, "the Spec last read stays shown word for word though the list read is cut off and the show read is refused");
			assert.deepEqual(currentAsks.find((each) => each.bead === landingEpic)?.closed_beads, [{ id: closedBead, title: "Cut-off list closed work" }], "the closed Beads last read stay shown though the list read is cut off");
			assert.equal(currentAsks.find((each) => each.bead === landingEpic)?.change_branch, branch, "and the branch last read stays shown though the list read is cut off");
		}
	});

	void test("a question on an Epic the Beads in hand do not name shows its Spec by its own show read and says its landing context could not be read while the list read is cut off (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const alphaRepo = machine.repos.alpha;
		// A stand-in bd ahead of this server's PATH only: while the flag
		// stands, this server's own unlabelled list read of alpha sleeps six
		// seconds, past this server's three-second limit for its own bd
		// calls, so the server cannot read alpha's Beads and shows its Asks
		// through the bin/factory fallback instead, standing their context
		// from the last Beads read that finished (its own reads inside that
		// call stay fast, as a factory read carries factory's own limits).
		// Every other bd read, the show read included, runs the real bd.
		const dir = scratchDir("factory-hub-unread-epic-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const listFlag = join(dir, "slow-list");
		writeStandInBd(bin, `if [ -f ${JSON.stringify(listFlag)} ]; then\nlisting=0\nalpha_repo=0\nlabelled=0\nparent=$(ps -ww -o command= -p "$PPID")\nhub_own=0\ncase "$parent" in\n*hub-serve*) hub_own=1 ;;\nesac\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(alphaRepo)} ]; then\nalpha_repo=1\nfi\nif [ "$arg" = "list" ]; then\nlisting=1\nfi\nif [ "$arg" = "--label" ]; then\nlabelled=1\nfi\nprev="$arg"\ndone\nif [ "$hub_own" = 1 ] && [ "$alpha_repo" = 1 ] && [ "$listing" = 1 ] && [ "$labelled" = 0 ]; then\nsleep 6\nfi\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "3" });
		t.after(hub.stop);
		t.after(() => rmSync(listFlag, { force: true }));
		// One good read first: the server has read alpha's Beads, and they
		// name neither Epic asked below, because neither exists yet.
		await hub.ask("/data.json");
		writeFileSync(listFlag, "");
		const spec = "The unread Epic's Spec, word for word, read by show while the list read is cut off.";
		const specEpic = bead(alphaRepo, ["--type=epic", "--title=Unread spec epic", `--parent=${machine.alphaRoot}`, `--description=${spec}`]);
		const specAsked = spawnSync(factoryCommand, ["ask", specEpic, "spec-review", "Approve the unread Spec?"], { cwd: alphaRepo, encoding: "utf8", env: machine.env });
		assert.equal(specAsked.status, 0, specAsked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", specEpic, "yes"], { cwd: alphaRepo, encoding: "utf8", env: machine.env }));
		const landingEpic = bead(alphaRepo, ["--type=epic", "--title=Unread landing epic", `--parent=${machine.alphaRoot}`, "--description=The Epic being landed while its Beads read is cut off."]);
		const branch = `${landingEpic}-unread-landing`;
		runOrFail(alphaRepo, "bd", ["update", landingEpic, "--add-label", `epic-branch:${branch}`]);
		const closedBead = bead(alphaRepo, ["--type=task", "--title=Unread landing closed work", `--parent=${landingEpic}`]);
		runOrFail(alphaRepo, "bd", ["close", closedBead]);
		const landingAsked = spawnSync(factoryCommand, ["ask", landingEpic, "landing", `Land the unread landing epic? The change is on branch ${branch}.`], { cwd: alphaRepo, encoding: "utf8", env: machine.env });
		assert.equal(landingAsked.status, 0, landingAsked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", landingEpic, "yes"], { cwd: alphaRepo, encoding: "utf8", env: machine.env }));

		const shownNow = (body: string) => {
			const asks = asksOfProject(hubDataOf(body), "alpha");

			return { specAsk: asks.find((each) => each.bead === specEpic), landingAsk: asks.find((each) => each.bead === landingEpic) };
		};

		let spellBody = (await hub.ask("/data.json")).body;
		let shown = shownNow(spellBody);
		const shownDeadline = Date.now() + 90_000;

		while ((!shown.specAsk || !shown.landingAsk) && Date.now() < shownDeadline) {
			await new Promise((resolve) => { setTimeout(resolve, 1000); });
			spellBody = (await hub.ask("/data.json")).body;
			shown = shownNow(spellBody);
		}

		assert.ok(shown.specAsk && shown.landingAsk, "both questions on the Epics the Beads in hand do not name show while the list read is cut off");

		for (let poll = 0; poll < 3; poll++) {
			if (poll > 0) {
				await new Promise((resolve) => { setTimeout(resolve, 1000); });
				spellBody = (await hub.ask("/data.json")).body;
				shown = shownNow(spellBody);
			}

			assert.equal(shown.specAsk?.spec, spec, "the spec-review Ask shows its Spec word for word though the Beads in hand do not name its Epic: its own bd show was tried, not skipped for want of a Bead row");
			assert.equal(shown.landingAsk?.landing_context_unread, true, "the landing Ask says its context was not read, no context for it having ever been read");
			assert.deepEqual(shown.landingAsk?.closed_beads, [], "its closed Beads stand empty beside that saying, never a guess at them");
			assert.equal(shown.landingAsk?.change_branch, "", "and its branch stands empty beside it");
		}

		const spellData = hubDataOf(spellBody);
		const page = await runPage(await sharedPage(), () => spellData);
		const specBlock = askBlockOf(page, "Approve the unread Spec?");
		assert.ok(shownText(specBlock).includes("The unread Epic's Spec"), "the page shows the Spec under the spec-review question");
		const landingBlock = askBlockOf(page, "Land the unread landing epic?");
		assert.ok(shownText(landingBlock).includes("Its closed Beads and branch could not be read."), "the page says the landing Ask's closed Beads and branch could not be read under its question");
		buttonIn(landingBlock, "Yes");
		rmSync(listFlag, { force: true });
		let recoveredBody = (await hub.ask("/data.json")).body;
		let recovered = shownNow(recoveredBody);
		const recoverDeadline = Date.now() + 90_000;

		while (!(recovered.landingAsk?.closed_beads?.length === 1 && recovered.landingAsk?.change_branch === branch && recovered.landingAsk?.landing_context_unread !== true) && Date.now() < recoverDeadline) {
			await new Promise((resolve) => { setTimeout(resolve, 1000); });
			recoveredBody = (await hub.ask("/data.json")).body;
			recovered = shownNow(recoveredBody);
		}

		assert.deepEqual(recovered.landingAsk?.closed_beads, [{ id: closedBead, title: "Unread landing closed work" }], "once the list read reads again the landing Ask carries its closed Bead");
		assert.equal(recovered.landingAsk?.change_branch, branch, "and the branch its Epic lands from");
		assert.notEqual(recovered.landingAsk?.landing_context_unread, true, "and the could-not-be-read saying is gone once its context was read");
		assert.equal(recovered.specAsk?.spec, spec, "and the spec-review Ask still carries its Spec word for word");
		const recoveredPage = await runPage(await sharedPage(), () => hubDataOf(recoveredBody));
		const recoveredBlock = askBlockOf(recoveredPage, "Land the unread landing epic?");
		assert.ok(shownText(recoveredBlock).includes("Unread landing closed work"), "the page then shows its closed Bead under the question");
		assert.ok(!shownText(recoveredBlock).includes("could not be read"), "and no longer says its closed Beads and branch could not be read");
	});

	void test("on the first build, while the Beads list read is cut off, a spec-review Ask shows its Spec by its own show read and a landing Ask says its closed Beads and branch could not be read (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const alphaRepo = machine.repos.alpha;
		const spec = "The first-build Spec, word for word, read by show while the list read is cut off.";
		const specEpic = bead(alphaRepo, ["--type=epic", "--title=First-build spec epic", `--parent=${machine.alphaRoot}`, `--description=${spec}`]);
		const specAsked = spawnSync(factoryCommand, ["ask", specEpic, "spec-review", "Approve the first-build Spec?"], { cwd: alphaRepo, encoding: "utf8", env: machine.env });
		assert.equal(specAsked.status, 0, specAsked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", specEpic, "yes"], { cwd: alphaRepo, encoding: "utf8", env: machine.env }));
		const landingEpic = bead(alphaRepo, ["--type=epic", "--title=First-build landing epic", `--parent=${machine.alphaRoot}`, "--description=The Epic being landed while its Beads read is cut off."]);
		const branch = `${landingEpic}-first-build-landing`;
		runOrFail(alphaRepo, "bd", ["update", landingEpic, "--add-label", `epic-branch:${branch}`]);
		const closedBead = bead(alphaRepo, ["--type=task", "--title=First-build landing closed work", `--parent=${landingEpic}`]);
		runOrFail(alphaRepo, "bd", ["close", closedBead]);
		const landingAsked = spawnSync(factoryCommand, ["ask", landingEpic, "landing", `Land the first-build landing epic? The change is on branch ${branch}.`], { cwd: alphaRepo, encoding: "utf8", env: machine.env });
		assert.equal(landingAsked.status, 0, landingAsked.stderr);
		t.after(() => spawnSync(factoryCommand, ["answer", landingEpic, "yes"], { cwd: alphaRepo, encoding: "utf8", env: machine.env }));
		// The same stand-in bd as above, its flag already standing when this
		// fresh server starts: no Beads read of alpha has ever finished in
		// it, so the last read it could stand context from is no read at
		// all, and a spec-review Ask's Spec can only come from its own show.
		const dir = scratchDir("factory-hub-first-build-unread-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const listFlag = join(dir, "slow-list");
		writeStandInBd(bin, `if [ -f ${JSON.stringify(listFlag)} ]; then\nlisting=0\nalpha_repo=0\nlabelled=0\nparent=$(ps -ww -o command= -p "$PPID")\nhub_own=0\ncase "$parent" in\n*hub-serve*) hub_own=1 ;;\nesac\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(alphaRepo)} ]; then\nalpha_repo=1\nfi\nif [ "$arg" = "list" ]; then\nlisting=1\nfi\nif [ "$arg" = "--label" ]; then\nlabelled=1\nfi\nprev="$arg"\ndone\nif [ "$hub_own" = 1 ] && [ "$alpha_repo" = 1 ] && [ "$listing" = 1 ] && [ "$labelled" = 0 ]; then\nsleep 6\nfi\nfi\n`);
		writeFileSync(listFlag, "");
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "3" });
		t.after(hub.stop);
		t.after(() => rmSync(listFlag, { force: true }));

		const shownNow = (body: string) => {
			const asks = asksOfProject(hubDataOf(body), "alpha");

			return { specAsk: asks.find((each) => each.bead === specEpic), landingAsk: asks.find((each) => each.bead === landingEpic) };
		};

		let spellBody = (await hub.ask("/data.json")).body;
		let shown = shownNow(spellBody);
		const shownDeadline = Date.now() + 90_000;

		while ((!shown.specAsk || !shown.landingAsk) && Date.now() < shownDeadline) {
			await new Promise((resolve) => { setTimeout(resolve, 1000); });
			spellBody = (await hub.ask("/data.json")).body;
			shown = shownNow(spellBody);
		}

		assert.ok(shown.specAsk && shown.landingAsk, "both questions show on the first build though no list read of alpha has finished in this server");

		for (let poll = 0; poll < 3; poll++) {
			if (poll > 0) {
				await new Promise((resolve) => { setTimeout(resolve, 1000); });
				spellBody = (await hub.ask("/data.json")).body;
				shown = shownNow(spellBody);
			}

			assert.equal(shown.specAsk?.spec, spec, "the spec-review Ask shows its Spec word for word on a first build whose list read was cut off: its own bd show was tried");
			assert.equal(shown.landingAsk?.landing_context_unread, true, "the landing Ask says its context was not read, no context for it having ever been read");
			assert.deepEqual(shown.landingAsk?.closed_beads, [], "its closed Beads stand empty beside that saying, never a guess at them");
			assert.equal(shown.landingAsk?.change_branch, "", "and its branch stands empty beside it");
		}

		const spellData = hubDataOf(spellBody);
		const page = await runPage(await sharedPage(), () => spellData);
		const specBlock = askBlockOf(page, "Approve the first-build Spec?");
		assert.ok(shownText(specBlock).includes("The first-build Spec"), "the page shows the Spec under the spec-review question");
		const landingBlock = askBlockOf(page, "Land the first-build landing epic?");
		assert.ok(shownText(landingBlock).includes("Its closed Beads and branch could not be read."), "the page says the landing Ask's closed Beads and branch could not be read under its question");
		buttonIn(landingBlock, "Yes");
		rmSync(listFlag, { force: true });
		let recoveredBody = (await hub.ask("/data.json")).body;
		let recovered = shownNow(recoveredBody);
		const recoverDeadline = Date.now() + 90_000;

		while (!(recovered.landingAsk?.closed_beads?.length === 1 && recovered.landingAsk?.change_branch === branch && recovered.landingAsk?.landing_context_unread !== true) && Date.now() < recoverDeadline) {
			await new Promise((resolve) => { setTimeout(resolve, 1000); });
			recoveredBody = (await hub.ask("/data.json")).body;
			recovered = shownNow(recoveredBody);
		}

		assert.deepEqual(recovered.landingAsk?.closed_beads, [{ id: closedBead, title: "First-build landing closed work" }], "once the list read reads again the landing Ask carries its closed Bead");
		assert.equal(recovered.landingAsk?.change_branch, branch, "and its branch");
		assert.notEqual(recovered.landingAsk?.landing_context_unread, true, "and the could-not-be-read saying is gone once its context was read");
		assert.equal(recovered.specAsk?.spec, spec, "and the spec-review Ask still carries its Spec word for word");
	});

	void test("an answered Ask leaves the page while another Ask's comments read is cut off, and answering it again says no longer open (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const betaRepo = reposByName(machine).get("beta");
		assert.ok(betaRepo, "the scratch Mac lists beta");
		const slowBead = bead(betaRepo, ["--type=task", "--title=Slow-comments answered-leaves probe bead"]);
		const fastBead = bead(betaRepo, ["--type=task", "--title=Answered-under-slow-comments probe bead"]);
		const slowQuestion = "Slow probe: does a cut-off comments read keep this question shown?";
		const fastQuestion = "Fast probe: does an answered question leave while the slow one's read is cut off?";
		const slowAsked = spawnSync(factoryCommand, ["ask", slowBead, "decision", slowQuestion], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(slowAsked.status, 0, slowAsked.stderr);
		const fastAsked = spawnSync(factoryCommand, ["ask", fastBead, "decision", fastQuestion], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(fastAsked.status, 0, fastAsked.stderr);
		// A stand-in bd ahead of this server's PATH only: while the flag file
		// stands, comments reads of the slow Bead alone sleep six seconds, past
		// this server's three-second limit for its own bd calls, so that one
		// read is cut off and answers nothing. The flag is raised only after
		// both Asks have shown, so the server has read each word for word once.
		const dir = scratchDir("factory-hub-answered-under-slow-comments-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const flag = join(dir, "slow-comments");
		writeStandInBd(bin, `if [ -f ${JSON.stringify(flag)} ]; then\ncommenting=0\nbeta_repo=0\nslow_bead=0\nprev=""\nfor arg in "$@"; do\nif [ "$prev" = "-C" ] && [ "$arg" = ${JSON.stringify(betaRepo)} ]; then\nbeta_repo=1\nfi\nif [ "$arg" = "comments" ]; then\ncommenting=1\nfi\nif [ "$arg" = ${JSON.stringify(slowBead)} ]; then\nslow_bead=1\nfi\nprev="$arg"\ndone\nif [ "$beta_repo" = 1 ] && [ "$commenting" = 1 ] && [ "$slow_bead" = 1 ]; then\nsleep 6\nfi\nfi\n`);
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, HUB_BD_TIMEOUT_SECONDS: "3" });
		t.after(hub.stop);
		t.after(() => rmSync(flag, { force: true }));
		t.after(() => spawnSync(factoryCommand, ["answer", slowBead, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env }));

		const bothShown = (body: string) => {
			const asks = asksOfProject(hubDataOf(body), "beta");

			return { slow: asks.find((ask) => ask.bead === slowBead), fast: asks.find((ask) => ask.bead === fastBead) };
		};

		let shown = bothShown((await hub.ask("/data.json")).body);

		const showBy = Date.now() + SHOW_LIMIT_MS;

		while (!shown.slow || !shown.fast) {
			assert.ok(Date.now() < showBy, "the questions this test asked showed on the page");
			shown = bothShown((await hub.ask("/data.json")).body);
		}

		assert.equal(shown.slow.question, slowQuestion, "the slow Ask word for word as it was asked");
		assert.equal(shown.fast.question, fastQuestion, "the answered-to-be Ask word for word as it was asked");
		writeFileSync(flag, "");
		const page = await hub.ask("/");
		const answered = await answerViaHub(hub, { project: "beta", bead: fastBead, run: null, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(answered.status, 200, answered.body);
		const leaveDeadline = Date.now() + 30_000;
		let current = bothShown((await hub.ask("/data.json")).body);

		while (current.fast && Date.now() < leaveDeadline) {
			await new Promise((resolve) => { setTimeout(resolve, 1000); });
			current = bothShown((await hub.ask("/data.json")).body);
		}

		assert.equal(current.fast, undefined, "the answered Ask leaves the page though the slow Ask's comments read is still cut off at the limit");
		assert.ok(current.slow, "the slow Ask whose comments cannot be read stays shown");
		assert.equal(current.slow.question, slowQuestion, "still word for word as last read");
		const watchDeadline = Date.now() + 20_000;

		while (Date.now() < watchDeadline) {
			const polled = bothShown((await hub.ask("/data.json")).body);
			assert.equal(polled.fast, undefined, "the answered Ask does not return on a later poll or build");
			assert.ok(polled.slow, "the slow Ask stays shown on every later poll");
			await new Promise((resolve) => { setTimeout(resolve, 2000); });
		}

		const again = await answerViaHub(hub, { project: "beta", bead: fastBead, run: null, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(again.status, 404, again.body);
		assert.match(again.body, /no longer open/, "answering the answered Ask again says it is no longer open, though another read is unfinished");
		assert.doesNotMatch(again.body, /could not be read/, "and never blames the other Ask's unfinished read");
		const slowReply = await answerViaHub(hub, { project: "beta", bead: slowBead, run: null, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(slowReply.status, 502, slowReply.body);
		assert.match(slowReply.body, /could not be read completely/, "answering the slow Ask while its own comments cannot be read says so");
		assert.equal(await stillOpenAsk(betaRepo, slowBead), true, "nothing was answered for the slow Ask");
	});

	void test("an unfinished gates read keeps the gates last shown while an answered Bead Ask leaves and answers no longer open (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const betaRepo = reposByName(machine).get("beta");
		assert.ok(betaRepo, "the scratch Mac lists beta");
		const fastBead = bead(betaRepo, ["--type=task", "--title=Answered-under-unfinished-gates probe bead"]);
		const fastQuestion = "Fast probe: does an answered question leave while the gates read cannot finish?";
		const fastAsked = spawnSync(factoryCommand, ["ask", fastBead, "decision", fastQuestion], { cwd: betaRepo, encoding: "utf8", env: machine.env });
		assert.equal(fastAsked.status, 0, fastAsked.stderr);
		t.after(() => {
			if (spawnSync(factoryCommand, ["asks", "--open", "--json", "--project", betaRepo], { cwd: betaRepo, encoding: "utf8", env: machine.env }).stdout.includes(fastBead)) {spawnSync(factoryCommand, ["answer", fastBead, "yes"], { cwd: betaRepo, encoding: "utf8", env: machine.env });}
		});
		// A stand-in archon ahead of this server's PATH only: while the flag
		// file stands, every attention queue read sleeps six seconds, and
		// this server's FACTORY_ASKS_READ_TIMEOUT_SECONDS of one second cuts
		// each gates read off at bin/factory's own one-read limit, so the
		// bulk gates read exits nonzero having printed no gates at all. The
		// flag is raised only after gamma's gate and beta's Ask have shown
		// on a finished gates read.
		const dir = scratchDir("factory-hub-unfinished-gates-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const flag = join(dir, "slow-gates");
		writeFileSync(join(bin, "archon"), `#!/bin/sh\nif [ -f ${JSON.stringify(flag)} ] && [ "$1 $2" = "workflow attention" ]; then\nsleep 6\nfi\nexec ${JSON.stringify(join(machine.standin, "archon"))} "$@"\n`, { mode: 0o755 });
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}`, FACTORY_ASKS_READ_TIMEOUT_SECONDS: "1" });
		t.after(hub.stop);
		t.after(() => rmSync(flag, { force: true }));

		const shownNow = (body: string) => {
			const betaAsks = asksOfProject(hubDataOf(body), "beta").find((ask) => ask.bead === fastBead);
			const gammaGate = asksOfProject(hubDataOf(body), "gamma").find((ask) => ask.run === "run-gate-1");

			return { betaAsk: betaAsks, gammaGate };
		};

		let shown = shownNow((await hub.ask("/data.json")).body);

		const showBy = Date.now() + SHOW_LIMIT_MS;

		while (!shown.betaAsk || !shown.gammaGate) {
			assert.ok(Date.now() < showBy, "the questions this test asked showed on the page");
			shown = shownNow((await hub.ask("/data.json")).body);
		}

		assert.equal(shown.betaAsk.question, fastQuestion, "beta's Ask word for word as it was asked");
		assert.equal(shown.gammaGate.question, gateQuestion1, "gamma's gate word for word as the queue gave it");
		writeFileSync(flag, "");
		const page = await hub.ask("/");
		const answered = await answerViaHub(hub, { project: "beta", bead: fastBead, run: null, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(answered.status, 200, answered.body);
		const leaveDeadline = Date.now() + 30_000;
		let current = shownNow((await hub.ask("/data.json")).body);

		while (current.betaAsk && Date.now() < leaveDeadline) {
			await new Promise((resolve) => { setTimeout(resolve, 1000); });
			current = shownNow((await hub.ask("/data.json")).body);
		}

		assert.equal(current.betaAsk, undefined, "the answered Bead Ask leaves the page though the gates read cannot finish");
		const watchDeadline = Date.now() + 20_000;

		while (Date.now() < watchDeadline) {
			const polled = shownNow((await hub.ask("/data.json")).body);
			assert.equal(polled.betaAsk, undefined, "the answered Bead Ask does not return on a later poll or build");
			assert.ok(polled.gammaGate, "gamma's gate stays shown though its gates read printed nothing");
			assert.equal(polled.gammaGate.question, gateQuestion1, "still word for word as last shown");
			await new Promise((resolve) => { setTimeout(resolve, 2000); });
		}

		const again = await answerViaHub(hub, { project: "beta", bead: fastBead, run: null, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(again.status, 404, again.body);
		assert.match(again.body, /no longer open/, "answering the answered Ask again says it is no longer open, though the gates read is unfinished");
		assert.doesNotMatch(again.body, /could not be read/, "and never blames the unfinished gates read");
	});

	void test("a refused gates read keeps that project's gate last shown while another project's answered gate leaves (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const betaRepo = reposByName(machine).get("beta");
		assert.ok(betaRepo, "the scratch Mac lists beta");
		// Beta carries a gate of its own in the stand-in Archon's queue, as
		// gamma carries its gates: both show on a finished gates read first.
		const betaGateBead = bead(betaRepo, ["--type=task", "--title=Refused-gates beta gate bead"]);
		const betaGateRun = "run-beta-gate-1";
		const betaGateQuestion = "Does the beta demo look right? Reply yes to approve, or no with what to change.";
		const attentionPath = join(machine.attention, "beta.json");
		const getDir = machine.env.HUB_GET;
		assert.ok(getDir, "the scratch Mac names where its stand-in Archon answers a Run get");
		const getPath = join(getDir, `${betaGateRun}.json`);
		const runAttentionPath = join(machine.attention, `run-${betaGateRun}.json`);
		const saved = backupFiles([attentionPath, getPath, runAttentionPath]);
		t.after(() => restoreFiles(saved));
		writeFileSync(attentionPath, `${JSON.stringify({ ok: true, items: [gateItem(betaGateRun, betaGateQuestion)] })}\n`);
		writeFileSync(runAttentionPath, `${JSON.stringify({ ok: true, item: gateItem(betaGateRun, betaGateQuestion) })}\n`);
		writeFileSync(getPath, `${JSON.stringify({ user_message: `pm-beta \u00b7 ${betaGateBead}`, working_path: betaRepo })}\n`);
		// A stand-in archon ahead of this server's PATH only: while the flag
		// file stands, gamma's attention queue read is refused — exit 1 and
		// no gates printed, as an Archon that cannot answer does — while
		// every other project's queue still answers. The flag is raised only
		// after both gates have shown on a finished gates read.
		const dir = scratchDir("factory-hub-refused-gates-");
		const bin = join(dir, "bin");
		mkdirSync(bin, { recursive: true });
		const flag = join(dir, "refuse-gamma-gates");
		writeFileSync(join(bin, "archon"), `#!/bin/sh\nif [ -f ${JSON.stringify(flag)} ] && [ "$1 $2" = "workflow attention" ] && [ "$(basename "$PWD")" = "gamma" ]; then\necho "archon: could not read its attention queue" >&2\nexit 1\nfi\nexec ${JSON.stringify(join(machine.standin, "archon"))} "$@"\n`, { mode: 0o755 });
		const hub = await start(hubServe, { ...machine.env, PATH: `${bin}:${machine.env.PATH ?? ""}` });
		t.after(hub.stop);
		t.after(() => rmSync(flag, { force: true }));

		const shownNow = (body: string) => ({
			betaGate: asksOfProject(hubDataOf(body), "beta").find((ask) => ask.run === betaGateRun),
			gammaGate: asksOfProject(hubDataOf(body), "gamma").find((ask) => ask.run === "run-gate-1"),
		});

		let shown = shownNow((await hub.ask("/data.json")).body);

		const showBy = Date.now() + SHOW_LIMIT_MS;

		while (!shown.betaGate || !shown.gammaGate) {
			assert.ok(Date.now() < showBy, "the questions this test asked showed on the page");
			await new Promise((resolve) => { setTimeout(resolve, 1000); });
			shown = shownNow((await hub.ask("/data.json")).body);
		}

		assert.equal(shown.betaGate.question, betaGateQuestion, "beta's gate word for word as the queue gave it");
		assert.equal(shown.gammaGate.question, gateQuestion1, "gamma's gate word for word as the queue gave it");
		writeFileSync(flag, "");
		const page = await hub.ask("/");
		const answered = await answerViaHub(hub, { project: "beta", bead: betaGateBead, run: betaGateRun, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(answered.status, 200, answered.body);
		const leaveDeadline = Date.now() + 30_000;
		let current = shownNow((await hub.ask("/data.json")).body);

		while (current.betaGate && Date.now() < leaveDeadline) {
			await new Promise((resolve) => { setTimeout(resolve, 1000); });
			current = shownNow((await hub.ask("/data.json")).body);
		}

		assert.equal(current.betaGate, undefined, "beta's answered gate leaves the page though gamma's gates read is refused");
		const watchDeadline = Date.now() + 15_000;

		while (Date.now() < watchDeadline) {
			const polled = shownNow((await hub.ask("/data.json")).body);
			assert.equal(polled.betaGate, undefined, "beta's answered gate does not return on a later poll or build");
			assert.ok(polled.gammaGate, "gamma's gate stays shown though its gates read is refused");
			assert.equal(polled.gammaGate.question, gateQuestion1, "still word for word as last shown");
			await new Promise((resolve) => { setTimeout(resolve, 2000); });
		}
	});

	void test("an asks read that prints some questions and fails still answers from the printed list (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const alphaRepo = machine.repos.alpha;
		const copied = await copiedHub(machine);
		t.after(copied.hub.stop);
		t.after(copied.stopFailing);
		const id = await freshAsk(machine, alphaRepo, "Printed, though the read fails?");
		t.after(async () => {
			if (await stillOpenAsk(alphaRepo, id)) {spawnSync(factoryCommand, ["answer", id, "yes"], { cwd: alphaRepo, encoding: "utf8", env: machine.env });}
		});
		let shown = asksOfProject(hubDataOf((await copied.hub.ask("/data.json")).body), "alpha").find((ask) => ask.bead === id);

		const showBy = Date.now() + SHOW_LIMIT_MS;

		while (!shown) {
			assert.ok(Date.now() < showBy, "the questions this test asked showed on the page");
			shown = asksOfProject(hubDataOf((await copied.hub.ask("/data.json")).body), "alpha").find((ask) => ask.bead === id);
		}

		copied.failAsks(JSON.stringify([shown]), 1);
		// A write lands in alpha now, so the server's cached Beads read no
		// longer answers for it and its next read takes the failing path.
		runOrFail(alphaRepo, "bd", ["comments", "add", id, "A note while the read fails."]);
		const deadline = Date.now() + 12_000;

		while (Date.now() < deadline) {
			const stillShown = asksOfProject(hubDataOf((await copied.hub.ask("/data.json")).body), "alpha").find((ask) => ask.bead === id);
			assert.ok(stillShown, "the printed question still shows though the asks read failed");
		}

		const page = await copied.hub.ask("/");
		const reply = await answerViaHub(copied.hub, { project: "alpha", bead: id, run: null, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(reply.status, 200, reply.body);
		assert.equal(await stillOpenAsk(alphaRepo, id), false, "the printed question was answered, not thrown away");
	});

	void test("an asks read that cannot finish says the questions could not be read and keeps the last shown (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const alphaRepo = machine.repos.alpha;
		const copied = await copiedHub(machine);
		t.after(copied.hub.stop);
		t.after(copied.stopFailing);
		const id = await freshAsk(machine, alphaRepo, "Shown, then the read cannot finish?");
		t.after(async () => {
			if (await stillOpenAsk(alphaRepo, id)) {spawnSync(factoryCommand, ["answer", id, "yes"], { cwd: alphaRepo, encoding: "utf8", env: machine.env });}
		});
		let shown = asksOfProject(hubDataOf((await copied.hub.ask("/data.json")).body), "alpha").find((ask) => ask.bead === id);

		const showBy = Date.now() + SHOW_LIMIT_MS;

		while (!shown) {
			assert.ok(Date.now() < showBy, "the questions this test asked showed on the page");
			shown = asksOfProject(hubDataOf((await copied.hub.ask("/data.json")).body), "alpha").find((ask) => ask.bead === id);
		}

		copied.failAsks("", 1);
		// A write lands in alpha now, so the server's cached Beads read no
		// longer answers for it and its next read takes the failing path.
		runOrFail(alphaRepo, "bd", ["comments", "add", id, "A note while the read fails."]);
		const deadline = Date.now() + 12_000;

		while (Date.now() < deadline) {
			const stillShown = asksOfProject(hubDataOf((await copied.hub.ask("/data.json")).body), "alpha").find((ask) => ask.bead === id);
			assert.ok(stillShown, "the last shown question stays shown though the asks read cannot finish");
		}

		const page = await copied.hub.ask("/");
		const reply = await answerViaHub(copied.hub, { project: "alpha", bead: id, run: null, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(reply.status, 502, reply.body);
		assert.match(reply.body, /could not be read/, "the answer says the questions could not be read");
		assert.doesNotMatch(reply.body, /no longer open/, "and never calls the question closed");
		assert.equal(await stillOpenAsk(alphaRepo, id), true, "nothing was answered");
		copied.stopFailing();
		spawnSync(factoryCommand, ["answer", id, "yes, elsewhere"], { cwd: alphaRepo, encoding: "utf8", env: machine.env });
		const closed = await answerViaHub(copied.hub, { project: "alpha", bead: id, run: null, answer: "Yes, from the page." }, { "X-Hub-Key": pageKey(page.body) });
		assert.equal(closed.status, 404, closed.body);
		assert.match(closed.body, /no longer open/, "a question answered on a complete read is no longer open");
	});

	void test("starting the server builds nothing and reads no bd until the page asks (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const logged = bdCallLog(machine);
		const hub = await start(hubServe, logged.env);
		t.after(hub.stop);

		await new Promise((resolve) => { setTimeout(resolve, 2000); });
		assert.deepEqual(logged.calls(), [], "no page open, no build: the server asked bd for nothing");
	});

	void test("a build is served again for five seconds by default, and HUB_CACHE_SECONDS still overrides it (fac-as77.24.14)", () => {
		const output = execFileSync("python3", [join(repoRoot, "tests", "fixtures", "hub-cache-seconds.py"), hubServe], { encoding: "utf8" });
		const parsed: unknown = JSON.parse(output.trim().split("\n").pop() ?? "");
		assert.ok(isRecord(parsed) && isNumber(parsed.default_seconds) && isNumber(parsed.override_seconds), "the fixture printed the cache lengths");
		assert.equal(parsed.default_seconds, 5, "five seconds by default, not sixty");
		assert.equal(parsed.override_seconds, 7, "and an override still wins");
	});

	void test("a stale archon-bar snapshot does not hold the main page's build: the file serves now and the program's answer lands in a later build (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		const saved = backupFiles([snapshotPathOf(machine, "archon-bar"), programPathOf(machine, "archon-bar")]);
		t.after(() => restoreFiles(saved));
		const log = join(barsFolderOf(machine), "archon-bar-program.log");
		rmSync(log, { force: true });
		t.after(() => rmSync(log, { force: true }));

		const markedSnapshot: unknown = JSON.parse(runsSnapshotText());
		assert.ok(isRecord(markedSnapshot) && Array.isArray(markedSnapshot.sections), "the fixed snapshot holds sections");
		// A three-second refresh on both snapshots, so this test watches several
		// cache expiries and background refreshes without waiting out the fifteen
		// seconds the fixed snapshot names.
		markedSnapshot.refreshSeconds = 3;

		for (const section of markedSnapshot.sections) {
			if (isRecord(section) && Array.isArray(section.items)) {
				for (const item of section.items) {
					if (isRecord(item) && isRecord(item.tags)) {
						item.tags.workflow = "markerflow";
					}
				}
			}
		}

		const snapshotPath = snapshotPathOf(machine, "archon-bar");
		mkdirSync(join(snapshotPath, ".."), { recursive: true });
		const oldSnapshot: unknown = JSON.parse(runsSnapshotText());
		assert.ok(isRecord(oldSnapshot), "the snapshot file's text holds one snapshot");
		oldSnapshot.refreshSeconds = 3;
		writeFileSync(snapshotPath, JSON.stringify(oldSnapshot));
		const stale = new Date(Date.now() - 7_200_000);
		utimesSync(snapshotPath, stale, stale);
		mkdirSync(join(machine.home, ".local", "bin"), { recursive: true });
		writeFileSync(programPathOf(machine, "archon-bar"), `#!/bin/sh\nprintf 'ran\\n' >> '${log}'\nsleep 2\ncat <<'SNAPSHOT_JSON'\n${JSON.stringify(markedSnapshot)}\nSNAPSHOT_JSON\n`, { mode: 0o755 });

		const hub = await start();
		t.after(hub.stop);
		const first = hubDataOf((await hub.ask("/data.json")).body);

		assert.equal(JSON.stringify(first).includes("markerflow"), false, "the first build serves the snapshot file as it stands, markerless");

		const startedBy = Date.now() + 5000;

		while ((!existsSync(log) || readFileSync(log, "utf8").split("\n").filter(Boolean).length === 0) && Date.now() < startedBy) {
			await new Promise((resolve) => { setTimeout(resolve, 100); });
		}

		assert.ok(existsSync(log) && readFileSync(log, "utf8").includes("ran"), "the snapshot program started in the background while the first build answered");

		let landed = first;
		const landedBy = Date.now() + 20_000;

		while (!JSON.stringify(landed).includes("markerflow") && Date.now() < landedBy) {
			await new Promise((resolve) => { setTimeout(resolve, 250); });
			landed = hubDataOf((await hub.ask("/data.json")).body);
		}

		assert.ok(JSON.stringify(landed).includes("markerflow"), "a later build serves the snapshot the program printed");

		// Past the cached answer's three-second refreshSeconds the build starts
		// background refreshes again; while one runs it must keep serving the last
		// program answer, never the hours-old file behind it (fac-as77.24.14).
		const neverBy = Date.now() + 15_000;

		while (Date.now() < neverBy) {
			const again = hubDataOf((await hub.ask("/data.json")).body);
			assert.ok(JSON.stringify(again).includes("markerflow"), "past the refresh window the old snapshot file never returns");
			await new Promise((resolve) => { setTimeout(resolve, 250); });
		}
	});

	void test("a linked checkout listed beside its main checkout shows the main checkout's Human gate (fac-as77.24.14)", async (t) => {
		const machine = await macReady();
		// A project of this test's own, listed twice over: its main checkout and a
		// linked worktree of it, as an Epic Manager's worktree can stand beside the
		// main checkout in the projects file. Both read one Beads store and one
		// Archon queue, through the main checkout.
		const kappaDir = scratchDir("factory-hub-kappa-");
		const { repo: kappa } = scratchProject(kappaDir, "kappa", 1);
		const gateBeadId = bead(kappa, ["--type=task", "--title=Kappa gate bead"]);
		const question = "Does the kappa demo look right? Reply yes to approve, or no with what to change.";
		const run = "run-kappa-gate-1";
		const attentionPath = join(machine.attention, "kappa.json");
		const getDir = machine.env.HUB_GET;
		assert.ok(getDir, "the scratch Mac names where its stand-in Archon answers a Run get");
		const getPath = join(getDir, `${run}.json`);
		const saved = backupFiles([attentionPath, getPath]);
		t.after(() => restoreFiles(saved));
		writeFileSync(attentionPath, `${JSON.stringify({ ok: true, items: [gateItem(run, question)] })}\n`);
		writeFileSync(getPath, `${JSON.stringify({ user_message: `pm-kappa \u00b7 ${gateBeadId}`, working_path: kappa })}\n`);
		// One commit, so git can add the linked checkout beside the main one.
		writeFileSync(join(kappa, "marker.txt"), "kappa\n");
		runOrFail(kappa, "git", ["add", "marker.txt"]);
		runOrFail(kappa, "git", ["commit", "-q", "-m", "kappa marker"]);
		const linked = join(kappaDir, "kappa-build");
		runOrFail(kappa, "git", ["worktree", "add", "--quiet", "--detach", linked]);
		const projectsPath = join(machine.home, ".config", "factory", "projects");
		const asBuilt = readFileSync(projectsPath, "utf8");
		t.after(() => writeFileSync(projectsPath, asBuilt));
		writeFileSync(projectsPath, `${asBuilt}${kappa}\n${linked}\n`);
		const hub = await start();
		t.after(hub.stop);
		const data = hubDataOf((await hub.ask("/data.json")).body);

		const showsGate = (project: string): boolean =>
			data.projects.find((each) => each.project === project)?.asks.some((ask) => ask.kind === "gate" && ask.question === question) ?? false;

		assert.ok(showsGate("kappa"), "the main checkout's section shows its Human gate");
		assert.ok(showsGate("kappa-build"), "the linked checkout's section shows the same Human gate, read through its main checkout");
	});

	void test("building the main page never touches archon-bar's wanted marker", async (t) => {
		const machine = await macReady();
		withRunsSnapshot(t, machine);
		// An earlier test's visit to the Runs page may have left the marker; this test wants none standing before it builds the page.
		rmSync(wantedPathOf(machine, "archon-bar"), { force: true });
		const hub = await start();
		t.after(hub.stop);

		await hub.ask("/data.json");
		assert.equal(existsSync(wantedPathOf(machine, "archon-bar")), false, "only the Runs page, which draws a Run's nodes, asks archon-bar for them");
	});

	void test("the page's data is rebuilt at most once a second, so polling every few seconds stays cheap", async (t) => {
		const machine = await macReady();
		withRunsSnapshot(t, machine);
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
		// every project's Beads and Asks, and the page asks every few seconds.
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

		// The snapshot's five Runs are still in motion, under alpha, beta and gamma; only the Epic Managers stopped.
		assert.deepEqual(settled.counts, { projects: 3, ems: 0, runs: 5 }, "after the cache expires the stopped Epic Managers no longer count");
	});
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

		assert.equal(await countsWhenOpenedAt("/hub/"), "4 projects \u00b7 4 Epic Managers \u00b7 0 Runs in motion", "opened at /hub/, the page loads its data through the stripped /hub prefix");
		assert.equal(await countsWhenOpenedAt("/hub"), "4 projects \u00b7 4 Epic Managers \u00b7 0 Runs in motion", "opened at a bare /hub, the page still loads its data through the /hub prefix");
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
const runPage = async (body: string, data: () => HubData, postReply?: () => { status: number; message: string }, hash = "", holdGetAnswer?: () => Promise<void>): Promise<{
	counts: PageElement;
	globalSection: PageElement;
	projects: PageElement;
	/** The element the page writes to under the id named, made once per id as a browser's document holds one element per id; null for an Ask anchor no block carries yet, as a browser's document holds none then. */
	byId: (id: string) => PageElement | null;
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
	const registeredById = elementsById([["counts", counts], ["global", globalSection], ["projects", projects]]);

	// As a browser's document does, getElementById finds an element the page itself marked with its id and put on the page (an Ask block's anchor), not only the page's own standing elements; one with no such mark anywhere is made once, as those standing elements are — except an Ask anchor, which a browser's document simply does not hold until its block stands, so it answers null there.
	const findMarked = (root: PageElement, id: string): PageElement | undefined =>
		root.attrs["id"] === id ? root : Array.from(root.children).map((child) => findMarked(child, id)).find((each) => each !== undefined);

	const byId = (id: string): PageElement | null =>
		findMarked(counts, id) ?? findMarked(globalSection, id) ?? findMarked(projects, id) ?? (id.startsWith("ask-") ? null : registeredById(id));

	const sentToServer: Array<{ path: string; headers: Record<string, string>; body: string }> = [];
	let refresh: (() => Promise<void>) | undefined;
	const fetches = fetchesOf();

	/** The stand-in hub's answer to one of the page's asks, recorded as the page starts it so the harness can wait for the page's own asks to be answered. A data ask held by `holdGetAnswer` answers with the data as it stood when the ask started, however long the hold lasts: the answer a slow server sends is the one it built when the ask reached it. */
	const fetchPage = async (asked: string, options?: { method?: string; headers?: Record<string, string>; body?: string }) => {
		if (options?.method === "POST") {
			sentToServer.push({ path: asked, headers: options.headers ?? {}, body: options.body ?? "" });
			const replied = postReply?.();

			if (replied) {
				return { ok: replied.status >= 200 && replied.status < 300, status: replied.status, json: async () => ({ message: replied.message }) };
			}
		}

		if (holdGetAnswer) {
			const held = data();
			await holdGetAnswer();

			return { ok: true, status: 200, json: async () => held };
		}

		return { ok: true, status: 200, json: async () => data() };
	};

	const sandbox = {
		location: { pathname: "/", hash },
		document: {
			createElement: (tag: string) => pageElement(tag),
			getElementById: byId,
		},
		fetch: (asked: string, options?: { method?: string; headers?: Record<string, string>; body?: string }) => fetches.record(fetchPage(asked, options)),
		setInterval: (load: () => Promise<void>) => {
			refresh = load;

			return 1;
		},
	};

	runInContext(scriptMatch[1], createContext(sandbox));

	await fetches.waitUntilAnswered();
	assert.ok(refresh, "the page refreshes on an interval");
	const captured = refresh;

	return {
		counts,
		globalSection,
		projects,
		byId,
		sentToServer,
		sectionUnder: (parent, prefix) => {
			const section = Array.from(parent.children).find((child) => child.children[0]?.textContent.startsWith(prefix) ?? false);
			assert.ok(section, `a section starting ${prefix} shows under its parent`);

			return section;
		},
		refreshPage: async () => {
			await captured();
			await fetches.waitUntilAnswered();
		},
	};
};

/** Two Runs as the page tests below hand them to the page, under one Epic Manager. */
const epicManagerRuns: Array<HubRun> = [
	{ id: "run-1", pane: "em-alpha-fac-99", waiting: true, workflow: "factory-build-gated", epic: "Mobile page", bead: "alpha-1", node: "ask-human", model: "Claude Opus 5.5 \u00b7 high", title: "factory-build-gated \u00b7 Mobile page \u00b7 alpha-1", detail: "ask-human \u00b7 Claude Opus 5.5 \u00b7 high" },
	{ id: "run-2", pane: "em-alpha-fac-99", waiting: false, workflow: "factory-build", epic: null, bead: "alpha-2", node: "work", model: null, title: "factory-build \u00b7 alpha-2", detail: "work" },
];

const openedEpicManagerData: HubData = {
	counts: { projects: 1, ems: 1, runs: 2 },
	projects: [{
		project: "alpha",
		priority: 2,
		em_count: 1,
		run_count: 2,
		asks: [],
		runs: [],
		epic_managers: [{ epic: "fac-99", epic_title: "Mobile page", label: "em-alpha-fac-99", run_count: 2, asks: [], runs: epicManagerRuns }],
	}],
};

void describe("the page in the browser stand-in", { concurrency: 8 }, () => {
	void test("the page starts no second load while one is still answering, and loads again on the next tick (fac-as77.24.14)", async () => {
		let reads = 0;

		const page = await runPage(await sharedPage(), () => {
			reads++;

			return dataOf(0);
		});

		const before = reads;

		await Promise.all([page.refreshPage(), page.refreshPage(), page.refreshPage()]);
		assert.equal(reads - before, 1, "interval ticks fired while a load is still answering fetch the page's data once, not once a tick");
		await page.refreshPage();
		assert.equal(reads - before, 2, "and the next tick after that load answers loads again");
	});

	void test("an action taken while a load is still answering reloads the page again after it, so the action's effect shows (fac-as77.24.14)", async () => {
		const answer = { body: await sharedPage() };

		let current: HubData = {
			counts: { projects: 2, ems: 0, runs: 0 },
			projects: [hubProject("beta", 0), hubProject("gamma", 1)],
		};

		let releaseHeld: (() => void) | undefined;
		const held = new Promise<void>((resolve) => { releaseHeld = resolve; });

		let armed = false;
		let holdStarted = false;
		let holdConsumed = false;

		const page = await runPage(answer.body, () => current, () => {
			current = {
				counts: { projects: 1, ems: 0, runs: 0 },
				projects: [hubProject("beta", 0)],
			};

			return { status: 200, message: "set going: beta" };
		}, "", async () => {
			if (!armed || holdConsumed) {return;}

			holdConsumed = true;
			holdStarted = true;
			await held;
		});

		const go = buttonIn(page.sectionUnder(page.projects, "beta \u00b7").children[0], "go");
		armed = true;
		const ticking = page.refreshPage();
		assert.equal(holdStarted, true, "the tick's load is still answering when the action is taken");
		const acting = go.onclick?.();

		while (page.sentToServer.length === 0) {
			await tick();
		}

		await tick();
		assert.ok(releaseHeld, "the held load can be let go");
		releaseHeld();
		await acting;
		await ticking;
		assert.deepEqual(headersOf(page.projects), ["beta"], "the reload after the action ran though a load was in flight, so the page shows the action's effect and not the data the tick carried");
	});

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


	void test("a Run line reads its workflow, epic and bead, then its node and model, and leaves out a tag the Run lacks", async (t) => {
		const hub = await start();
		t.after(hub.stop);

		const answer = await hub.ask("/");
		const page = await runPage(answer.body, () => openedEpicManagerData);
		const emSection = page.sectionUnder(page.sectionUnder(page.projects, "alpha \u00b7"), "Mobile page \u00b7");
		assert.equal(emSection.children[0]?.textContent ?? "", "Mobile page \u00b7 2 Runs", "the Epic Manager header carries its Epic's title and its Run count");
		assert.deepEqual(
			withClassPart(emSection, "run-line").map((line) => Array.from(line.children).map((part) => part.textContent)),
			[
				["factory-build-gated \u00b7 Mobile page \u00b7 alpha-1", "ask-human \u00b7 Claude Opus 5.5 \u00b7 high"],
				["factory-build \u00b7 alpha-2", "work"],
			],
			"each line shows what its Run has: the second has no epic and no model, so its detail is its node alone",
		);
	});

	void test("each count word agrees with its number, one and two included", async (t) => {
		const answer = { body: await sharedPage() };

		const oneOfEach: HubData = {
			...openedEpicManagerData,
			counts: { projects: 1, ems: 1, runs: 1 },
			projects: openedEpicManagerData.projects.map((project) => ({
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
					{ epic: "fac-98", epic_title: "Second epic", label: "em-alpha-fac-98", run_count: 1, asks: [], runs: [] },
				],
			})),
		};
		await page.refreshPage();
		assert.equal(page.sectionUnder(page.projects, "alpha \u00b7").children[0]?.textContent ?? "", "alpha \u00b7 P0P1P2P3P4go \u00b7 2 EMs \u00b7 2 Runs", "and two Epic Managers read in the plural in a project's header");
	});

	void test("an opened Epic Manager stays open across a refresh, its Run lines redrawn in place", async (t) => {
		const hub = await start();
		t.after(hub.stop);

		const answer = await hub.ask("/");
		let data = openedEpicManagerData;
		const page = await runPage(answer.body, () => data);
		const sectionUnder = page.sectionUnder;
		const emSection = sectionUnder(sectionUnder(page.projects, "alpha \u00b7"), "Mobile page \u00b7");

		// The person opens the Epic Manager; the next data arrives with one Run gone.
		emSection.open = true;
		data = {
			...openedEpicManagerData,
			projects: openedEpicManagerData.projects.map((project) => ({
				...project,
				epic_managers: project.epic_managers.map((em) => ({ ...em, run_count: 1, runs: em.runs?.slice(1) })),
			})),
		};
		await page.refreshPage();
		const after = sectionUnder(sectionUnder(page.projects, "alpha \u00b7"), "Mobile page \u00b7");
		assert.equal(after.open, true, "the Epic Manager section stays open across the refresh");
		assert.equal(withClassPart(after, "run-line").length, 1, "and its Run lines follow the data, the finished Run gone");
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
 * The stand-in Archon's queue for gamma, as its file holds it: every row a
 * gate row, checked at the file's boundary the way a parsed body is checked.
 */
const gateRows = (machine: Mac): Array<{ run: { id: string } }> => {
	const parsed: unknown = JSON.parse(readFileSync(join(machine.attention, "gamma.json"), "utf8"));

	if (!isRecord(parsed) || !Array.isArray(parsed.items) || !parsed.items.every(isGateRow)) {
		throw new Error("the stand-in Archon queue did not hold its gate rows");
	}

	return parsed.items;
};

/** Whether the stand-in Archon's queue file still waits on the Run named. */
const gateStillWaits = (machine: Mac, run: string): boolean => gateRows(machine).some((row) => row.run.id === run);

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

/** One Epic Manager's entry in the page's data with no Run and no Ask under it. */
const em = (epic: string, title: string, label: string) => ({ epic, epic_title: title, label, run_count: 0, asks: [], runs: [] });

const mobileEm = em("fac-99", "Mobile page", "em-alpha-fac-99");
const secondEm = em("fac-98", "Second epic", "em-alpha-fac-98");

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
 * `contextReady`, when a test names one, is polled for through fresh builds:
 * a build whose Beads list read is cut off at the hub limit falls back to
 * `factory asks` and can show the Ask before the context it must judge by
 * (its Epic's Spec, closed Beads or branch) was read, and under load that
 * list read is cut off sometimes however long its limit stands. Polling
 * until the context arrives — the same wait the server-backed tests make —
 * keeps those assertions about the context a finished read carries, and a
 * deadline that passes hands the Ask back unread so its assertions say so
 * (fac-as77.24.14).
 */
const dataWithAsk = async (project: string, beadId: string, contextReady?: (ask: HubAsk) => boolean): Promise<{ data: HubData; ask: HubAsk }> => {
	let data = await freshData();
	let found = data.projects.find((each) => each.project === project)?.asks.find((ask) => ask.bead === beadId);
	const deadline = Date.now() + 90_000;

	while ((!found || (contextReady && !contextReady(found))) && Date.now() < deadline) {
		data = await freshData();
		found = data.projects.find((each) => each.project === project)?.asks.find((ask) => ask.bead === beadId);
	}

	assert.ok(found, `the data shows an Ask on ${beadId} in ${project}`);

	return { data, ask: found };
};

void describe("the page rendering Asks", { concurrency: 8 }, () => {
	void test("on the page an Ask shows in full and never collapsed, at its project or Epic Manager, and its controls send the answer the person gave", async (t) => {
		const answer = { body: await sharedPage() };
		const sheet = (await stylesheetOf(await shared(), "/", answer.body)).body;
		assert.match(sheet, /white-space:\s*pre-wrap/, "a long question keeps its lines on the page");
		assert.match(sheet, /overflow-wrap:\s*anywhere/, "and wraps inside the page's width rather than running off it");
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
				epic_managers: [{ epic: "fac-99", epic_title: "Mobile page", label: "em-alpha-fac-99", run_count: 0, asks: [emAsk] }],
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
		const sheet = (await stylesheetOf(await shared(), "/", answer.body)).body;
		assert.match(sheet, /body\s*\{[^}]*max-width:\s*720px/, "a narrow screen keeps the 720px phone cap");
		const wideRule = /@media \(min-width:\s*(\d+)px\)[\s\S]*?body\s*\{[^}]*max-width:\s*(\d+)px/.exec(sheet);
		assert.ok(wideRule, "a wide-screen rule widens the page");
		assert.ok(Number(wideRule[1]) > 720, "and it asks for a screen wider than the phone cap before it widens");
		assert.ok(Number(wideRule[2]) > 720, "and the widened page uses room beyond the 720px cap");
		assert.match(sheet, /\.ask textarea\s*\{[^}]*width:\s*100%/, "and an answer box fills the page's width, so it grows wider with the page on a wide screen");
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

		const { data, ask } = await dataWithAsk("alpha", epic, (each) => each.spec === spec);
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

		const { data, ask } = await dataWithAsk("alpha", epic, (each) => each.closed_beads?.length === 2);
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

		const { data, ask } = await dataWithAsk("alpha", epic, (each) => each.change_branch === branch && each.closed_beads?.length === 1);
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

		const { data, ask } = await dataWithAsk("alpha", machine.alphaRoot, (each) => each.change_branch === "develop");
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
					{ epic: "fac-99", epic_title: "Mobile page", label: "em-alpha-fac-99", run_count: 0, asks: [] },
					{ epic: "fac-98", epic_title: "Second epic", label: "em-alpha-fac-98", run_count: 0, asks: [] },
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
				epic_managers: [{ epic: "fac-99", epic_title: "Mobile page", label: "em-alpha-fac-99", run_count: 0, asks: emAsks }],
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
		const project = (name: string, priority: number, asks: Array<HubAsk>, epicManagers: Array<ReturnType<typeof em>>) => ({ project: name, priority, em_count: epicManagers.length, run_count: 0, asks, runs: [], epic_managers: epicManagers });

		// First data: alpha ahead of beta, its Epic Managers in this order.
		let data: HubData = {
			counts: { projects: 2, ems: 2, runs: 0 },
			projects: [
				project("alpha", 1, [gateAsk], [mobileEm, secondEm]),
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
		// to P1 and alpha falls to P2, and alpha's Epic Managers swap
		// places too. Every section takes the place the new data gives it.
		data = {
			counts: { projects: 3, ems: 2, runs: 0 },
			projects: [
				project("gamma", 0, [], []),
				project("beta", 1, [], []),
				project("alpha", 2, [gateAsk], [secondEm, mobileEm]),
			],
		};
		await page.refreshPage();

		assert.deepEqual(
			Array.from(page.projects.children).map((child) => (child.children[0]?.textContent ?? "").split(" \u00b7")[0]),
			["gamma", "beta", "alpha"],
			"the projects stand in the new order the data gives them, the new arrival at its priority's place rather than at the bottom",
		);
		assert.deepEqual(headersOf(alphaSection), ["Second epic", "Mobile page"], "alpha's Epic Manager sections stand in their new order too");
		// Alpha's section ends where beta's move leaves it: it was never itself
		// moved, so the person typing in it keeps the keyboard through the reorder.
		assert.equal(typed.focused, true, "the typed box in the section that kept its place still has focus after the reordering refresh");
		assert.equal(typed.value, "half-typed answer", "and its words are still there");
	});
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
		const sheet = (await stylesheetOf(await shared(), "/", answer.body)).body;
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
		assert.match(sheet, /\.go-message[^{]*\{[^}]*display:\s*block[^}]*font-weight:\s*400[^}]*margin-top:\s*var\(--size-1\)/, "the go message stands on its own line below the header row, in normal weight with a small top margin, so the counts read whole and the message reads as its own sentence");
		assert.match(sheet, /\.priority-message[^{]*\{[^}]*display:\s*block[^}]*font-weight:\s*400[^}]*margin-top:\s*var\(--size-1\)/, "the priority message stands on its own line below the header row, in normal weight with a small top margin, so the counts read whole and the message reads as its own sentence");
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
		runOrFail(epsilonRepo, "bd", ["close", machine.epsilonRoot, "--force"]);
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

/** The data the Memory page's endpoint answers (fac-as77.24.1): the sidebar's pages, the snapshot it draws, or the one plain line when it cannot be read. The Runs page's data also carries the filter its address named (fac-as77.24.2): the project and Manager pane it shows only those Runs for, or none when every Run stands. */
type BarData = { title: string; pages: Array<HubPageLink>; snapshot: JsonRecord | null; message: string | null; filter?: { project?: string; pane?: string } | null };

/** A guard that checks the Memory page's data body before the test reads it. */
function isBarData(value: unknown): value is BarData {
	return (
		isRecord(value) &&
		isText(value.title) &&
		Array.isArray(value.pages) &&
		value.pages.every(isHubPageLink) &&
		(value.snapshot === null || isRecord(value.snapshot)) &&
		(value.message === null || isText(value.message)) &&
		(value.filter === undefined || value.filter === null || (isRecord(value.filter) && (value.filter.project === undefined || isText(value.filter.project)) && (value.filter.pane === undefined || isText(value.filter.pane))))
	);
}

/** The Memory page's data body, parsed once at the boundary the server answers on. */
const barDataOf = (body: string): BarData => {
	const parsed: unknown = JSON.parse(body);

	if (!isBarData(parsed)) {
		throw new Error("the hub server did not answer with the Memory page's data");
	}

	return parsed;
};

/** One example snapshot bar-kit keeps beside its own code (bar-kit v0.1.0, Examples/), copied here as the contract both renderers test against. */
const barFixture = (name: string): string => readFileSync(join(repoRoot, "tests", "fixtures", "bar-snapshots", `${name}.json`), "utf8");

/** The folder the bars publish their snapshots and wanted markers in, under the scratch Mac's home. */
const barsFolderOf = (machine: Mac): string => join(machine.home, ".local", "state", "bars");

/** One bar's snapshot file under the scratch Mac. */
const snapshotPathOf = (machine: Mac, source: string): string => join(barsFolderOf(machine), `${source}.json`);

/** One bar's wanted marker under the scratch Mac. */
const wantedPathOf = (machine: Mac, source: string): string => join(barsFolderOf(machine), `${source}.wanted`);

/** One bar's snapshot program under the scratch Mac's bin folder. */
const programPathOf = (machine: Mac, source: string): string => join(machine.home, ".local", "bin", `${source}-snapshot`);

/** One file as it stood before a test changed it, so the test can put it back. */
type SavedFile = { path: string; content: string | null; modified: Date | null };

/** The files named, as they stand now, for restoring after a bar test. */
const backupFiles = (paths: Array<string>): Array<SavedFile> =>
	paths.map((path) => existsSync(path) ? { path, content: readFileSync(path, "utf8"), modified: statSync(path).mtime } : { path, content: null, modified: null });

/** Puts every backed-up file back as it was, and takes away one that was not there before. */
const restoreFiles = (saved: Array<SavedFile>): void => {
	for (const file of saved) {
		if (file.content === null) {
			rmSync(file.path, { force: true });
		} else {
			mkdirSync(join(file.path, ".."), { recursive: true });
			writeFileSync(file.path, file.content);

			if (file.modified) {
				utimesSync(file.path, file.modified, file.modified);
			}
		}
	}
};

/** The bar paths a Memory test touches, backed up as one restore. */
const barsBackupOf = (machine: Mac): Array<SavedFile> => {
	const log = join(barsFolderOf(machine), "memory-bar-program.log");

	return backupFiles([snapshotPathOf(machine, "memory-bar"), wantedPathOf(machine, "memory-bar"), programPathOf(machine, "memory-bar"), log]);
};

/** Writes one snapshot file under the scratch Mac, aged by the seconds named when given. */
const writeSnapshotFile = (machine: Mac, source: string, text: string, ageSeconds = 0): string => {
	const path = snapshotPathOf(machine, source);

	mkdirSync(barsFolderOf(machine), { recursive: true });
	writeFileSync(path, text);

	if (ageSeconds > 0) {
		const when = new Date(Date.now() - ageSeconds * 1000);
		utimesSync(path, when, when);
	}

	return path;
};

/** A stand-in snapshot program under the scratch Mac: it logs each run and prints the text named. */
const writeSnapshotProgram = (machine: Mac, source: string, logPath: string, printed: string): string => {
	const path = programPathOf(machine, source);

	mkdirSync(join(machine.home, ".local", "bin"), { recursive: true });
	writeFileSync(path, `#!/bin/sh\nprintf 'ran\\n' >> '${logPath}'\ncat <<'SNAPSHOT_JSON'\n${printed}\nSNAPSHOT_JSON\n`, { mode: 0o755 });

	return path;
};

/** Where the stand-in snapshot program logs its runs, under the scratch Mac's bars folder. */
const programLogOf = (machine: Mac): string => join(barsFolderOf(machine), "memory-bar-program.log");

/** How many times the stand-in snapshot program has run, from its log. */
const programRuns = (machine: Mac): number => {
	const log = programLogOf(machine);

	return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;
};

/** A snapshot the stand-in program prints, carrying the marker text named so a test can tell its answer from the file's. */
const programSnapshot = (marker: string): string => JSON.stringify({
	schema: "bar-snapshot/1",
	source: "memory-bar",
	title: "Memory",
	generatedAt: new Date().toISOString(),
	refreshSeconds: 60,
	label: { text: marker },
	sections: [{ kind: "notice", text: marker }],
});

/** One bar's settings program under the scratch Mac's bin folder: the `<source>-config` a settings window hands its changes to. */
const configProgramPathOf = (machine: Mac, source: string): string => join(machine.home, ".local", "bin", `${source}-config`);

/** Where a stand-in settings program records the document a save handed it, under the scratch Mac's bars folder. */
const configSetLogOf = (machine: Mac, source: string): string => join(barsFolderOf(machine), `${source}-config-set.log`);

/** The usage-bar paths a Usage test touches, backed up as one restore. */
const usageBarsBackupOf = (machine: Mac): Array<SavedFile> =>
	backupFiles([
		snapshotPathOf(machine, "usage-bar"),
		wantedPathOf(machine, "usage-bar"),
		programPathOf(machine, "usage-bar"),
		configProgramPathOf(machine, "usage-bar"),
		configSetLogOf(machine, "usage-bar"),
	]);

/**
 * A stand-in settings program under the scratch Mac: `get` prints the document named,
 * and `set` records what it was handed to the log named and prints that document back —
 * or, with a refusal named, prints that program's one refusal sentence and exits 1.
 */
const writeConfigProgram = (machine: Mac, source: string, getText: string, setLogPath: string, refusal?: string): string => {
	const path = configProgramPathOf(machine, source);
	const printed = `cat <<'CONFIG_JSON'\n${getText}\nCONFIG_JSON`;

	const onSet = refusal === undefined
		? `cat > '${setLogPath}'\n${printed}`
		: `cat > /dev/null\nprintf '%s\\n' '${JSON.stringify({ schema: "bar-config/1", error: { field: "refreshSeconds", text: refusal } })}'\nexit 1`;

	mkdirSync(join(machine.home, ".local", "bin"), { recursive: true });

	writeFileSync(path, `#!/bin/sh\nif [ "$1" = "get" ]; then\n${printed}\nexit 0\nfi\nif [ "$1" = "set" ]; then\n${onSet}\nexit 0\nfi\nexit 1\n`, { mode: 0o755 });

	return path;
};

/** The document a settings save hands a bar's settings program: its schema and the new values, by field id. */
type SavedSettings = { schema: string; values: Record<string, JsonValue> };

/** A guard that checks a parsed settings document before the test reads it. */
function isSavedSettings(value: unknown): value is SavedSettings {
	return isRecord(value) && isText(value.schema) && isRecord(value.values) && Object.values(value.values).every(isJsonValue);
}

/** The settings document a stand-in settings program was handed by a save, parsed once at that boundary. */
const savedSettingsOf = (machine: Mac, source: string): SavedSettings => {
	const parsed: unknown = JSON.parse(readFileSync(configSetLogOf(machine, source), "utf8"));

	if (!isSavedSettings(parsed)) {
		throw new Error("the settings program was handed no settings document");
	}

	return parsed;
};

/** A fixed usage-bar snapshot as usage-bar writes it: each signed-in account's windows, percents and reset instants, from now so the ticking resets read the same on any day. */
const usageSnapshotText = (): string => {
	const now = Date.now();
	// A second and a half past each named instant, so the ticking wording still floors to the named minutes when the page is drawn a moment later.
	const at = (milliseconds: number): string => new Date(now + milliseconds + 1500).toISOString();

	return JSON.stringify({
		schema: "bar-snapshot/1",
		source: "usage-bar",
		title: "Usage",
		generatedAt: new Date(now).toISOString(),
		refreshSeconds: 60,
		label: { text: "11% \u00b7 93%", color: "red" },
		sections: [
			{
				kind: "meters", id: "claude", title: "Claude", subtitle: "Max plan",
				items: [
					{ id: "five_hour", name: "5 Hour", fraction: 0.11, value: { text: "11% used", value: 11, unit: "%", color: "green" }, resetsAt: at(3 * 3_600_000 + 12 * 60_000) },
					{ id: "weekly", name: "Weekly", fraction: 0.93, value: { text: "93% used", value: 93, unit: "%", color: "red" }, resetsAt: at(6 * 86_400_000 + 3 * 3_600_000) },
				],
			},
			{
				kind: "meters", id: "opencode-go", title: "OpenCode Go",
				items: [
					{ id: "rolling", name: "5 Hour", fraction: 0.04, value: { text: "4% used", value: 4, unit: "%", color: "green" }, resetsAt: at(90 * 60_000) },
				],
			},
			{
				kind: "meters", id: "codex:codex-a", title: "Codex", subtitle: "seat@example.com",
				items: [
					{ id: "five_hour", name: "5 Hour", fraction: 0.62, value: { text: "62% used", value: 62, unit: "%", color: "orange" }, resetsAt: at(2 * 3_600_000) },
				],
			},
			{
				kind: "meters", id: "openrouter", title: "OpenRouter", subtitle: "credits",
				items: [
					{ id: "balance", name: "Balance", fraction: 0.28, value: { text: "$16.21 left of $20.00", value: 16.21, color: "green" } },
				],
			},
			{ kind: "links", items: [{ id: "openai-status", title: "OpenAI status", url: "https://status.openai.com" }] },
		],
	});
};

/** The scratch activity record's file, as bin/activity writes it under the scratch home. */
const activityDbPathOf = (machine: Mac): string => join(machine.home, ".local", "share", "factory", "activity.db");

/** Takes away a scratch activity record a Manager test wrote, with any journal beside it, so the next test's Mac stands as it was built. */
const removeActivityRecord = (machine: Mac): void => {
	const path = activityDbPathOf(machine);

	for (const candidate of [path, `${path}-wal`, `${path}-shm`, `${path}-journal`]) {
		rmSync(candidate, { force: true });
	}
};

/** Records one Manager turn in the scratch activity record through the real bin/activity, as project-manager/activity.ts records a turn: its time, pane and the model that answered. */
const writeManagerTurn = (machine: Mac, at: string, pane: string, model: string): void => {
	const result = spawnSync(join(repoRoot, "bin", "activity"), ["manager-turn", at, pane, "scratch", "1", model, "10", "0"], {
		cwd: machine.home,
		encoding: "utf8",
		env: { ...process.env, HOME: machine.home },
	});

	assert.equal(result.status, 0, result.stderr || result.stdout);
};

/** A reset instant the named milliseconds from now, thirty seconds past it, so the ticking wording still floors to the named minutes when the page is drawn after a build that reads every project. */
const managerResetIn = (milliseconds: number): string => new Date(Date.now() + milliseconds + 30_000).toISOString();

/**
 * A fixed usage-bar snapshot for the Manager tests, as usage-bar writes it on this Mac: the Claude and OpenCode Go accounts it reads, each with its five-hour and weekly windows, percents used and reset instants, and the pi providers each account is read for. The reset instants ride along so a test can check them word for word in the page's data.
 */
const managerUsageSnapshot = () => {
	const now = Date.now();
	const claudeFiveReset = managerResetIn(3 * 3_600_000 + 12 * 60_000);
	const claudeWeeklyReset = managerResetIn(6 * 86_400_000 + 3 * 3_600_000);
	const goFiveReset = managerResetIn(90 * 60_000);
	const goWeeklyReset = managerResetIn(26 * 3_600_000);

	return {
		text: JSON.stringify({
			schema: "bar-snapshot/1",
			source: "usage-bar",
			title: "Usage",
			generatedAt: new Date(now).toISOString(),
			refreshSeconds: 60,
			label: { text: "11% \u00b7 93%", color: "red" },
			sections: [
				{
					kind: "meters", id: "claude", title: "Claude", subtitle: "Max plan", piProviders: ["anthropic", "claude-bridge"],
					items: [
						{ id: "five_hour", name: "5 Hour", fraction: 0.11, value: { text: "11% used", value: 11, unit: "%", color: "green" }, resetsAt: claudeFiveReset },
						{ id: "weekly", name: "Weekly", fraction: 0.93, value: { text: "93% used", value: 93, unit: "%", color: "red" }, resetsAt: claudeWeeklyReset },
					],
				},
				{
					kind: "meters", id: "opencode-go", title: "OpenCode Go", piProviders: ["opencode-go"],
					items: [
						{ id: "five_hour", name: "5 Hour", fraction: 0.04, value: { text: "4% used", value: 4, unit: "%", color: "green" }, resetsAt: goFiveReset },
						{ id: "weekly", name: "Weekly", fraction: 0.18, value: { text: "18% used", value: 18, unit: "%", color: "orange" }, resetsAt: goWeeklyReset },
					],
				},
			],
		}),
		claudeFiveReset,
		claudeWeeklyReset,
		goFiveReset,
		goWeeklyReset,
	};
};

/** The short answered wording a Manager row shows for one turn instant (fac-as77.24.6): the time of day alone when it was today, the day and time on an earlier day. The expected words are built from the instant's own local clock parts — a 24-hour HH:MM time with no seconds, and the month's short name in the reader's locale — never from the page's own time formatting, so a change to that formatting is what this catches. The full time rides on the answered item's title attribute, where a test reads it back as the full locale string. */
const managerAnsweredText = (at: string): string => {
	const date = new Date(at);
	const now = new Date();
	const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
	const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();

	if (sameDay) {return `answered ${time}`;}

	const month = date.toLocaleDateString([], { month: "short" });
	const year = date.getFullYear() === now.getFullYear() ? "" : `, ${date.getFullYear()}`;

	return `answered ${month} ${date.getDate()}${year}, ${time}`;
};

/**
 * The Memory page's own script run against the stand-in browser document: the
 * elements it writes to, its fetch of its data handing back whatever `data`
 * holds when it asks, and its refresh interval captured so a test can fire
 * the next poll the way the phone's own timer does.
 */
const runBarPage = async (body: string, data: () => BarData, options?: { pathname?: string; search?: string; hub?: Awaited<ReturnType<typeof start>> }): Promise<{
	byId: (id: string) => PageElement;
	snapshot: PageElement;
	/** Every address the page asked its server for, in order. */
	asked: Array<string>;
	/** Every request the page sent its server, with its method, headers and body as text. */
	sent: Array<{ path: string; method: string; headers: Record<string, string>; body: string }>;
	refreshPage: () => Promise<void>;
}> => {
	const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(body);
	assert.ok(scriptMatch, "the Memory page carries its script");
	const byId = elementsById();

	const asked: Array<string> = [];
	const sent: Array<{ path: string; method: string; headers: Record<string, string>; body: string }> = [];
	let refresh: (() => Promise<void>) | undefined;
	const fetches = fetchesOf();

	/**
	 * The answer to one of the page's asks — through a real hub server when the test
	 * gave one, in memory otherwise — recorded as the page starts it, so the harness
	 * waits for the page's own asks to be answered instead of counting timer turns
	 * while a hub answer is still on its way.
	 */
	const fetchPage = async (askedAddress: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
		asked.push(askedAddress);
		sent.push({ path: askedAddress, method: init?.method ?? "GET", headers: init?.headers ?? {}, body: init?.body ?? "" });
		const hub = options?.hub;

		if (hub) {
			const reply = await hub.ask(askedAddress, init?.method ?? "GET", init?.body, init?.headers ?? {});

			return {
				ok: reply.status >= 200 && reply.status < 300,
				status: reply.status,
				json: async () => {
					const parsed: unknown = JSON.parse(reply.body);

					if (!isJsonValue(parsed)) {
						throw new Error("the hub server did not answer with JSON data");
					}

					return parsed;
				},
			};
		}

		return { ok: true, status: 200, json: async () => data() };
	};

	const sandbox = {
		location: { pathname: options?.pathname ?? "/memory/", search: options?.search ?? "" },
		document: {
			createElement: (tag: string) => pageElement(tag),
			getElementById: byId,
		},
		fetch: (askedAddress: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => fetches.record(fetchPage(askedAddress, init)),
		setInterval: (load: () => Promise<void>) => {
			refresh = load;

			return 1;
		},
	};

	runInContext(scriptMatch[1] ?? "", createContext(sandbox));

	await fetches.waitUntilAnswered();
	assert.ok(refresh, "the Memory page refreshes on an interval");
	const captured = refresh;

	return {
		byId,
		snapshot: byId("snapshot"),
		asked,
		sent,
		refreshPage: async () => {
			await captured();
			await fetches.waitUntilAnswered();
		},
	};
};

/** Every element under a root carrying the class word named among its classes. */
const withClassPart = (root: PageElement, part: string): Array<PageElement> =>
	walkPage(root).filter((each) => each.className.split(" ").includes(part));

/** The link under a root whose text carries the words named, failing the test when none does. */
const anchorWithText = (root: PageElement, text: string): PageElement => {
	const found = walkPage(root).find((each) => each.tagName === "a" && each.textContent.includes(text));
	assert.ok(found, `a link carrying ${text} shows`);

	return found;
};

/** The Memory page's data and rendered page over the snapshot file the test wrote. */
const memoryPageOver = async (hub: Awaited<ReturnType<typeof start>>) => {
	const data = barDataOf((await hub.ask("/memory/data.json")).body);
	const shell = await hub.ask("/memory/");
	const page = await runBarPage(shell.body, () => data);

	return { data, page };
};

/** The element under a root carrying the attribute named with the value named, failing the test when none does. */
const elementWithAttribute = (root: PageElement, name: string, value: string): PageElement => {
	const found = walkPage(root).find((each) => each.attrs[name] === value);
	assert.ok(found, `an element with ${name}=${value} shows`);

	return found;
};

/** The button under a root whose own text is exactly the words named, failing the test when none does. */
const buttonWithText = (root: PageElement, text: string): PageElement => {
	const found = walkPage(root).find((each) => each.tagName === "button" && each.textContent === text);
	assert.ok(found, `a button carrying ${text} shows`);

	return found;
};

/**
 * The Usage page's shell and rendered page over the real hub server: the page asks
 * the server it was served by for its snapshot and its settings, as a browser does,
 * so a save it sends runs the stand-in settings program under the scratch Mac.
 */
const usagePageOver = async (hub: Awaited<ReturnType<typeof start>>) => {
	const shell = await hub.ask("/usage/");
	const page = await runBarPage(shell.body, () => { throw new Error("the Usage page asks its own server for its data"); }, { pathname: "/usage/", hub });

	return { shell, page };
};

void test("the Memory page shows a fixed memory-bar snapshot: each memory figure, total CPU and the process list", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", barFixture("memory-bar"));
	const hub = await start();
	t.after(hub.stop);

	const { data, page } = await memoryPageOver(hub);
	assert.deepEqual(data.pages, [
		{ title: "Main", href: "../", current: false },
		{ title: "Memory", href: "../memory/", current: true },
	], "the sidebar's Memory entry sits under the page's own path, as data.json does");
	assert.deepEqual(page.asked, ["/memory/data.json"], "the page asks for its snapshot by a name relative to its own address");

	const shown = page.snapshot.textContent;

	const expected = [
		"Memory Used", "47.21 GB", "Physical Memory", "64.00 GB", "Cached Files", "8.40 GB", "Swap Used", "1.10 GB",
		"App Memory", "20.30 GB", "Wired Memory", "9.80 GB", "Compressed", "6.20 GB", "Total CPU Used", "46%",
		"Process Name", "Memory footprint", "Safari Web Content", "1.2 GB", "WindowServer", "812.4 MB",
		"kernel_task", "Unavailable", "Ghostty", "240.0 MB", "Sizes approximate", "47G · 46%",
	];

	for (const text of expected) {
		assert.ok(shown.includes(text), `the Memory page shows ${text}`);
	}

	assert.ok(shown.indexOf("Safari Web Content") < shown.indexOf("WindowServer"), "the process list keeps the snapshot's order");
	assert.ok(shown.indexOf("WindowServer") < shown.indexOf("Ghostty"), "and the snapshot's order to its last process");
	assert.ok(withClassPart(page.snapshot, "snapshot-color-yellow").length > 0, "the label's yellow colour word is drawn as a colour");
	// The sidebar the page draws: Main back to the page's parent, Memory to itself.
	const sidebar = page.byId("sidebar");
	assert.equal(anchorWithText(sidebar, "Main").href, "http://hub.test/", "Main resolves one step up from the Memory page");
	assert.equal(anchorWithText(sidebar, "Memory").href, "http://hub.test/memory/", "and Memory resolves to the Memory page itself");
});

void test("the renderer draws bar-kit's archon-bar example: its groups, notice and links, with the red colour word", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", barFixture("archon-bar"));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await memoryPageOver(hub);
	const shown = page.snapshot.textContent;

	const expected = [
		"Waiting on you", "factory · fac-example", "Approve landing the change?", "waiting 3m",
		"build", "Muse Spark · max", "9m", "check", "bar-kit · bar-kit-ssb.1.1",
		"DeepSeek V4.1 Flash", "work", "review", "Skipped",
		"Could not read one Run's nodes.",
	];

	for (const text of expected) {
		assert.ok(shown.includes(text), `the page shows ${text} from the archon-bar example`);
	}

	assert.ok(withClassPart(page.snapshot, "snapshot-color-red").length > 0, "the notice's red colour word is drawn as a colour");
	assert.equal(anchorWithText(page.snapshot, "Factory status page").href, "https://example.invalid/status", "a links section draws its address");
	assert.equal(anchorWithText(page.snapshot, "Open this Run").href, "https://example.invalid/runs/run-example-waiting", "a group item's link action is offered, the one action kind the page offers");
	assert.doesNotMatch(shown, /Approve and land the change/, "a button action is not offered on the page, where no bar stands behind it");
	// bar-kit v0.4.0: a group item's detail stands on its title line, right after the title, in the subtitle's small secondary style; a subtitle keeps its own line under the title.
	const detail = withClassPart(page.snapshot, "snapshot-group-detail").find((each) => each.textContent.includes("Muse Spark \u00b7 max"));
	assert.ok(detail, "the build step's detail is drawn on its title line");
	const subtitle = withClassPart(page.snapshot, "snapshot-group-subtitle").find((each) => each.textContent.includes("Approve landing the change?"));
	assert.ok(subtitle, "the waiting Run's subtitle is drawn");
	assert.ok(subtitle.parent?.className.split(" ").includes("snapshot-group-item"), "and the subtitle stands on its own line under the title line, not on it");
	// bar-kit v0.3.0/0.4.0: a struck item's title alone is struck through and greyed, its line in the primary colour; its neighbours are not struck.
	const struckTitles = withClassPart(page.snapshot, "snapshot-group-title-struck");
	assert.equal(struckTitles.length, 1, "only the one struck step's title carries the struck mark");
	assert.equal(struckTitles[0]?.textContent, "review", "and it is the review step the example marks struck");
	assert.equal(withClassPart(page.snapshot, "snapshot-group-title").filter((each) => each.textContent === "work" && each.className.split(" ").includes("snapshot-group-title-struck")).length, 0, "no other step's title is struck");
	const sheet = await stylesheetOf(hub, "/", (await hub.ask("/")).body);
	assert.match(sheet.body, /\.snapshot-group-detail \{[^}]*color: var\(--muted\)[^}]*flex-shrink: 1000[^}]*text-overflow: ellipsis/, "a detail is drawn in the subtitle's small secondary style, shrinks far sooner than any title beside it, and is cut with an ellipsis only when it is too wide even on a line of its own");
	assert.match(sheet.body, /\.snapshot-group-titles \{[^}]*flex-wrap: wrap/, "the titles line wraps, so a detail that does not fit beside its title drops below the title instead of taking its width");
	assert.match(sheet.body, /\.snapshot-group-title \{[^}]*max-width: 100%/, "a group title takes at most the line's width");
	assert.match(sheet.body, /\.snapshot-group-title-part \{[^}]*white-space: nowrap/, "and each part of a group title, split at its separators, is drawn on one line, so a line breaks only between parts and never inside a Bead id or after its hyphen");
	assert.doesNotMatch(sheet.body, /\.snapshot-group-title \{[^}]*overflow-wrap: anywhere/, "and a group title never breaks inside a word, so a Bead id at a phone width sits whole on one line");
	assert.match(sheet.body, /\.snapshot-group-title-struck \{[^}]*color: var\(--muted\)[^}]*text-decoration-line: line-through[^}]*text-decoration-color: var\(--ink\)/, "a struck title is greyed in the secondary colour with its strikethrough line in the primary colour");
});

void test("a snapshot's relative address is plain text on a bar page, even wearing the server's own link mark", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", JSON.stringify({
		schema: "bar-snapshot/1",
		source: "memory-bar",
		title: "Memory",
		generatedAt: new Date().toISOString(),
		refreshSeconds: 15,
		sections: [
			{
				kind: "groups", id: "working",
				items: [{
					id: "run-1", title: "Run one",
					actions: [
						{ id: "relative", label: "Relative group link", kind: "link", url: "../relative/" },
						{ id: "forged", label: "Forged joined link", kind: "link", url: "../#ask-run-1", serverLink: true },
						{ id: "https", label: "Https group link", kind: "link", url: "https://example.invalid/group" },
					],
				}],
			},
			{
				kind: "links", id: "links",
				items: [
					{ id: "relative-link", title: "Relative links link", url: "/relative/" },
					{ id: "https-link", title: "Https links link", url: "https://example.invalid/links" },
				],
			},
		],
	}));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await memoryPageOver(hub);
	const shown = page.snapshot.textContent;

	for (const label of ["Relative group link", "Forged joined link", "Relative links link"]) {
		assert.ok(shown.includes(label), `the page still shows ${label} as text`);
		assert.equal(walkPage(page.snapshot).some((each) => each.tagName === "a" && each.textContent === label), false, `and ${label} is no link: a relative address opens only where this server itself joined it`);
	}

	assert.equal(anchorWithText(page.snapshot, "Https group link").href, "https://example.invalid/group", "an https group link still opens, as bars' links always have");
	assert.equal(anchorWithText(page.snapshot, "Https links link").href, "https://example.invalid/links", "and so does an https links link");
});

void test("the renderer draws bar-kit's usage-bar example: its meters and figures, with the green and orange colour words", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", barFixture("usage-bar"));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await memoryPageOver(hub);
	const shown = page.snapshot.textContent;

	const expected = [
		"Claude", "Max plan", "5 Hour", "12% used", "Weekly", "40% used", "5 Hour reset",
		"OpenCode Go", "4% used", "18% used", "Unavailable",
		"Codex", "seat@example.com", "62% used", "31% used",
		"OpenRouter", "credits", "$18.00 left of $25.00",
		"OpenAI status", "Anthropic status", "Claude services",
	];

	for (const text of expected) {
		assert.ok(shown.includes(text), `the page shows ${text} from the usage-bar example`);
	}

	assert.ok(withClassPart(page.snapshot, "snapshot-color-green").length > 0, "a meter's green colour word is drawn as a colour");
	assert.ok(withClassPart(page.snapshot, "snapshot-color-orange").length > 0, "and its orange one is");
	assert.ok(shown.includes("resets in"), "a meter's reset instant counts down in the shared wording");
	const fills = withClassPart(page.snapshot, "snapshot-meter-fill");
	assert.equal(fills.length, 7, "every meter with a fraction draws its bar, and the one without draws none");
	assert.ok(fills.some((fill) => fill.attrs["style"]?.includes("width:12%")), "a meter's bar reaches its fraction of the track");
	assert.ok(fills.some((fill) => fill.attrs["style"]?.includes("width:62%")), "and the Codex meter's bar reaches its own");
	assert.equal(anchorWithText(page.snapshot, "OpenAI status").href, "https://status.openai.com/", "a links section draws its address, read back resolved as a browser resolves it");
});

void test("a ticking time counts up and down in bar-kit's wording, case by case", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	const parsed: unknown = JSON.parse(barFixture("ticking-time"));
	assert.ok(isRecord(parsed) && Array.isArray(parsed.cases), "the ticking-time cases are the contract both renderers test against");

	type TickingCase = { direction: string; seconds: number; text: string };

	const cases: Array<TickingCase> = [];

	for (const each of parsed.cases) {
		if (isRecord(each) && isText(each.direction) && isNumber(each.seconds) && isText(each.text)) {
			cases.push({ direction: each.direction, seconds: each.seconds, text: each.text });
		}
	}

	assert.ok(cases.length > 0, "the wording cases were read");
	const now = Date.now();

	const items = cases.map((each) => each.direction === "down"
		? { id: `down-${each.seconds}`, name: `down-${each.seconds}`, value: { text: "unused", until: new Date(now + each.seconds * 1000 + 750).toISOString() } }
		: { id: `up-${each.seconds}`, name: `up-${each.seconds}`, value: { text: "unused", since: new Date(now - each.seconds * 1000).toISOString() } });

	writeSnapshotFile(machine, "memory-bar", JSON.stringify({
		schema: "bar-snapshot/1",
		source: "memory-bar",
		title: "Memory",
		generatedAt: new Date(now).toISOString(),
		refreshSeconds: 60,
		label: { text: "Ticking" },
		sections: [{ kind: "figures", items }],
	}));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await memoryPageOver(hub);
	const shown = page.snapshot.textContent;

	for (const each of cases) {
		const prefix = each.direction === "down" ? `down-${each.seconds}` : `up-${each.seconds}`;
		assert.ok(shown.includes(`${prefix}${each.text}`), `a ${each.direction} time of ${each.seconds} seconds reads ${each.text}`);
	}
});

void test("the Memory page's process list searches on its search column and clears back to every row", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", barFixture("memory-bar"));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await memoryPageOver(hub);
	const search = walkPage(page.snapshot).find((each) => each.tagName === "input");
	assert.ok(search, "a searchable list carries its search box");
	const rows = withClassPart(page.snapshot, "snapshot-row");
	assert.equal(rows.length, 4, "every row the snapshot sent is drawn");
	search.value = "ghost";
	search.oninput?.();
	const visible = rows.filter((row) => !row.hidden);
	assert.equal(visible.length, 1, "only the matching row stays shown");
	assert.ok(visible[0]?.textContent.includes("Ghostty"), "and it is Ghostty's row");
	search.value = "";
	search.oninput?.();
	assert.equal(rows.filter((row) => !row.hidden).length, 4, "clearing the search shows every row again");
});

void test("the server touches memory-bar.wanted while the Memory page is open, and not for the main page", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", barFixture("memory-bar"));
	rmSync(wantedPathOf(machine, "memory-bar"), { force: true });
	const hub = await start();
	t.after(hub.stop);
	const wanted = wantedPathOf(machine, "memory-bar");

	await hub.ask("/data.json");
	assert.equal(existsSync(wanted), false, "the main page's polls do not touch the wanted marker: no Memory page is open");
	await hub.ask("/memory/");
	assert.ok(existsSync(wanted), "opening the Memory page touches it");
	assert.ok(Date.now() - statSync(wanted).mtimeMs < 5000, "and the touch is fresh");
	const longAgo = new Date(Date.now() - 60_000);
	utimesSync(wanted, longAgo, longAgo);
	await hub.ask("/memory/data.json");
	assert.ok(Date.now() - statSync(wanted).mtimeMs < 5000, "each poll while the page is open touches it again");
	// Nothing asks while no page is open, so nothing touches it: age it by hand and
	// watch the same instant stand over a wait longer than a poll.
	utimesSync(wanted, longAgo, longAgo);
	const untouched = statSync(wanted).mtimeMs;
	await new Promise<void>((resolve) => { setTimeout(resolve, 1100); });
	assert.equal(statSync(wanted).mtimeMs, untouched, "with no page open asking, the marker is left alone");
});

void test("the server does not run the snapshot program for a fresh snapshot file", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", barFixture("memory-bar"));
	writeSnapshotProgram(machine, "memory-bar", programLogOf(machine), programSnapshot("fresh from the snapshot program"));
	const hub = await start();
	t.after(hub.stop);

	await hub.ask("/memory/data.json");
	const second = barDataOf((await hub.ask("/memory/data.json")).body);
	assert.equal(JSON.stringify(second.snapshot).includes("fresh from the snapshot program"), false, "a fresh file is read as it stands");
	assert.equal(programRuns(machine), 0, "and no process is started for it");
});

void test("the server runs the snapshot program once for a missing snapshot file", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	rmSync(snapshotPathOf(machine, "memory-bar"), { force: true });
	writeSnapshotProgram(machine, "memory-bar", programLogOf(machine), programSnapshot("fresh from the snapshot program"));
	const hub = await start();
	t.after(hub.stop);

	const first = barDataOf((await hub.ask("/memory/data.json")).body);
	assert.ok(JSON.stringify(first.snapshot).includes("fresh from the snapshot program"), "the fresh snapshot the program printed is the page's");
	assert.equal(programRuns(machine), 1, "the program ran once for the missing file");
	await hub.ask("/memory/data.json");
	assert.equal(programRuns(machine), 1, "the next poll serves that fresh snapshot rather than running the program again");
});

void test("the server runs the snapshot program once for a stale snapshot file", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	// The example snapshot refreshes every 60 seconds, so a file ten refreshes old is stale.
	writeSnapshotFile(machine, "memory-bar", barFixture("memory-bar"), 600);
	writeSnapshotProgram(machine, "memory-bar", programLogOf(machine), programSnapshot("fresh from the snapshot program"));
	const hub = await start();
	t.after(hub.stop);

	const data = barDataOf((await hub.ask("/memory/data.json")).body);
	assert.ok(JSON.stringify(data.snapshot).includes("fresh from the snapshot program"), "the stale file is replaced by the program's fresh snapshot");
	assert.equal(programRuns(machine), 1, "the program ran once for the stale file");
});

void test("with neither a snapshot file nor a program, Memory is left out of the sidebar and its page shows one plain line", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	rmSync(snapshotPathOf(machine, "memory-bar"), { force: true });
	rmSync(programPathOf(machine, "memory-bar"), { force: true });
	const hub = await start();
	t.after(hub.stop);

	const main = hubDataOf((await hub.ask("/data.json")).body);
	assert.deepEqual(main.pages, [{ title: "Main", href: "./", current: true }], "the sidebar lists Main alone");
	const { data, page } = await memoryPageOver(hub);
	assert.equal(data.snapshot, null, "there is no snapshot to draw");
	assert.equal(data.message, "Memory is not available right now.", "and the page carries one plain line instead");
	assert.equal(page.snapshot.textContent.trim(), "Memory is not available right now.", "which is all the page shows");
	assert.doesNotMatch(page.snapshot.textContent, /error|traceback/i, "never an error");
});

void test("a snapshot file that cannot be read shows one plain line, never an error", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", "this is not a snapshot\n");
	rmSync(programPathOf(machine, "memory-bar"), { force: true });
	const hub = await start();
	t.after(hub.stop);

	const main = hubDataOf((await hub.ask("/data.json")).body);
	assert.deepEqual(main.pages?.map((each) => each.title), ["Main", "Memory"], "the file is there, so Memory stays in the sidebar");
	const { data, page } = await memoryPageOver(hub);
	assert.equal(data.snapshot, null, "and there is no snapshot to draw from it");
	assert.equal(page.snapshot.textContent.trim(), "Memory is not available right now.", "the page shows one plain line for it");
	assert.doesNotMatch(page.snapshot.textContent, /error|traceback/i, "never an error");
});

void test("a snapshot file holding bytes that are not text shows one plain line, never an error", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	mkdirSync(barsFolderOf(machine), { recursive: true });
	writeFileSync(snapshotPathOf(machine, "memory-bar"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("not text\n")]));
	rmSync(programPathOf(machine, "memory-bar"), { force: true });
	const hub = await start();
	t.after(hub.stop);

	const { data, page } = await memoryPageOver(hub);
	assert.equal(data.snapshot, null, "and there is no snapshot to draw from it");
	assert.equal(data.message, "Memory is not available right now.", "and the page carries one plain line instead");
	assert.equal(page.snapshot.textContent.trim(), "Memory is not available right now.", "the page shows one plain line for it");
	assert.doesNotMatch(page.snapshot.textContent, /error|traceback/i, "never an error");
});

void test("a snapshot program that prints nothing shows one plain line, never an error", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	rmSync(snapshotPathOf(machine, "memory-bar"), { force: true });
	writeSnapshotProgram(machine, "memory-bar", programLogOf(machine), "");
	const hub = await start();
	t.after(hub.stop);

	const { data, page } = await memoryPageOver(hub);
	assert.equal(programRuns(machine), 1, "the program ran once for the missing file");
	assert.equal(data.snapshot, null, "and it printed no snapshot");
	assert.equal(page.snapshot.textContent.trim(), "Memory is not available right now.", "the page shows one plain line for it");
	assert.doesNotMatch(page.snapshot.textContent, /error|traceback/i, "never an error");
	await hub.ask("/memory/data.json");
	assert.equal(programRuns(machine), 1, "the next poll does not run the empty program again at once");
});

void test("a snapshot program printing bytes that are not text shows one plain line, never an error", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	rmSync(snapshotPathOf(machine, "memory-bar"), { force: true });
	const program = programPathOf(machine, "memory-bar");
	mkdirSync(join(machine.home, ".local", "bin"), { recursive: true });
	writeFileSync(program, `#!/bin/sh\nprintf 'ran\\n' >> '${programLogOf(machine)}'\nprintf '\\377\\376not text\\n'\n`, { mode: 0o755 });
	const hub = await start();
	t.after(hub.stop);

	const { data, page } = await memoryPageOver(hub);
	assert.equal(programRuns(machine), 1, "the program ran once for the missing file");
	assert.equal(data.snapshot, null, "and it printed no snapshot");
	assert.equal(page.snapshot.textContent.trim(), "Memory is not available right now.", "the page shows one plain line for it");
	assert.doesNotMatch(page.snapshot.textContent, /error|traceback/i, "never an error");
	await hub.ask("/memory/data.json");
	assert.equal(programRuns(machine), 1, "the next poll does not run the program again at once");
});

void test("when a bar page's data carries no line, or its fetch fails, the page shows one plain line naming the page itself", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	rmSync(snapshotPathOf(machine, "memory-bar"), { force: true });
	rmSync(programPathOf(machine, "memory-bar"), { force: true });
	const hub = await start();
	t.after(hub.stop);

	const data = barDataOf((await hub.ask("/memory/data.json")).body);
	const shell = await hub.ask("/memory/");
	const noLine = await runBarPage(shell.body, () => ({ ...data, message: null }));
	assert.equal(noLine.snapshot.textContent.trim(), "Memory is not available right now.", "a data answer carrying no line still shows the page's own plain line");
	const failed = await runBarPage(shell.body, () => { throw new Error("the fetch failed"); });
	assert.equal(failed.snapshot.textContent.trim(), "Memory is not available right now.", "and a fetch that fails shows the same plain line, naming this page itself");
	assert.doesNotMatch(failed.snapshot.textContent, /error|traceback/i, "never an error");
});

void test("the sidebar is always shown on a wide screen and sits behind the menu button on a narrow one", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	for (const path of ["/", "/memory/"]) {
		const answer = await hub.ask(path);
		assert.equal(answer.status, 200, `${path} answers`);
		const sheet = (await stylesheetOf(hub, path, answer.body)).body;
		assert.match(sheet, /@media \(min-width:\s*721px\)[\s\S]*?#sidebar\s*\{[^}]*display:\s*block/, "on a wide screen the sidebar is shown");
		assert.match(sheet, /@media \(max-width:\s*720px\)[\s\S]*?#sidebar\s*\{[^}]*display:\s*none/, "on a narrow screen it is hidden until called for");
		assert.match(sheet, /#sidebar\.open\s*\{[^}]*display:\s*block/, "and the menu button's open sidebar is shown");
		assert.match(answer.body, /id="menu-button"/, "and the menu button stands at the top");
		assert.match(answer.body, /id="sidebar"/, "beside the sidebar it opens");
	}
});

void test("the menu button opens the sidebar on a narrow screen and closes it again", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", barFixture("memory-bar"));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await memoryPageOver(hub);
	const menu = page.byId("menu-button");
	const sidebar = page.byId("sidebar");
	assert.equal(sidebar.className.includes("open"), false, "the sidebar starts closed behind the button");
	assert.ok(menu.onclick, "the menu button carries its tap");
	await menu.onclick?.();
	assert.ok(sidebar.className.split(" ").includes("open"), "one tap opens it");
	await menu.onclick?.();
	assert.equal(sidebar.className.split(" ").includes("open"), false, "and the next tap closes it");
});

void test("the main page's sidebar lists Main and Memory, each address resolved against the page itself", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/");

	const data: HubData = {
		...dataOf(0),
		pages: [
			{ title: "Main", href: "./", current: true },
			{ title: "Memory", href: "memory/", current: false },
		],
	};

	const page = await runPage(answer.body, () => data);
	const sidebar = page.byId("sidebar");
	assert.equal(anchorWithText(sidebar, "Main").href, "http://hub.test/", "Main is the page itself");
	assert.equal(anchorWithText(sidebar, "Memory").href, "http://hub.test/memory/", "and Memory sits under it");
});

void test("every page path works under the Tailscale /hub/ mount", async (t) => {
	const machine = await macReady();
	const saved = barsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "memory-bar", barFixture("memory-bar"));
	const hub = await start();
	t.after(hub.stop);
	const mount = await startTailscaleStandin(hub.port);
	t.after(mount.stop);

	const bare = await hub.ask("/memory");
	assert.equal(bare.status, 301, "the Memory page without its trailing slash is answered with a redirect, not the page itself");
	assert.equal(bare.headers.location, "memory/", "and the redirect names the relative memory/, so it stays inside whatever mount the page was reached through");
	const bareThrough = await getThrough(new URL(`http://127.0.0.1:${mount.port}/hub/memory`));
	assert.equal(bareThrough.reply.status, 200, "following the redirect through /hub/ answers the Memory page");
	assert.equal(bareThrough.url.pathname, "/hub/memory/", "and the page the browser lands on stands under /hub/, trailing slash and all");
	assert.match(bareThrough.reply.body, /id="snapshot"/, "carrying the Memory page itself");
	const memory = await getThrough(new URL(`http://127.0.0.1:${mount.port}/hub/memory/`));
	assert.equal(memory.reply.status, 200, "the Memory page answers through /hub/");
	const snapshot = await getThrough(new URL(`http://127.0.0.1:${mount.port}/hub/memory/data.json`));
	assert.equal(snapshot.reply.status, 200, "and its data answers through /hub/ too");
	assert.ok(barDataOf(snapshot.reply.body).snapshot !== null, "carrying the snapshot");
	assert.equal(new URL("memory/", "http://hub.test/hub/").pathname, "/hub/memory/", "from Main, Memory's relative address stays under /hub/");
	assert.equal(new URL("../memory/", "http://hub.test/hub/memory/").pathname, "/hub/memory/", "from Memory, its own relative address stays under /hub/");
	assert.equal(new URL("../", "http://hub.test/hub/memory/").pathname, "/hub/", "and Main's does");
});

void test("the Usage page shows a fixed usage-bar snapshot: each account's windows, percents and reset times", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "usage-bar", usageSnapshotText());
	const hub = await start();
	t.after(hub.stop);

	const { shell, page } = await usagePageOver(hub);
	assert.equal(shell.status, 200, "the Usage page answers");
	assert.deepEqual(page.asked, ["/usage/data.json"], "the page asks its server for the usage-bar snapshot by a name relative to its own address");
	const shown = page.snapshot.textContent;

	const expected = [
		"11% \u00b7 93%", "Claude", "Max plan", "5 Hour", "11% used", "resets in 3h12m", "Weekly", "93% used", "resets in 6d3h",
		"OpenCode Go", "4% used", "resets in 1h30m", "Codex", "seat@example.com", "62% used", "resets in 2h0m",
		"OpenRouter", "credits", "$16.21 left of $20.00", "OpenAI status",
	];

	for (const text of expected) {
		assert.ok(shown.includes(text), `the Usage page shows ${text}`);
	}

	assert.ok(shown.indexOf("Claude") < shown.indexOf("OpenCode Go"), "Claude's windows stand before OpenCode Go's, in the snapshot's order");
	assert.ok(shown.indexOf("OpenCode Go") < shown.indexOf("Codex"), "OpenCode Go's stand before Codex's");
	assert.ok(shown.indexOf("Codex") < shown.indexOf("OpenRouter"), "and Codex's before OpenRouter's balance");
	assert.ok(withClassPart(page.snapshot, "snapshot-color-green").length > 0, "a meter's green colour word is drawn as a colour");
	assert.ok(withClassPart(page.snapshot, "snapshot-color-orange").length > 0, "and its orange one is");
	assert.ok(withClassPart(page.snapshot, "snapshot-color-red").length > 0, "and its red one is");
	const data = barDataOf((await hub.ask("/usage/data.json")).body);
	assert.equal(data.title, "Usage", "the Usage page's data names the page");
	assert.deepEqual(data.pages, [
		{ title: "Main", href: "../", current: false },
		{ title: "Usage", href: "../usage/", current: true },
	], "the sidebar's Usage entry sits under the page's own path, as data.json does");
	const sidebar = page.byId("sidebar");
	assert.equal(anchorWithText(sidebar, "Main").href, "http://hub.test/", "Main resolves one step up from the Usage page");
	assert.equal(anchorWithText(sidebar, "Usage").href, "http://hub.test/usage/", "and Usage resolves to the Usage page itself");
	const wanted = wantedPathOf(machine, "usage-bar");
	assert.ok(existsSync(wanted), "opening the Usage page touches usage-bar.wanted, so the bar refreshes while someone looks");
	assert.ok(Date.now() - statSync(wanted).mtimeMs < 5000, "and the touch is fresh");
});

void test("the main page shows a Manager's percent left, never the Usage page's percents used or balances", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	t.after(() => removeActivityRecord(machine));
	removeActivityRecord(machine);
	writeManagerTurn(machine, "2026-12-17T12:00:00.000Z", "pm-alpha", "claude-bridge/claude-opus-5-5");
	writeSnapshotFile(machine, "usage-bar", usageSnapshotText());
	const hub = await start();
	t.after(hub.stop);

	const data = hubDataOf((await hub.ask("/data.json")).body);
	const shell = await hub.ask("/");
	const page = await runPage(shell.body, () => data);
	const shown = [page.counts, page.globalSection, page.projects, page.byId("sidebar")].map((each) => each.textContent).join("\n");

	// Alpha's Project Manager answered on Claude, so its section spreads its Claude account's left percents (100 minus the snapshot's 11% and 93% used); no other account's windows, no used percent and no balance rides along on the main page.
	assert.ok(shown.includes("89% left"), "alpha's section shows its Claude five-hour percent left");
	assert.ok(shown.includes("7% left"), "and its Claude weekly percent left");

	for (const text of ["11% used", "93% used", "4% used", "62% used", "$16.21 left of $20.00"]) {
		assert.equal(shown.includes(text), false, `the main page shows no Usage-page wording: not ${text}`);
	}
});

void test("each Manager section on the main page shows its latest model, its last turn's time, and its account's five-hour and weekly percent left with reset times", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	t.after(() => removeActivityRecord(machine));
	removeActivityRecord(machine);
	// Alpha's Project Manager answered last on Claude through the bridge, after an earlier OpenCode Go turn the record must not show; its Epic Manager answered last on OpenCode Go, after an earlier Claude turn.
	const pmAt = "2026-12-17T10:15:00.000Z";
	const emAt = "2026-12-17T11:45:00.000Z";

	writeManagerTurn(machine, "2026-12-17T09:00:00.000Z", "pm-alpha", "opencode-go/old-model");
	writeManagerTurn(machine, pmAt, "pm-alpha", "claude-bridge/claude-opus-5-5");
	writeManagerTurn(machine, "2026-12-17T10:00:00.000Z", "em-alpha-fac-99", "claude-bridge/claude-haiku-5-5");
	writeManagerTurn(machine, emAt, "em-alpha-fac-99", "opencode-go/muse-ember-1.1");
	const snapshot = managerUsageSnapshot();

	writeSnapshotFile(machine, "usage-bar", snapshot.text);
	const hub = await start();
	t.after(hub.stop);
	const data = hubDataOf((await hub.ask("/data.json")).body);
	const alpha = data.projects.find((each) => each.project === "alpha");

	assert.ok(alpha, "alpha has a section");
	assert.deepEqual(
		alpha.manager,
		{
			pane: "pm-alpha",
			model: "claude-bridge/claude-opus-5-5",
			at: pmAt,
			usage: {
				five_hour: { left: 89, resets_at: snapshot.claudeFiveReset },
				weekly: { left: 7, resets_at: snapshot.claudeWeeklyReset },
			},
		},
		"alpha's Project Manager section carries its latest turn's model and time, and its Claude account's percent left in each window with its reset time: 100 minus the 11% and 93% used the Usage page shows from the same snapshot",
	);
	const em = alpha.epic_managers[0];

	assert.ok(em, "alpha's Epic Manager has a section");
	assert.deepEqual(
		em.manager,
		{
			pane: "em-alpha-fac-99",
			model: "opencode-go/muse-ember-1.1",
			at: emAt,
			usage: {
				five_hour: { left: 96, resets_at: snapshot.goFiveReset },
				weekly: { left: 82, resets_at: snapshot.goWeeklyReset },
			},
		},
		"the Epic Manager section carries its latest turn's model and time, and its OpenCode Go account's percent left: 100 minus the 4% and 18% used",
	);
	const shell = await hub.ask("/");
	const page = await runPage(shell.body, () => data);
	const alphaSection = page.sectionUnder(page.projects, "alpha \u00b7");
	const pmShown = alphaSection.textContent;

	for (const text of [
		"claude-opus-5-5",
		managerAnsweredText(pmAt),
		"5h",
		"89% left",
		"resets in 3h12m",
		"week",
		"7% left",
		"resets in 6d3h",
	]) {
		assert.ok(pmShown.includes(text), `alpha's section shows ${text}`);
	}

	assert.equal(pmShown.includes("claude-bridge/"), false, "alpha's row shows the model without its provider prefix, an internal word");
	const pmRow = withClassPart(alphaSection, "manager-facts")[0];
	assert.ok(pmRow, "alpha's Project Manager section carries a Manager row");
	const pmAnswered = withClassPart(pmRow, "manager-answered")[0];
	assert.ok(pmAnswered, "and its answered item");
	assert.equal(pmAnswered.attrs["title"], new Date(pmAt).toLocaleString(), "the full turn time rides on the answered item, for hover");

	const emSection = page.sectionUnder(alphaSection, "Alpha Epic Title \u00b7");
	const emShown = emSection.textContent;

	for (const text of [
		"muse-ember-1.1",
		managerAnsweredText(emAt),
		"5h",
		"96% left",
		"resets in 1h30m",
		"week",
		"82% left",
		"resets in 1d2h",
	]) {
		assert.ok(emShown.includes(text), `the Epic Manager section shows ${text}`);
	}

	assert.equal(emShown.includes("opencode-go/"), false, "the Epic Manager row shows the model without its provider prefix, an internal word");

	const { page: usagePage } = await usagePageOver(hub);

	for (const text of ["11% used", "93% used", "4% used", "18% used"]) {
		assert.ok(usagePage.snapshot.textContent.includes(text), `the Usage page shows ${text} from the same snapshot the manager sections' left percents came from`);
	}
});

void test("a Manager whose model's account usage-bar does not read shows its model and time with no usage", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	t.after(() => removeActivityRecord(machine));
	removeActivityRecord(machine);
	const at = "2026-12-17T12:00:00.000Z";

	writeManagerTurn(machine, at, "pm-beta", "someone-else/some-model-1");
	writeSnapshotFile(machine, "usage-bar", managerUsageSnapshot().text);
	const hub = await start();
	t.after(hub.stop);
	const data = hubDataOf((await hub.ask("/data.json")).body);
	const beta = data.projects.find((each) => each.project === "beta");

	assert.ok(beta, "beta has a section");
	assert.deepEqual(beta.manager, { pane: "pm-beta", model: "someone-else/some-model-1", at }, "beta's Project Manager section carries its latest turn and no usage, its model's account being one usage-bar does not read");
	const shell = await hub.ask("/");
	const page = await runPage(shell.body, () => data);
	const shown = page.sectionUnder(page.projects, "beta \u00b7").textContent;

	assert.ok(shown.includes("some-model-1"), "beta's section shows its latest model");
	assert.equal(shown.includes("someone-else/"), false, "without its provider prefix, an internal word");
	assert.ok(shown.includes(managerAnsweredText(at)), "and when it answered");
	assert.equal(shown.includes("% left"), false, "and no percent left, there being no account usage to take it from");
});

void test("a missing usage-bar snapshot drops only the usage from a Manager section, keeping its model and time", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	t.after(() => removeActivityRecord(machine));
	removeActivityRecord(machine);
	const at = "2026-12-17T12:30:00.000Z";

	writeManagerTurn(machine, at, "pm-alpha", "claude-bridge/claude-opus-5-5");
	// No usage-bar snapshot file and no snapshot program: this Mac has no usage-bar to read.
	rmSync(snapshotPathOf(machine, "usage-bar"), { force: true });
	rmSync(programPathOf(machine, "usage-bar"), { force: true });
	const hub = await start();
	t.after(hub.stop);
	const data = hubDataOf((await hub.ask("/data.json")).body);
	const alpha = data.projects.find((each) => each.project === "alpha");

	assert.ok(alpha, "alpha has a section");
	assert.deepEqual(alpha.manager, { pane: "pm-alpha", model: "claude-bridge/claude-opus-5-5", at }, "alpha's Project Manager section carries its latest turn and no usage, there being no snapshot to take usage from");
	const shell = await hub.ask("/");
	const page = await runPage(shell.body, () => data);
	const shown = page.sectionUnder(page.projects, "alpha \u00b7").textContent;

	assert.ok(shown.includes("claude-opus-5-5"), "alpha's section still shows its latest model");
	assert.ok(shown.includes(managerAnsweredText(at)), "and when it answered");
	assert.equal(shown.includes("% left"), false, "and no percent left, only the usage dropped");
});

void test("each Manager row on the main page carries its model, answered time and window bar classes, each bar coloured by how much is left", async (t) => {
	const hub = await start();
	t.after(hub.stop);
	const answeredAt = new Date().toISOString();

	const data: HubData = {
		counts: { projects: 1, ems: 1, runs: 0 },
		projects: [{
			project: "alpha",
			priority: 2,
			em_count: 1,
			run_count: 0,
			asks: [],
			manager: {
				pane: "pm-alpha",
				model: "claude-bridge/claude-opus-5-5",
				at: answeredAt,
				usage: {
					five_hour: { left: 89, resets_at: managerResetIn(3 * 3_600_000 + 12 * 60_000) },
					weekly: { left: 35, resets_at: managerResetIn(26 * 3_600_000) },
				},
			},
			epic_managers: [{
				epic: "fac-99",
				epic_title: "Alpha Epic Title",
				label: "em-alpha-fac-99",
				run_count: 0,
				asks: [],
				manager: {
					pane: "em-alpha-fac-99",
					model: "opencode-go/muse-ember-1.1",
					at: answeredAt,
					usage: {
						five_hour: { left: 7, resets_at: managerResetIn(90 * 60_000) },
						weekly: { left: 35, resets_at: managerResetIn(6 * 86_400_000 + 3 * 3_600_000) },
					},
				},
			}],
		}],
	};

	const answer = await hub.ask("/");
	const page = await runPage(answer.body, () => data);
	const alphaSection = page.sectionUnder(page.projects, "alpha \u00b7");
	const rows = withClassPart(alphaSection, "manager-facts");
	assert.equal(rows.length, 2, "the Project Manager and the Epic Manager each carry one Manager row under their heading");

	const [pmRow, emRow] = rows;
	assert.ok(pmRow && emRow, "both Manager rows stand");
	const pmModel = withClassPart(pmRow, "manager-model")[0];
	assert.ok(pmModel, "the Project Manager row carries its model item");
	assert.equal(pmModel.textContent, "claude-opus-5-5", "the model item shows the model without its provider prefix");
	const pmAnswered = withClassPart(pmRow, "manager-answered")[0];
	assert.ok(pmAnswered, "and its answered item");
	assert.equal(pmAnswered.textContent, managerAnsweredText(answeredAt), "a turn answered today shows the time of day alone, its date left out");
	assert.equal(pmAnswered.attrs["title"], new Date(answeredAt).toLocaleString(), "and the full time rides on it, for hover");
	const emModel = withClassPart(emRow, "manager-model")[0];
	assert.ok(emModel, "the Epic Manager row carries its model item");
	assert.equal(emModel.textContent, "muse-ember-1.1", "the Epic Manager model item likewise drops the provider prefix");

	for (const expected of [
		{ row: pmRow, label: "5h", left: 89, color: "green", reset: "resets in 3h12m" },
		{ row: pmRow, label: "week", left: 35, color: "orange", reset: "resets in 1d2h" },
		{ row: emRow, label: "5h", left: 7, color: "red", reset: "resets in 1h30m" },
		{ row: emRow, label: "week", left: 35, color: "orange", reset: "resets in 6d3h" },
	]) {
		const windows = withClassPart(expected.row, "manager-window");
		const windowItem = windows.find((each) => withClassPart(each, "manager-window-label")[0]?.textContent === expected.label);
		assert.ok(windowItem, `the row carries its ${expected.label} window item`);
		assert.equal(withClassPart(windowItem, "manager-window-track").length, 1, `the ${expected.label} item carries its bar track`);
		const fill = withClassPart(windowItem, "manager-window-fill")[0];
		assert.ok(fill, `the ${expected.label} item carries its bar fill`);
		assert.equal(fill.className, `manager-window-fill snapshot-color-${expected.color}`, `the ${expected.label} bar's fill carries the ${expected.color} colour its ${expected.left}% left calls for`);
		assert.equal(fill.attrs["style"], `width:${expected.left}%`, `and the fill reaches ${expected.left}% of its track, the percent left`);
		assert.equal(withClassPart(windowItem, "manager-window-left")[0]?.textContent, `${expected.left}% left`, `the ${expected.label} item shows its percent left beside the bar`);
		assert.equal(withClassPart(windowItem, "manager-window-reset")[0]?.textContent, expected.reset, `and its reset in muted smaller words after the number`);
	}
});

void test("the Usage page carries no settings icon when this Mac has no usage-bar settings program", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "usage-bar", usageSnapshotText());
	rmSync(configProgramPathOf(machine, "usage-bar"), { force: true });
	const hub = await start();
	t.after(hub.stop);

	const shell = await hub.ask("/usage/");
	assert.equal(shell.status, 200, "the Usage page answers");
	assert.doesNotMatch(shell.body, /id="settings-button"/, "and no settings icon stands on it, there being no settings program to hand changes to");
});

void test("the Usage page's settings window shows each setting with its allowed choices", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "usage-bar", barFixture("usage-bar"));
	writeConfigProgram(machine, "usage-bar", barFixture("usage-bar-settings"), configSetLogOf(machine, "usage-bar"));
	const hub = await start();
	t.after(hub.stop);

	const { shell, page } = await usagePageOver(hub);
	assert.match(shell.body, /id="settings-button"/, "the Usage page carries its settings icon where this Mac has a settings program");
	const settingsButton = page.byId("settings-button");
	assert.ok(settingsButton.onclick, "the settings icon opens the settings window");
	const settingsWindow = page.byId("settings-window");
	assert.equal(settingsWindow.hidden, true, "the settings window starts closed");
	await settingsButton.onclick();
	await tick();
	assert.equal(settingsWindow.hidden, false, "tapping the icon opens the settings window");
	assert.ok(page.asked.includes("/usage/settings.json"), "and the window asks the server for usage-bar's settings by a name relative to the page's own address");
	const shown = settingsWindow.textContent;

	const expected = [
		"Usage Bar Settings", "Providers", "Providers shown", "The providers whose cards the Popup shows, in order.",
		"Provider in the Label", "Show unavailable providers", "Usage", "Refresh every", "seconds", "Link cards",
		"Home page", "Chains", "Chain", "Claude Work move threshold", "Codex A move threshold",
	];

	for (const text of expected) {
		assert.ok(shown.includes(text), `the settings window shows ${text}`);
	}

	const providers = elementWithAttribute(settingsWindow, "data-field", "providers");
	const providerRows = walkPage(providers).filter((each) => each.attrs["data-choice"] !== undefined);
	assert.deepEqual(providerRows.map((each) => each.attrs["data-choice"]), ["claude", "opencode-go", "codex", "openrouter"], "Providers shown offers each provider the settings program allows, in the order they stand");
	assert.equal(walkPage(providers).filter((each) => each.tagName === "input" && each.checked).length, 4, "and each of those providers stands ticked, as the settings say");
	const labelProvider = elementWithAttribute(settingsWindow, "data-field", "labelProvider");
	const labelSelect = walkPage(labelProvider).find((each) => each.tagName === "select");
	assert.ok(labelSelect, "Provider in the Label is a choice the person picks");
	assert.deepEqual(Array.from(labelSelect.children).map((each) => each.textContent), ["Claude", "OpenCode Go", "Codex", "OpenRouter"], "and its allowed choices are the providers");
	assert.equal(labelSelect.value, "claude", "with the settings' own provider standing chosen");
	const toggle = elementWithAttribute(settingsWindow, "data-field", "showUnavailable");
	const toggleInput = walkPage(toggle).find((each) => each.tagName === "input");
	assert.ok(toggleInput, "Show unavailable providers is a toggle");
	assert.equal(toggleInput.checked, false, "standing as the settings say, unticked");
	const refresh = elementWithAttribute(settingsWindow, "data-field", "refreshSeconds");
	const refreshInput = walkPage(refresh).find((each) => each.tagName === "input");
	assert.ok(refreshInput, "Refresh every is a number the person types");
	assert.equal(refreshInput.attrs.min, "60", "between the settings' own minimum");
	assert.equal(refreshInput.attrs.max, "3600", "and its maximum");
	assert.equal(refreshInput.attrs.step, "60", "in its own steps");
	assert.equal(refreshInput.value, "300", "standing at the settings' own interval");
	const homepage = elementWithAttribute(settingsWindow, "data-field", "homepage");
	const homepageInput = walkPage(homepage).find((each) => each.tagName === "input");
	assert.ok(homepageInput, "Home page is a text the person types");
	assert.equal(homepageInput.value, "https://example.com", "standing at the settings' own address");
	const links = elementWithAttribute(settingsWindow, "data-field", "links");
	assert.deepEqual(
		walkPage(links).filter((each) => each.tagName === "input").map((each) => each.value),
		["OpenRouter", "https://openrouter.ai/activity", "Claude", "https://claude.ai"],
		"each link card stands with its title and address, as the settings say",
	);
	const chain = elementWithAttribute(settingsWindow, "data-field", "chain");
	const chainSelects = walkPage(chain).filter((each) => each.tagName === "select");
	assert.ok(chainSelects.length > 0, "a Chains-like entry offers its choices too");
	assert.deepEqual(Array.from(chainSelects[0]?.children ?? []).map((each) => each.textContent), ["Claude Opus 5.5", "GPT 6.1 Sol"], "its Model choices are the settings' own");
});

void test("the Usage page's settings window saves a change through the settings program, carrying the page's key", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "usage-bar", barFixture("usage-bar"));
	writeConfigProgram(machine, "usage-bar", barFixture("usage-bar-settings"), configSetLogOf(machine, "usage-bar"));
	const hub = await start();
	t.after(hub.stop);

	const { shell, page } = await usagePageOver(hub);
	const settingsWindow = page.byId("settings-window");
	await page.byId("settings-button").onclick?.();
	await tick();
	const providers = elementWithAttribute(settingsWindow, "data-field", "providers");
	// The one change: Claude stands second among the providers shown.
	const claudeRow = elementWithAttribute(providers, "data-choice", "claude");
	await buttonWithText(claudeRow, "Move down").onclick?.();
	await buttonWithText(settingsWindow, "Save settings").onclick?.();
	await tick();
	assert.ok(settingsWindow.textContent.includes("Settings saved."), "the window says the settings program saved the change");
	const savedSettings = savedSettingsOf(machine, "usage-bar");
	assert.equal(savedSettings.schema, "bar-config/1", "the settings program was handed a bar-config/1 document");
	assert.deepEqual(savedSettings.values.providers, ["opencode-go", "claude", "codex", "openrouter"], "called with the providers in their new order");
	assert.equal(savedSettings.values.labelProvider, "claude", "and the Label provider it read");
	assert.equal(savedSettings.values.showUnavailable, false, "and the toggle it read");
	assert.equal(savedSettings.values.refreshSeconds, 300, "and the refresh interval as a number");
	assert.deepEqual(savedSettings.values.links, [
		{ title: "OpenRouter", url: "https://openrouter.ai/activity" },
		{ title: "Claude", url: "https://claude.ai" },
	], "and the link cards it read");
	assert.equal(savedSettings.values.homepage, "https://example.com", "and the text it read");
	assert.deepEqual(savedSettings.values.chain, [
		{ model: "claude-bridge/claude-opus-5-5", thinking: "high", seats: ["codex-a", "codex-b"], fast: true, percent: 80 },
		{ model: "gpt-6.1-sol", thinking: "medium", seats: ["codex-a"], fast: false, percent: 20 },
	], "and the Chains-like entries it read, each field under its own kind");
	assert.equal(savedSettings.values["moveThreshold.claudeWork"], 95, "and a grouped number field under its dotted id");
	const post = page.sent.find((each) => each.method === "POST");
	assert.ok(post, "the save was sent to the server");
	assert.equal(post.path, "/usage/settings", "at the settings address under the page's own path");
	assert.equal(post.headers["X-Hub-Key"], pageKey(shell.body), "carrying the key the page was served with, exactly as answering an Ask does");
});

void test("a settings save without the person's key or identity changes nothing", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "usage-bar", usageSnapshotText());
	writeConfigProgram(machine, "usage-bar", barFixture("usage-bar-settings"), configSetLogOf(machine, "usage-bar"));
	rmSync(configSetLogOf(machine, "usage-bar"), { force: true });
	const hub = await start();
	t.after(hub.stop);

	const payload = JSON.stringify({ values: { labelProvider: "codex" } });
	const noKey = await hub.ask("/usage/settings", "POST", payload, { "Content-Type": "application/json" });
	assert.equal(noKey.status, 403, "without the person's key the save is refused");
	assert.match(noKey.body, /only the person can change settings/, "and the refusal says only the person can change settings from this page");
	assert.equal(existsSync(configSetLogOf(machine, "usage-bar")), false, "and the settings program was never called, so nothing changed");

	const shell = await hub.ask("/usage/");

	const forwarded = await hub.ask("/usage/settings", "POST", payload, {
		"Content-Type": "application/json",
		"X-Hub-Key": pageKey(shell.body),
		"X-Forwarded-For": "203.0.113.1",
	});

	assert.equal(forwarded.status, 403, "with the key but arriving forwarded with no identity stamped on it, the save is refused");
	assert.equal(existsSync(configSetLogOf(machine, "usage-bar")), false, "and still the settings program was never called, so nothing changed");
});

void test("the settings window shows the settings program's refusal, in its own sentence, and stays open", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "usage-bar", barFixture("usage-bar"));
	const refusal = "The setting \"refreshSeconds\" must step by 60 seconds from 60.";
	writeConfigProgram(machine, "usage-bar", barFixture("usage-bar-settings"), configSetLogOf(machine, "usage-bar"), refusal);
	const hub = await start();
	t.after(hub.stop);

	const { page } = await usagePageOver(hub);
	const settingsWindow = page.byId("settings-window");
	await page.byId("settings-button").onclick?.();
	await tick();
	const refresh = elementWithAttribute(settingsWindow, "data-field", "refreshSeconds");
	const refreshInput = walkPage(refresh).find((each) => each.tagName === "input");
	assert.ok(refreshInput, "Refresh every is a number the person types");
	refreshInput.value = "90";
	await buttonWithText(settingsWindow, "Save settings").onclick?.();
	await tick();
	assert.equal(settingsWindow.hidden, false, "the settings window stays open after a refused save");
	assert.ok(settingsWindow.textContent.includes(refusal), "and it shows the settings program's refusal sentence where the person is looking");
});

void test("a settings program that prints no settings shows one plain line in the window, never an error", async (t) => {
	const machine = await macReady();
	const saved = usageBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "usage-bar", barFixture("usage-bar"));
	writeConfigProgram(machine, "usage-bar", "", configSetLogOf(machine, "usage-bar"));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await usagePageOver(hub);
	const settingsWindow = page.byId("settings-window");
	await page.byId("settings-button").onclick?.();
	await tick();
	assert.equal(settingsWindow.textContent.trim(), "Usage settings are not available right now.", "the window shows one plain line naming this page's settings");
	assert.doesNotMatch(settingsWindow.textContent, /error|traceback/i, "never an error");
});

/** The archon-bar paths a Runs test touches, backed up as one restore. */
const archonBarsBackupOf = (machine: Mac): Array<SavedFile> =>
	backupFiles([
		snapshotPathOf(machine, "archon-bar"),
		wantedPathOf(machine, "archon-bar"),
		programPathOf(machine, "archon-bar"),
		configProgramPathOf(machine, "archon-bar"),
		join(barsFolderOf(machine), "archon-bar-program.log"),
	]);

/** Writes a fixed archon-bar snapshot under the scratch Mac for one test, the Runs the main page and the Runs page both read, and puts every archon-bar file back as it stood when the test ends. */
const withRunsSnapshot = (t: TestContext, machine: Mac, text: string = runsSnapshotText()): void => {
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", text);
};

/**
 * A fixed archon-bar snapshot for the Runs page (fac-as77.24.5): a working section written before the waiting one, and every Run's title saying something the tags do not, so a page reading a title instead of the tags cannot pass. Five Runs across three projects and four Manager panes: alpha under its Epic Manager (one waiting, one working) and its Project Manager, beta with no bead or model tag, and gamma's waiting Run \u2014 by default the scratch Mac's first gated Run, or the waiting Run and question a caller names so its own fresh Ask joins to it.
 */
const runsSnapshotText = (waitingRun = "run-gate-1", waitingQuestion = gateQuestion1): string =>
	JSON.stringify({
		schema: "bar-snapshot/1",
		source: "archon-bar",
		title: "Archon",
		generatedAt: new Date().toISOString(),
		refreshSeconds: 15,
		label: { text: "5" },
		sections: [
			{
				kind: "groups", id: "working",
				items: [
					{
						id: "run-alpha-working", title: "WRONG TITLE alpha working", value: { text: "4m" },
						tags: { project: "alpha", pane: "em-alpha-fac-99", bead: "fac-alpha-2", epic: "Alpha epic", workflow: "factory-build", node: "work", model: "Muse Spark \u00b7 max" },
						actions: [{ id: "open-run", label: "Open this Run", kind: "link", url: "https://example.invalid/runs/run-alpha-working" }],
						children: [{ id: "work", title: "work", detail: "Muse Spark \u00b7 max", value: { text: "4m" } }],
					},
					{
						id: "run-alpha-pm", title: "WRONG TITLE alpha pm", value: { text: "7m" },
						tags: { project: "alpha", pane: "pm-alpha", bead: "fac-alpha-1", workflow: "factory-build", node: "checks", model: "DeepSeek V4.1 Flash \u00b7 high" },
					},
					{
						id: "run-beta-working", title: "WRONG TITLE beta working", value: { text: "2m" },
						tags: { project: "beta", pane: "pm-beta", workflow: "factory-build", node: "checks" },
					},
				],
			},
			{
				kind: "groups", id: "waiting", title: "Waiting on you",
				items: [
					{
						id: "run-alpha-waiting", title: "WRONG TITLE alpha waiting", subtitle: "Should the alpha Epic land?", value: { text: "9m" }, waiting: { text: "2m" },
						tags: { project: "alpha", pane: "em-alpha-fac-99", bead: "fac-alpha-9", epic: "Alpha epic", workflow: "factory-build-gated", node: "ask-human", model: "Claude Opus 5.5 \u00b7 high" },
						children: [{ id: "work", title: "work", value: { text: "8m" } }],
					},
					{
						id: waitingRun, title: "WRONG TITLE gamma waiting", subtitle: waitingQuestion, value: { text: "12m" }, waiting: { text: "3m" },
						tags: { project: "gamma", pane: "pm-gamma", bead: "fac-gamma-1", epic: "Status pages", workflow: "factory-build-gated", node: "ask-human", model: "Claude Opus 5.5 \u00b7 high" },
						children: [{ id: "work", title: "work", value: { text: "11m" } }],
					},
				],
			},
			{ kind: "notice", text: "Could not read one Run's nodes.", color: "red" },
		],
	});

/** The Runs page's shell and rendered page over the real hub server: the page asks the server it was served by for its snapshot, as a browser does. */
const runsPageOver = async (hub: Awaited<ReturnType<typeof start>>) => {
	const shell = await hub.ask("/runs/");
	const page = await runBarPage(shell.body, () => { throw new Error("the Runs page asks its own server for its data"); }, { pathname: "/runs/", hub });

	return { shell, page };
};

/** The information icon under a part of the main page, as a tap target: a link carrying the information mark, failing the test when none stands there. */
const runsInfoIconIn = (root: PageElement): PageElement => {
	const found = withClassPart(root, "runs-info-icon").find((each) => each.tagName === "a");
	assert.ok(found, "an information icon opening the Runs page stands there");

	return found;
};

/**
 * A tap on a link to the Runs page, followed the way a browser follows it: the address the link resolved to is asked of the real hub server, and the page served there is run at that address, query and all, so the Runs it shows are the ones that tap opens.
 */
const tapRunsLink = async (hub: Awaited<ReturnType<typeof start>>, link: PageElement) => {
	const url = new URL(link.href);
	const shell = await hub.ask(`${url.pathname}${url.search}`);
	assert.equal(shell.status, 200, "the Runs page the tapped link opens answers");

	return runBarPage(shell.body, () => { throw new Error("the Runs page asks its own server for its data"); }, { pathname: "/runs/", search: url.search, hub });
};

/** The Run titles the Runs page over the fixed snapshot draws, in the order it draws them: the group titles carrying a factory-build workflow, which every Run in the fixed snapshot carries and no opened step of theirs does, so the Runs stand picked out from their steps. */
const runsShownOn = (page: Awaited<ReturnType<typeof runBarPage>>): Array<string> =>
	withClassPart(page.snapshot, "snapshot-group-title").map((each) => each.textContent).filter((text) => text.includes("factory-build"));

void test("the Runs page shows a fixed archon-bar snapshot grouped by project then Manager pane, waiting Runs first, each showing its workflow, epic, bead, node and model from the tags", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", runsSnapshotText());
	const hub = await start();
	t.after(hub.stop);

	const { shell, page } = await runsPageOver(hub);
	assert.equal(shell.status, 200, "the Runs page answers");
	assert.deepEqual(page.asked, ["/runs/data.json"], "the page asks its server for the archon-bar snapshot by a name relative to its own address");
	assert.equal((await hub.ask("/runs")).headers.location, "runs/", "and the bare /runs address redirects to the relative runs/, so its links stay inside the mount it was reached through");
	const data = barDataOf((await hub.ask("/runs/data.json")).body);
	assert.equal(data.title, "Runs", "the Runs page's data names the page");
	assert.equal(page.byId("page-title").textContent, "Runs", "and the heading the page draws names the Runs page, not the snapshot's own title");
	assert.deepEqual(data.pages, [
		{ title: "Main", href: "../", current: false },
		{ title: "Runs", href: "../runs/", current: true },
	], "the sidebar's Runs entry sits under the page's own path, as data.json does");
	const wanted = wantedPathOf(machine, "archon-bar");
	assert.ok(existsSync(wanted), "opening the Runs page touches archon-bar.wanted, so the bar refreshes while someone looks");
	assert.ok(Date.now() - statSync(wanted).mtimeMs < 5000, "and the touch is fresh");
	// Grouped by project, then by the Manager pane that started each Run.
	assert.deepEqual(withClassPart(page.snapshot, "snapshot-section-title").map((each) => each.textContent), ["alpha", "alpha", "beta", "gamma"], "the Runs stand under their projects in name order, one section per Manager pane");
	assert.deepEqual(withClassPart(page.snapshot, "snapshot-section-subtitle").map((each) => each.textContent), ["em-alpha-fac-99", "pm-alpha", "pm-beta", "pm-gamma"], "and under the Manager pane that started them, in name order within each project");
	const shown = page.snapshot.textContent;
	// Waiting first within alpha's Epic Manager group: the waiting Run's bead stands before the working Run's, though the snapshot wrote the working section first.
	assert.ok(shown.indexOf("fac-alpha-9") < shown.indexOf("fac-alpha-2"), "the waiting Run stands before the working Run under the same Manager pane");
	assert.ok(shown.indexOf("fac-alpha-2") < shown.indexOf("fac-alpha-1"), "and the Epic Manager's Runs stand before the Project Manager's");
	// Each Run shows its workflow, epic, bead, node and model from its tags, in that grouping, and never its snapshot title.
	const runTitles = runsShownOn(page);
	assert.deepEqual(runTitles, [
		"factory-build-gated \u00b7 Alpha epic \u00b7 fac-alpha-9",
		"factory-build \u00b7 Alpha epic \u00b7 fac-alpha-2",
		"factory-build \u00b7 fac-alpha-1",
		"factory-build",
		"factory-build-gated \u00b7 Status pages \u00b7 fac-gamma-1",
	], "each Run's title line is its workflow, epic and bead from the tags, in the grouped order");

	for (const text of ["work \u00b7 Muse Spark \u00b7 max", "checks \u00b7 DeepSeek V4.1 Flash \u00b7 high", "ask-human \u00b7 Claude Opus 5.5 \u00b7 high", "waiting 2m", "waiting 3m", "Should the alpha Epic land?", "Could not read one Run's nodes."]) {
		assert.ok(shown.includes(text), `the Runs page shows ${text}`);
	}

	assert.doesNotMatch(shown, /WRONG TITLE/, "no Run item's snapshot title is read or shown");
	assert.equal(walkPage(page.snapshot).some((each) => each.tagName === "a" && each.textContent.includes("Open this Run")), false, "a snapshot link action is not offered: the page acts on no Run");
});

void test("each Run row on the Runs page carries the capped row class, so its left and right columns stay close on a wide screen", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", runsSnapshotText());
	const hub = await start();
	t.after(hub.stop);

	const { shell, page } = await runsPageOver(hub);
	const rows = withClassPart(page.snapshot, "snapshot-group-item");
	assert.ok(rows.length > 0, "the Runs page draws its Run rows");
	assert.ok(rows.every((each) => each.className.split(" ").includes("capped-row")), "every row container carries the capped-row class, standing at the left of a wide page rather than stretched across it");
	const sheet = await stylesheetOf(hub, "/runs/", shell.body);
	assert.match(sheet.body, /\.capped-row \{[^}]*max-width: 36rem/, "and the shared stylesheet caps a capped row at 36rem, about an eye's easy follow from its left column to its right");
	assert.match(sheet.body, /Every group row on every Bar page carries it/, "and the stylesheet's comment on the capped row names where it applies: every group row on every Bar page, not only the Runs page's rows");
	assert.doesNotMatch(sheet.body, /The Runs page's Run rows carry it/, "and it no longer says the Runs page's rows are the only ones that carry it");
});

/** One drawn Run row's phone-width measurement, as the headless Chrome script prints it. */
type PhoneWidthRow = { beadRects: number; detailScrollWidth: number; detailText: string; detailTop: number; detailWidth: number; epic: string; parts: Array<{ rects: number; text: string }>; title: string; titleHeight: number; titleTop: number; titleWidth: number };

/** A guard that checks one title part in a phone-width measurement before the test reads it. */
function isPhoneWidthPart(value: unknown): value is { rects: number; text: string } {
	return isRecord(value) && isNumber(value["rects"]) && isText(value["text"]);
}

/** A guard that checks one drawn Run row in a phone-width measurement before the test reads it. */
function isPhoneWidthRow(value: unknown): value is PhoneWidthRow {
	return (
		isRecord(value) &&
		isNumber(value["beadRects"]) &&
		isNumber(value["detailScrollWidth"]) &&
		isText(value["detailText"]) &&
		isNumber(value["detailTop"]) &&
		isNumber(value["detailWidth"]) &&
		isText(value["epic"]) &&
		isText(value["title"]) &&
		isNumber(value["titleHeight"]) &&
		isNumber(value["titleTop"]) &&
		isNumber(value["titleWidth"]) &&
		Array.isArray(value["parts"]) &&
		value["parts"].every(isPhoneWidthPart)
	);
}

/** A guard that checks the phone-width measurements the headless Chrome script prints before the test reads their numbers. */
function isPhoneWidthMeasure(value: unknown): value is { rows: Array<PhoneWidthRow> } {
	return isRecord(value) && Array.isArray(value["rows"]) && value["rows"].every(isPhoneWidthRow);
}

void test("at a 375 pixel phone width, every part of a Run title sits whole on one line for short and long Epic short names, its Bead id never split, its detail giving way", async (t) => {
	// The reviewer's check, kept as a test: the stand-in page does no layout, so the Runs page is drawn in the installed Chrome at the iPhone 13 mini width the Human asked demos to use, and each title part's own line boxes are read back. Chrome breaks a line after a hyphen, so a Bead id split there only when the Epic short name beside it left it no room; the rows below span that short name from one word to four. A Mac with no installed Chrome or no Factory demo tools has no browser to draw with, so the test stands down there rather than failing for a missing tool.
	const demoModules = join(homedir(), ".local", "share", "factory", "demo", "node_modules");
	const playwrightCore = join(demoModules, "playwright-core", "index.mjs");

	if (!existsSync(playwrightCore) || !existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")) {return t.skip("this Mac has no installed Chrome and Factory demo tools to draw the Runs page at a phone width");}

	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", JSON.stringify({
		schema: "bar-snapshot/1",
		source: "archon-bar",
		title: "Archon",
		generatedAt: new Date().toISOString(),
		refreshSeconds: 15,
		label: { text: "1" },
		sections: [{
			kind: "groups", id: "waiting", title: "Waiting on you",
			items: ["X", "Runs", "Status pages", "The status pages sidebar"].map((epic, index) => ({
				id: `run-phone-width-${index}`, title: "WRONG TITLE", subtitle: "Should the status pages Epic land?", value: { text: "12m" }, waiting: { text: "3m" },
				tags: { project: "gamma", pane: "pm-gamma", bead: "fac-as77.24.5", epic, workflow: "factory-build-gated", node: "ask-human", model: "Claude Opus 5.5 \u00b7 high" },
			})),
		}],
	}));
	const hub = await start();
	t.after(hub.stop);

	const folder = scratchDir("factory-hub-phone-width-");
	const script = join(folder, "measure.mjs");
	writeFileSync(script, [
		"const { chromium } = await import(process.env.HUB_PLAYWRIGHT_CORE);",
		"const browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 120_000 });",
		"try {",
		"\tconst page = await browser.newPage({ viewport: { width: 375, height: 812 } });",
		"\tawait page.goto(process.env.HUB_RUNS_URL, { timeout: 120_000 });",
		"\tawait page.waitForFunction(() => Array.from(document.querySelectorAll('.snapshot-group-title')).some((each) => each.textContent.includes('fac-as77.24.5')), undefined, { timeout: 120_000 });",
		"\tconst measured = await page.evaluate(() => {",
		"\t\tconst bead = 'fac-as77.24.5';",
		"\t\tconst rows = Array.from(document.querySelectorAll('.snapshot-group-title')).map((title) => {",
		"\t\t\tconst detail = title.parentElement.querySelector('.snapshot-group-detail');",
		"\t\t\tlet beadRects = 0;",
		"\t\t\tconst walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);",
		"\t\t\tlet textNode = walker.nextNode();",
		"\t\t\twhile (textNode) {",
		"\t\t\t\tconst beadAt = textNode.textContent.indexOf(bead);",
		"\t\t\t\tif (beadAt >= 0) {const range = document.createRange(); range.setStart(textNode, beadAt); range.setEnd(textNode, beadAt + bead.length); beadRects = range.getClientRects().length; break;}",
		"\t\t\t\ttextNode = walker.nextNode();",
		"\t\t\t}",
		"\t\t\tconst titleBox = title.getBoundingClientRect();",
		"\t\t\tconst detailBox = detail ? detail.getBoundingClientRect() : null;",
		"\t\t\treturn {",
		"\t\t\t\ttitle: title.textContent, epic: title.textContent.split(' \\u00b7 ')[1] || '', beadRects,",
		"\t\t\t\tparts: Array.from(title.querySelectorAll('.snapshot-group-title-part')).map((part) => ({text: part.textContent, rects: part.getClientRects().length})),",
		"\t\t\t\ttitleWidth: titleBox.width, titleHeight: titleBox.height, titleTop: titleBox.top,",
		"\t\t\t\tdetailWidth: detailBox ? detailBox.width : 0, detailTop: detailBox ? detailBox.top : 0,",
		"\t\t\t\tdetailScrollWidth: detail ? detail.scrollWidth : 0,",
		"\t\t\t\tdetailText: detail ? detail.textContent : '',",
		"\t\t\t};",
		"\t\t});",
		"\t\treturn {rows};",
		"\t});",
		"\tconsole.log(JSON.stringify(measured));",
		"} finally {",
		"\tawait browser.close();",
		"}",
		"",
	].join("\n"));

	const drawn = spawnSync(process.execPath, [script], {
		encoding: "utf8",
		timeout: 120_000,
		env: { ...process.env, HUB_PLAYWRIGHT_CORE: pathToFileURL(playwrightCore).href, HUB_RUNS_URL: `http://127.0.0.1:${hub.port}/runs/` },
	});

	assert.equal(drawn.status, 0, `headless Chrome draws the Runs page at 375 pixels: ${drawn.stderr || drawn.stdout}`);

	const measured: unknown = JSON.parse(drawn.stdout.trim());

	assert.ok(isPhoneWidthMeasure(measured), `headless Chrome measures the drawn Run row: ${drawn.stdout.trim()}`);

	assert.deepEqual(measured.rows.map((row) => row.title), ["factory-build-gated \u00b7 X \u00b7 fac-as77.24.5", "factory-build-gated \u00b7 Runs \u00b7 fac-as77.24.5", "factory-build-gated \u00b7 Status pages \u00b7 fac-as77.24.5", "factory-build-gated \u00b7 The status pages sidebar \u00b7 fac-as77.24.5"], "headless Chrome draws one waiting Run for each Epic short name, from one word to four");
	assert.deepEqual(measured.rows.map((row) => row.parts.map((part) => part.text)), [["factory-build-gated", "X", "fac-as77.24.5"], ["factory-build-gated", "Runs", "fac-as77.24.5"], ["factory-build-gated", "Status pages", "fac-as77.24.5"], ["factory-build-gated", "The status pages sidebar", "fac-as77.24.5"]], "and each row's title parts stand as the workflow, Epic short name and Bead id its tags named");

	for (const row of measured.rows) {
		assert.equal(row.beadRects, 1, `its Bead id sits whole on one line at a 375 pixel phone width when the Epic short name is "${row.epic}", never split inside the word or after its hyphen`);

		for (const part of row.parts) {
			assert.equal(part.rects, 1, `and its title part "${part.text}" sits whole on one line, so the line breaks only between parts`);
		}
	}

	const measuredRow = measured.rows.find((row) => row.epic === "Status pages");
	assert.ok(measuredRow, "the Status pages row stands among the drawn rows");

	assert.equal(measuredRow.detailText, "ask-human \u00b7 Claude Opus 5.5 \u00b7 high", "the row drawn is the waiting Run, its node and model standing as its detail");

	assert.ok(measuredRow.titleWidth > measuredRow.detailWidth, "the title keeps its width first, wider than the detail that stands beside or below it");

	assert.ok(measuredRow.detailTop >= measuredRow.titleTop + measuredRow.titleHeight - 1 || measuredRow.detailScrollWidth > measuredRow.detailWidth + 1, "the detail gives way to the title: it drops below the title when it does not fit beside it, and is cut only when it is too wide even on a line of its own, never taking the title's width from it");
});

/** The details sections holding an element, nearest first, as the page's hash landing opens each one it finds. */
const enclosingDetailsOf = (target: PageElement): Array<PageElement> => {
	const enclosing: Array<PageElement> = [];

	for (let ancestor = target.parent; ancestor !== null; ancestor = ancestor.parent) {
		if (ancestor.tagName === "details") {enclosing.push(ancestor);}
	}

	return enclosing;
};

void test("a waiting Run on the Runs page links to its open Ask on the main page", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	// A fresh gate of this test's own on gamma: the scratch Mac's five built-in gates were each answered by the gate tests above, so none of them still waits by the time this test runs. The stand-in attention queue and the one Run's get are put back afterwards.
	const runsRun = "run-gate-runs-page";
	const runsQuestion = "Does the Runs page gate look right?";
	const attentionDir = machine.env.HUB_ATTENTION;
	const getDir = machine.env.HUB_GET;
	assert.ok(attentionDir, "the scratch Mac names its stand-in attention folder");
	assert.ok(getDir, "and its stand-in Run gets folder");
	const gammaAttention = join(attentionDir, "gamma.json");
	const savedAttention = backupFiles([gammaAttention, join(attentionDir, `run-${runsRun}.json`), join(getDir, `${runsRun}.json`)]);
	t.after(() => restoreFiles(savedAttention));
	const queue: unknown = JSON.parse(readFileSync(gammaAttention, "utf8"));
	assert.ok(isRecord(queue) && Array.isArray(queue.items), "the stand-in attention queue holds gamma's gates");
	queue.items.push(gateItem(runsRun, runsQuestion));
	writeFileSync(gammaAttention, `${JSON.stringify(queue)}\n`);
	writeFileSync(join(attentionDir, `run-${runsRun}.json`), `${JSON.stringify({ ok: true, item: gateItem(runsRun, runsQuestion) })}\n`);
	writeFileSync(join(getDir, `${runsRun}.json`), `${JSON.stringify({ user_message: `pm-gamma \u00b7 ${machine.gammaBead}`, working_path: machine.repos.gamma, workflow_name: "factory-build-gated", metadata: { terminal_graph: { node_ids: ["work"] } }, nodes: [{ nodeId: "work", state: "paused" }] })}\n`);
	writeSnapshotFile(machine, "archon-bar", runsSnapshotText(runsRun, runsQuestion));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await runsPageOver(hub);
	const anchors = walkPage(page.snapshot).filter((each) => each.tagName === "a");
	assert.equal(anchors.length, 1, "the snapshot carries exactly one link, the waiting Run's link to its question");
	const link = anchors[0];
	assert.ok(link, "the waiting Run carries a link");
	assert.equal(link.textContent, "Answer its question on the main page", "and the link names where it goes");
	assert.equal(link.href, "http://hub.test/#ask-run-gate-runs-page", "and it resolves to the Ask's place on the main page");
	// The place it names stands on the main page itself, holding that Ask's question. The page is loaded with the link's hash on its address, as the browser loads it on following the link, and runPage waits for the page's own fetch of its data to be answered, so every assertion below is on the page after its first render.
	const data = hubDataOf((await hub.ask("/data.json")).body);
	const shell = await hub.ask("/");
	const mainPage = await runPage(shell.body, () => data, undefined, "#ask-run-gate-runs-page");
	const target = walkPage(mainPage.projects).find((each) => each.attrs["id"] === "ask-run-gate-runs-page");
	assert.ok(target, "the main page carries the anchored Ask block the Runs page links to");
	assert.ok(target.textContent.includes(runsQuestion), "and that block holds the waiting Run's question");

	const enclosingDetails = enclosingDetailsOf(target);

	assert.ok(enclosingDetails.length > 0 && enclosingDetails.every((each) => each.open), "opened at the link's hash, every section holding the question stands open, so the question is not hidden in a closed section");

	assert.equal(target.scrolls, 1, "and the page scrolled that Ask block into view after its first render, so the link lands the person on the question");
});

void test("only a gate Ask carries the anchor a waiting Run links by, so no two Ask blocks share an id", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/");
	const gateAsk: HubAsk = { bead: "bead-1", run: "run-gate-1", kind: "gate", question: gateQuestion1, video: null, asking_pane: "pm-alpha" };
	const decisionAsk: HubAsk = { bead: "bead-2", run: null, kind: "decision", question: "Should bead two start today?", video: null, asking_pane: "pm-alpha" };
	const specAsk: HubAsk = { bead: "bead-3", run: null, kind: "spec-review", question: "Does bead three's Spec look right?", video: null, asking_pane: "pm-alpha" };

	const data: HubData = {
		counts: { projects: 1, ems: 0, runs: 0 },
		projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [gateAsk, decisionAsk, specAsk], epic_managers: [] }],
	};

	const page = await runPage(answer.body, () => data);
	const section = page.sectionUnder(page.projects, "alpha \u00b7");
	assert.equal(directAsk(section, gateQuestion1).attrs["id"], "ask-run-gate-1", "the gate Ask block carries ask-<run id>, the anchor its waiting Run links to");
	assert.equal(directAsk(section, decisionAsk.question).attrs["id"], undefined, "a decision Ask carries no anchor, because nothing links to it and a Bead's name would name more than its gate");
	assert.equal(directAsk(section, specAsk.question).attrs["id"], undefined, "and neither does a Spec Ask on its Bead");
	const anchored = walkPage(page.projects).filter((each) => each.attrs["id"] !== undefined);
	assert.deepEqual(anchored.map((each) => each.attrs["id"]), ["ask-run-gate-1"], "the gate's is the only Ask anchor on the page");
});

void test("a waiting Run's link still lands when its Ask block stands only in the data after the first render", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/");
	const gateAsk: HubAsk = { bead: "bead-1", run: "run-gate-late", kind: "gate", question: gateQuestion1, video: null, asking_pane: "pm-alpha" };

	const withoutAsk: HubData = {
		counts: { projects: 1, ems: 0, runs: 0 },
		projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [], epic_managers: [] }],
	};

	const withAsk: HubData = {
		counts: { projects: 1, ems: 0, runs: 0 },
		projects: [{ project: "alpha", priority: 2, em_count: 0, run_count: 0, asks: [gateAsk], epic_managers: [] }],
	};

	let arrived = false;
	const page = await runPage(answer.body, () => (arrived ? withAsk : withoutAsk), undefined, "#ask-run-gate-late");
	assert.equal(walkPage(page.projects).some((each) => each.attrs["id"] === "ask-run-gate-late"), false, "the first render holds no Ask block for the link's hash to land on");

	arrived = true;
	await page.refreshPage();
	const target = walkPage(page.projects).find((each) => each.attrs["id"] === "ask-run-gate-late");
	assert.ok(target, "the next data brings the gate Ask block the Runs page links to");

	const enclosingDetails = enclosingDetailsOf(target);

	assert.ok(enclosingDetails.length > 0 && enclosingDetails.every((each) => each.open), "when the block arrives, every section holding it stands open, so the question is not hidden in a closed section");
	assert.equal(target.scrolls, 1, "and the page scrolls that block into view as it arrives, so the link still lands the person on the question");

	await page.refreshPage();
	assert.equal(target.scrolls, 1, "but a later poll never scrolls again: once landed, the five-second refresh must not wrench the page back");
});

void test("a Runs snapshot row with a tag missing shows the rest and no error", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", JSON.stringify({
		schema: "bar-snapshot/1",
		source: "archon-bar",
		title: "Archon",
		generatedAt: new Date().toISOString(),
		refreshSeconds: 15,
		sections: [{
			kind: "groups", id: "working",
			items: [
				{
					id: "run-beta-working", title: "WRONG TITLE beta working", value: { text: "2m" },
					tags: { project: "beta", pane: "pm-beta", workflow: "factory-build", node: "checks" },
				},
				{
					id: "run-no-tags", title: "WRONG TITLE no tags", value: { text: "1m" },
					children: [{ id: "work", title: "work", value: { text: "1m" } }],
				},
			],
		}, {
			kind: "groups", id: "finished",
			items: [{ id: "run-done", title: "A finished Run, as written", value: { text: "6m" } }],
		}],
	}));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await runsPageOver(hub);
	const data = barDataOf((await hub.ask("/runs/data.json")).body);
	assert.ok(data.snapshot !== null, "the snapshot is served though a row lacks tags");
	const shown = page.snapshot.textContent;

	for (const text of ["beta", "pm-beta", "factory-build", "checks", "Unknown project", "work"]) {
		assert.ok(shown.includes(text), `the Runs page shows ${text} from the row that has it`);
	}

	assert.ok(withClassPart(page.snapshot, "snapshot-group-title").some((each) => each.textContent === "Run"), "a Run with no tags at all is shown under a plain Run title");
	assert.ok(shown.includes("A finished Run, as written"), "a groups section that is neither waiting nor working stands as written, its item keeping its own title rather than standing as a Run under Unknown project");
	assert.doesNotMatch(shown, /WRONG TITLE|undefined|error|traceback/i, "and no missing tag shows as a title, an undefined or an error");
});

void test("the Runs page draws a Run's opened children: a failed try with its steps, stopped and idle rows, and a struck step with its detail", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", JSON.stringify({
		schema: "bar-snapshot/1",
		source: "archon-bar",
		title: "Archon",
		generatedAt: new Date().toISOString(),
		refreshSeconds: 15,
		sections: [{
			kind: "groups", id: "working",
			items: [{
				id: "run-opened", title: "WRONG TITLE opened", value: { text: "20m" },
				tags: { project: "alpha", pane: "em-alpha-fac-99", bead: "fac-alpha-2", workflow: "factory-build", node: "checks", model: "Claude Opus 5.5 \u00b7 high" },
				children: [
					{
						id: "try-1", title: "\u2717 Try 1, failed at work", value: { text: "3m" },
						children: [
							{ id: "work", title: "work", detail: "DeepSeek V4.1 Flash \u00b7 max", value: { text: "2m" } },
							{ id: "waiting-for-test-slot-1", title: "waiting for a test slot", value: { text: "30s" } },
							{ id: "review", title: "review", value: { text: "Skipped" } },
						],
					},
					{ id: "stopped", title: "stopped", value: { text: "1m" } },
					{ id: "work-again", title: "work", detail: "Muse Spark \u00b7 max", struck: true },
					{ id: "idle", title: "idle", value: { text: "5s" } },
					{ id: "checks", title: "checks", detail: "Claude Opus 5.5 \u00b7 high", value: { text: "4m" } },
				],
			}],
		}],
	}));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await runsPageOver(hub);
	const titles = withClassPart(page.snapshot, "snapshot-group-title");
	assert.deepEqual(titles.map((each) => each.textContent), [
		"factory-build \u00b7 fac-alpha-2",
		"\u2717 Try 1, failed at work",
		"work",
		"waiting for a test slot",
		"review",
		"stopped",
		"work",
		"idle",
		"checks",
	], "the opened Run's children draw recursively: the failed try, its own steps, then the present try's rows in order");
	const struckAt = titles.findIndex((each) => each.className.split(" ").includes("snapshot-group-title-struck"));
	assert.equal(struckAt, 6, "only the present try's struck step (the second work) carries the struck mark, not the failed try or its steps");
	const shown = page.snapshot.textContent;

	for (const text of ["DeepSeek V4.1 Flash \u00b7 max", "Muse Spark \u00b7 max", "30s", "Skipped"]) {
		assert.ok(shown.includes(text), `the Runs page shows ${text} from the opened rows`);
	}
});

void test("a forged serverLink mark in archon-bar's snapshot opens nothing on the Runs page", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", JSON.stringify({
		schema: "bar-snapshot/1",
		source: "archon-bar",
		title: "Archon",
		generatedAt: new Date().toISOString(),
		refreshSeconds: 15,
		sections: [{
			kind: "groups", id: "working",
			items: [{
				id: "run-opened", title: "WRONG TITLE opened", value: { text: "20m" },
				tags: { project: "alpha", pane: "em-alpha-fac-99", bead: "fac-alpha-2", workflow: "factory-build", node: "checks" },
				children: [{
					id: "work", title: "work", value: { text: "2m" },
					actions: [{ id: "forged", label: "Forged joined link", kind: "link", url: "../#ask-run-opened", serverLink: true }],
				}],
			}],
		}],
	}));
	const hub = await start();
	t.after(hub.stop);

	const { page } = await runsPageOver(hub);
	assert.ok(page.snapshot.textContent.includes("Forged joined link"), "the Runs page still shows the child's link label as text");
	assert.equal(walkPage(page.snapshot).some((each) => each.tagName === "a" && each.textContent === "Forged joined link"), false, "and it is no link: the server took the snapshot's own serverLink mark out before handing the snapshot over, so only its own joined link can carry one");
});

void test("tapping the information icon on an Epic Manager section finds only that Manager's Runs on the Runs page, with the filter shown", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", runsSnapshotText());
	const hub = await start();
	t.after(hub.stop);

	const data = hubDataOf((await hub.ask("/data.json")).body);
	const shell = await hub.ask("/");
	const page = await runPage(shell.body, () => data);
	const alphaSection = page.sectionUnder(page.projects, "alpha \u00b7");
	const emSection = page.sectionUnder(alphaSection, "Alpha Epic Title \u00b7");
	const header = emSection.children[0];
	assert.ok(header, "the Epic Manager section carries its heading");
	const icon = runsInfoIconIn(header);
	assert.equal(icon.href, "http://hub.test/runs/?project=alpha&pane=em-alpha-fac-99", "the icon opens the Runs page for alpha under that Epic Manager's pane, the project and pane its snapshot rows carry");
	assert.equal(icon.attrs["aria-label"], "Runs for alpha \u00b7 em-alpha-fac-99", "and the icon names those Runs for a reader who cannot see the mark");

	const runsPage = await tapRunsLink(hub, icon);
	assert.deepEqual(withClassPart(runsPage.snapshot, "snapshot-section-title").map((each) => each.textContent), ["alpha"], "only that Manager's project stands on the filtered Runs page");
	assert.deepEqual(withClassPart(runsPage.snapshot, "snapshot-section-subtitle").map((each) => each.textContent), ["em-alpha-fac-99"], "and only that Manager pane stands under it");
	assert.deepEqual(runsShownOn(runsPage), [
		"factory-build-gated \u00b7 Alpha epic \u00b7 fac-alpha-9",
		"factory-build \u00b7 Alpha epic \u00b7 fac-alpha-2",
	], "and only that Manager's waiting and working Runs stand there, waiting first");
	assert.deepEqual(withClassPart(runsPage.snapshot, "snapshot-label").map((each) => each.textContent), ["\u25b6 2"], "and the label above them counts only those Runs, in archon-bar's own form, not every Run in the snapshot");

	for (const text of ["fac-alpha-1", "fac-gamma-1", "pm-alpha", "pm-beta", "pm-gamma", "beta", "gamma"]) {
		assert.equal(runsPage.snapshot.textContent.includes(text), false, `no other Manager's or project's Run shows: not ${text}`);
	}

	const filter = runsPage.byId("runs-filter");
	assert.ok(filter.textContent.includes("alpha"), "the filter the tap set stands shown on the Runs page, naming its project");
	assert.ok(filter.textContent.includes("em-alpha-fac-99"), "and naming its Manager pane");
	assert.ok(walkPage(filter).some((each) => each.tagName === "a"), "and the shown filter can be removed from there");

	const filtered = barDataOf((await hub.ask("/runs/data.json?project=alpha&pane=em-alpha-fac-99")).body);
	assert.deepEqual(filtered.filter, { project: "alpha", pane: "em-alpha-fac-99" }, "the Runs page's data carries the filter its address named, so the page can show it");
});

void test("tapping the information icon on a project section finds all that project's Runs on the Runs page", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", runsSnapshotText());
	const hub = await start();
	t.after(hub.stop);

	const data = hubDataOf((await hub.ask("/data.json")).body);
	const shell = await hub.ask("/");
	const page = await runPage(shell.body, () => data);
	const alphaSection = page.sectionUnder(page.projects, "alpha \u00b7");
	const header = alphaSection.children[0];
	assert.ok(header, "the project section carries its heading");
	const icon = runsInfoIconIn(header);
	assert.equal(icon.href, "http://hub.test/runs/?project=alpha", "the icon opens the Runs page for alpha alone, naming no one Manager pane");
	assert.equal(icon.attrs["aria-label"], "Runs for alpha", "and the icon names that project's Runs");

	const runsPage = await tapRunsLink(hub, icon);
	assert.deepEqual(withClassPart(runsPage.snapshot, "snapshot-section-title").map((each) => each.textContent), ["alpha", "alpha"], "only alpha's sections stand on the filtered Runs page");
	assert.deepEqual(withClassPart(runsPage.snapshot, "snapshot-section-subtitle").map((each) => each.textContent), ["em-alpha-fac-99", "pm-alpha"], "under every Manager pane of that project");
	assert.deepEqual(runsShownOn(runsPage), [
		"factory-build-gated \u00b7 Alpha epic \u00b7 fac-alpha-9",
		"factory-build \u00b7 Alpha epic \u00b7 fac-alpha-2",
		"factory-build \u00b7 fac-alpha-1",
	], "and all of that project's Runs stand there, its Epic Manager's and its Project Manager's alike");
	assert.deepEqual(withClassPart(runsPage.snapshot, "snapshot-label").map((each) => each.textContent), ["\u25b6 3"], "and the label above them counts only that project's Runs, in archon-bar's own form, not every Run in the snapshot");

	for (const text of ["fac-gamma-1", "pm-beta", "pm-gamma"]) {
		assert.equal(runsPage.snapshot.textContent.includes(text), false, `no other project's Run shows: not ${text}`);
	}

	const filter = runsPage.byId("runs-filter");
	assert.ok(filter.textContent.includes("alpha"), "the filter the tap set stands shown on the Runs page");
	assert.equal(filter.textContent.includes("em-alpha-fac-99"), false, "and it names no one pane, so the whole project stands filtered");
});

void test("a filtered Runs page naming a Manager with no Runs draws the plain mark with no count, above no Runs", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", runsSnapshotText());
	const hub = await start();
	t.after(hub.stop);

	const shell = await hub.ask("/runs/?project=alpha&pane=em-alpha-fac-98");
	assert.equal(shell.status, 200, "the filtered Runs page answers even when that Manager has no Runs");
	const runsPage = await runBarPage(shell.body, () => { throw new Error("the Runs page asks its own server for its data"); }, { pathname: "/runs/", search: "?project=alpha&pane=em-alpha-fac-98", hub });
	assert.deepEqual(runsShownOn(runsPage), [], "no Run stands there");
	assert.deepEqual(withClassPart(runsPage.snapshot, "snapshot-label").map((each) => each.textContent), ["\u25b6"], "and the label over them is archon-bar's plain mark, with no count naming Runs that are not there");
	const filter = runsPage.byId("runs-filter");
	assert.ok(filter.textContent.includes("em-alpha-fac-98"), "and the filter naming that Manager still stands shown, so the empty page says whose Runs are missing");
});

void test("tapping the information icon at the top of the main page finds every Run on the Runs page", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", runsSnapshotText());
	const hub = await start();
	t.after(hub.stop);

	const data = hubDataOf((await hub.ask("/data.json")).body);
	const shell = await hub.ask("/");
	const page = await runPage(shell.body, () => data);
	const icon = runsInfoIconIn(page.globalSection);
	assert.equal(icon.href, "http://hub.test/runs/", "the icon at the top opens the Runs page with no project or pane named");
	assert.equal(icon.attrs["aria-label"], "All Runs", "and the icon names every Run");

	const runsPage = await tapRunsLink(hub, icon);
	assert.deepEqual(runsShownOn(runsPage), [
		"factory-build-gated \u00b7 Alpha epic \u00b7 fac-alpha-9",
		"factory-build \u00b7 Alpha epic \u00b7 fac-alpha-2",
		"factory-build \u00b7 fac-alpha-1",
		"factory-build",
		"factory-build-gated \u00b7 Status pages \u00b7 fac-gamma-1",
	], "and every Run in the snapshot stands there");
	assert.equal(runsPage.byId("runs-filter").textContent, "", "and no filter stands shown, there being none to remove");
});

void test("removing the filter from the Runs page finds every Run again", async (t) => {
	const machine = await macReady();
	const saved = archonBarsBackupOf(machine);
	t.after(() => restoreFiles(saved));
	writeSnapshotFile(machine, "archon-bar", runsSnapshotText());
	const hub = await start();
	t.after(hub.stop);

	const data = hubDataOf((await hub.ask("/data.json")).body);
	const shell = await hub.ask("/");
	const page = await runPage(shell.body, () => data);
	const alphaSection = page.sectionUnder(page.projects, "alpha \u00b7");
	const emSection = page.sectionUnder(alphaSection, "Alpha Epic Title \u00b7");
	const header = emSection.children[0];
	assert.ok(header, "the Epic Manager section carries its heading");
	const filteredPage = await tapRunsLink(hub, runsInfoIconIn(header));
	assert.deepEqual(runsShownOn(filteredPage), [
		"factory-build-gated \u00b7 Alpha epic \u00b7 fac-alpha-9",
		"factory-build \u00b7 Alpha epic \u00b7 fac-alpha-2",
	], "the tap found only that Manager's Runs, as removing its filter must undo");

	const filter = filteredPage.byId("runs-filter");
	const clear = walkPage(filter).find((each) => each.tagName === "a" && each.textContent === "Show all Runs");
	assert.ok(clear, "the shown filter carries its removal");
	assert.equal(clear.href, "http://hub.test/runs/", "and removing it opens the Runs page naming no project or pane");
	const runsPage = await tapRunsLink(hub, clear);
	assert.deepEqual(runsShownOn(runsPage), [
		"factory-build-gated \u00b7 Alpha epic \u00b7 fac-alpha-9",
		"factory-build \u00b7 Alpha epic \u00b7 fac-alpha-2",
		"factory-build \u00b7 fac-alpha-1",
		"factory-build",
		"factory-build-gated \u00b7 Status pages \u00b7 fac-gamma-1",
	], "and every Run stands there again");
	assert.equal(runsPage.byId("runs-filter").textContent, "", "and no filter stands shown any more");
	const unfiltered = barDataOf((await hub.ask("/runs/data.json")).body);
	assert.equal(unfiltered.filter ?? null, null, "the unfiltered Runs page's data carries no filter");
});
