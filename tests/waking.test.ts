/**
 * Which projects are going, which go next, and what setting one going does (factory_core/waking.py):
 * `factory motion`, `wake`, `pause`, `resume`, `out-of-work` and `stuck`, run as commands on a
 * person's home. What a wake sends is read where its Project Manager would read it, in its Notices.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { test } from "node:test";
import { factoryHome, promised } from './fixtures/factory-home.ts';
import type { Bead, Home } from './fixtures/factory-home.ts';

const ready: Array<Bead> = [{ id: "a-1", title: "something to build" }];

/** An open Epic at P0 with ready work under it. */
const emergency = (id: string): Array<Bead> => [{ id, issue_type: "epic", priority: 0 }, { id: `${id}-work`, title: "something to build" }];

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

type Motion = { count: number; free: number; limit: number; paused: string | null; projects: Array<{ project: string; reasons: Array<string> }> };

const motion = (mac: Home): Motion => promised<Motion>(mac.run("factory", ["motion", "--json"]).stdout);

void test("a project holds a place while a Run of it is going, its Epic Manager is up or its Manager works", () => {
	const mac = factoryHome();
	mac.project("builds");
	mac.project("waits");
	const led = mac.project("led");
	const busy = withManager(mac, "busy");
	withManager(mac, "idle");
	mac.manager("em-led-1", { role: "em", epic: "led-1", folder: led, state: "idle" });
	mac.manager("eo-busy-1", { role: "eo", epic: "busy-1", folder: busy, state: "working" });
	mac.runs([
		{ id: "r1", status: "running", codebase_name: "person/builds" },
		{ id: "r2", status: "paused", codebase_name: "person/waits" },
		{ id: "r3", status: "completed", codebase_name: "person/idle" },
	]);

	const now = motion(mac);

	assert.deepEqual(now.projects.map(({ project, reasons }) => [project, reasons]), [
		["builds", ["a Run is going"]],
		["busy", ["an Epic Owner is working"]],
		["led", ["an Epic Manager is up"]],
		["waits", ["a Run is paused"]],
	]);
	assert.equal(now.limit, 4);
	assert.equal(now.free, 0);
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

void test("a P4 project with an open P0 Epic goes next ahead of a P1 project, though the floor is P2", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\nMAX_PROJECTS=1\n");
	withManager(mac, "urgent", { priority: 4, beads: emergency("urgent-1") });
	withManager(mac, "ordinary", { priority: 1 });

	assert.equal(mac.run("factory", ["wake", "--dry-run"]).stdout, "urgent would go next: ready work\n");
});

void test("among projects with an open P0 Epic the earlier due date goes first", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\nMAX_PROJECTS=1\n");
	withManager(mac, "zeta", { priority: 4, due: "2027-01-01T00:00:00Z", beads: emergency("zeta-1") });
	withManager(mac, "alpha", { priority: 3, due: "2027-02-01T00:00:00Z", beads: emergency("alpha-1") });

	assert.equal(mac.run("factory", ["wake", "--dry-run"]).stdout, "zeta would go next: ready work\n");
});

const noEmergency: Array<[string, Bead]> = [
	["its P0 Epic is closed", { id: "urgent-1", issue_type: "epic", priority: 0, status: "closed" }],
	["its P0 Epic is deferred", { id: "urgent-1", issue_type: "epic", priority: 0, status: "deferred" }],
	["its P0 Bead is a piece and no Epic", { id: "urgent-1", issue_type: "task", priority: 0 }],
];

for (const [why, p0Bead] of noEmergency) {
	void test(`a P4 project is not set going under a floor of P2 when ${why}`, () => {
		const mac = factoryHome();
		mac.profile("PRIORITY_FLOOR=P2\nMAX_PROJECTS=1\n");
		withManager(mac, "urgent", { priority: 4, beads: [p0Bead, { id: "urgent-2", title: "something to build" }] });
		withManager(mac, "ordinary", { priority: 1 });

		assert.equal(mac.run("factory", ["wake", "--dry-run"]).stdout, "ordinary would go next: ready work\n");
	});
}

void test("with no limit every project that has work goes, and the settings list says so", () => {
	const mac = factoryHome();
	assert.match(mac.run("factory", ["settings", "MAX_PROJECTS", "none"]).stdout, /none/);

	for (const name of ["one", "two", "three", "four", "five"]) {withManager(mac, name);}

	assert.equal(mac.run("factory", ["wake"]).stdout.trim().split("\n").length, 5);
	assert.deepEqual([motion(mac).limit, motion(mac).free], [null, null]);
	mac.run("factory", ["settings", "MAX_PROJECTS", "--default"]);
	assert.equal(motion(mac).limit, 4);
});

void test("a project with an answer nobody acted on goes though no Bead is ready", () => {
	const mac = factoryHome();
	withManager(mac, "answered", { beads: [{ id: "a-1", status: "in_progress", labels: ["answered"] }] });

	assert.equal(mac.run("factory", ["wake"]).stdout, "answered was set going: an answer waits to be acted on\n");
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

void test("when Archon cannot be read nothing is set going, and no count is given", () => {
	const mac = factoryHome();
	withManager(mac, "one");
	mac.stand("archon-broken", "");

	for (const verb of ["wake", "motion"]) {
		const answer = mac.run("factory", [verb]);
		assert.equal(answer.status, 1, verb);
		assert.match(answer.stderr, /Archon could not be read/, verb);
	}

	assert.equal(noticesOf(mac, "one"), "");
});

void test("a project out of work says so once, and its place goes to the next one", async () => {
	const mac = factoryHome();
	const done = mac.project("done", { beads: [{ id: "d-1", status: "closed" }] });
	withManager(mac, "next");

	assert.equal(mac.run("factory", ["out-of-work", "--project", done]).status, 0);

	for (let tries = 0; tries < 100 && noticesOf(mac, "next") === ""; tries += 1) {await pause(100);}

	assert.match(noticesOf(mac, "next"), /Get to work/);

	mac.run("factory", ["out-of-work", "--project", done]);
	const told = mac.run("factory", ["news"]).stdout.split("\n").filter((line) => line.includes("out-of-work"));
	assert.equal(told.length, 1);
	assert.match(told[0] ?? "", /done is out of work/);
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
	assert.match(readFileSync(join(mac.factory, "notices", "pm-low.held"), "utf8"), /a fault you own/);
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
