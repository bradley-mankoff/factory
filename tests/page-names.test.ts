/**
 * The names of Epics and of the pieces being built on the status page in plain words
 * (fac-as77.230.9): the page's own server rewords each once, behind the answer it gives.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { openPage } from "./fixtures/chrome.ts";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Bead, Home } from "./fixtures/factory-home.ts";
import { pause, servePage } from "./fixtures/page-server.ts";
import type { PageData, PageServer, RunsData } from "./fixtures/page-server.ts";

const epic = (id: string, title: string): Bead => ({ id, title, issue_type: "epic", parent: "alpha-root" });
const NAME = "Harden the reconciler";
const PLAIN = `Plain words: ${NAME}`;

type EpicsData = { epics: Array<{ id: string; title: string; original_title?: string }> };

const home = (setting: string, beads: Array<Bead>): Home => {
	const mac = factoryHome();
	mac.project("alpha", { beads });
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), readFileSync(join(import.meta.dirname, "fixtures", "stand-in-plain-voice-reword.py"), "utf8"));
	mac.profile(`PLAIN_WORDS=${setting}\n`);

	return mac;
};

const sent = (mac: Home): string => {
	const path = join(mac.env["STAND_INS"] ?? "", "plain-received.jsonl");

	return existsSync(path) ? readFileSync(path, "utf8") : "";
};

/** What the rewriter was sent, one entry for each time it was asked. */
const asked = (mac: Home): Array<string> => sent(mac).split("\n").filter(Boolean).map((line) => promised<{ parts: { question: string } }>(line).parts.question);

const epics = async (server: PageServer): Promise<EpicsData["epics"]> => promised<EpicsData>((await server.ask("/epics/data.json?project=alpha")).body).epics;

const until = async (what: string, ready: () => boolean | Promise<boolean>): Promise<void> => {
	for (let tries = 0; !(await ready()); tries++) {
		assert.ok(tries < 300, `never came: ${what}`);
		await pause(0.1);
	}
};

const keptFolder = (mac: Home): string => join(mac.factory, "plain");
const kept = (mac: Home): Array<string> => existsSync(keptFolder(mac)) ? readdirSync(keptFolder(mac)).filter((name) => name.endsWith(".json") && !name.endsWith(".request.json")) : [];

void test("on on, a name is given as written first and reworded at a later refresh, asked for once on every screen", async () => {
	const mac = home("on", [epic("alpha-1", NAME), { id: "alpha-2", title: "Rotate the ledger", issue_type: "task", parent: "alpha-1" }]);
	mac.manager("eo-alpha-alpha-1", { role: "eo", epic: "alpha-1", folder: join(dirname(mac.home), "alpha"), state: "idle" });
	mac.runs([{ id: "run-build", workflow_name: "factory-build", working_path: "", user_message: "em-alpha-alpha-1 · alpha-2", status: "running", started_at: new Date().toISOString(), codebase_name: "alpha", metadata: {} }]);
	mac.stand("plain-hold", "");
	const server = await servePage(mac);

	assert.deepEqual((await epics(server)).map(({ title, original_title }) => [title, original_title]), [[NAME, undefined]]);
	mac.stand("plain-release", "");

	await until("the reworded title", async () => (await epics(server))[0]?.title === PLAIN);
	assert.equal((await epics(server))[0]?.original_title, NAME);

	const main = await server.until("the reworded Run title", (data: PageData) => data.projects[0]?.epics[0]?.runs?.[0]?.title === "Plain words: Rotate the ledger" && data.projects[0].epics[0]);
	assert.equal(main.name, PLAIN);

	const runs = promised<RunsData>((await server.ask("/runs/data.json")).body);
	assert.deepEqual(runs.projects?.[0]?.epics.map((each) => [each.name, each.runs[0]?.title]), [[PLAIN, "Plain words: Rotate the ledger"]]);
	assert.deepEqual(asked(mac).sort(), [NAME, "Rotate the ledger"]);
});

void test("a changed name is reworded again", async () => {
	const mac = home("on", [epic("alpha-1", NAME)]);
	const server = await servePage(mac);

	await until("the reworded title", async () => (await epics(server))[0]?.title === PLAIN);
	mac.project("alpha", { beads: [epic("alpha-1", "Prune the ledger")] });
	await until("the changed title reworded", async () => (await epics(server))[0]?.title === "Plain words: Prune the ledger");
});

void test("with 40 new names no more than three rewrites run at once and the page answers without waiting for them", async () => {
	const mac = home("on", Array.from({ length: 40 }, (_, index) => epic(`alpha-${index + 1}`, `Name number ${index + 1}`)));
	mac.stand("plain-hold", "");
	const server = await servePage(mac, { FACTORY_PLAIN_TIMEOUT_SECONDS: "60" });

	// The stand-in holds each rewrite for 30 seconds, so an answer that waited for one would take that long.
	const started = Date.now();
	const first = await epics(server);
	assert.ok(Date.now() - started < 10_000, "the page waited for a rewrite");
	assert.deepEqual([first.length, first.filter((each) => each.title.startsWith("Plain words")).length], [40, 0]);

	await until("three rewrites started", () => asked(mac).length >= 3);
	await pause(2);
	await epics(server);
	assert.equal(asked(mac).length, 3);

	mac.stand("plain-release", "");
	await until("every name reworded", async () => (await epics(server)).every((each) => each.title.startsWith("Plain words: ")));
	assert.equal(asked(mac).length, 40);
});

void test("a failed name stays as written and is tried again only after a day", async () => {
	const mac = home("on", [epic("alpha-1", NAME)]);
	mac.stand("plain-refuse", "");
	const server = await servePage(mac);

	await epics(server);
	await until("the failed rewrite kept", () => kept(mac).length === 1);
	await pause(1);
	assert.deepEqual((await epics(server)).map(({ title, original_title }) => [title, original_title]), [[NAME, undefined]]);
	await pause(1);
	assert.equal(asked(mac).length, 1);

	const path = join(keptFolder(mac), kept(mac)[0] ?? "");
	const record = promised<{ at: string }>(readFileSync(path, "utf8"));
	const age = (hours: number): void => { writeFileSync(path, JSON.stringify({ ...record, at: new Date(Date.now() - hours * 3_600_000).toISOString() })); };

	age(23);
	await epics(server);
	await pause(1);
	assert.equal(asked(mac).length, 1, "a name that failed 23 hours ago was tried again");

	age(25);
	await epics(server);
	await until("a second try a day later", () => asked(mac).length === 2);
});

void test("on record the names are reworded and kept, and the page's data is the same as on off", async () => {
	const mac = home("off", [epic("alpha-1", NAME)]);
	const server = await servePage(mac);
	const off = await epics(server);
	await pause(1);
	assert.deepEqual(asked(mac), []);

	mac.profile("PLAIN_WORDS=record\n");
	await epics(server);
	await until("the kept name", () => kept(mac).length === 1);
	assert.deepEqual(await epics(server), off);
});

void test("an Epic known only by its id is not sent to be reworded", async () => {
	const mac = home("on", [epic("alpha-1", NAME)]);
	mac.manager("eo-alpha-alpha-9", { role: "eo", epic: "alpha-9", folder: join(dirname(mac.home), "alpha"), state: "idle" });
	const server = await servePage(mac);

	const unnamed = await server.until("the unread Epic's section", (data: PageData) => data.projects[0]?.epics.find((each) => each.id === "alpha-9"));
	await pause(1);
	assert.deepEqual([unnamed.name, asked(mac)], ["alpha-9", []]);
});

void test("on the Epics page a thumb landing just above or below the Original button still hits it", async (t) => {
	const mac = home("on", [epic("alpha-1", NAME), epic("alpha-2", "Rotate the ledger")]);
	const server = await servePage(mac);
	await until("both titles reworded", async () => (await epics(server)).every((each) => each.title.startsWith("Plain words: ")));
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/epics/`);

	if (!opened) {return;}

	const { page } = opened;
	await page.locator("select").selectOption("alpha");
	await until("both buttons drawn", async () => (await page.locator(".original-toggle button").count()) === 2);
	// The height of the run of points, through each button's middle, that a tap would give to that button.

	const reaches = await page.locator("body").evaluate((body) => [...body.querySelectorAll(".original-toggle button")].map((button) => {
		const box = button.getBoundingClientRect();
		const heights = Array.from({ length: 80 }, (_, index) => box.top - 20 + index);

		return heights.filter((y) => document.elementFromPoint(box.left + box.width / 2, y) === button).length;
	}));

	assert.ok(reaches.every((height) => height >= 34), `each button takes taps over at least the 34 pixels the page's other small controls do, and takes ${reaches.join(" and ")}`);
});
