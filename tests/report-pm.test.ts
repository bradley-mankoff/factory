/**
 * Leaving a line for another project's Project Manager (bin/report-pm): bin/tell-pm writes the line
 * first, then opens a stopped Manager without waiting for its session, and where nothing may be
 * started the line waits beside its Notice file. herdr and pi are stand-ins, and the launcher
 * between them is the real project-manager/start.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";
import { factoryHome, root, stopManager } from "./fixtures/factory-home.ts";
import type { Answer, Home } from "./fixtures/factory-home.ts";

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

void test("a Project Manager that never ran is opened in a space that takes no focus, with the line in its file before its session takes its Notices", () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	mac.panesRun();
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "pm-radio.status"), "an earlier session's\n");
	const left = mac.run("report-pm", [folder, "The archive is out of date."]);
	assert.equal(left.status, 0, left.stderr);
	assert.match(opened(mac)[0], /^workspace create --cwd \S+radio --label radio --no-focus$/);
	assert.equal(mac.started("pm-radio").folder, folder);
	assert.deepEqual([linesOf(mac, "pm-radio.md"), linesOf(mac, "pm-radio.status")], [["The archive is out of date."], ["1"]], "the line was in the file before the Manager was opened, and its first session took it");
});

/** Runs report-pm beside another call, as two projects reporting at the same moment do. */
const reportBoth = async (mac: Home, folder: string, line: string): Promise<Answer> => {
	const child = spawn(join(root, "bin", "report-pm"), [folder, line], { cwd: mac.home, env: mac.env, stdio: ["ignore", "pipe", "pipe"] });

	const [stdout, stderr, status] = await Promise.all([
		text(child.stdout), text(child.stderr),
		new Promise<number | null>((resolve, reject) => {child.once("error", reject); child.once("close", resolve);}),
	]);

	return { status, stdout, stderr };
};

void test("two reports at the same moment open a Project Manager that never ran once", async () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	mac.panesRun();

	const both = await Promise.all([reportBoth(mac, folder, "One"), reportBoth(mac, folder, "Two")]);

	assert.deepEqual(both.map(({ status }) => status), [0, 0]);
	assert.equal(opened(mac).filter((line) => line.startsWith("workspace create")).length, 1, "one space was made");
	assert.deepEqual(linesOf(mac, "pm-radio.md").sort(), ["One", "Two"]);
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

void test("when herdr cannot start a Project Manager that never ran, the line stays in its file and nobody reads it yet, with the reason", () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	mac.stand("herdr-broken", "");
	const failed = mac.run("report-pm", [folder, "One"]);
	assert.equal(failed.status, 0, failed.stderr);
	assert.match(failed.stdout, /nobody reads it yet: .*no server is running/);
	assert.deepEqual([linesOf(mac, "pm-radio.md"), linesOf(mac, "pm-radio.held")], [["One"], []], "the line was written before herdr was asked, so it stays");
});

void test("a stopped Project Manager is opened without waiting for its session, its line already in its file", async () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	await stopManager(mac.manager("pm-radio", { role: "pm", folder, pane: "p1", state: "idle" }));

	const left = mac.run("report-pm", [folder, "The archive is out of date."]);

	assert.equal(left.status, 0, left.stderr);
	assert.match(left.stdout, /the line is in pm-radio's Notice file, and started pm-radio in pane new-pane\./);
	assert.deepEqual([linesOf(mac, "pm-radio.md"), linesOf(mac, "pm-radio.held")], [["The archive is out of date."], []]);
	assert.match(opened(mac)[0] ?? "", /^workspace create/);
	assert.match(opened(mac)[1] ?? "", /^pane run new-pane/);
});

void test("a Project Manager that was ready and has ended again is opened by the next report at once", () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	mac.panesRun();
	assert.equal(mac.run("report-pm", [folder, "One"]).status, 0);
	process.kill(Number(mac.record("SELECT pid FROM managers")[0].pid), "SIGKILL");

	const again = mac.run("report-pm", [folder, "Two"]);

	assert.match(again.stdout, /started pm-radio in pane/);
	assert.equal(opened(mac).filter((line) => line.startsWith("workspace create")).length, 2);
});

void test("--woken opens a Project Manager that never ran although its project is paused", () => {
	const mac = factoryHome();
	const folder = mac.project("radio", { state: "paused" });
	mac.panesRun();

	const left = mac.run("report-pm", ["--woken", folder, "Get to work."]);

	assert.equal(left.status, 0, left.stderr);
	assert.match(left.stdout, /started pm-radio\./);
	assert.deepEqual([linesOf(mac, "pm-radio.md"), linesOf(mac, "pm-radio.held")], [["Get to work."], []]);
	assert.match(opened(mac)[0] ?? "", /^workspace create/);
});

void test("a Project Manager that never becomes ready was started in a named pane, and report-pm says to look there", () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	// No panesRun: herdr types the start command, but no session ever takes its Notices.
	const left = mac.run("report-pm", [folder, "One"], { env: { FACTORY_TELL_PM_START_SECONDS: "1" } });

	assert.equal(left.status, 0, left.stderr);
	assert.match(left.stdout, /pm-radio was started in pane new-pane, but its session did not take its Notices within 1 seconds; look at that pane/);
	assert.doesNotMatch(left.stdout + left.stderr, /did not start|is not running|Start it by hand/);
	assert.deepEqual(linesOf(mac, "pm-radio.md"), ["One"], "the line is in its file for the session when it comes up");
});

void test("a folder that is no project is refused", () => {
	const mac = factoryHome();

	for (const folder of [mac.home, join(mac.home, "nowhere")]) {
		const refused = mac.run("report-pm", [folder, "One"]);
		assert.deepEqual([refused.status, /is not a project/.test(refused.stderr)], [1, true], folder);
	}
});
