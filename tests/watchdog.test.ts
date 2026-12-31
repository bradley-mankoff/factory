/**
 * The watchdog (bin/watchdog), one look at a time, on a person's home: a Manager that died or hangs is
 * brought back in its pane, a Run nobody heard end is told of, and everything else is left alone.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { factoryHome, promised } from './fixtures/factory-home.ts';
import type { Home } from './fixtures/factory-home.ts';

const atAShellPrompt = JSON.stringify({ result: { process_info: { shell_pid: 4242, foreground_process_group_id: 4242, foreground_processes: [{ argv0: "-zsh" }] } } });

const inAnEditor = JSON.stringify({ result: { process_info: { shell_pid: 4242, foreground_process_group_id: 9999, foreground_processes: [{ argv0: "vim" }] } } });

const launcherInFront = JSON.stringify({ result: { process_info: { shell_pid: 4242, foreground_process_group_id: 7777, foreground_processes: [{ argv0: "/bin/sh" }] } } });

const paneOf = (focused: boolean): string => JSON.stringify({ result: { panes: [{ pane_id: "p7", focused }] } });

/** What the watchdog typed into panes, as herdr was asked to. */
const typed = (mac: Home): Array<string> => mac.log("herdr").split("\n").filter((line) => line.startsWith("pane run "));

const watchdogLog = (mac: Home): string => {
	const file = join(mac.home, "Library", "Logs", "factory", "watchdog.log");

	return existsSync(file) ? readFileSync(file, "utf8") : "";
};

/** Every line of faults.jsonl the watchdog wrote, repairs and watchdog-setting lines alike, in the order written. */
const faultsOf = (mac: Home): Array<{ at?: number; kind?: string; what?: string; said?: string; trouble?: string; left?: boolean; acted?: boolean }> => {
	const file = join(mac.factory, "watchdog", "faults.jsonl");

	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => promised<{ at?: number; kind?: string; what?: string; said?: string; trouble?: string; left?: boolean; acted?: boolean }>(line)) : [];
};

/** The fault notes that say what the watchdog's setting was found to be, in the order written. */
const settingFaults = (mac: Home): Array<{ at?: number; kind?: string; what?: string; said?: string }> => faultsOf(mac).filter((fault) => fault.kind === "watchdog-setting");

/** Every fault note but the setting ones, so a test counting repairs need not count the setting lines. */
const otherFaults = (mac: Home) => faultsOf(mac).filter((fault) => fault.kind !== "watchdog-setting");

/** The watchdog's log lines but the setting ones, by the sentence a setting line carries. */
const repairLogLines = (mac: Home): Array<string> => watchdogLog(mac).trim().split("\n").filter((line) => line && !line.includes("WATCHDOG is now"));

const noticesOf = (mac: Home, label: string): string => {
	const file = join(mac.factory, "notices", `${label}.md`);

	return existsSync(file) ? readFileSync(file, "utf8") : "";
};

const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();

/** One assistant message asking for each tool call named, as pi writes it to a conversation file. */
const callMessage = (ids: Array<string>): string =>
	JSON.stringify({ type: "message", id: "asking", message: { role: "assistant", content: ids.map((id) => ({ type: "toolCall", id, name: "bash", arguments: { command: "sleep 600" } })) } }) + "\n";

/** The result of one tool call, as pi writes it after the message that asked for it. */
const resultMessage = (id: string): string =>
	JSON.stringify({ type: "message", id: `result-${id}`, message: { role: "toolResult", toolCallId: id, toolName: "bash", content: [{ type: "text", text: "done" }] } }) + "\n";

/** A message of the person, as pi writes it to a conversation file. */
const personMessage = (): string => JSON.stringify({ type: "message", id: "person", message: { role: "user", content: "carry on" } }) + "\n";

/** One line of faults.jsonl, as the watchdog writes it. */
type FaultNote = { at: number; kind?: string; what?: string; said?: string; acted?: boolean; trouble?: string; left?: boolean };

/** Makes every fault note look `minutes` older, so the next look stands more than ten minutes after the last. */
const ageFaults = (mac: Home, minutes: number): void => {
	const file = join(mac.factory, "watchdog", "faults.jsonl");

	const entries = readFileSync(file, "utf8")
		.trim()
		.split("\n")
		.filter(Boolean)
		.map((line) => promised<FaultNote>(line))
		.map((entry) => ({ ...entry, at: entry.at - minutes * 60 }));

	writeFileSync(file, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
};

/** Ages the empty-pane look kept in seen.json by `minutes` — the moment stored in the dead entry and the seen.json file's own time alike — so the next look stands that much later than the look that found the pane empty. */
const ageSeenEmptyLook = (mac: Home, minutes: number): void => {
	const file = join(mac.factory, "watchdog", "seen.json");
	const held = promised<{ dead: Record<string, { empty_at: number }> }>(readFileSync(file, "utf8"));

	for (const entry of Object.values(held.dead)) {
		entry.empty_at -= minutes * 60;
	}

	writeFileSync(file, JSON.stringify(held) + "\n");
	const at = new Date(Date.now() - minutes * 60_000);
	utimesSync(file, at, at);
};

/** Gives the root Bead of the project `app` another status between two looks: deferred pauses the project, open resumes it. */
const setRootStatus = (mac: Home, folder: string, status: string): void => {
	const beads = mac.beads("app").map((bead) => bead.labels?.includes("project-root") ? { ...bead, status } : bead);
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify(beads));
};

/** An Epic Manager whose Epic has a piece left, and the conversation it held. */
const epicManager = (mac: Home, state: string, options: Parameters<Home["project"]>[1] = {}) => {
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }], ...options });
	const session = join(mac.home, "conversation.jsonl");
	writeFileSync(session, "{}\n");
	const stands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p7", state, session });

	return { folder, session, stands };
};

/** One look that leaves this test free to run meanwhile, for a look that may end a Manager. The process
 * standing for that Manager is this test's own child, and `mac.run` would keep the test from noticing
 * its end: the watchdog then finds it still listed and waits its full twenty seconds for it. */
const lookWithoutBlocking = async (mac: Home): Promise<void> => {
	await once(spawn(join(import.meta.dirname, "..", "bin", "watchdog"), [], { cwd: mac.home, env: mac.env, stdio: "ignore" }), "exit");
};

const died = async (stands: ReturnType<Home["manager"]>): Promise<void> => {
	const gone = once(stands, "exit");
	stands.kill("SIGKILL");
	await gone;
};

void test("a Manager that died with work left is brought back in its own pane, on its own conversation, by the second look at its empty prompt, and only once", async () => {
	const mac = factoryHome();
	const { folder, session, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "nothing is typed while it runs");

	await died(stands);
	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first look at its empty prompt types nothing");

	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "the second look in a row at its empty prompt starts it");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p7 cd ${folder} && FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session ${session}$`));

	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "not again within ten minutes");
});

void test("a dead Manager whose typed start never brings it up is tried again past the ten-minute gate, with a new line each time", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	mac.run("watchdog");
	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "the second empty look types the start");
	assert.equal(otherFaults(mac).length, 1);

	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "nothing again within ten minutes");
	assert.equal(repairLogLines(mac).length, 1);

	// Eleven minutes pass: the fault note ages past the gate, and the start note is spent too.
	const elevenMinutesPass = (): void => {
		ageFaults(mac, 11);
		utimesSync(join(mac.factory, "start-locks", "em-app-app-1.starting"), new Date(), new Date(Date.now() - 11 * 60_000));
	};

	elevenMinutesPass();
	mac.run("watchdog");
	assert.equal(typed(mac).length, 2, "still dead at an empty prompt past the gate is a failed try, tried again");
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.acted]), [["manager-died", true], ["manager-died", true]], "the new try is a new line");
	assert.equal(repairLogLines(mac).length, 2);

	elevenMinutesPass();
	mac.run("watchdog");
	assert.equal(typed(mac).length, 3, "and again at the next gate while it never comes up");
});

void test("a busy pane at the look in between starts the count of empty looks again", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first empty look types nothing");

	mac.stand("process-info.json", inAnEditor);
	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "nor does a look at a busy pane");

	mac.stand("process-info.json", atAShellPrompt);
	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "empty again is a first look again, not a second one in a row");

	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "the next empty look in a row starts it");
});

void test("a dead Manager at an empty prompt is not started by a look more than five minutes after the empty look before it, and is started by the one after that", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first empty look types nothing");

	ageSeenEmptyLook(mac, 6);
	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "an empty look more than five minutes old does not count, so this look is a first look again");
	assert.deepEqual(otherFaults(mac), [], "and no start is written down either");

	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "the next empty look in a row starts it");
});

void test("a dead Manager at an empty prompt is not started by a look made since the Mac last started after an empty look from before that start, and is started by the one after that", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	mac.stand("boot-time", "1700000000");
	await died(stands);

	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first empty look types nothing");

	// The Mac starts again between the two looks, less than five minutes after the first.
	mac.stand("boot-time", "1700003600");
	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "an empty look from before the Mac last started does not count, so this look is a first look again");
	assert.deepEqual(otherFaults(mac), [], "and no start is written down either");

	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "the next empty look in a row starts it");
});

void test("on record, a death already written down is not written again after a long gap, and once switched on a fresh empty look starts it", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	mac.run("watchdog");
	assert.deepEqual(otherFaults(mac), [], "the first look at its empty prompt writes nothing down");
	mac.run("watchdog");
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.acted]), [["manager-died", false]], "the second look writes the death down once");

	ageFaults(mac, 11);
	ageSeenEmptyLook(mac, 60 * 24);
	mac.run("watchdog");
	assert.equal(repairLogLines(mac).length, 1, "after the gap, still on record, the death already written down is not written again: only the empty pane is forgotten");
	assert.deepEqual(otherFaults(mac).map((fault) => fault.kind), ["manager-died"]);
	assert.deepEqual(typed(mac), []);

	mac.profile("WATCHDOG=on\n");
	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "switched on, the fresh empty look before it counts and the Manager is started, with a new line");
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.acted]), [["manager-died", false], ["manager-died", true]]);
});

void test("a pane where a shell script runs in front of the pane's own shell is not an empty prompt, and nothing is typed into it", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	// herdr answers with a foreground group that is not the pane's shell: /bin/sh running a launcher there.
	mac.stand("process-info.json", launcherInFront);
	await died(stands);

	mac.run("watchdog");
	mac.run("watchdog");
	assert.deepEqual(typed(mac), []);
});

void test("a stopped Epic Owner whose newest dead record names no conversation is brought back in its pane on its older conversation, and a line after that start names the same file", async () => {
	// pi ended in its first seconds after a restart in the pane, so the newest record names no
	// conversation while the older record's file still stands. The watchdog must start it on
	// that file, not on an empty conversation that would become the newest from then on.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const session = join(mac.home, "the-owners.jsonl");
	writeFileSync(session, "{}\n");
	await died(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle", session }));
	await died(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle" }));
	mac.stand("process-info.json", atAShellPrompt);

	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first look at its empty prompt types nothing");

	mac.run("watchdog");

	assert.equal(typed(mac).length, 1);
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p7 cd ${folder} && FACTORY_EO_EPIC=app-1 FACTORY_PM_BRANCH=work \\S+/project-manager/start --session ${session}$`), "the watchdog started it in its own pane on the older conversation");

	// The start the watchdog typed records itself with no conversation and ends at once, in
	// the same pane: a line for the stopped Owner afterwards still names the same file.
	await died(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle" }));
	const told = mac.run("tell-pm", ["app-1", "after the watchdog start"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.equal(typed(mac).length, 2, "tell-pm opened the stopped Owner again");
	assert.match(typed(mac)[1] ?? "", new RegExp(`--session ${session}$`), "tell-pm names the same conversation file");
});

void test("a Manager that died is left alone when nothing is left to do, its pane is used, or its project is paused", async () => {
	for (const [why, options, pane] of [
		["its Epic is closed", { beads: [{ id: "app-1", issue_type: "epic", status: "closed" }] }, atAShellPrompt],
		["only steps after the landing are left", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1", labels: ["after-landing"] }] }, atAShellPrompt],
		["the person works in its pane", {}, inAnEditor],
		["its project is paused", { state: "paused" }, atAShellPrompt],
	] as const) {
		const mac = factoryHome();
		const { stands } = epicManager(mac, "idle", options.beads ? { beads: [...options.beads] } : options);
		mac.stand("process-info.json", pane);
		await died(stands);
		mac.run("watchdog");
		assert.deepEqual(typed(mac), [], why);
	}
});

void test("a Manager that died in a project below the floor is brought back while its P0 Epic is open", async () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P1\n");
	const { stands } = epicManager(mac, "idle", { priority: 4, beads: [{ id: "app-1", issue_type: "epic", priority: 0 }, { id: "app-1.1", parent: "app-1" }] });
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);
	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first look at its empty prompt types nothing");
	mac.run("watchdog");
	assert.equal(typed(mac).length, 1);
});

void test("a Manager that was quit is not brought back", async () => {
	const mac = factoryHome();
	const { session, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	mac.run("record", ["manager-ended", String(stands.pid)]);
	// Quit in the middle of a turn, it writes that the turn settled at the same moment, and later.
	mac.run("record", ["manager-state", String(stands.pid), "idle", "a-session", session]);
	await died(stands);
	mac.run("watchdog");
	assert.deepEqual(typed(mac), []);
});

void test("a hung Manager started again gets no false left-alone line when its launcher stands in the pane after the start", async () => {
	const mac = factoryHome();
	const { session, stands } = epicManager(mac, "working");
	mac.stand("process-info.json", atAShellPrompt);
	// Once a start is typed, herdr answers with the launcher in front of the pane's shell, as it does while a Manager starts.
	mac.stand("process-info-after-run.json", launcherInFront);
	utimesSync(session, new Date(), new Date(Date.now() - 36 * 60_000));

	const gone = once(stands, "exit");
	await lookWithoutBlocking(mac);

	assert.deepEqual(await gone, [null, "SIGTERM"]);
	assert.equal(typed(mac).length, 1);
	assert.match(watchdogLog(mac), /started em-app-app-1 again, whose conversation stood still for 36 minutes/);
	assert.equal(repairLogLines(mac).length, 1, "only the hang is written, not a death left alone in the same second");
	assert.doesNotMatch(watchdogLog(mac), /left alone/);
});

void test("a Manager that says it works while its conversation stands still for 35 minutes is started again", async () => {
	const mac = factoryHome();
	const { session, stands } = epicManager(mac, "working");
	mac.stand("process-info.json", atAShellPrompt);
	const minutes = (ago: number): void => {utimesSync(session, new Date(), new Date(Date.now() - ago * 60_000));};

	minutes(34);
	mac.run("watchdog");
	assert.deepEqual(typed(mac), []);

	minutes(36);
	const gone = once(stands, "exit");
	await lookWithoutBlocking(mac);
	assert.deepEqual(await gone, [null, "SIGTERM"], "it is asked to end, and not killed");
	assert.equal(typed(mac).length, 1, "and once only, though the ended one reads as died until the new one is recorded");
	assert.match(typed(mac)[0] ?? "", /project-manager\/start --session/);
});

void test("a Manager that says it works and whose conversation ends in a tool call with no result yet keeps its process and gets no line, however long it has stood", async () => {
	for (const [why, conversation] of [
		["one call and no result", callMessage(["call-1"])],
		["two calls in one message and a result for one only", callMessage(["call-1", "call-2"]) + resultMessage("call-1")],
		["a conversation that cannot be read as JSON", "not a conversation\n"],
	] as const) {
		const mac = factoryHome();
		const { session, stands } = epicManager(mac, "working");
		writeFileSync(session, conversation);
		utimesSync(session, new Date(), new Date(Date.now() - 90 * 60_000));
		mac.stand("process-info.json", atAShellPrompt);

		const answer = mac.run("watchdog");

		assert.equal(answer.status, 0, `${why}: ${answer.stderr}`);
		assert.deepEqual(typed(mac), [], why);
		assert.deepEqual(repairLogLines(mac), [], why);
		assert.deepEqual(otherFaults(mac), [], why);
		await new Promise((resolve) => {setTimeout(resolve, 100);});
		assert.equal(stands.exitCode, null, `${why}: its process keeps running`);
		assert.equal(stands.signalCode, null, why);
	}
});

void test("a Manager still for 36 minutes whose conversation ends in a tool result or a message of the person is started again", async () => {
	for (const [why, ending] of [
		["ends in a tool result", resultMessage("call-1")],
		["ends in a message of the person", resultMessage("call-1") + personMessage()],
	] as const) {
		const mac = factoryHome();
		const { session, stands } = epicManager(mac, "working");
		writeFileSync(session, callMessage(["call-1"]) + ending);
		utimesSync(session, new Date(), new Date(Date.now() - 36 * 60_000));
		mac.stand("process-info.json", atAShellPrompt);

		const gone = once(stands, "exit");
		await lookWithoutBlocking(mac);

		assert.deepEqual(await gone, [null, "SIGTERM"], why);
		assert.equal(typed(mac).length, 1, why);
	}
});

void test("on record, one hang is written once at looks more than ten minutes apart, and a hang after the conversation grew is written again", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { session } = epicManager(mac, "working");
	writeFileSync(session, callMessage(["call-1"]) + resultMessage("call-1"));
	const stoodStill = (): void => {utimesSync(session, new Date(), new Date(Date.now() - 36 * 60_000));};

	stoodStill();

	const answer = mac.run("watchdog");
	assert.equal(answer.status, 0, answer.stderr);
	assert.match(watchdogLog(mac), /would have: started em-app-app-1 again, whose conversation stood still for 36 minutes/);
	assert.deepEqual(otherFaults(mac).map((fault) => fault.kind), ["manager-hung"]);
	assert.ok(existsSync(join(mac.factory, "watchdog", "seen.json")), "what this look saw is kept for the next");

	ageFaults(mac, 11);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(otherFaults(mac).length, 1, "the same hang is not written again more than ten minutes later");
	assert.equal(repairLogLines(mac).length, 1);

	ageFaults(mac, 11);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(otherFaults(mac).length, 1, "nor at a third look at the same silence");

	appendFileSync(session, personMessage());
	stoodStill();
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(otherFaults(mac).length, 2, "a hang after the conversation grew is a new hang");
	assert.equal(repairLogLines(mac).length, 2);
});

void test("a hang written down on record is ended and started again once the watchdog is switched on", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { session, stands } = epicManager(mac, "working");
	writeFileSync(session, callMessage(["call-1"]) + resultMessage("call-1"));
	utimesSync(session, new Date(), new Date(Date.now() - 36 * 60_000));
	mac.stand("process-info.json", atAShellPrompt);

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.acted]), [["manager-hung", false]], "on record the hang is only written down");
	assert.deepEqual(typed(mac), [], "and nothing is done");

	ageFaults(mac, 11);
	mac.profile("WATCHDOG=on\n");
	const gone = once(stands, "exit");
	await lookWithoutBlocking(mac);

	assert.equal(typed(mac).length, 1, "switched on, the same hang is acted on, not taken as already repaired");
	assert.deepEqual(await gone, [null, "SIGTERM"]);
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.acted]), [["manager-hung", false], ["manager-hung", true]], "the acting try is a new line, marked acted");
});

void test("on record, a hang seen, then seen while its project is paused, then seen with the project open again leaves one line in the log and one in faults.jsonl", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { folder, session } = epicManager(mac, "working");
	writeFileSync(session, callMessage(["call-1"]) + resultMessage("call-1"));
	// The conversation's last change is fixed once, so every look sees the same silence.
	utimesSync(session, new Date(), new Date(Date.now() - 36 * 60_000));
	mac.stand("process-info.json", atAShellPrompt);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(otherFaults(mac).length, 1, "the first look writes the hang down");
	assert.equal(repairLogLines(mac).length, 1);

	setRootStatus(mac, folder, "deferred");
	ageFaults(mac, 11);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(otherFaults(mac).length, 1, "the paused look writes nothing about the hang");
	assert.equal(repairLogLines(mac).length, 1);

	setRootStatus(mac, folder, "open");
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(otherFaults(mac).length, 1, "resumed, the same silence is not written again");
	assert.equal(repairLogLines(mac).length, 1, "and neither is a second log line left");
	assert.deepEqual(typed(mac), []);
});

void test("a look with the project paused ends no hung Manager and writes nothing about it, with the watchdog on and on record", async () => {
	for (const mode of ["on", "record"] as const) {
		const mac = factoryHome();
		mac.profile(`WATCHDOG=${mode}\n`);
		const { session, stands } = epicManager(mac, "working", { state: "paused" });
		writeFileSync(session, callMessage(["call-1"]) + resultMessage("call-1"));
		utimesSync(session, new Date(), new Date(Date.now() - 36 * 60_000));
		mac.stand("process-info.json", atAShellPrompt);

		if (mode === "on") {
			await lookWithoutBlocking(mac);
		} else {
			assert.equal(mac.run("watchdog").status, 0);
		}

		await new Promise((resolve) => {setTimeout(resolve, 100);});
		assert.equal(stands.exitCode, null, `${mode}: the hung Manager's process keeps running`);
		assert.equal(stands.signalCode, null, mode);
		assert.deepEqual(typed(mac), [], mode);
		assert.deepEqual(otherFaults(mac), [], `${mode}: no fault note about the hang`);
		assert.deepEqual(repairLogLines(mac), [], `${mode}: no log line about the hang`);
	}
});

void test("on record, a hang first seen within ten minutes of another fault note about the same Manager is written once those ten minutes are past, and only once", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { session } = epicManager(mac, "working");
	writeFileSync(session, callMessage(["call-1"]) + resultMessage("call-1"));
	utimesSync(session, new Date(), new Date(Date.now() - 36 * 60_000));
	mac.stand("process-info.json", atAShellPrompt);

	// Another repair of this Manager was noted just now, so the ten-minute gate holds this hang back at its first look.
	const faults = join(mac.factory, "watchdog", "faults.jsonl");
	mkdirSync(join(mac.factory, "watchdog"), { recursive: true });
	writeFileSync(faults, JSON.stringify({ at: Date.now() / 1000, kind: "manager-died", what: "em-app-app-1", said: "brought em-app-app-1 back in its pane on its own conversation", acted: true, trouble: "" }) + "\n");

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(otherFaults(mac).filter((fault) => fault.kind === "manager-hung"), [], "within ten minutes of the other note, the hang is not written yet");
	assert.deepEqual(repairLogLines(mac), []);

	ageFaults(mac, 11);
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(otherFaults(mac).filter((fault) => fault.kind === "manager-hung").map((fault) => [fault.kind, fault.acted]), [["manager-hung", false]], "once those ten minutes are past, the hang is written down");
	assert.equal(repairLogLines(mac).length, 1);

	ageFaults(mac, 11);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(otherFaults(mac).filter((fault) => fault.kind === "manager-hung").length, 1, "and it is written only once");
	assert.equal(repairLogLines(mac).length, 1);
});

void test("a look with a missing seen.json and one with a broken seen.json end without an error and write the hang down", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { session } = epicManager(mac, "working");
	writeFileSync(session, callMessage(["call-1"]) + resultMessage("call-1"));
	utimesSync(session, new Date(), new Date(Date.now() - 36 * 60_000));
	const seen = join(mac.factory, "watchdog", "seen.json");
	assert.equal(existsSync(seen), false, "no look has kept what it saw yet");

	const missing = mac.run("watchdog");
	assert.equal(missing.status, 0, missing.stderr);
	assert.equal(otherFaults(mac).length, 1, "a missing seen.json counts as nothing seen");

	writeFileSync(seen, "not json\n");
	ageFaults(mac, 11);
	const broken = mac.run("watchdog");
	assert.equal(broken.status, 0, broken.stderr);
	assert.equal(otherFaults(mac).length, 2, "a broken seen.json counts as nothing seen, so the hang is written again");
	assert.deepEqual(Object.keys(promised<{ hung: unknown }>(readFileSync(seen, "utf8"))), ["hung", "dead"], "the look leaves a seen.json that can be read again");
});

void test("a Manager stuck on a prompt nobody was shown is started again and told so, and one the person may know of is left", async () => {
	for (const [why, minutes, focused, asks, again] of [
		["nobody was shown it", 11, false, false, true],
		["it has only just opened", 5, false, false, false],
		["the person looks at the pane", 11, true, false, false],
		["a question of its own is open for him", 11, false, true, false],
	] as const) {
		const mac = factoryHome();
		const { folder } = epicManager(mac, "asking");
		mac.stand("process-info.json", atAShellPrompt);
		mac.stand("panes.json", paneOf(focused));

		if (asks) {mac.run("factory", ["ask", "app-1", "decision", "Which?"], { cwd: folder, env: { FACTORY_PM_AGENT: "em-app-app-1" } });}

		const store = new DatabaseSync(join(mac.factory, "record.db"));
		store.prepare("UPDATE managers SET state_at = ?").run(hoursAgo(minutes / 60));
		store.close();
		await lookWithoutBlocking(mac);
		assert.deepEqual([typed(mac).length, /nobody was shown/.test(noticesOf(mac, "em-app-app-1"))], again ? [1, true] : [0, false], why);
	}
});

void test("a closed starter is opened for a Run that ended unheard and for one that stands still", async () => {
	// The Epic is closed, so the watchdog has no dead-Manager repair to make in the pane
	// itself; its two Run lines go through tell-pm, which opens the stopped Epic Manager
	// once for both (fac-as77.179.5 review).
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", status: "closed" }] });
	const session = join(mac.home, "conversation.jsonl");
	writeFileSync(session, "{}\n");
	const stands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle", session });
	mac.runs([
		{ id: "22222222-bbbb", status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.2", codebase_name: "p/app", completed_at: hoursAgo(1) },
		{ id: "55555555-eeee", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.5", codebase_name: "p/app", last_activity_at: hoursAgo(1.5), active_nodes: ["rounds", "rounds.work"] },
	]);
	await died(stands);

	mac.run("watchdog");

	const told = noticesOf(mac, "em-app-app-1");
	assert.match(told, /Run 22222222-bbbb \(factory-build\).*ended failed and its own Notice never came/);
	assert.match(told, /Run 55555555-eeee .* has not moved for 90 minutes/);
	assert.equal(typed(mac).length, 1, "the closed starter was opened once for both lines");
});

void test("when herdr refuses to open a closed Manager for a Run line, the watchdog's log and fault note hold tell-pm's sentence that nobody reads it yet", async () => {
	// tell-pm ends well with the line safe in its Notice file and a sentence saying nobody reads it
	// yet; the watchdog must record that sentence as the trouble, not only that the pane was told.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", status: "closed" }] });
	const session = join(mac.home, "conversation.jsonl");
	writeFileSync(session, "{}\n");
	const stands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle", session });
	mac.runs([
		{ id: "22222222-bbbb", status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.2", codebase_name: "p/app", completed_at: hoursAgo(1) },
	]);
	mac.stand("herdr-broken", "");
	await died(stands);

	mac.run("watchdog");

	const sentence = "tell-pm: the line is in em-app-app-1's Notice file, but nobody reads it yet: no server is running.";
	assert.match(noticesOf(mac, "em-app-app-1"), /Run 22222222-bbbb \(factory-build\).*ended failed and its own Notice never came/, "the line was kept where the Manager will read it");
	assert.ok(watchdogLog(mac).includes(`but it failed: ${sentence}`), "the log holds tell-pm's sentence as what went wrong, not only that the pane was told");
	const fault = faultsOf(mac).find((each) => each.kind === "run-unheard");
	assert.equal(fault?.trouble, sentence, "the fault note holds tell-pm's sentence as what went wrong");
});

void test("a tell-pm that never answers does not hold up the look, and the log and fault note say no answer came within the limit", async () => {
	// herdr behind tell-pm sleeps half a minute on every call, so tell-pm never ends in
	// the look's own time. The shortened limit ends the tell within it, the trouble says
	// so with the limit named, and the line tell-pm wrote first still stands in the file.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", status: "closed" }] });
	const session = join(mac.home, "conversation.jsonl");
	writeFileSync(session, "{}\n");
	const stands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle", session });
	mac.runs([
		{ id: "22222222-bbbb", status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.2", codebase_name: "p/app", completed_at: hoursAgo(1) },
	]);
	mac.stand("herdr-slow", "30");
	await died(stands);

	const at = Date.now();
	mac.run("watchdog", [], { env: { FACTORY_TELL_TIMEOUT_SECONDS: "2" } });

	assert.ok(Date.now() - at < 15_000, "the look went on within the limit, not for tell-pm's half minute");
	assert.match(noticesOf(mac, "em-app-app-1"), /Run 22222222-bbbb \(factory-build\).*ended failed and its own Notice never came/, "tell-pm wrote the line before herdr was asked");
	assert.ok(watchdogLog(mac).includes("but it failed: bin/tell-pm did not answer within 2 seconds"), "the log says no answer came within the limit");
	const fault = faultsOf(mac).find((each) => each.kind === "run-unheard");
	assert.equal(fault?.trouble, "bin/tell-pm did not answer within 2 seconds", "the fault note holds the same trouble");
});

void test("a dead Manager brought back in its own pane is not opened again for a Run line in the same look", async () => {
	// The Epic is open and has an open piece, so the watchdog brings its dead Epic Manager back
	// in p7 itself; the Run line that follows in the same look must find that start noted and
	// open nobody: one start typed, and herdr is never asked to focus anything (fac-as77.179.5).
	// The look before the one judged here only counts the empty prompt: the watchdog types a
	// start at the second empty look, and that is the look whose Run line must find it noted.
	const mac = factoryHome();
	const { folder, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first look at its empty prompt types nothing");

	mac.runs([
		{ id: "22222222-bbbb", status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app", completed_at: hoursAgo(1) },
	]);
	mac.run("watchdog");

	assert.equal(typed(mac).length, 1, "one start was typed");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p7 cd ${folder} && FACTORY_EM_EPIC=app-1`));
	assert.match(noticesOf(mac, "em-app-app-1"), /Run 22222222-bbbb \(factory-build\).*ended failed and its own Notice never came/);
	assert.doesNotMatch(mac.log("herdr"), /workspace create|pane split|tab create|focus/, "no second pane was made and no focus was taken");
});

void test("a Run that ended with no Notice is told of once, and one its Manager heard of is not", () => {
	const mac = factoryHome();
	mac.project("app");
	mac.runs([
		{ id: "11111111-aaaa", status: "completed", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app", completed_at: hoursAgo(1) },
		{ id: "22222222-bbbb", status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.2", codebase_name: "p/app", completed_at: hoursAgo(1) },
		{ id: "33333333-cccc", status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.3", codebase_name: "p/app", completed_at: hoursAgo(0.1) },
		{ id: "44444444-dddd", status: "cancelled", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.4", codebase_name: "p/app", completed_at: hoursAgo(1) },
	]);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-25 10:00 Run 11111111-aaaa landed\n");

	mac.run("watchdog");
	mac.run("watchdog");

	const told = noticesOf(mac, "em-app-app-1").trim().split("\n").slice(1);
	assert.equal(told.length, 1);
	assert.match(told[0] ?? "", /Run 22222222-bbbb \(factory-build\) for app-1\.2 ended failed and its own Notice never came/);
});

void test("a landed build bin/finish left silent writes no line, and a refused build no Notice names still does", () => {
	const mac = factoryHome();
	mac.project("app", {
		beads: [
			{ id: "app-1", issue_type: "epic", parent: "app-root", labels: ["building", "epic-branch:app-1-work"] },
			{ id: "app-1.1", parent: "app-1", status: "closed" },
			{ id: "app-1.2", parent: "app-1", status: "in_progress" },
			{ id: "app-1.3", parent: "app-1", status: "in_progress" },
			{ id: "app-1.4", parent: "app-1", status: "closed" },
			{ id: "app-2", issue_type: "epic", parent: "app-root", labels: ["epic-branch:app-2-work"] },
			{ id: "app-2.1", parent: "app-2", status: "closed" },
		],
	});
	// Each Run in its Archon worktree with its artifacts beside the worktrees: the silent one's
	// artifacts hold the `building-silent` note bin/finish leaves on a silent ending and the
	// `landed` note its landing left; the refused one's hold neither.
	const workspace = join(mac.home, "workspace");
	const silentRun = "11111111-1111-1111-1111-111111111111";
	const refusedRun = "22222222-2222-2222-2222-222222222222";
	const stepsLeftRun = "33333333-3333-3333-3333-333333333333";
	const landedRun = "44444444-4444-4444-4444-444444444444";
	const manualRun = "55555555-5555-5555-5555-555555555555";

	for (const run of [silentRun, refusedRun, stepsLeftRun, landedRun, manualRun]) {
		mkdirSync(join(workspace, "worktrees", "archon", `task-factory-build-${run}`), { recursive: true });
		mkdirSync(join(workspace, "artifacts", "runs", run), { recursive: true });
	}

	writeFileSync(join(workspace, "artifacts", "runs", silentRun, "landed"), "yes\n");
	writeFileSync(join(workspace, "artifacts", "runs", silentRun, "building-silent"), `${silentRun}\n`);
	writeFileSync(join(workspace, "artifacts", "runs", stepsLeftRun, "landed"), "yes\n");
	writeFileSync(join(workspace, "artifacts", "runs", stepsLeftRun, "bead-state"), "left the Bead open for its after-landing steps\n");
	writeFileSync(join(workspace, "artifacts", "runs", landedRun, "landed"), "yes\n");
	writeFileSync(join(workspace, "artifacts", "runs", manualRun, "landed"), "yes\n");
	mac.runs([
		{ id: silentRun, status: "completed", workflow_name: "factory-build", user_message: "eo-app-app-1 \u00b7 app-1.1", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${silentRun}`), completed_at: hoursAgo(1) },
		{ id: refusedRun, status: "failed", workflow_name: "factory-build", user_message: "eo-app-app-1 \u00b7 app-1.2", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${refusedRun}`), completed_at: hoursAgo(1) },
		{ id: stepsLeftRun, status: "completed", workflow_name: "factory-build", user_message: "eo-app-app-1 \u00b7 app-1.3", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${stepsLeftRun}`), completed_at: hoursAgo(1) },
		{ id: landedRun, status: "completed", workflow_name: "factory-build", user_message: "eo-app-app-1 \u00b7 app-1.4", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${landedRun}`), completed_at: hoursAgo(1) },
		{ id: manualRun, status: "completed", workflow_name: "factory-build", user_message: "eo-app-app-2 \u00b7 app-2.1", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${manualRun}`), completed_at: hoursAgo(1) },
	]);

	mac.run("watchdog");

	const told = noticesOf(mac, "eo-app-app-1");
	assert.doesNotMatch(told, /11111111/, "no line for the build whose silent note stands");
	assert.match(told, /Run 22222222-2222-2222-2222-222222222222 \(factory-build\) for app-1\.2 ended failed and its own Notice never came/, "the refused build no Notice names is still told of");
	assert.doesNotMatch(told, /44444444/, "and no line for a landed build that closed its piece while its Epic is being built");
	assert.equal(faultsOf(mac).filter((fault) => fault.kind === "run-unheard" && fault.what === silentRun).length, 0, "and no fault note for the silent build");
	assert.equal(faultsOf(mac).filter((fault) => fault.kind === "run-unheard" && fault.what === refusedRun).length, 1, "with one fault note for the refused build");
	assert.match(told, /Run 33333333-3333-3333-3333-333333333333 \(factory-build\) for app-1\.3 ended completed and its own Notice never came/, "a landed build whose piece has steps left was told by design, so its lost Notice still gets a line");
	assert.match(noticesOf(mac, "eo-app-app-2"), /Run 55555555-5555-5555-5555-555555555555 \(factory-build\) for app-2\.1 ended completed and its own Notice never came/, "a landed build of an Epic not being built, holding no silent note, still gets its line");
});

void test("the last piece of an Epic whose final review took the building mark off still writes no line when it landed and left its silent note", () => {
	const mac = factoryHome();
	mac.project("app", {
		beads: [
			{ id: "app-1", issue_type: "epic", parent: "app-root", labels: ["epic-branch:app-1-work"] },
			{ id: "app-1.1", parent: "app-1", status: "closed" },
			{ id: "app-1.2", parent: "app-1", status: "in_progress" },
			{ id: "app-2", issue_type: "epic", parent: "app-root", labels: ["epic-branch:app-2-work"] },
			{ id: "app-2.1", parent: "app-2", status: "closed" },
		],
	});
	// Each last piece landed silent, seconds later its final review was asked for and took the
	// building label off: neither Epic carries the label or a review mark now, and no review Run
	// stands in the list. The silent note in a Run's own artifacts is what passes it over.
	const workspace = join(mac.home, "workspace");
	const runsOf = (id: string) => join(workspace, "worktrees", "archon", `task-factory-build-${id}`);

	for (const run of ["11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222", "33333333-3333-3333-3333-333333333333"]) {
		mkdirSync(runsOf(run), { recursive: true });
		mkdirSync(join(workspace, "artifacts", "runs", run), { recursive: true });
	}

	writeFileSync(join(workspace, "artifacts", "runs", "11111111-1111-1111-1111-111111111111", "landed"), "yes\n");
	writeFileSync(join(workspace, "artifacts", "runs", "11111111-1111-1111-1111-111111111111", "building-silent"), "11111111-1111-1111-1111-111111111111\n");
	writeFileSync(join(workspace, "artifacts", "runs", "22222222-2222-2222-2222-222222222222", "landed"), "yes\n");
	writeFileSync(join(workspace, "artifacts", "runs", "22222222-2222-2222-2222-222222222222", "building-silent"), "22222222-2222-2222-2222-222222222222\n");
	mac.runs([
		{ id: "11111111-1111-1111-1111-111111111111", status: "completed", workflow_name: "factory-build", user_message: "eo-app-app-1 \u00b7 app-1.1", codebase_name: "p/app", working_path: runsOf("11111111-1111-1111-1111-111111111111"), completed_at: hoursAgo(2) },
		{ id: "22222222-2222-2222-2222-222222222222", status: "completed", workflow_name: "factory-build", user_message: "eo-app-app-2 \u00b7 app-2.1", codebase_name: "p/app", working_path: runsOf("22222222-2222-2222-2222-222222222222"), completed_at: hoursAgo(2) },
		{ id: "33333333-3333-3333-3333-333333333333", status: "failed", workflow_name: "factory-build", user_message: "eo-app-app-1 \u00b7 app-1.2", codebase_name: "p/app", working_path: runsOf("33333333-3333-3333-3333-333333333333"), completed_at: hoursAgo(2) },
	]);

	mac.run("watchdog");

	assert.doesNotMatch(noticesOf(mac, "eo-app-app-1"), /11111111/, "no line for app-1's landed last piece");
	assert.doesNotMatch(noticesOf(mac, "eo-app-app-2"), /22222222/, "no line for app-2's landed last piece");
	assert.match(noticesOf(mac, "eo-app-app-1"), /Run 33333333-3333-3333-3333-333333333333 \(factory-build\) for app-1\.2 ended failed and its own Notice never came/, "the refused build still gets its line");
	assert.equal(faultsOf(mac).filter((fault) => fault.kind === "run-unheard" && fault.what?.startsWith("11111111")).length, 0, "and no fault note for it");
});

void test("a Run in which nothing moved for an hour is named to the Manager that started it, and not stopped", () => {
	const mac = factoryHome();
	mac.project("app");
	mac.runs([
		{ id: "55555555-eeee", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.5", codebase_name: "p/app", last_activity_at: hoursAgo(1.5), active_nodes: ["rounds", "rounds.work"] },
		{ id: "66666666-ffff", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.6", codebase_name: "p/app", last_activity_at: hoursAgo(0.5) },
	]);
	mac.run("watchdog");

	assert.match(noticesOf(mac, "em-app-app-1"), /Run 55555555-eeee .* has not moved for 90 minutes at step work/);
	assert.doesNotMatch(noticesOf(mac, "em-app-app-1"), /66666666/);
	assert.doesNotMatch(mac.log("archon"), /cancel|resume/);
	assert.doesNotMatch(mac.log("archon"), /--verbose/, "the watchdog asks without --verbose, as it does every two minutes");
});

void test("in record mode it writes down what it would do and does nothing, and off looks at nothing", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	mac.run("watchdog");
	assert.deepEqual(typed(mac), []);
	assert.deepEqual(repairLogLines(mac), [], "the first look at its empty prompt writes nothing down");
	mac.run("watchdog");
	assert.deepEqual(typed(mac), []);
	assert.match(watchdogLog(mac), /would have: brought em-app-app-1 back/);

	mac.profile("WATCHDOG=off\n");
	const before = mac.log("archon");
	mac.run("watchdog");
	assert.equal(mac.log("archon"), before);
});

void test("three looks at a dead Manager whose pane is gone write one log line, and a Manager that came back and died again gets a new one", async () => {
	const mac = factoryHome();
	const { folder, session, stands } = epicManager(mac, "idle");
	// No process-info stands, so herdr says nothing about the pane: it is gone.
	await died(stands);

	mac.run("watchdog");
	mac.run("watchdog");
	mac.run("watchdog");
	assert.equal(repairLogLines(mac).length, 1, "one death is written down once");
	assert.match(watchdogLog(mac), /left alone em-app-app-1: it died, and its pane is gone or runs something else/);
	assert.deepEqual(otherFaults(mac), []);

	const back = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p7", state: "idle", session });
	mac.run("watchdog");
	assert.equal(repairLogLines(mac).length, 1, "while it is back, nothing is written");

	await died(back);
	mac.run("watchdog");
	assert.equal(repairLogLines(mac).length, 2, "a new death is written again");
});

void test("on record, a death written at an empty prompt is not written again when its pane is busy", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	mac.run("watchdog");
	assert.deepEqual(repairLogLines(mac), [], "the first look at its empty prompt writes nothing down");
	mac.run("watchdog");
	assert.match(watchdogLog(mac), /would have: brought em-app-app-1 back/);

	mac.stand("process-info.json", inAnEditor);
	mac.run("watchdog");
	mac.run("watchdog");
	assert.equal(repairLogLines(mac).length, 1, "one death is written down once, in either order");
	assert.deepEqual(otherFaults(mac).map((fault) => fault.kind), ["manager-died"]);
	assert.deepEqual(typed(mac), []);
});

void test("on record, a death left alone at a busy pane is not written again at an empty prompt", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", inAnEditor);
	await died(stands);

	mac.run("watchdog");
	assert.match(watchdogLog(mac), /left alone em-app-app-1: it died/);

	mac.stand("process-info.json", atAShellPrompt);
	mac.run("watchdog");
	mac.run("watchdog");
	assert.equal(repairLogLines(mac).length, 1, "one death is written down once, in either order");
	assert.deepEqual(otherFaults(mac), [], "no would-have line follows the left-alone line on record");
	assert.deepEqual(typed(mac), []);
});

void test("a death seen, then its project paused and resumed, is still the same death when it is seen again", async () => {
	const mac = factoryHome();
	const { folder, stands } = epicManager(mac, "idle");
	// No process-info stands, so herdr says nothing about the pane: it is gone.
	await died(stands);

	mac.run("watchdog");
	assert.equal(repairLogLines(mac).length, 1);

	setRootStatus(mac, folder, "deferred");
	mac.run("watchdog");
	setRootStatus(mac, folder, "open");
	mac.run("watchdog");
	assert.equal(repairLogLines(mac).length, 1, "resumed, the same death is not written again");
	assert.deepEqual(otherFaults(mac), []);
});

void test("on record, a dead Manager at an empty prompt is not written down by the first look and is by the second, and one that is back up before the second look leaves no line", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	mac.run("watchdog");
	assert.deepEqual(otherFaults(mac), [], "the first look at its empty prompt writes nothing down");
	assert.deepEqual(repairLogLines(mac), []);
	assert.deepEqual(typed(mac), []);

	mac.run("watchdog");
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.acted]), [["manager-died", false]], "the second look writes the death down, as a watchdog that is on would start it then");
	assert.equal(repairLogLines(mac).length, 1);
	assert.match(watchdogLog(mac), /would have: brought em-app-app-1 back in its pane on its own conversation/);
	assert.deepEqual(typed(mac), [], "on record nothing is typed");

	mac.run("watchdog");
	assert.equal(otherFaults(mac).length, 1, "a third look does not write it again");
	assert.equal(repairLogLines(mac).length, 1);

	const backUp = factoryHome();
	backUp.profile("WATCHDOG=record\n");
	const { folder, session, stands: gone } = epicManager(backUp, "idle");
	backUp.stand("process-info.json", atAShellPrompt);
	await died(gone);

	backUp.run("watchdog");
	assert.deepEqual(otherFaults(backUp), [], "the first look at its empty prompt writes nothing down");

	backUp.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p7", state: "idle", session });
	backUp.run("watchdog");
	assert.deepEqual(otherFaults(backUp), [], "back up before the second look, it leaves no line");
	assert.deepEqual(repairLogLines(backUp), []);
	assert.deepEqual(typed(backUp), []);
});

void test("on record, five looks at a dead Manager at an empty prompt, over more than ten minutes, write one log line and one fault note", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	for (let look = 0; look < 5; look++) {
		assert.equal(mac.run("watchdog").status, 0);

		if (look < 4) {ageFaults(mac, 11);}
	}

	assert.deepEqual(typed(mac), []);
	assert.equal(repairLogLines(mac).length, 1, "one death is written down once, past the ten-minute gate");
	assert.match(watchdogLog(mac), /would have: brought em-app-app-1 back in its pane on its own conversation/);
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.acted]), [["manager-died", false]]);
});

void test("a dead Manager at an empty prompt written down on record is started once the watchdog is switched on, with a new line", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), []);
	assert.deepEqual(otherFaults(mac), [], "the first look at its empty prompt writes nothing down");
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), []);
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.acted]), [["manager-died", false]], "the second look writes the death down, and only writes it down");

	ageFaults(mac, 11);
	mac.profile("WATCHDOG=on\n");
	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "switched on, the second empty look starts it");
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.acted]), [["manager-died", false], ["manager-died", true]], "the acting try is a new line, marked acted");
	assert.equal(repairLogLines(mac).length, 2);
});

/** Runs that ended an hour ago and that no Notice names. */
const unheard = (from: number, to: number) =>
	Array.from({ length: to - from }, (_, index) => ({
		id: `${from + index}0000000-0000`, status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app", completed_at: hoursAgo(1),
	}));

void test("a kind of fault met three times in a day is reported to the Factory's Project Manager, once", () => {
	const mac = factoryHome();
	mac.project("app");
	const factory = mac.project("factory");
	mac.manager("pm-factory", { role: "pm", folder: factory, state: "idle" });

	mac.runs(unheard(1, 3));
	mac.run("watchdog");
	assert.equal(noticesOf(mac, "pm-factory"), "");

	mac.runs(unheard(1, 6));
	mac.run("watchdog");
	const told = noticesOf(mac, "pm-factory").trim().split("\n");
	assert.equal(told.length, 1);
	assert.match(told[0] ?? "", /The watchdog met the same fault 3 times in a day: run-unheard/);
});

void test("with the factory project paused and its Project Manager closed, a repeated-fault report nobody reads yet is left once, and the log and fault note hold tell-pm's sentence", async () => {
	// The report lies in pm-factory's Notice file, so it is safe and counts as made for the week
	// even though why_it_waits keeps the paused project's Manager closed and nobody reads it yet:
	// later looks meeting the same fault leave no second report, but the sentence is kept.
	const mac = factoryHome();
	mac.project("app");
	const factory = mac.project("factory", { state: "paused" });
	const stands = mac.manager("pm-factory", { role: "pm", folder: factory, pane: "p9", state: "idle" });
	await died(stands);

	mac.runs(unheard(1, 3));
	mac.run("watchdog");
	assert.equal(noticesOf(mac, "pm-factory"), "");

	mac.runs(unheard(1, 6));
	mac.run("watchdog");
	const sentence = "tell-pm: the line is in pm-factory's Notice file, but nobody reads it yet: pm-factory is in a project that is paused.";
	assert.equal(noticesOf(mac, "pm-factory").trim().split("\n").length, 1, "one report was left");
	assert.ok(watchdogLog(mac).includes(sentence), "the log holds tell-pm's sentence for the report");
	const reported = faultsOf(mac).filter((each) => each.kind === "reported");
	assert.deepEqual(reported.map((each) => each.trouble), [sentence], "the fault note holds tell-pm's sentence");

	mac.runs(unheard(1, 9));
	mac.run("watchdog");
	assert.equal(noticesOf(mac, "pm-factory").trim().split("\n").length, 1, "the report left unread counts as made, so later looks leave no second one");
});

void test("when herdr refuses to open the factory Project Manager for a repeated-fault report, the log and fault note hold tell-pm's sentence and the report counts as made", async () => {
	// The report leaves through report-pm, which goes through tell-pm: when herdr refuses there,
	// tell-pm ends well with the line safe and a sentence saying nobody reads it yet. That sentence
	// is the trouble in the log and the fault note, but the line was left, so the report counts as
	// made for the week and the next look with a fault of this kind leaves no second one.
	const mac = factoryHome();
	mac.project("app");
	const factory = mac.project("factory");
	const stands = mac.manager("pm-factory", { role: "pm", folder: factory, pane: "p9", state: "idle" });
	mac.stand("herdr-broken", "");
	await died(stands);

	mac.runs(unheard(1, 3));
	mac.run("watchdog");
	assert.equal(noticesOf(mac, "pm-factory"), "");

	mac.runs(unheard(1, 6));
	mac.run("watchdog");
	const sentence = "tell-pm: the line is in pm-factory's Notice file, but nobody reads it yet: no server is running.";
	assert.equal(noticesOf(mac, "pm-factory").trim().split("\n").length, 1, "one report was left, once in this look");
	assert.ok(watchdogLog(mac).includes(sentence), "the log holds tell-pm's sentence for the report");
	const reported = faultsOf(mac).filter((each) => each.kind === "reported");
	assert.deepEqual(reported.map((each) => each.trouble), [sentence], "the fault note holds tell-pm's sentence");

	mac.runs(unheard(1, 9));
	mac.run("watchdog");
	assert.equal(noticesOf(mac, "pm-factory").trim().split("\n").length, 1, "the report left unread counts as made, so the next look leaves no second one");
});

void test("a repeated-fault report that report-pm never answers does not hold up the look, and no report counts as made", async () => {
	// The report leaves through report-pm, as the Run lines leave through tell-pm: with
	// herdr behind it sleeping half a minute on every call, the shortened shared limit
	// ends the look's report within it, the log and the fault note say no answer came
	// within the limit, and the report is not left.
	const mac = factoryHome();
	mac.project("app");
	const factory = mac.project("factory");
	const stands = mac.manager("pm-factory", { role: "pm", folder: factory, pane: "p9", state: "idle" });

	mac.runs(unheard(1, 3));
	mac.run("watchdog");
	assert.equal(noticesOf(mac, "pm-factory"), "");

	mac.stand("herdr-slow", "30");
	await died(stands);
	mac.runs(unheard(1, 6));

	const at = Date.now();
	mac.run("watchdog", [], { env: { FACTORY_TELL_TIMEOUT_SECONDS: "2" } });

	assert.ok(Date.now() - at < 15_000, "the look went on within the limit, not for herdr's half minute");
	assert.match(watchdogLog(mac), /could not report run-unheard to the factory Project Manager: .*did not answer within 2 seconds/, "the log says the report could not be made because no answer came within the limit");
	const reported = faultsOf(mac).filter((each) => each.kind === "reported");
	assert.equal(reported.length, 1, "one report was tried in the look");
	assert.match(reported[0]?.trouble ?? "", /did not answer within 2 seconds/, "the fault note holds the same trouble");
	assert.equal(reported[0]?.left, false, "no answer in time was not left");
});

void test("a repeated-fault report that report-pm could not leave at all is tried again at the next look that meets the fault, and once in a look", async () => {
	// While the notices folder is a file, tell-pm cannot write the line and report-pm ends
	// nonzero, so no report was left: later faults in the same look do not try it again, and
	// the next look that meets the fault does. Its Manager runs, so the retried report is
	// told at once when the folder is a folder again.
	const mac = factoryHome();
	mac.project("app");
	const factory = mac.project("factory");
	mac.manager("pm-factory", { role: "pm", folder: factory, pane: "p9", state: "idle" });
	const noticesPath = join(mac.factory, "notices");
	writeFileSync(noticesPath, "not a folder\n");

	mac.runs(unheard(1, 3));
	mac.run("watchdog");
	mac.runs(unheard(1, 6));
	mac.run("watchdog");
	const failed = faultsOf(mac).filter((each) => each.kind === "reported");
	assert.equal(failed.length, 1, "one report was tried in the look, though the fault was met again in it");
	assert.match(failed[0]?.trouble ?? "", /was not left for pm-factory/, "the fault note holds why report-pm could not leave it");
	assert.equal(noticesOf(mac, "pm-factory"), "");

	rmSync(noticesPath);
	mkdirSync(noticesPath, { recursive: true });
	mac.runs(unheard(1, 9));
	mac.run("watchdog");
	const told = noticesOf(mac, "pm-factory").trim().split("\n");
	assert.equal(told.length, 1, "the next look that meets the fault tried the report again, and it was left");
	assert.match(told[0] ?? "", /The watchdog met the same fault 6 times in a day: run-unheard/, "the retried report names the fault and every time it was met");
	assert.deepEqual(faultsOf(mac).filter((each) => each.kind === "reported").map((each) => each.trouble === ""), [false, true], "the first report could not be left and the retried one was told");
});

void test("a look on record, two looks on and a look off write exactly three setting lines, in faults.jsonl and in the log, each with its time", () => {
	const mac = factoryHome();
	const before = Date.now() / 1000;

	mac.profile("WATCHDOG=record\n");
	assert.equal(mac.run("watchdog").status, 0);
	mac.profile("WATCHDOG=on\n");
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(mac.run("watchdog").status, 0, "a second look on the same setting writes no second line");
	mac.profile("WATCHDOG=off\n");
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(mac.run("watchdog").status, 0, "nor does a second look off");

	const after = Date.now() / 1000;
	const settings = settingFaults(mac);
	assert.deepEqual(settings.map((fault) => fault.what), ["record", "on", "off"], "the three values written down, in order");

	for (const fault of settings) {
		assert.ok(fault.at !== undefined && fault.at >= before && fault.at <= after, "each fault note carries the time its look ran");
	}

	assert.deepEqual(otherFaults(mac), [], "nothing else was written down");

	const lines = watchdogLog(mac).trim().split("\n");
	assert.equal(lines.length, 3, "exactly three such lines in the log");

	for (const [line, value] of [[lines[0], "record"], [lines[1], "on"], [lines[2], "off"]] as const) {
		assert.match(line ?? "", new RegExp(`^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2} WATCHDOG is now ${value}$`), "each log line carries its time and the new value");
	}
});

void test("a look that is off writes nothing else and looks at no Manager and no Run", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	mac.runs([
		{ id: "22222222-bbbb", status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app", completed_at: hoursAgo(1) },
	]);
	await died(stands);

	assert.equal(mac.run("watchdog").status, 0);

	assert.deepEqual(settingFaults(mac).map((fault) => fault.what), ["off"], "the one setting line a first look off writes");
	assert.deepEqual(otherFaults(mac), [], "and no other fault note");
	assert.deepEqual(repairLogLines(mac), [], "and no other log line");
	assert.equal(mac.log("herdr"), "", "no Manager was looked at: herdr was never asked");
	assert.equal(mac.log("archon"), "", "no Run was looked at: Archon was never asked");
	assert.deepEqual(typed(mac), [], "nothing was typed into a pane");
	assert.equal(existsSync(join(mac.factory, "watchdog", "seen.json")), false, "no look was kept for the next");
	assert.equal(noticesOf(mac, "em-app-app-1"), "", "no Manager was told");
});

void test("two faults noted on record send no report at the first real repair, and the third real one sends one saying three times", () => {
	const mac = factoryHome();
	mac.project("app");
	const factory = mac.project("factory");
	mac.manager("pm-factory", { role: "pm", folder: factory, state: "idle" });

	mac.profile("WATCHDOG=record\n");
	mac.runs(unheard(1, 3));
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(faultsOf(mac).filter((fault) => fault.kind === "run-unheard").map((fault) => fault.acted), [false, false], "two faults of a kind noted on record within the day");
	assert.equal(noticesOf(mac, "pm-factory"), "", "noting them sent no report");

	mac.profile("WATCHDOG=on\n");
	mac.runs(unheard(1, 4));
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(noticesOf(mac, "pm-factory"), "", "the first real repair of that kind sends no report about the two noted before");

	mac.runs(unheard(1, 6));
	assert.equal(mac.run("watchdog").status, 0);
	const told = noticesOf(mac, "pm-factory").trim().split("\n");
	assert.equal(told.length, 1, "the third real repair sends one report");
	assert.match(told[0] ?? "", /The watchdog met the same fault 3 times in a day: run-unheard/, "and it says three times, counting only the repairs really made");
});
