/**
 * Leaving a line for another project's Project Manager (bin/report-pm): bin/tell-pm writes the line
 * first, then opens a stopped Manager without waiting for its session, and where nothing may be
 * started the line waits unread in its Notice file. herdr and pi are stand-ins, and the launcher
 * between them is the real project-manager/start.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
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
		assert.deepEqual([kept.status, words.test(kept.stdout), linesOf(mac, "pm-radio.md"), opened(mac)], [0, true, ["One"], []], why);
		mac.manager("pm-radio", { role: "pm", folder, state: "idle" });
		assert.equal(mac.run("report-pm", [folder, "Two"], { env }).status, 0);
		assert.deepEqual(linesOf(mac, "pm-radio.md"), ["One", "Two"], why);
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
	assert.deepEqual(linesOf(mac, "pm-radio.md"), ["[now] Stop."], "the mark stands in the Notice file while nobody reads it yet");
});

void test("a project below the floor with an open P0 Epic is not opened for a report, and the line waits unread", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P1\n");
	const folder = mac.project("radio", { priority: 4, beads: [{ id: "radio-1", issue_type: "epic", priority: 0 }] });
	mac.panesRun();
	const left = mac.run("report-pm", [folder, "The archive is out of date."]);
	assert.equal(left.status, 0, left.stderr);
	assert.match(left.stdout, /nobody reads it yet: .*below the priority floor P1/, "the floor judges the project by its own level");
	assert.deepEqual(opened(mac), []);
	assert.deepEqual(linesOf(mac, "pm-radio.md"), ["The archive is out of date."]);
});

void test("when herdr cannot start a Project Manager that never ran, the line stays in its file and nobody reads it yet, with the reason", () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	mac.stand("herdr-broken", "");
	const failed = mac.run("report-pm", [folder, "One"]);
	assert.equal(failed.status, 0, failed.stderr);
	assert.match(failed.stdout, /nobody reads it yet: .*no server is running/);
	assert.deepEqual(linesOf(mac, "pm-radio.md"), ["One"], "the line was written before herdr was asked, so it stays");
});

void test("a stopped Project Manager is opened without waiting for its session, its line already in its file", async () => {
	const mac = factoryHome();
	const folder = mac.project("radio");
	await stopManager(mac.manager("pm-radio", { role: "pm", folder, pane: "p1", state: "idle" }));

	const left = mac.run("report-pm", [folder, "The archive is out of date."]);

	assert.equal(left.status, 0, left.stderr);
	assert.match(left.stdout, /the line is in pm-radio's Notice file, and started pm-radio in pane new-pane\./);
	assert.deepEqual(linesOf(mac, "pm-radio.md"), ["The archive is out of date."]);
	assert.match(opened(mac)[0] ?? "", /^workspace create/);
	assert.match(opened(mac)[1] ?? "", /^pane run new-pane/);
});

void test("a stopped Project Manager whose newest record names no conversation is opened on its older conversation", async () => {
	// As for an Epic Manager: a launcher that ends before pi opens its conversation leaves a
	// newest record with none, while the older conversation file still stands.
	const mac = factoryHome();
	const folder = mac.project("radio");
	const conversation = join(mac.home, "the-pms.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("pm-radio", { role: "pm", folder, pane: "p5", state: "idle", session: conversation }));
	await stopManager(mac.manager("pm-radio", { role: "pm", folder, pane: "p5", state: "idle" }));

	const left = mac.run("report-pm", [folder, "The archive is out of date."]);

	assert.equal(left.status, 0, left.stderr);
	assert.match(opened(mac)[1] ?? "", new RegExp(`^pane run new-pane \\S+ --session ${conversation}$`), "the Project Manager was started on its older conversation");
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
	assert.deepEqual(linesOf(mac, "pm-radio.md"), ["Get to work."]);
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

void test("a listed linked checkout whose Project Manager never ran is opened in that checkout, while the main checkout's Project Manager runs", () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const linked = join(mac.home, "projects", "app-two");
	mac.git(folder, "worktree", "add", "-q", "--detach", linked);
	mac.listed([folder, linked]);
	mac.manager("pm-app", { role: "pm", folder, pane: "p1", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p1", workspace_id: "w1", tab_id: "t1" }] } }));
	mac.panesRun();

	const left = mac.run("report-pm", [linked, "The archive is out of date."], { env: { FACTORY_TELL_PM_START_SECONDS: "5" } });

	assert.equal(left.status, 0, left.stderr);
	assert.match(left.stdout, /started pm-app-two\./);
	assert.deepEqual(linesOf(mac, "pm-app-two.md"), ["The archive is out of date."]);
	assert.deepEqual(linesOf(mac, "pm-app.md"), [], "the main checkout's Project Manager is not the one addressed");
	assert.match(mac.log("herdr"), new RegExp(`^tab create --workspace w1 --cwd ${linked} --label app --no-focus$`, "m"), "pm-app-two was opened in the linked checkout");
	assert.equal(mac.started("pm-app-two").folder, realpathSync(linked));
	assert.equal(mac.log("herdr").split("\n").some((line) => /^(?:workspace|tab) focus/.test(line)), false, "herdr was asked for no focus call");
});

void test("report-pm . from an Epic's worktree leaves the line for the project's own Project Manager", () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }] });
	mac.manager("pm-app", { role: "pm", folder, pane: "p1", state: "idle" });
	const worktree = join(mac.factory, "epics", "app", "app-1");
	mac.git(folder, "worktree", "add", "-q", "--detach", worktree);

	const left = mac.run("report-pm", [".", "The archive is out of date."], { cwd: worktree });

	assert.equal(left.status, 0, left.stderr);
	assert.deepEqual(linesOf(mac, "pm-app.md"), ["The archive is out of date."]);
	assert.deepEqual(linesOf(mac, "pm-app-1.md"), [], "no Manager is addressed by the Epic worktree's own name");
	assert.equal(mac.log("herdr").split("\n").some((line) => /^(?:workspace|tab) focus/.test(line)), false, "herdr was asked for no focus call");
});

void test("a listed project whose folder was moved since its Project Manager ran is opened in its new folder", async () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const moved = join(mac.home, "moved", "app");
	mkdirSync(join(mac.home, "moved"), { recursive: true });
	renameSync(folder, moved);
	// The old line stays in the list above the new one until somebody edits it by hand.
	mac.listed([folder, moved]);
	const conversation = join(mac.home, "the-pms.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle", session: conversation }));

	const left = mac.run("report-pm", [moved, "The archive is out of date."]);

	assert.equal(left.status, 0, left.stderr);
	assert.match(left.stdout, /started pm-app in pane/);
	assert.deepEqual(linesOf(mac, "pm-app.md"), ["The archive is out of date."]);
	assert.ok(mac.log("herdr").split("\n").includes(`workspace create --cwd ${moved} --label app --no-focus`), "the space opens in the new folder, not the gone one");
});

void test("a moved project is opened in the folder given although the list names only its old folder", async () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	const moved = join(mac.home, "moved", "app");
	mkdirSync(join(mac.home, "moved"), { recursive: true });
	renameSync(folder, moved);
	mac.listed([folder]);
	const conversation = join(mac.home, "the-pms.jsonl");
	writeFileSync(conversation, "{}\n");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p5", state: "idle", session: conversation }));

	const left = mac.run("report-pm", [moved, "The archive is out of date."]);

	assert.equal(left.status, 0, left.stderr);
	assert.match(left.stdout, /started pm-app in pane/);
	assert.ok(mac.log("herdr").split("\n").includes(`workspace create --cwd ${moved} --label app --no-focus`), "the space opens in the folder given, not in the gone folder the list names");
});

void test("with a bd that hangs and the time limit shortened, report-pm for a stopped Project Manager leaves the line in its Notice file once", async () => {
	// tell-pm asks Beads, through why_it_waits, whether the stopped Manager's project may be
	// opened. That read hangs here past the shortened limit that report-pm gives tell-pm, so
	// tell-pm is cut off there -- but the line stands in the Notice file, written before the
	// slow read, once and not again.
	const mac = factoryHome();
	const folder = mac.project("app");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p1", state: "idle" }));
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ list: 30 }));

	const left = mac.run("report-pm", [folder, "hi"], { env: { FACTORY_TELL_TIMEOUT_SECONDS: "2" } });

	assert.notEqual(left.status, 0, "the shortened limit cut tell-pm off while bd hung");
	assert.match(left.stderr, /did not answer within 2 seconds/, "report-pm says no answer came within the limit");
	assert.match(left.stderr, /may already stand in pm-app's Notice file/, "report-pm does not say the line was not left when no answer came");
	assert.deepEqual(linesOf(mac, "pm-app.md"), ["hi"], "the line was left once before anything slow");
});

void test("a folder that is no project is refused", () => {
	const mac = factoryHome();

	for (const folder of [mac.home, join(mac.home, "nowhere")]) {
		const refused = mac.run("report-pm", [folder, "One"]);
		assert.deepEqual([refused.status, /is not a project/.test(refused.stderr)], [1, true], folder);
	}
});
