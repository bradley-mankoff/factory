/**
 * Leaving a line for another project's Project Manager (bin/report-pm): it reaches a running Manager at
 * once, a stopped one is started first, and where nothing may be started the line waits. herdr and pi
 * are stand-ins, and the launcher between them is the real project-manager/start.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";

const linesOf = (mac: Home, file: string): Array<string> => {
	const path = join(mac.factory, "notices", file);

	return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").map((line) => line.replace(/^\S+ \S+ /, "")) : [];
};

const opened = (mac: Home): Array<string> => mac.log("herdr").split("\n").filter((line) => /^(?:workspace create|pane run)/.test(line));

void test("a running Project Manager gets the line at once, as one line, and nothing is opened", () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	mac.manager("pm-radio", { role: "pm", folder, state: "idle" });
	const left = mac.run("report-pm", [join(folder, ".beads"), "The archive is\nout of date."]);
	assert.equal(left.status, 0, left.stderr);
	assert.deepEqual([linesOf(mac, "pm-radio.md"), opened(mac)], [["The archive is out of date."], []]);
});

void test("a stopped one is opened in a space that takes no focus, and the line is left once its session took its Notices", () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	mac.panesRun();
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "pm-radio.status"), "an earlier session's\n");
	const left = mac.run("report-pm", [folder, "The archive is out of date."]);
	assert.equal(left.status, 0, left.stderr);
	assert.match(opened(mac)[0], /^workspace create --cwd \S+radio --label radio --no-focus$/);
	assert.equal(mac.started("pm-radio").folder, folder);
	assert.deepEqual([linesOf(mac, "pm-radio.md"), linesOf(mac, "pm-radio.status")], [["The archive is out of date."], ["0"]], "the line was not there yet when the session took its Notices");
});

void test("where nothing may be started the line waits for that Manager's next start, and a running one gets it all the same", () => {
	const inARun = { WORKFLOW_ID: "run-1" };

	for (const [why, words, options, profile, env] of [
		["below the floor", /below the priority floor P1/, { priority: 2 }, "PRIORITY_FLOOR=P1\n", {}],
		["paused", /is paused/, { state: "paused" }, "", {}],
		["retired", /is retired/, { state: "retired" }, "", {}],
		["from a Run", /from inside a Run/, {}, "", inARun],
	] as const) {
		const mac = factoryHome();
		const folder = mac.project("radio", options);
		mac.profile(profile);
		const kept = mac.run("report-pm", [folder, "One"], { env });
		assert.deepEqual([kept.status, words.test(kept.stdout), linesOf(mac, "pm-radio.held"), linesOf(mac, "pm-radio.md"), opened(mac)], [0, true, ["One"], [], []], why);
		mac.manager("pm-radio", { role: "pm", folder, state: "idle" });
		assert.equal(mac.run("report-pm", [folder, "Two"], { env }).status, 0);
		assert.deepEqual(linesOf(mac, "pm-radio.md"), ["Two"], why);
	}
});

void test("--now marks the line, in any order with --woken", () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	mac.manager("pm-radio", { role: "pm", folder, state: "idle" });

	for (const options of [["--now"], ["--now", "--woken"], ["--woken", "--now"]]) {
		const left = mac.run("report-pm", [...options, folder, "Stop."]);
		assert.equal(left.status, 0, left.stderr);
	}

	assert.deepEqual(linesOf(mac, "pm-radio.md"), ["[now] Stop.", "[now] Stop.", "[now] Stop."]);
});

void test("a line left with --now keeps its mark while it waits for a Manager that is not opened", () => {
	const mac = factoryHome();
	const folder = mac.project("radio", { state: "paused" });
	const kept = mac.run("report-pm", ["--now", folder, "Stop."]);
	assert.equal(kept.status, 0, kept.stderr);
	assert.deepEqual([linesOf(mac, "pm-radio.held"), linesOf(mac, "pm-radio.md")], [["[now] Stop."], []]);
});

void test("a project below the floor with an open P0 Epic is opened for a report, and the line does not wait", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P1\n");
	const folder = mac.project("radio", { priority: 4, beads: [{ id: "radio-1", issue_type: "epic", priority: 0 }] });
	mac.panesRun();
	const left = mac.run("report-pm", [folder, "The archive is out of date."]);
	assert.equal(left.status, 0, left.stderr);
	assert.match(opened(mac)[0] ?? "", /^workspace create/);
	assert.deepEqual([linesOf(mac, "pm-radio.md"), linesOf(mac, "pm-radio.held")], [["The archive is out of date."], []]);
});

void test("a Manager that cannot be started leaves nothing behind, and the reason and the way by hand are said", () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	mac.stand("herdr-broken", "");
	const failed = mac.run("report-pm", [folder, "One"]);
	assert.notEqual(failed.status, 0);
	assert.match(failed.stderr, /did not start[\s\S]*Start it by hand: cd /);
	assert.deepEqual([linesOf(mac, "pm-radio.md"), linesOf(mac, "pm-radio.held"), mac.run("factory", ["news"]).stdout], [[], [], "nothing new\n"]);
});

void test("a folder that is no project is refused", () => {
	const mac = factoryHome();

	for (const folder of [mac.home, join(mac.home, "nowhere")]) {
		const refused = mac.run("report-pm", [folder, "One"]);
		assert.deepEqual([refused.status, /is not a project/.test(refused.stderr)], [1, true], folder);
	}
});
