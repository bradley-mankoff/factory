/**
 * Which projects are going, which go next, and what setting one going does (factory_core/waking.py):
 * `factory motion`, `wake`, `pause`, `resume`, `out-of-work` and `stuck`, run as commands on a
 * person's home. What a wake sends is read where its Project Manager would read it, in its Notices.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, test } from "node:test";
import { factoryHome, promised, root } from './fixtures/factory-home.ts';
import type { Bead, Home } from './fixtures/factory-home.ts';

const ready: Array<Bead> = [{ id: "a-1", title: "something to build" }];

/** An open Epic at P0 with ready work under it. */
const p0Epic = (id: string): Array<Bead> => [{ id, issue_type: "epic", priority: 0 }, { id: `${id}-work`, title: "something to build" }];

/** A project whose Project Manager runs and is idle, so a line sent to it is left at once. */
const withManager = (mac: Home, name: string, options: Parameters<Home["project"]>[1] = {}): string => {
	const folder = mac.project(name, { beads: ready, ...options });
	mac.manager(`pm-${name}`, { role: "pm", folder, state: "idle" });

	return folder;
};

const noticesOf = (mac: Home, name: string): string => {
	const file = join(mac.factory, "notices", `pm-${name}.md`);

	return existsSync(file) ? readFileSync(file, "utf8") : "";
};

/** How many times a project's Manager was told to get to work. */
const timesTold = (mac: Home, name: string): number => noticesOf(mac, name).split("Get to work").length - 1;

/** Waits for what a program running by itself brings about, for at most thirty seconds. */
const until = async (holds: () => boolean): Promise<void> => {
	for (let tries = 0; tries < 300 && !holds(); tries += 1) {await pause(100);}
};

/** Whether a `factory wake` started by itself is still going. */
const wakeStillGoing = (): boolean => execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8" }).includes(`${join(root, "bin", "factory")} wake`);

// A handing on outlives the command that began it. It must end before its home is taken away, or it writes into a folder being removed.
afterEach(async () => {
	await until(() => !wakeStillGoing());
});

const callsOf = (mac: Home, name: string): number => mac.log(name).split("\n").filter(Boolean).length;

/** Runs several `factory` commands at the same moment, and gives what each printed. */
const atOnce = async (mac: Home, commands: Array<Array<string>>): Promise<Array<string>> => Promise.all(commands.map(async (args) => new Promise<string>((resolve) => {
	const child = spawn(join(root, "bin", "factory"), args, { cwd: mac.home, env: mac.env, stdio: ["ignore", "pipe", "inherit"] });
	let printed = "";
	child.stdout.on("data", (text) => {printed += String(text);});
	child.on("close", () => {resolve(printed);});
})));

const outOfWorkNews = (mac: Home): Array<string> => mac.run("factory", ["news", "--peek"]).stdout.split("\n").filter((line) => line.includes("out-of-work"));

type Motion = { count: number; free: number; limit: number; paused: string | null; projects: Array<{ project: string; reasons: Array<string> }> };

const motion = (mac: Home): Motion => promised<Motion>(mac.run("factory", ["motion", "--json"]).stdout);

void test("a project holds a place while a Run of it is going or waiting or its Manager works, and an idle Epic Manager alone holds none", () => {
	const mac = factoryHome();
	mac.project("builds");
	mac.project("waits");
	mac.project("pausedp");
	const led = mac.project("led");
	const busy = withManager(mac, "busy");
	withManager(mac, "idle");
	const legacy = mac.project("legacyp");
	mac.manager("em-led-1", { role: "em", epic: "led-1", folder: led, state: "idle" });
	mac.manager("em-busy-1", { role: "em", epic: "busy-1", folder: busy, state: "working" });
	mac.manager("eo-legacyp-legacyp-1", { role: "eo", epic: "legacyp-1", folder: legacy, state: "working" });
	mac.runs([
		{ id: "r1", status: "running", codebase_name: "person/builds" },
		{ id: "r2", status: "pending", codebase_name: "person/waits" },
		{ id: "r3", status: "completed", codebase_name: "person/idle" },
		{ id: "r4", status: "paused", codebase_name: "person/pausedp" },
	]);

	const now = motion(mac);

	assert.deepEqual(now.projects.map(({ project, reasons }) => [project, reasons]), [
		["builds", ["a Run is going"]],
		["busy", ["an Epic Manager is working"]],
		["legacyp", ["an Epic Manager is working"]],
		["pausedp", ["a Run is paused"]],
		["waits", ["a Run is waiting to start"]],
	], "led, with only an idle Epic Manager and no build going or waiting, holds no place; a Manager still under its pre-rename eo role holds one the same way while it works");
	assert.equal(now.limit, 4);
	assert.equal(now.free, 0);
});

void test("a project holds a place while a build of it waits in the Run queue, and an unreadable queue reads as missing", () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=0\n");
	const folder = mac.project("queued", { beads: [{ id: "queued-epic", issue_type: "epic", priority: 0 }, { id: "queued-1", title: "something to build" }] });
	const archon = join((mac.env.PATH ?? "").split(":")[0] ?? "", "archon");

	const asked = mac.run("run-slots", ["--", archon, "workflow", "run", "factory-build", "--detach", "em-queued-queued-epic \u00b7 queued-1"], {
		cwd: folder,
		env: { FACTORY_RUN_SPACING_SECONDS: "0" },
	});

	assert.equal(asked.status, 0, asked.stderr);
	assert.deepEqual(promised<{ waiting: Array<{ bead: string }> }>(mac.run("factory", ["runs", "--json"]).stdout).waiting.map((each) => each.bead), ["queued-1"], "the start waits in the queue");

	assert.deepEqual(motion(mac).projects, [{ project: "queued", reasons: ["a Run is waiting to start"], in_motion: true, runs_in_motion: 1 }], "a queued build holds its project's place");

	const requests = join(mac.factory, "run-requests");
	chmodSync(requests, 0o000);
	const blind = mac.run("factory", ["motion", "--json"]);
	chmodSync(requests, 0o700);

	assert.notEqual(blind.status, 0, "an unreadable queue is missing, never no starts waiting");
	assert.match(blind.stderr, /which Runs are going or waiting could not be read/, "and it is said");
	assert.doesNotMatch(blind.stderr, /Archon could not be read/, "the unreadable queue is not blamed on Archon");
});

void test("a start the Run queue hands to Archon between the two reads of places still holds its project's place", () => {
	// places reads what waits before what is going (as building._advance does), so a start
	// handed off between the reads stands in one list or the other. The stand-in Archon below
	// is that hand-off: at the first listing of what is going it takes the queued request
	// away, as the queue does when it starts one, and answers with no Run listed yet. Read
	// going first, that sequence loses the start from both lists and the place with it.
	const mac = factoryHome();
	mac.profile("MAX_RUNS=0\n");
	const folder = mac.project("raced", { beads: [{ id: "raced-epic", issue_type: "epic", priority: 0 }, { id: "raced-1", title: "something to build" }] });
	const binDir = (mac.env.PATH ?? "").split(":")[0] ?? "";
	const archon = join(binDir, "archon");

	const asked = mac.run("run-slots", ["--", archon, "workflow", "run", "factory-build", "--detach", "em-raced-raced-epic \u00b7 raced-1"], {
		cwd: folder,
		env: { FACTORY_RUN_SPACING_SECONDS: "0" },
	});

	assert.equal(asked.status, 0, asked.stderr);
	assert.deepEqual(promised<{ waiting: Array<{ bead: string }> }>(mac.run("factory", ["runs", "--json"]).stdout).waiting.map((each) => each.bead), ["raced-1"], "the start waits in the queue before the look");

	const realArchon = join(binDir, "archon-real");
	writeFileSync(realArchon, readFileSync(archon, "utf8"));
	chmodSync(realArchon, 0o755);
	rmSync(archon);
	writeFileSync(archon, [
		"#!/usr/bin/env python3",
		"import glob, os, sys",
		"if 'pending' in sys.argv[1:]:",
		"    requests = os.path.join(os.environ['HOME'], '.local', 'share', 'factory', 'run-requests')",
		"    [os.unlink(each) for each in glob.glob(os.path.join(requests, '*.json'))]",
		`os.execv(${JSON.stringify(realArchon)}, ['archon'] + sys.argv[1:])`,
		"",
	].join("\n"));
	chmodSync(archon, 0o755);

	assert.deepEqual(motion(mac).projects, [{ project: "raced", reasons: ["a Run is waiting to start"], in_motion: true, runs_in_motion: 1 }], "the handed-off start holds its project's place");
	assert.deepEqual(promised<{ waiting: Array<unknown> }>(mac.run("factory", ["runs", "--json"]).stdout).waiting, [], "the queue no longer holds the start: it was handed off during the look");
});

void test("a wake fills the free places in the person's order, and leaves out what should not go", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\nMAX_PROJECTS=3\n");
	mac.project("going");
	mac.runs([{ id: "r1", status: "running", codebase_name: "person/going" }]);
	withManager(mac, "second", { priority: 1, due: "2027-02-01T00:00:00Z" });
	withManager(mac, "first", { priority: 1, due: "2027-01-01T00:00:00Z" });
	withManager(mac, "third", { priority: 2 });
	withManager(mac, "nothing-ready", { priority: 0, beads: [{ id: "n-1", waits_for: ["n-2"] }, { id: "n-2", status: "in_progress" }] });
	withManager(mac, "paused", { priority: 0, state: "paused" });
	withManager(mac, "below-the-floor", { priority: 3 });

	const woken = mac.run("factory", ["wake"]);

	assert.equal(woken.status, 0, woken.stderr);
	assert.equal(woken.stdout, "first was set going: ready work\nsecond was set going: ready work\n");
	assert.match(noticesOf(mac, "first"), /Get to work, on the person's word/);

	for (const name of ["third", "nothing-ready", "paused", "below-the-floor"]) {assert.equal(noticesOf(mac, name), "", name);}

	assert.equal(mac.run("factory", ["wake"]).stdout, "nothing to set going: no place is free, or no project has anything ready\n");
});

void test("a P3 project with an open P0 Epic is not set going while the floor is P2", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\nMAX_PROJECTS=1\n");
	withManager(mac, "urgent", { priority: 3, beads: p0Epic("urgent-1") });
	withManager(mac, "ordinary", { priority: 1 });

	assert.equal(mac.run("factory", ["wake", "--dry-run"]).stdout, "ordinary would go next: ready work\n");
});

void test("with no floor a P3 project with an open P0 Epic stands behind a P2 project, though its due date is earlier", () => {
	const mac = factoryHome();
	mac.profile("MAX_PROJECTS=1\n");
	withManager(mac, "urgent", { priority: 3, due: "2027-01-01T00:00:00Z", beads: p0Epic("urgent-1") });
	withManager(mac, "ordinary", { priority: 2, due: "2027-02-01T00:00:00Z" });

	assert.equal(mac.run("factory", ["wake", "--dry-run"]).stdout, "ordinary would go next: ready work\n");
});

void test("with no limit every project that has work goes, and the settings list says so", () => {
	const mac = factoryHome();
	assert.match(mac.run("factory", ["settings", "MAX_PROJECTS", "none"]).stdout, /none/);

	for (const name of ["one", "two", "three", "four", "five"]) {withManager(mac, name);}

	assert.equal(mac.run("factory", ["wake"]).stdout.trim().split("\n").length, 5);
	assert.deepEqual([motion(mac).limit, motion(mac).free], [null, null]);
	mac.run("factory", ["settings", "MAX_PROJECTS", "--default"]);
	assert.equal(motion(mac).limit, 4);
});

void test("an empty project limit line means no limit, and a missing line gives the default", () => {
	const mac = factoryHome();
	mac.profile("MAX_PROJECTS=6\n");
	assert.equal(motion(mac).limit, 6, "the good project limit counts before the line is emptied");

	mac.profile("MAX_PROJECTS=\n");
	assert.equal(motion(mac).limit, null, "an emptied project limit line is no limit, though 6 was read before");

	mac.profile('MAX_PROJECTS=""\n');
	assert.equal(motion(mac).limit, null, "a quoted emptied project limit line is no limit too");

	mac.profile("MAX_RUNS=4\n");
	assert.equal(motion(mac).limit, 4, "a missing project limit line still gives the default");
});

void test("a project with an answer nobody acted on goes though no Bead is ready", () => {
	const mac = factoryHome();
	withManager(mac, "answered", { beads: [{ id: "a-1", status: "in_progress", labels: ["answered"] }] });

	assert.equal(mac.run("factory", ["wake"]).stdout, "answered was set going: an answer waits to be acted on\n");
});

void test("with 0 projects going at once a wake sets none going by itself, those going carry on, and one named still starts", () => {
	const mac = factoryHome();
	mac.profile("MAX_PROJECTS=0\n");
	mac.project("going");
	mac.runs([{ id: "r1", status: "running", codebase_name: "person/going" }]);
	withManager(mac, "ready-one");
	withManager(mac, "ready-two");

	const woken = mac.run("factory", ["wake"]);
	assert.equal(woken.status, 0, woken.stderr);
	assert.equal(woken.stdout, "nothing to set going: no place is free, or no project has anything ready\n");
	assert.deepEqual([noticesOf(mac, "ready-one"), noticesOf(mac, "ready-two")], ["", ""], "no project is set going by itself");
	assert.deepEqual([motion(mac).limit, motion(mac).free, motion(mac).projects.map(({ project }) => project)], [0, 0, ["going"]], "the project already going still holds its place and carries on");

	assert.equal(mac.run("factory", ["wake", "ready-one"]).stdout, "ready-one was set going: the person named it\n");
	assert.match(noticesOf(mac, "ready-one"), /Get to work/);
	assert.equal(noticesOf(mac, "ready-two"), "", "and the other ready project is still not set going");
});

void test("a project named goes whatever the limit, the floor or a pause says", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P1\nMAX_PROJECTS=1\n");
	mac.project("going");
	mac.runs([{ id: "r1", status: "running", codebase_name: "person/going" }]);
	withManager(mac, "named", { priority: 4, beads: [] });
	mac.run("factory", ["pause", "a test"]);

	assert.equal(mac.run("factory", ["wake"]).stdout, "nothing was set going: the Factory is paused (a test)\n");
	assert.equal(mac.run("factory", ["wake", "named"]).stdout, "named was set going: the person named it\n");
	assert.match(noticesOf(mac, "named"), /Get to work/);
	assert.equal(motion(mac).paused, "a test");

	mac.run("factory", ["resume"]);
	assert.equal(motion(mac).paused, null);

	const unknown = mac.run("factory", ["wake", "nowhere"]);
	assert.equal(unknown.status, 1);
	assert.match(unknown.stderr, /no project named nowhere/);
});

void test("a named wake of a listed linked checkout opens its Project Manager in that checkout, though it never ran", () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const linked = join(mac.home, "projects", "app-two");
	mac.git(folder, "worktree", "add", "-q", "--detach", linked);
	mkdirSync(join(linked, ".beads"), { recursive: true });
	writeFileSync(join(linked, ".beads", "stand-in.json"), JSON.stringify([{ id: "app-two-root", title: "app-two", issue_type: "epic", status: "open", priority: 2, labels: ["project-root"] }]));
	mac.listed([folder, linked]);
	mac.panesRun();

	const woken = mac.run("factory", ["wake", "app-two"], { env: { FACTORY_TELL_PM_START_SECONDS: "5" } });

	assert.equal(woken.status, 0, woken.stderr);
	assert.equal(woken.stdout, "app-two was set going: the person named it\n");
	assert.match(noticesOf(mac, "app-two"), /Get to work/);
	assert.equal(mac.started("pm-app-two").folder, realpathSync(linked), "pm-app-two was started in the linked checkout");
	assert.equal(mac.log("herdr").split("\n").some((line) => /^(?:workspace|tab) focus/.test(line)), false, "herdr was asked for no focus call");
});

void test("a wake whose read of ready work is cut off says so, and not that nothing is ready", () => {
	const mac = factoryHome();
	const folder = mac.project("one", { beads: ready });
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ ready: 30 }));

	const answer = mac.run("factory", ["wake"], { env: { FACTORY_WAKE_READ_TIMEOUT_SECONDS: "3" } });

	assert.match(answer.stdout, /a read did not answer in time/);
});

void test("a wake whose report-pm never answers ends within the limit, says no answer came, and sets nobody going", () => {
	// herdr behind report-pm's tell-pm sleeps half a minute on every call, so no answer
	// comes back. The shortened limit ends the wake within it rather than holding it.
	const mac = factoryHome();
	mac.project("one", { beads: ready });
	mac.stand("herdr-slow", "30");

	const at = Date.now();
	const woken = mac.run("factory", ["wake", "one"], { env: { FACTORY_TELL_TIMEOUT_SECONDS: "2" } });

	assert.ok(Date.now() - at < 15_000, "the wake ended within the limit, not for herdr's half minute");
	assert.notEqual(woken.status, 0, woken.stdout);
	assert.match(woken.stderr, /one was not set going: .*did not answer within 2 seconds/, "standard error says no answer came within the limit");
	assert.doesNotMatch(woken.stdout, /was set going/, "the project was never said to be set going");
});

void test("when Archon cannot be read nothing is set going, and no count is given", () => {
	const mac = factoryHome();
	withManager(mac, "one");
	mac.stand("archon-broken", "");

	for (const verb of ["wake", "motion"]) {
		const answer = mac.run("factory", [verb]);
		assert.equal(answer.status, 1, verb);
		assert.match(answer.stderr, /which Runs are going or waiting could not be read/, verb);
	}

	assert.equal(noticesOf(mac, "one"), "");
});

void test("a project out of work says so once, and its place goes to the next one", async () => {
	const mac = factoryHome();
	const done = mac.project("done", { beads: [{ id: "d-1", status: "closed" }] });
	withManager(mac, "next");

	assert.equal(mac.run("factory", ["out-of-work", "--project", done]).status, 0);

	await until(() => noticesOf(mac, "next") !== "");
	assert.match(noticesOf(mac, "next"), /Get to work/);

	mac.run("factory", ["out-of-work", "--project", done]);
	const told = outOfWorkNews(mac);
	assert.equal(told.length, 1);
	assert.match(told[0] ?? "", /done is out of work/);
});

void test("factory resume sets the next project going when a place is free", async () => {
	const mac = factoryHome();
	withManager(mac, "next");
	mac.run("factory", ["pause"]);

	assert.equal(mac.run("factory", ["resume"]).status, 0);
	await until(() => noticesOf(mac, "next") !== "");

	assert.match(noticesOf(mac, "next"), /Get to work/);
});

void test("a project that ran out of work while the Factory was paused hands its place on at the end of a later turn", async () => {
	const mac = factoryHome();
	mac.profile("MAX_PROJECTS=1\n");
	const done = mac.project("done", { beads: [] });
	withManager(mac, "next");
	mac.runs([{ id: "r1", status: "running", codebase_name: "person/done" }]);
	mac.run("factory", ["pause"]);
	mac.run("factory", ["out-of-work", "--project", done]);
	mac.run("factory", ["resume"]);
	// The resume finds the one place taken, so only the later turn can hand it on.
	await until(() => !wakeStillGoing());
	assert.equal(noticesOf(mac, "next"), "");
	mac.runs([]);

	mac.run("factory", ["out-of-work", "--project", done]);
	await until(() => noticesOf(mac, "next") !== "");

	assert.match(noticesOf(mac, "next"), /Get to work/);
	assert.equal(outOfWorkNews(mac).length, 1);
});

void test("a project that ran out of work while Archon did not answer hands its place on at the end of a later turn", async () => {
	const mac = factoryHome();
	const done = mac.project("done", { beads: [] });
	withManager(mac, "next");
	mac.stand("archon-broken", "");
	mac.run("factory", ["out-of-work", "--project", done]);
	await until(() => !wakeStillGoing());
	assert.ok(callsOf(mac, "archon") > 0, "the handing-on asked Archon, which did not answer");
	assert.equal(noticesOf(mac, "next"), "");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));

	mac.run("factory", ["out-of-work", "--project", done]);
	await until(() => noticesOf(mac, "next") !== "");

	assert.match(noticesOf(mac, "next"), /Get to work/);
	assert.equal(outOfWorkNews(mac).length, 1);
});

void test("while Archon hangs on a handing-on, a named project still goes at once, and a later turn hands on the next place", async () => {
	const mac = factoryHome();
	mac.profile("MAX_PROJECTS=2\n");
	const done = mac.project("done", { beads: [] });
	withManager(mac, "next");
	withManager(mac, "later");
	// Longer than `until` waits, so only the wake's own read limit can end it in time.
	mac.stand("archon-runs-slow", "120");
	const bounds = { FACTORY_WAKE_READ_TIMEOUT_SECONDS: "12", FACTORY_WAKE_TIMEOUT_SECONDS: "12" };
	mac.run("factory", ["out-of-work", "--project", done], { env: bounds });
	await until(() => callsOf(mac, "archon") > 0);

	const named = mac.run("factory", ["wake", "next"], { env: bounds });
	assert.equal(named.status, 0, named.stderr);
	assert.match(noticesOf(mac, "next"), /Get to work/);
	assert.equal(wakeStillGoing(), true, "the handing-on still waits on Archon, and the named wake did not wait for it");

	await until(() => !wakeStillGoing());
	assert.equal(wakeStillGoing(), false, "the handing-on ended at its read limit, long before Archon answered after 120 seconds");
	assert.equal(noticesOf(mac, "later"), "", "the handing-on that gave up set nobody going");
	mac.run("factory", ["out-of-work", "--project", done], { env: bounds });
	await until(() => noticesOf(mac, "later") !== "");

	assert.match(noticesOf(mac, "later"), /Get to work/);
	assert.equal(timesTold(mac, "next"), 1);
	assert.equal(outOfWorkNews(mac).length, 1);
});

/** Names a project while an unnamed wake is still choosing, and gives what the unnamed wake printed. `slow` is the folder of a project whose Beads then answer slowly, which keeps the unnamed wake choosing for long enough. */
const namingWhileChoosing = async (mac: Home, slow: string, named: string): Promise<string> => {
	writeFileSync(join(slow, ".beads", "slow.json"), JSON.stringify({ export: 8 }));
	const unnamed = atOnce(mac, [["wake"]]);
	await until(() => mac.log("bd").includes("export"));

	const namedRun = mac.run("factory", ["wake", named]);
	assert.equal(namedRun.status, 0, namedRun.stderr);
	assert.equal(timesTold(mac, named), 1, "the named wake told its project");
	assert.equal(wakeStillGoing(), true, "the unnamed wake was still choosing when the named one had ended");

	return (await unnamed).join("");
};

void test("naming the first project while an unnamed wake with two free places is choosing leaves that one and the second going, each told once", async () => {
	const mac = factoryHome();
	mac.profile("MAX_PROJECTS=2\n");
	const first = withManager(mac, "first");
	withManager(mac, "second");
	withManager(mac, "third");

	assert.equal(await namingWhileChoosing(mac, first, "first"), "second was set going: ready work\n");
	assert.equal(timesTold(mac, "first"), 1);
	assert.equal(timesTold(mac, "second"), 1);
	assert.equal(noticesOf(mac, "third"), "");
	assert.equal(motion(mac).count, 2);
});

void test("naming the first project while an unnamed wake with one free place is choosing sets only that one going", async () => {
	const mac = factoryHome();
	mac.profile("MAX_PROJECTS=1\n");
	const first = withManager(mac, "first");
	withManager(mac, "second");

	assert.equal(await namingWhileChoosing(mac, first, "first"), "nothing to set going: no place is free, or no project has anything ready\n");
	assert.equal(timesTold(mac, "first"), 1);
	assert.equal(noticesOf(mac, "second"), "");
	assert.equal(motion(mac).count, 1);
});

void test("naming a project the unnamed wake had not chosen while it is choosing takes a place too", async () => {
	const mac = factoryHome();
	mac.profile("MAX_PROJECTS=2\n");
	const first = withManager(mac, "first");
	withManager(mac, "second");
	withManager(mac, "third");

	assert.equal(await namingWhileChoosing(mac, first, "third"), "first was set going: ready work\n");
	assert.equal(timesTold(mac, "third"), 1);
	assert.equal(timesTold(mac, "first"), 1);
	assert.equal(noticesOf(mac, "second"), "");
	assert.equal(motion(mac).count, 2);
});

void test("two wakes at the same moment set two ready projects going, once each, and both are kept as just set going", async () => {
	const mac = factoryHome();
	mac.profile("MAX_PROJECTS=2\n");
	withManager(mac, "one");
	withManager(mac, "two");

	const printed = await atOnce(mac, [["wake"], ["wake"]]);

	assert.deepEqual(printed.join("").split("\n").filter((line) => line.includes("was set going")).toSorted(), ["one was set going: ready work", "two was set going: ready work"]);

	for (const name of ["one", "two"]) {assert.equal(timesTold(mac, name), 1, name);}

	assert.deepEqual(motion(mac).projects.map(({ project, reasons }) => [project, reasons]), [["one", ["it was just set going"]], ["two", ["it was just set going"]]]);
});

void test("a project whose Manager could not be started goes at the next wake", () => {
	const mac = factoryHome();
	const folder = mac.project("one", { beads: ready });
	mac.stand("herdr-broken", "");
	assert.match(mac.run("factory", ["wake"]).stderr, /one was not set going/);

	mac.manager("pm-one", { role: "pm", folder, state: "idle" });

	assert.equal(mac.run("factory", ["wake"]).stdout, "one was set going: ready work\n");
});

void test("a wake stopped while a Manager is starting takes its project back out of the record", async () => {
	const mac = factoryHome();
	const folder = mac.project("one", { beads: ready });
	const kept = join(mac.factory, "woken.json");
	const held = (name: string): boolean => existsSync(kept) && name in promised<Record<string, number>>(readFileSync(kept, "utf8"));
	const child = spawn(join(root, "bin", "factory"), ["wake"], { cwd: mac.home, env: mac.env, stdio: ["ignore", "pipe", "inherit"] });
	const ended = new Promise<number | null>((resolve) => {child.on("close", (code) => {resolve(code);});});

	// Recorded as chosen, and not yet told: no Manager runs, so starting one is what the wake waits on.
	await until(() => held("one"));
	child.kill("SIGTERM");

	assert.equal(await ended, 143);
	assert.equal(held("one"), false);
	mac.manager("pm-one", { role: "pm", folder, state: "idle" });
	assert.equal(mac.run("factory", ["wake"]).stdout, "one was set going: ready work\n");
});

void test("projects that run out of work at the same moment are all kept, so the news says each only once", async () => {
	const mac = factoryHome();
	const names = ["a", "b", "c", "d", "e", "f"];
	const turnsEnd = names.map((name) => ["out-of-work", "--project", mac.project(name, { beads: [] })]);
	const record = join(mac.factory, "out-of-work.json");
	// Hold the record's lock here, so every turn's end waits at it together instead of hoping their short windows overlap.
	const holder = spawn("python3", ["-c", "import fcntl, sys, time\nhandle = open(sys.argv[1], 'a+')\nfcntl.flock(handle, fcntl.LOCK_EX)\nprint('locked', flush=True)\ntime.sleep(600)", `${record}.lock`], { env: mac.env, stdio: ["ignore", "pipe", "inherit"] });
	let locked = false;
	holder.stdout.on("data", (text) => {locked ||= String(text).includes("locked");});

	await until(() => locked);

	let ended = 0;

	const endings = turnsEnd.map((args) => new Promise<void>((resolve) => {
		const child = spawn(join(root, "bin", "factory"), args, { cwd: mac.home, env: mac.env, stdio: ["ignore", "pipe", "inherit"] });
		child.on("close", () => {ended += 1; resolve();});
	}));

	const waitingOnLock = (): number => {
		try {return execFileSync("/usr/sbin/lsof", ["-t", `${record}.lock`], { encoding: "utf8" }).split("\n").filter(Boolean).length;} catch {return 0;}
	};

	await until(() => waitingOnLock() >= names.length + 1 || ended === names.length);
	const allWaiting = waitingOnLock() >= names.length + 1;
	holder.kill("SIGTERM");

	await Promise.all(endings);
	assert.equal(allWaiting, true, "every turn's end reached the record's lock while it was held, instead of some finishing past it");
	assert.deepEqual(Object.keys(promised<Record<string, number>>(readFileSync(record, "utf8"))).toSorted(), names);

	await atOnce(mac, turnsEnd);
	assert.deepEqual(outOfWorkNews(mac).map((line) => /(\w+) is out of work/.exec(line)?.[1] ?? "").toSorted(), names);
});

void test("a project is not woken again within three hours", () => {
	const mac = factoryHome();
	withManager(mac, "one");
	const kept = join(mac.factory, "woken.json");

	const woken = (hoursAgo: number): string => {
		writeFileSync(kept, JSON.stringify({ one: Date.now() / 1000 - hoursAgo * 3600 }));

		return mac.run("factory", ["wake", "--dry-run"]).stdout;
	};

	assert.match(woken(2.9), /nothing to set going/);
	assert.equal(woken(3.1), "one would go next: ready work\n");
});

void test("what a project waits on outside itself is kept for the catch-up", () => {
	const mac = factoryHome();
	const folder = mac.project("held-up");
	mac.run("factory", ["stuck", "a sign-in only the person can give"], { cwd: folder });

	assert.match(mac.run("factory", ["news"]).stdout, /stuck {2}held-up {2}held-up is stuck: a sign-in only the person can give/);
});

void test("a report to a project below the floor waits unread, and opens no Manager", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P1\n");
	const folder = mac.project("low", { priority: 4 });

	const report = mac.run("report-pm", [folder, "a fault you own"]);
	assert.equal(report.status, 0, report.stderr);
	assert.match(readFileSync(join(mac.factory, "notices", "pm-low.md"), "utf8"), /a fault you own/);
	assert.equal(mac.log("herdr").includes("workspace create"), false);
});

void test("a project's work is found from whatever repo the question is asked in", () => {
	const mac = factoryHome();
	const elsewhere = mac.project("elsewhere", { state: "retired" });
	mac.project("app", { beads: [{ id: "app-1" }] });
	mac.runs([]);
	assert.match(mac.run("factory", ["wake", "--dry-run"], { cwd: elsewhere }).stdout, /app would go next: ready work/);
	assert.match(mac.run("factory", ["roadmap"], { cwd: elsewhere }).stdout, /app/);
});

void test("a help flag right after any verb prints how it is used and does nothing, and further on it is one of the words", () => {
	const mac = factoryHome();
	const cwd = mac.project("app");
	const verbs = [...mac.run("factory", ["--help"]).stdout.matchAll(/^ {2}factory (\S+)/gm)].map(([, verb]) => verb);
	assert.ok(verbs.length > 25, "every verb is listed");

	for (const verb of verbs) {
		for (const flag of ["--help", "-h"]) {
			const asked = mac.run("factory", [verb ?? "", flag], { cwd });
			assert.deepEqual([asked.status, asked.stderr, asked.stdout.startsWith(`usage: factory ${verb}`)], [0, "", true], `factory ${verb} ${flag}`);
		}
	}

	assert.equal(mac.run("factory", ["news", "--peek"]).stdout, "nothing new\n");
	mac.run("factory", ["stuck", "waits", "on", "the", "--help", "text"], { cwd });
	assert.match(mac.run("factory", ["news", "--peek"]).stdout, /app is stuck: waits on the --help text/);
});
