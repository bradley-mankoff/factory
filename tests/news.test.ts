/** The news feed (factory_core/news.py): each reader hears each event once, and nothing wakes an agent. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome } from './fixtures/factory-home.ts';
import type { Home } from './fixtures/factory-home.ts';

const heard = (mac: Home, ...args: Array<string>): Array<string> =>
	mac.run("factory", ["news", ...args]).stdout.trim().split("\n").map((line) => line.replace(/^\S+ \S+ {2}/, ""));

void test("each reader hears each event once, in order, whatever another has read", () => {
	const mac = factoryHome();
	const cwd = mac.project("app");
	mac.run("factory", ["stuck", "the first"], { cwd });
	mac.run("factory", ["stuck", "the second"], { cwd });
	const both = ["stuck  app  app is stuck: the first", "stuck  app  app is stuck: the second"];

	assert.deepEqual(heard(mac, "--peek"), both, "a peek reads");
	assert.deepEqual(heard(mac), both, "and leaves the bookmark");
	assert.deepEqual(heard(mac), ["nothing new"]);
	assert.deepEqual(heard(mac, "--reader", "chief-of-staff"), both, "another reader has a bookmark of its own");

	mac.run("factory", ["stuck", "the third"], { cwd });
	const [event] = JSON.parse(mac.run("factory", ["news", "--json"]).stdout);
	assert.deepEqual([event.kind, event.project, event.text], ["stuck", "app", "app is stuck: the third"]);
});

void test("a request one Project Manager sends another is news, and the GM's and the Factory's own lines are not", () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	mac.manager("pm-app", { role: "pm", folder, state: "idle" });
	mac.run("report-pm", [folder, "please take this over"], { env: { FACTORY_PM_AGENT: "pm-other" } });
	mac.run("report-pm", [folder, "an idea of the person's"], { env: { FACTORY_PM_AGENT: "gm" } });
	mac.run("report-pm", ["--woken", folder, "get to work"]);

	assert.deepEqual(heard(mac), ["request  app  pm-other asked app: please take this over"]);
	assert.equal(readFileSync(join(mac.factory, "notices", "pm-app.md"), "utf8").trim().split("\n").length, 3, "each reached the Manager");
});

void test("a line that is no event is passed over", () => {
	const mac = factoryHome();
	const cwd = mac.project("app");
	writeFileSync(join(mac.factory, "news.jsonl"), 'half a li\n[]\n{"kind": "stuck"}\n');
	mac.run("factory", ["stuck", "still heard"], { cwd });
	assert.deepEqual(heard(mac), ["stuck  app  app is stuck: still heard"]);
});
