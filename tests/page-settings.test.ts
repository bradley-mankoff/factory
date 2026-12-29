/**
 * The Settings page's facts and posted changes (tests/page-settings-view.test.ts draws it):
 * every setting in the one list, a change saved only when allowed and confirmed where the
 * entry asks for it and only from the person, and the mistyped-value warnings the main
 * page and the Settings page each show in their own words.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import { installerDoes } from "./fixtures/stand-in-installer.ts";
import { asksOf, pause, servePage } from "./fixtures/page-server.ts";
import type { PageServer, SettingsData } from "./fixtures/page-server.ts";

const settingsData = async (page: PageServer): Promise<SettingsData> => promised<SettingsData>((await page.ask("/settings/data.json")).body);
const profileOf = (mac: ReturnType<typeof factoryHome>): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");
const epic = (id: string) => ({ id, title: `Epic ${id}`, issue_type: "epic", parent: `${id.split("-")[0]}-root` });

const timesInstalled = (mac: ReturnType<typeof factoryHome>): number => mac.log("installer").split("\n").filter(Boolean).length;

/** Polls the Settings facts until they hold what `find` looks for, and gives it; fails naming what never came. */
const waitForSettings = async <Found>(page: PageServer, what: string, find: (data: SettingsData) => Found | false | null | undefined): Promise<Found> => {
	for (let tries = 0; tries < 400; tries++) {
		const found = find(await settingsData(page));

		if (found) {return found;}

		await pause(0.05);
	}

	assert.fail(`the Settings facts never showed ${what}`);
};

/** Polls until `holds`, on the same clock as the facts above. */
const waitUntil = async (what: string, holds: () => boolean): Promise<void> => {
	for (let tries = 0; tries < 400; tries++) {
		if (holds()) {return;}

		await pause(0.05);
	}

	assert.fail(what);
};

/** A scratch project: its main checkout's own settings file holding the text given. */
const projectEnv = (folder: string, text: string): void => {
	mkdirSync(join(folder, ".archon"), { recursive: true });
	writeFileSync(join(folder, ".archon", ".env"), text);
};

void test("the Settings facts list every setting in the list, in its group, with what it takes, its default and when a change counts", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\nLANDING=pull-request\nSPEC_REVIEW=ask\n");
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	projectEnv(alpha, "FACTORY_LANDING=squash\nSPEC_REVIEW=ask\n");
	const page = await servePage(mac);

	const data = await settingsData(page);
	const listed = mac.run("factory", ["settings", "--json"]);
	assert.equal(listed.status, 0, listed.stderr || listed.stdout);
	assert.deepEqual(data.settings.map((each) => each.key), promised<Array<{ key: string }>>(listed.stdout).map((each) => each.key), "the screen's keys are the list's keys, so one added to the list appears with no other change");
	assert.deepEqual(data.pages.map((each) => [each.title, each.href, each.current]), [["Main", "../", false], ["Runs", "../runs/", false], ["Settings", "../settings/", true]]);

	const byKey = new Map(data.settings.map((each) => [each.key, each]));
	const runs = byKey.get("MAX_RUNS");
	assert.deepEqual(
		[runs?.name, runs?.group, runs?.value, runs?.allowed, runs?.default, runs?.effect],
		["Runs building at once", "Runs and checks", "2", "a whole number of at least 0", "4", "at once"],
	);
	assert.match(runs?.description ?? "", /How many Runs may build/);
	assert.deepEqual(byKey.get("PARTS")?.choices, ["commands", "login-jobs", "archon-web", "hub", "usage-app", "usage-page", "memory-app", "memory-page"]);
	assert.equal(byKey.get("LANDING")?.confirmation, "This changes how finished work reaches the base branch in every project with no landing of its own.");
	assert.deepEqual(byKey.get("LANDING")?.projects, [{ project: "alpha", value: "squash" }], "a setting some projects choose names each project that differs");
	assert.deepEqual(byKey.get("SPEC_REVIEW")?.projects, [], "a project following this Mac is not named among those that differ");
	const addons = byKey.get("ADDONS");
	assert.ok(addons?.addons?.some((each) => each.shipped) && addons?.addons?.some((each) => !each.shipped) === false, "the shipped add-ons stand beside this Mac's own, with their marks");
	const bare = await page.ask("/settings");
	assert.deepEqual([bare.status, bare.headers.location], [301, "settings/"], "the bare address goes to the page's own, as Runs does");
	assert.equal((await page.ask("/settings/")).status, 200);

	// The values a successful install ran with, noted through the settings module as the
	// installer notes them at its end; a change saved by hand afterwards then stands marked
	// in the facts this server serves, which is what the screen draws the mark from.
	const noted = spawnSync("python3", ["-I", "-S", "-c", 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.settings import record_applied, shell_values; record_applied(shell_values([], capture_applied=True)[2])', join(import.meta.dirname, "..", "bin")], { encoding: "utf8", env: { ...mac.env } });
	assert.equal(noted.status, 0, noted.stderr || noted.stdout);
	mac.profile("MAX_RUNS=2\nLANDING=pull-request\nSPEC_REVIEW=ask\nPARTS=commands\n");
	assert.equal((await settingsData(page)).settings.find((each) => each.key === "PARTS")?.not_applied, true, "the page's server hands the saved, not applied yet mark to the screen");
});

void test("a hand-written allowed value in another case or over several lines stands in the list's one form", async () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=p2\nCLAUDE=Yes\nDEMOS_SERVE=None\nBOARD_PORT=+3918\nPROTECTED_TARGETS='alpha:main\nbeta:main,develop'\nADDONS='npm:example/one managers\r\nnpm:example/two runs'\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);

	const byKey = new Map((await settingsData(page)).settings.map((each) => [each.key, each]));
	assert.deepEqual(
		[byKey.get("PRIORITY_FLOOR")?.value, byKey.get("CLAUDE")?.value, byKey.get("DEMOS_SERVE")?.value, byKey.get("BOARD_PORT")?.value, byKey.get("PROTECTED_TARGETS")?.value],
		["P2", "yes", "", "3918", "alpha:main beta:main,develop"],
		"each value the browser must show stands as the list keeps a saved value, never in a form its control cannot hold",
	);
	assert.equal(byKey.get("ADDONS")?.value, "npm:example/one managers\nnpm:example/two runs", "add-on lines from a file with Windows line endings stand with plain line breaks a text box reads back");
	assert.equal(byKey.get("CLAUDE")?.default, "no", "Claude not used is the default, shown as no in the list's own words");
	assert.deepEqual(byKey.get("CLAUDE")?.options, [["yes", "yes"], ["no", "no"]], "Whether Claude is used offers yes and no only, with no none beside no");
	assert.deepEqual(byKey.get("PRIORITY_FLOOR")?.options, [["", "none"], ["P0", "P0"], ["P1", "P1"], ["P2", "P2"], ["P3", "P3"], ["P4", "P4"]]);
	assert.equal(byKey.get("PRIORITY_FLOOR")?.warning ?? null, null, "none of these hand-written forms is a mistyped value");
});

void test("Whether Claude is used offers yes and no only, reads an empty or hand-typed none as no, and shows no once no is saved", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const claudeOf = async () => (await settingsData(page)).settings.find((each) => each.key === "CLAUDE");

	mac.profile("CLAUDE=\n");
	const empty = await claudeOf();
	assert.deepEqual(
		[empty?.value, empty?.default, empty?.allowed, empty?.options, empty?.warning],
		["no", "no", "yes or no", [["yes", "yes"], ["no", "no"]], null],
		"an empty Claude choice in the Profile reads as no, with yes and no the only choices",
	);
	const shown = mac.run("factory", ["settings", "CLAUDE", "--json"]);
	assert.equal(shown.status, 0, shown.stderr || shown.stdout);
	assert.deepEqual(
		[promised<{ value: string; default: string }>(shown.stdout).value, promised<{ value: string; default: string }>(shown.stdout).default],
		["no", "no"],
		"the terminal face of the same list shows no as the value and the default",
	);

	mac.profile("CLAUDE=None\n");
	assert.equal((await claudeOf())?.value, "no", "a hand-typed None reads as no");
	mac.profile("CLAUDE=none\n");
	assert.equal((await claudeOf())?.value, "no", "a hand-typed none reads as no");

	mac.profile("CLAUDE=yes\n");
	const savedNo = await page.act("/settings/save", { key: "CLAUDE", value: "no" });
	assert.deepEqual([savedNo.status, savedNo.message], [200, "Whether Claude is used is now no"], "saving no says no, never none");
	assert.equal((await claudeOf())?.value, "no", "no stands in the box after no is saved");

	mac.profile("CLAUDE=yes\n");
	const savedNone = await page.act("/settings/save", { key: "CLAUDE", value: "none" });
	assert.deepEqual([savedNone.status, savedNone.message], [200, "Whether Claude is used is now no"], "a saved none is the same no");
	assert.equal((await claudeOf())?.value, "no");
});

void test("an allowed change, a refused one, one from somebody else and one needing confirmation change the Profile only when allowed and confirmed", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);

	const allowed = await page.act("/settings/save", { key: "MAX_RUNS", value: "6" });
	assert.deepEqual([allowed.status, profileOf(mac)], [200, "MAX_RUNS=6\n"]);

	const refused = await page.act("/settings/save", { key: "MAX_RUNS", value: "many" });
	assert.deepEqual(
		[refused.status, refused.message, profileOf(mac)],
		[409, "'many' is not allowed for Runs building at once: it takes a whole number of at least 0", "MAX_RUNS=6\n"],
		"a value that is not allowed saves nothing, and the refusal names the setting in plain words, never its key",
	);

	const somebodyElse = await page.act("/settings/save", { key: "MAX_RUNS", value: "9" }, { Host: "evil.example" });
	assert.deepEqual([somebodyElse.status, /^only the person can change a setting from this page$/.test(somebodyElse.message), profileOf(mac)], [403, true, "MAX_RUNS=6\n"]);

	const unconfirmed = await page.act("/settings/save", { key: "ARCHON_HOME", value: "/elsewhere/archon" });
	assert.deepEqual(
		[unconfirmed.status, unconfirmed.message, profileOf(mac)],
		[409, "This moves the folder Runs and the Workflow library live in; Managers already open keep the old folder until they next start.", "MAX_RUNS=6\n"],
		"a risky setting first asks, in the entry's own words, and saves nothing",
	);
	const confirmed = await page.act("/settings/save", { key: "ARCHON_HOME", value: "/elsewhere/archon", confirmed: true });
	assert.deepEqual([confirmed.status, profileOf(mac)], [200, "MAX_RUNS=6\nARCHON_HOME=/elsewhere/archon\n"]);

	const back = await page.act("/settings/save", { key: "MAX_RUNS", default: true });
	assert.deepEqual([back.status, profileOf(mac)], [200, "ARCHON_HOME=/elsewhere/archon\n"], "returning a setting to its default removes its line");
});

void test("two mistyped values, one in the Profile and one in a project's own file, warn on the main page within one refresh and go once right, making no Notice and no Ask", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "5" });
	assert.deepEqual((await page.data()).setting_warnings, [], "the page stands built with nothing mistyped, its build cached for five seconds");

	mac.profile("MAX_RUNS=lots\n");
	projectEnv(alpha, "SPEC_REVIEW=slf\nFACTORY_CHECK=true\n");
	const warnings = (await page.data()).setting_warnings ?? [];
	assert.equal(warnings.length, 2, "one ask after the edits, inside the cache's five seconds, already warns");
	assert.deepEqual(warnings.map((each) => [each.name, each.key, each.href]), [
		["Runs building at once", "MAX_RUNS", "settings/#MAX_RUNS"],
		["Whether a Spec waits for review", "SPEC_REVIEW", "settings/#SPEC_REVIEW"],
	], "each warning links to its setting on the Settings page");
	const [macWarning, projectWarning] = warnings;
	assert.match(macWarning.warning, /^the Profile at ~\/\.config\/factory\/profile names 'lots', which is not allowed \(it takes a whole number of at least 0\); the last good value '4' is in use meanwhile/, "the Profile warning writes the home folder as ~");
	assert.ok(!macWarning.warning.includes(mac.home), "no scratch home path stands in the Profile warning");
	assert.doesNotMatch(macWarning.warning, /MAX_RUNS/, "the main page's warning names no key");
	assert.match(projectWarning.warning, /^alpha \(~\/projects\/alpha\/\.archon\/\.env\) names 'slf', which is not allowed \(it takes ask, self\); this Mac's value 'ask' is in use meanwhile/, "the project's warning names the project under ~, what its file holds, what is allowed and what is in use");
	assert.ok(!projectWarning.warning.includes(mac.home), "no scratch home path stands in the project's warning");
	assert.doesNotMatch(projectWarning.warning, /SPEC_REVIEW/, "nor does a project's warning on the main page");

	const settings = await settingsData(page);
	const byKey = new Map(settings.settings.map((each) => [each.key, each]));
	assert.match(byKey.get("MAX_RUNS")?.warning ?? "", /names MAX_RUNS='lots'/, "on the Settings page the warning also names its key, to correct the file by hand");
	assert.deepEqual(byKey.get("SPEC_REVIEW")?.projects, [], "a project whose mistyped choice was never read before is not among those that differ");
	assert.equal(byKey.get("SPEC_REVIEW")?.project_warnings.length, 1);
	assert.match(byKey.get("SPEC_REVIEW")?.project_warnings[0]?.warning ?? "", /names SPEC_REVIEW='slf'/, "shown from the projects' warnings list");
	assert.deepEqual(asksOf(await page.data(), "alpha"), [], "no Ask is made by a warning");
	const notices = join(mac.factory, "notices");
	assert.deepEqual(existsSync(notices) ? readdirSync(notices) : [], [], "no Notice is sent by a warning");

	mac.profile("MAX_RUNS=3\n");
	projectEnv(alpha, "SPEC_REVIEW=self\nFACTORY_CHECK=true\n");
	assert.deepEqual((await page.data()).setting_warnings, [], "one ask after the corrections, still inside the cache, and each warning is gone");
	assert.deepEqual((await settingsData(page)).settings.find((each) => each.key === "SPEC_REVIEW")?.projects, [{ project: "alpha", value: "self" }], "the corrected project choice then stands among those that differ");
});

void test("a Profile that cannot be read at all warns once at the top of the main page covering every setting, beside a mistyped project choice, and goes once the file is right", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "5" });
	assert.deepEqual((await page.data()).setting_warnings, [], "the page stands built with nothing mistyped");

	// An unclosed quote mark: the shell cannot read the Profile at all, so every
	// setting stands on its last good value or its default, and the main page says
	// so once instead of once per setting, as the Settings page still does beside each.
	mac.profile('MAX_RUNS=3\nGIT_NAME="Ann\n');
	projectEnv(alpha, "SPEC_REVIEW=slf\nFACTORY_CHECK=true\n");
	const warnings = (await page.data()).setting_warnings ?? [];
	assert.equal(warnings.length, 2, "one warning for this Mac's file and one for the project's choice");
	const [profileWarning, projectWarning] = warnings;
	assert.match(profileWarning.warning, /^the Profile at ~\/.config\/factory\/profile is not a shell file the shell can read \(.*, so every setting stands on its last good value, or its default where none was noted, until the file is right$/, "the one warning names the file and the trouble and covers every setting");
	assert.deepEqual([profileWarning.name, profileWarning.href], ["Settings", "settings/"], "the warning links to the Settings page");
	assert.doesNotMatch(profileWarning.warning, /is in use meanwhile/, "no one setting's warning stands in its place");
	assert.doesNotMatch(profileWarning.warning, /MAX_RUNS/, "the main page's warning names no key");
	assert.match(projectWarning.warning, /^alpha \(~\/projects\/alpha\/.archon\/.env\) names 'slf', which is not allowed \(it takes ask, self\)/, "the mistyped project choice is still named beside that sentence");
	assert.doesNotMatch(projectWarning.warning, /SPEC_REVIEW/, "nor does a project's warning on the main page name its key");

	const settings = await settingsData(page);
	const byKey = new Map(settings.settings.map((each) => [each.key, each]));
	assert.match(byKey.get("MAX_RUNS")?.warning ?? "", /is not a shell file the shell can read/, "the Settings page still warns beside the setting");
	assert.match(byKey.get("MAX_RUNS")?.warning ?? "", /is in use meanwhile/, "with that setting's own value in use");
	assert.match(byKey.get("GIT_NAME")?.warning ?? "", /is in use meanwhile/, "and so does every other setting there");

	mac.profile("MAX_RUNS=3\n");
	projectEnv(alpha, "SPEC_REVIEW=self\nFACTORY_CHECK=true\n");
	assert.deepEqual((await page.data()).setting_warnings, [], "once the file and the project's file are right, no warning stands");
});

void test("a warning names a folder value under ~ in the value it holds, the last good value and the default", async () => {
	const mac = factoryHome();
	const page = await servePage(mac);
	const byKeyOf = async () => new Map((await settingsData(page)).settings.map((each) => [each.key, each]));

	mac.profile("LIBRARY=~/lib\nLANDING=~/abc\n");
	const held = (await byKeyOf()).get("LANDING")?.warning ?? "";
	assert.match(held, /the Profile at ~\/\.config\/factory\/profile names LANDING='~\/abc'/, "the value the file holds writes its home folder as ~, though the shell expanded it");
	assert.ok(!held.includes(mac.home), "no full home path stands in the held value");

	mac.profile('LIBRARY=~/lib\nGIT_NAME="Ann\n');
	const unreadable = await byKeyOf();
	assert.match(unreadable.get("LIBRARY")?.warning ?? "", /the last good value '~\/lib' is in use meanwhile/, "the last good folder value writes ~");
	assert.match(unreadable.get("CHAINS")?.warning ?? "", /'~\/\.config\/factory\/chains\.json' is in use meanwhile/, "a folder default writes ~");
	assert.match(unreadable.get("ARCHON_HOME")?.warning ?? "", /'~\/\.local\/share\/factory\/archon' is in use meanwhile/);
	assert.match(unreadable.get("PROJECTS_DIR")?.warning ?? "", /'~\/Projects' is in use meanwhile/);

	for (const key of ["LIBRARY", "CHAINS", "ARCHON_HOME", "PROJECTS_DIR"]) {
		const warning = unreadable.get(key)?.warning ?? "";
		assert.ok(warning.startsWith("the Profile at ~/.config/factory/profile ") && !warning.includes(mac.home), `${key}: the warning writes the home folder as ~ in the file's path and in its value alike`);
	}

	const shown = mac.run("factory", ["settings", "LIBRARY"]);
	assert.equal(shown.status, 0, shown.stderr || shown.stdout);
	const warningLine = shown.stdout.split("\n").find((line) => line.includes("Warning:")) ?? "";
	assert.match(warningLine, /'~\/lib' is in use meanwhile/, "the terminal warning says the same ~ value");
	assert.ok(!warningLine.includes(mac.home), "no full home path stands in the terminal warning");
});

void test("mistyped warnings write the home folder as ~ also with a home folder reached through a link", async () => {
	const mac = factoryHome();
	const alpha = mac.project("abcdefghijkl", { beads: [epic("abcdefghijkl-1")] });
	mac.profile("MAX_RUNS=lots\n");
	projectEnv(alpha, "SPEC_REVIEW=slf\nFACTORY_CHECK=true\n");
	const link = join(dirname(mac.home), "home-link");
	symlinkSync(mac.home, link);
	const page = await servePage(mac, { HOME: link });

	const warnings = (await page.data()).setting_warnings ?? [];
	assert.equal(warnings.length, 2);
	const [macWarning, projectWarning] = warnings;
	assert.match(macWarning.warning, /^the Profile at ~\/\.config\/factory\/profile names 'lots'/, "the Profile sentence stands under ~ with the home reached through a link");
	assert.match(projectWarning.warning, /^abcdefghijkl \(~\/projects\/abcdefghijkl\/\.archon\/\.env\) names 'slf'/, "the project's sentence stands under ~ though its folder was resolved through the link");

	for (const warning of [macWarning.warning, projectWarning.warning]) {
		assert.ok(!warning.includes(mac.home) && !warning.includes(link), "neither the real nor the linked home path stands in a warning");
	}

	const listed = mac.run("factory", ["settings", "--json"], { env: { HOME: link } });
	assert.equal(listed.status, 0, listed.stderr || listed.stdout);
	const entries = promised<Array<{ key: string; warning: string | null; project_warnings: Array<{ warning: string }> }>>(listed.stdout);
	assert.match(entries.find((each) => each.key === "MAX_RUNS")?.warning ?? "", /the Profile at ~\/\.config\/factory\/profile names MAX_RUNS='lots'/, "the terminal says the same ~ sentence as the page");
	assert.match(entries.find((each) => each.key === "SPEC_REVIEW")?.project_warnings[0]?.warning ?? "", /\(~\/projects\/abcdefghijkl\/\.archon\/\.env\) names SPEC_REVIEW='slf'/, "and for a project's own file");
});

void test("a posted Apply asks for one upkeep turn, a second while it runs starts nothing, and how it ended still shows after the page's server has restarted", async () => {
	const mac = factoryHome();
	mac.env.FACTORY_UPKEEP_LOOK_SECONDS = "0.1";
	mac.project("alpha", { beads: [epic("alpha-1")] });
	installerDoes(mac, "sleep 4");
	const page = await servePage(mac);

	const asked = await page.act("/settings/apply", {});

	assert.deepEqual([asked.status, /Apply asked for/.test(asked.message)], [200, true], "the posted Apply asks for one turn");
	const running = await waitForSettings(page, "Apply running", (data) => data.apply?.state === "running" && data.apply);

	assert.equal(running.state, "running");
	const again = await page.act("/settings/apply", {});

	assert.deepEqual([again.status, /already running/.test(again.message)], [200, true], "a second Apply while it runs starts nothing");

	const ended = await waitForSettings(page, "Apply done", (data) => data.apply?.state === "ended" && data.apply.ended?.worked && data.apply);

	assert.match(ended.ended?.at ?? "", /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, "and says when it ended");
	await pause(0.3);
	assert.deepEqual([ended.ended?.worked, timesInstalled(mac)], [true, 1], "the one asking installed once, and no second install followed it");

	await page.stop();
	const restarted = await servePage(mac);
	const afterRestart = await settingsData(restarted);

	assert.deepEqual([afterRestart.apply?.state, afterRestart.apply?.ended?.worked, afterRestart.apply?.ended?.at], ["ended", true, ended.ended?.at], "how the turn ended still shows after the page's server has restarted");
});

void test("a waiting Apply shows how many builds it waits for and why, a posted cancel drops it while it waits and it never runs, and both posts are refused from anyone but the person", async () => {
	const mac = factoryHome();
	mac.env.FACTORY_UPKEEP_LOOK_SECONDS = "0.1";
	mac.profile("PARTS=commands\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	installerDoes(mac, "exit 0", "it brings another Archon");
	mac.runs([{ id: "run-1", status: "running" }]);
	const page = await servePage(mac);

	const asked = await page.act("/settings/apply", {});

	assert.deepEqual([asked.status, /Apply asked for/.test(asked.message)], [200, true]);
	const waiting = await waitForSettings(page, "Apply waiting for one Run, because it brings another Archon", (data) => data.apply?.state === "waiting" && data.apply.runs === 1 && data.apply);

	assert.deepEqual([waiting.runs, waiting.why], [1, "it brings another Archon"], "the screen's facts say what the upkeep module says, and nothing of its own");

	const somebodyElse = await page.act("/settings/apply", {}, { Host: "evil.example" });

	assert.deepEqual([somebodyElse.status, somebodyElse.message], [403, "only the person can apply settings from this page"], "an Apply from anyone but the person is refused");
	const cancelFromElsewhere = await page.act("/settings/apply/cancel", {}, { Host: "evil.example" });

	assert.deepEqual([cancelFromElsewhere.status, cancelFromElsewhere.message], [403, "only the person can cancel applying settings from this page"], "and so is a cancel from anyone but the person");
	assert.equal((await settingsData(page)).apply?.state, "waiting", "and neither refusal dropped or started anything");

	const again = await page.act("/settings/apply", {});

	assert.deepEqual([again.status, /already waiting/.test(again.message)], [200, true], "a second Apply while it waits starts nothing");
	assert.deepEqual(promised<{ waiting: Array<string> }>(mac.run("factory", ["upkeep", "--json"]).stdout).waiting, ["apply"], "the one waiting turn stands once");

	const dropped = await page.act("/settings/apply/cancel", {});

	assert.deepEqual([dropped.status, /dropped/.test(dropped.message)], [200, true], "the posted cancel drops it while it waits");
	await waitForSettings(page, "no Apply waiting", (data) => data.apply?.state === "none" && data);
	mac.runs([]);
	await waitUntil("no start is held back", () => !existsSync(join(mac.factory, "run-queue.held")));
	assert.equal(timesInstalled(mac), 0, "the dropped Apply never ran");

	const nothing = await page.act("/settings/apply/cancel", {});

	assert.deepEqual([nothing.status, /not waiting/.test(nothing.message)], [409, true], "a cancel with nothing waiting says so and drops nothing");
});

void test("a failed Apply's last lines still show after the page's server has restarted", async () => {
	const mac = factoryHome();
	mac.env.FACTORY_UPKEEP_LOOK_SECONDS = "0.1";
	mac.project("alpha", { beads: [epic("alpha-1")] });
	installerDoes(mac, "echo the disk is full >&2\nexit 1");
	const page = await servePage(mac);

	assert.equal((await page.act("/settings/apply", {})).status, 200);
	const failed = await waitForSettings(page, "Apply failed", (data) => data.apply?.state === "ended" && data.apply.ended && !data.apply.ended.worked && data.apply);

	assert.match(failed.ended?.last_lines.join("\n") ?? "", /the disk is full/, "the failed turn keeps the installer's last lines");

	await page.stop();
	const restarted = await servePage(mac);
	const afterRestart = await settingsData(restarted);

	assert.deepEqual([afterRestart.apply?.state, afterRestart.apply?.ended?.worked, afterRestart.apply?.ended?.at, afterRestart.apply?.ended?.last_lines], ["ended", false, failed.ended?.at, failed.ended?.last_lines], "how it failed still shows after the page's server has restarted");
});

void test("an Apply left named as running by a turn that died shows as cut short when somebody looks at the Settings page", async () => {
	const mac = factoryHome();
	mac.profile("PARTS=commands\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	writeFileSync(join(mac.factory, "upkeep.json"), JSON.stringify({ waiting: [], waits_for: {}, running: "apply", ended: {} }));
	const page = await servePage(mac);

	const cutShort = await waitForSettings(page, "Apply cut short", (data) => data.apply?.state === "ended" && data.apply.ended && !data.apply.ended.worked && data.apply);

	assert.match(cutShort.ended?.last_lines.join("\n") ?? "", /cut short/, "and says the turn ended before the installer finished");
});
