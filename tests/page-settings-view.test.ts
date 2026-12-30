/**
 * What the Settings page shows and sends (settings.js on settings.html in bin/factory_core/page/),
 * opened in a stand-in browser on facts written here. The facts themselves and what the
 * server does with a posted change are tests/page-settings.test.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, button, keyIn, openScreen, seen, tap, the, withClass } from "./fixtures/page-browser.ts";
import type { PageElement, Screen } from "./fixtures/page-browser.ts";
import type { Json } from "./fixtures/factory-home.ts";
import type { SettingFacts, SettingsData } from "./fixtures/page-server.ts";

const setting = (key: string, name: string, more: Partial<SettingFacts> = {}): SettingFacts => ({
	key, name, description: `${name} does something.`, kind: "whole number", value: "4", warning: null,
	allowed: "a whole number of at least 0", choices: null, options: null, minimum: 0, maximum: null, allows_none: false,
	none_means: null, default: "4", group: "Runs and checks", effect: "at once", confirmation: null, not_applied: false,
	project_key: null, projects: [], project_warnings: [], ...more,
});

const facts = (settings: Array<SettingFacts>, more: Partial<SettingsData> = {}): SettingsData => ({ pages: [], settings, ...more });

/** The Settings screen on facts the test can change, with what the server answers to a save. */
const open = async (first: SettingsData, said: { status?: number; message: string } = { message: "saved" }, address = "http://mac.test/hub/settings/") => {
	let now = first;
	const answer = () => ({ status: said.status ?? 200, message: said.message });
	const screen: Screen = await openScreen("settings", { "data.json": () => now, save: answer }, address);

	const show = async (data: SettingsData): Promise<void> => {
		now = data;
		await screen.refresh();
	};

	return { ...screen, show };
};

/** One setting's block, by the heading it shows. */
const blockOf = (screen: { body: PageElement }, name: string): PageElement =>
	the(screen.body, `the setting ${name}`, (each) => each.className.split(" ").includes("setting") && seen(each).includes(name));

const boxIn = (block: PageElement): PageElement => the(block, "a box to type in", (each) => each.tagName === "INPUT");
const choiceIn = (block: PageElement): PageElement => the(block, "a choice", (each) => each.tagName === "SELECT");
const words = (root: PageElement): string => seen(root).join(" ");

/** What the screen sent, in order. */
const sentBodies = (screen: Screen): Array<Json> => {
	const bodies: Array<Json> = [];

	for (const each of screen.sent) {bodies.push(each.body);}

	return bodies;
};

void test("every setting in the facts stands in its group with its words and a control fitting its kind, including one the list gains", async () => {
	const screen = await open(facts([
		setting("MAX_RUNS", "Runs building at once"),
		setting("LANDING", "How finished work lands", { kind: "choice", value: "squash", choices: ["pull-request", "squash"], options: [["pull-request", "pull-request"], ["squash", "squash"]], allowed: "pull-request, squash", default: "pull-request", group: "Landing and review", project_key: "FACTORY_LANDING", projects: [{ project: "alpha", value: "squash" }] }),
		setting("FULL_CHECKS", "Full checks at once", { value: "2", allowed: "a whole number of at least 1", minimum: 1, default: "2" }),
		setting("PRIORITY_FLOOR", "Priority floor", { kind: "priority", value: "P2", options: [["", "none"], ["P0", "P0"], ["P1", "P1"], ["P2", "P2"], ["P3", "P3"], ["P4", "P4"]], allowed: "P0 to P4 or none", allows_none: true, none_means: "every project is woken, at any priority", default: "none" }),
		setting("PARTS", "What install does beside packages", { kind: "list of words", value: "hub commands", choices: ["commands", "hub"], allowed: "a space-separated list of any of commands, hub, or none", allows_none: true, none_means: "install links no command", default: "", group: "Add-ons and packages", effect: "after Apply" }),
		setting("ADDONS", "Add-ons each pi loads", { kind: "add-ons", value: "npm:example/tool managers", allowed: "one add-on on each line", allows_none: true, default: "", group: "Add-ons and packages", effect: "after Apply", addons: [{ name: "tool", source: "npm:example/tool", shipped: false, managers: true, runs: false, person: false }, { name: "pi-chains", source: "git:github.com/ex/pi-chains", shipped: true, managers: true, runs: true, person: false }], differences: [{ kind: "missing", name: "pi-chains", source: "git:github.com/ex/pi-chains" }], person_settings_unreadable: false }),
		setting("CLAUDE", "Whether Claude is used", { kind: "yes or no", value: "no", options: [["yes", "yes"], ["no", "no"]], allowed: "yes or no", allows_none: true, none_means: null, default: "no", group: "Models" }),
		setting("A_FUTURE_SETTING", "A future setting", { kind: "text", value: "hello", allowed: "any text on one line", default: "chain/pm", group: "Models", effect: "when a Manager next starts" }),
	]));

	const headings = withClass(screen.body, "setting-group").map((each) => each.kids[0]?.textContent);
	assert.deepEqual(headings, ["Runs and checks", "Landing and review", "Add-ons and packages", "Models"], "entries of one group stand together, in the order their groups first stand");
	const runsGroup = withClass(screen.body, "setting-group")[0];
	assert.deepEqual(withClass(runsGroup, "setting").map((each) => each.attributes.get("id")), ["MAX_RUNS", "FULL_CHECKS", "PRIORITY_FLOOR"]);

	const runs = blockOf(screen, "Runs building at once");
	assert.deepEqual([boxIn(runs).attributes.get("type"), boxIn(runs).attributes.get("inputmode"), boxIn(runs).attributes.get("autocapitalize"), boxIn(runs).value], ["text", "numeric", "off", "4"], "a box for a name or an address gets no automatic capitals");
	assert.match(words(runs), /a whole number of at least 0/);
	assert.match(words(runs), /Default: 4/);
	assert.match(words(runs), /Takes effect: at once/);

	const floor = blockOf(screen, "Priority floor");
	assert.deepEqual([choiceIn(floor).value, all(floor).filter((each) => each.tagName === "OPTION").map((each) => each.value)], ["P2", ["", "P0", "P1", "P2", "P3", "P4"]], "the priority standing is one of the choices the box offers, as a browser requires");

	const claude = blockOf(screen, "Whether Claude is used");
	assert.deepEqual([choiceIn(claude).value, all(claude).filter((each) => each.tagName === "OPTION").map((each) => each.value)], ["no", ["yes", "no"]], "yes and no are the only choices the box offers, as the allowed words under it say");

	const landing = blockOf(screen, "How finished work lands");
	assert.deepEqual([choiceIn(landing).value, all(landing).filter((each) => each.tagName === "OPTION").map((each) => each.value)], ["squash", ["pull-request", "squash"]]);
	assert.match(words(landing), /alpha: squash/, "each project that differs is named at the setting");

	const parts = blockOf(screen, "What install does beside packages");
	const boxes = all(parts).filter((each) => each.tagName === "INPUT" && each.attributes.get("type") === "checkbox");
	assert.deepEqual(boxes.map((each) => [each.value, each.checked]), [["commands", true], ["hub", true]]);

	const addons = blockOf(screen, "Add-ons each pi loads");
	const area = the(addons, "the add-ons box", (each) => each.tagName === "TEXTAREA");
	assert.deepEqual([area.value, words(addons).includes("pi-chains")], ["npm:example/tool managers", true], "one add-on on each line can be read, and the shipped list stands beside it");
	assert.match(words(addons), /person's own pi does not load git:github\.com\/ex\/pi-chains\./);

	assert.equal(boxIn(blockOf(screen, "A future setting")).value, "hello", "a setting added to the list appears with no other change");
});

void test("saving sends the setting's key and its typed value with the page's key, and a refusal stands beside its field keeping the typed words", async () => {
	const refused = "'many' is not allowed for Runs building at once: it takes a whole number of at least 0";
	const screen = await open(facts([setting("MAX_RUNS", "Runs building at once")]), { status: 409, message: refused });
	const block = blockOf(screen, "Runs building at once");
	boxIn(block).value = "many";
	await tap(button(block, "Save"));
	assert.deepEqual(screen.sent, [{ path: "save", key: keyIn("settings"), body: { key: "MAX_RUNS", value: "many" } }]);
	const message = withClass(block, "setting-message")[0];
	assert.deepEqual([message?.textContent, message?.className.split(" ").includes("small-message-error")], [refused, true]);
	await screen.refresh();
	assert.equal(boxIn(blockOf(screen, "Runs building at once")).value, "many", "the refused words stay to correct");
});

void test("an emptied field that allows none saves as none, and returning to the default sends no value", async () => {
	const screen = await open(facts([
		setting("MAX_PROJECTS", "Projects going at once", { allows_none: true, allowed: "a whole number of at least 0, or none", none_means: "every project that has work is set going" }),
	]));

	const block = blockOf(screen, "Projects going at once");
	boxIn(block).value = "";
	await tap(button(block, "Save"));
	await tap(button(block, "Return to default"));
	assert.deepEqual(sentBodies(screen), [{ key: "MAX_PROJECTS", value: "none" }, { key: "MAX_PROJECTS", default: true }]);
});

void test("a risky setting asks before it saves, and Cancel sends nothing", async () => {
	const confirmation = "This changes how finished work reaches the base branch in every project with no landing of its own.";

	const screen = await open(facts([
		setting("LANDING", "How finished work lands", { kind: "choice", value: "pull-request", choices: ["pull-request", "squash"], options: [["pull-request", "pull-request"], ["squash", "squash"]], allowed: "pull-request, squash", default: "pull-request", confirmation }),
	]));

	const block = blockOf(screen, "How finished work lands");
	choiceIn(block).value = "squash";
	await choiceIn(block).onchange?.();
	await tap(button(block, "Save"));
	assert.deepEqual(screen.sent, [], "nothing is sent before he confirms");
	assert.ok(words(block).includes(confirmation), "the question he is asked stands at the field");
	assert.equal(withClass(block, "setting-confirmation")[0]?.hidden, false);

	await tap(button(block, "Cancel"));
	assert.deepEqual(screen.sent, []);
	assert.equal(withClass(block, "setting-confirmation")[0]?.hidden, true);

	await tap(button(block, "Save"));
	await tap(button(block, "Yes, change it"));
	assert.deepEqual(sentBodies(screen), [{ key: "LANDING", value: "squash", confirmed: true }]);
});

void test("the assistant door asks before opening and asks nothing to close it", async () => {
	const confirmation = "Anyone on the internet can reach the sign-in page on port 8443; only the person's own GitHub account is let through it.";
	const door = (value: string) => setting("ASSISTANT_DOOR", "Whether the assistant door is open", { kind: "yes or no", value, options: [["yes", "yes"], ["no", "no"]], allowed: "yes or no", default: "no", confirmation });

	const opening = await open(facts([door("no")]));
	const openingBlock = blockOf(opening, "Whether the assistant door is open");

	choiceIn(openingBlock).value = "yes";
	await choiceIn(openingBlock).onchange?.();
	await tap(button(openingBlock, "Save"));
	assert.deepEqual(opening.sent, [], "opening the door asks first, and nothing is sent before he confirms");
	assert.equal(withClass(openingBlock, "setting-confirmation")[0]?.hidden, false, "the question stands at the field for opening");

	const closing = await open(facts([door("yes")]));
	const closingBlock = blockOf(closing, "Whether the assistant door is open");

	choiceIn(closingBlock).value = "no";
	await choiceIn(closingBlock).onchange?.();
	await tap(button(closingBlock, "Save"));
	assert.deepEqual(sentBodies(closing), [{ key: "ASSISTANT_DOOR", value: "no" }], "closing the door asks for no confirmation: the save is sent at once");
	assert.equal(withClass(closingBlock, "setting-confirmation")[0]?.hidden, true, "and no question about reaching the sign-in page stands when he is closing it");
});

void test("a risky setting saved untouched meets the server's question, never a confirmed sent unasked", async () => {
	const confirmation = "This changes how finished work reaches the base branch in every project with no landing of its own.";
	let saves = 0;

	const screen = await openScreen("settings", {
		"data.json": () => facts([setting("LANDING", "How finished work lands", { kind: "choice", value: "pull-request", choices: ["pull-request", "squash"], options: [["pull-request", "pull-request"], ["squash", "squash"]], allowed: "pull-request, squash", default: "pull-request", confirmation })]),
		save: () => (++saves === 1 ? { status: 409, message: confirmation } : { status: 200, message: "How finished work lands is now pull-request" }),
	}, "http://mac.test/hub/settings/");

	const block = blockOf(screen, "How finished work lands");
	await tap(button(block, "Save"));
	assert.deepEqual(sentBodies(screen), [{ key: "LANDING", value: "pull-request" }], "nothing confirmed is sent unasked, whatever the field holds");
	assert.deepEqual([words(block).includes(confirmation), withClass(block, "setting-confirmation")[0]?.hidden], [true, false], "the server's question opens at the field instead");
	await tap(button(block, "Yes, change it"));
	assert.deepEqual(sentBodies(screen), [{ key: "LANDING", value: "pull-request" }, { key: "LANDING", value: "pull-request", confirmed: true }]);
});

void test("words typed in one field and not saved stay through saving another setting and its refresh", async () => {
	const screen = await open(facts([
		setting("MAX_RUNS", "Runs building at once"),
		setting("FULL_CHECKS", "Full checks at once", { value: "2", allowed: "a whole number of at least 1", minimum: 1, default: "2" }),
	]));

	const runs = blockOf(screen, "Runs building at once");
	boxIn(runs).value = "9";
	boxIn(runs).oninput?.();

	const checks = blockOf(screen, "Full checks at once");
	boxIn(checks).value = "3";
	await tap(button(checks, "Save"));
	await screen.show(facts([
		setting("MAX_RUNS", "Runs building at once"),
		setting("FULL_CHECKS", "Full checks at once", { value: "3", allowed: "a whole number of at least 1", minimum: 1, default: "2" }),
	]));
	assert.equal(boxIn(blockOf(screen, "Runs building at once")).value, "9", "the typed words he has not saved are still there");
	assert.equal(boxIn(blockOf(screen, "Full checks at once")).value, "3", "and the saved setting shows its new value");
});

void test("a mistyped setting's warning stands at it in the caution colour naming its key, offering a break after each slash, and the page opens scrolled to the setting its address names", async () => {
	const warning = "the Profile at ~/.config/factory/profile names MAX_RUNS='lots', which is not allowed (it takes a whole number of at least 0); no good value was ever noted, so the default '4' is in use meanwhile";
	const projectWarning = "housekeeping (~/Developer/projects/housekeeping/.archon/.env) names SPEC_REVIEW='slf', which is not allowed (it takes ask, self); this Mac's value 'ask' is in use meanwhile";
	const screen = await open(facts([setting("MAX_RUNS", "Runs building at once", { warning, project_warnings: [{ project: "housekeeping", warning: projectWarning }] })]), { message: "saved" }, "http://mac.test/hub/settings/#MAX_RUNS");
	const block = blockOf(screen, "Runs building at once");
	const shown = withClass(block, "setting-warning");
	assert.deepEqual(shown.map((each) => each.textContent), [warning, projectWarning], "this Mac's warning and the project's each stand at the setting, as written");

	for (const [place, each] of shown.entries()) {
		const expected = [warning, projectWarning][place];
		const chunks = each.kids.filter((kid) => kid.tagName === "SPAN").map((kid) => kid.textContent);
		const breaks = each.kids.filter((kid) => kid.tagName === "WBR");
		assert.deepEqual([chunks.join(""), breaks.length, chunks.slice(0, -1).every((chunk) => chunk.endsWith("/"))], [expected, (expected.match(/\//g) ?? []).length, true], "a break stands after each slash, so a long path can go to the next line there instead of splitting a word");
	}

	assert.ok(screen.document.getElementById("MAX_RUNS") === block, "the block carries its key as its id, for the main page's link");
	assert.ok((block.scrolls ?? 0) >= 1, "and the page scrolled to it");
});

void test("a saved, not applied yet setting is marked on the screen, and its Apply turn shows waiting with its builds and why and a way to cancel, running, and how it ended with a failure's last lines, sending each tap to its own post", async () => {
	const parts = (notApplied: boolean) => setting("PARTS", "What install does beside packages", { kind: "text", value: "commands hub", allowed: "a space-separated list of words", default: "", group: "Add-ons and packages", effect: "after Apply", not_applied: notApplied });
	let now: SettingsData = facts([parts(true), setting("MAX_RUNS", "Runs building at once")], { apply: { state: "none", runs: null, why: "", ended: null } });

	const screen: Screen = await openScreen("settings", {
		"data.json": () => now,
		save: () => ({ message: "saved" }),
		apply: () => ({ message: "Apply asked for." }),
		"apply/cancel": () => ({ message: "Apply dropped." }),
	});

	const show = async (data: SettingsData): Promise<void> => {
		now = data;
		await screen.refresh();
	};

	const applyBlock = screen.document.getElementById("apply-settings");

	assert.ok(applyBlock, "the Apply turn has its own place on the screen");
	assert.match(words(blockOf(screen, "What install does beside packages")), /Saved, not applied yet/, "the setting itself is marked");
	assert.doesNotMatch(words(blockOf(screen, "Runs building at once")), /not applied yet/, "a setting that counts at once carries no mark");
	assert.match(words(applyBlock), /saved, not applied yet/, "the turn at the top says a change waits on it");
	assert.deepEqual([button(applyBlock, "Apply").hidden, button(applyBlock, "Cancel Apply").hidden], [false, true], "Apply can be tapped and there is nothing to cancel");

	await tap(button(applyBlock, "Apply"));
	assert.deepEqual(screen.sent.map((each) => [each.path, each.body]), [["apply", {}]], "tapping Apply posts to the apply post with nothing beside it");
	assert.match(withClass(applyBlock, "apply-message")[0]?.textContent ?? "", /Apply asked for/, "and the server's answer stands beside the buttons");

	await show(facts([parts(true)], { apply: { state: "waiting", runs: 2, why: "it brings another Archon", ended: null } }));
	assert.match(words(applyBlock), /waiting for 2 builds/, "the waiting turn says how many builds it waits for");
	assert.match(words(applyBlock), /it brings another Archon/, "and why, in the upkeep module's own words");
	assert.deepEqual([button(applyBlock, "Apply").hidden, button(applyBlock, "Cancel Apply").hidden], [true, false], "while it waits only the cancel can be tapped");

	await tap(button(applyBlock, "Cancel Apply"));
	assert.deepEqual(screen.sent.map((each) => each.path), ["apply", "apply/cancel"], "tapping cancel posts to the cancel post");

	await show(facts([parts(true)], { apply: { state: "running", runs: 0, why: "", ended: null } }));
	assert.match(words(applyBlock), /Apply is running/, "the running turn says so");
	assert.deepEqual([button(applyBlock, "Apply").hidden, button(applyBlock, "Cancel Apply").hidden], [true, true], "and neither tap stands while it runs");

	await show(facts([parts(true)], { apply: { state: "ended", runs: 0, why: "", ended: { at: "2026-12-29 09:41", worked: false, last_lines: ["first of the last lines", "the disk is full"] } } }));
	assert.match(words(applyBlock), /Apply failed at 2026-12-29 09:41/, "the failed turn says how and when it ended");
	assert.match(words(applyBlock), /first of the last lines[\s\S]*the disk is full/, "with the installer's last lines under it");
	assert.ok(withClass(applyBlock, "apply-failed").length > 0, "the failed turn stands in the failure colour, not the plain colour");
	assert.equal(withClass(applyBlock, "apply-message")[0]?.textContent, "", "and the earlier \"Apply asked for.\" no longer stands beside the failure");
	assert.deepEqual([button(applyBlock, "Apply").hidden, button(applyBlock, "Cancel Apply").hidden], [false, true], "and Apply stands again to ask a new turn");

	await show(facts([parts(false)], { apply: { state: "ended", runs: 0, why: "", ended: { at: "2026-12-29 09:47", worked: true, last_lines: ["installer output"] } } }));
	assert.match(words(applyBlock), /Apply done at 2026-12-29 09:47/, "the successful turn says how and when it ended");
	assert.ok(withClass(applyBlock, "apply-done").length > 0, "the successful turn stands in the saved colour");
	assert.doesNotMatch(words(applyBlock), /installer output/, "without the installer's lines, which only a failure shows");
	assert.deepEqual(button(applyBlock, "Apply").hidden, true, "and no Apply stands once nothing is left unapplied");
	assert.doesNotMatch(words(blockOf(screen, "What install does beside packages")), /not applied yet/, "the setting's mark is gone with them");
});
