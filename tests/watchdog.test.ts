/**
 * The watchdog (bin/watchdog), one look at a time, on a person's home: a Manager that died or hangs is
 * brought back in its pane, a Run nobody heard end is told of, and everything else is left alone.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { putProgram } from './fixtures/copy-template.ts';
import { factoryHome, promised } from './fixtures/factory-home.ts';
import type { Bead, Home } from './fixtures/factory-home.ts';

const atAShellPrompt = JSON.stringify({ result: { process_info: { shell_pid: 4242, foreground_process_group_id: 4242, foreground_processes: [{ argv0: "-zsh" }] } } });

const inAnEditor = JSON.stringify({ result: { process_info: { shell_pid: 4242, foreground_process_group_id: 9999, foreground_processes: [{ argv0: "vim" }] } } });

const launcherInFront = JSON.stringify({ result: { process_info: { shell_pid: 4242, foreground_process_group_id: 7777, foreground_processes: [{ argv0: "/bin/sh" }] } } });

const paneOf = (focused: boolean): string => JSON.stringify({ result: { panes: [{ pane_id: "p7", focused }] } });

/** A watchdog look whose openings give up waiting after two seconds, under the hash seed named: each look is its own process, so the seed chooses its set order. */
const impatientOnSeed = (seed: string) => ({ env: { FACTORY_OPENING_TIMEOUT_SECONDS: "2", PYTHONHASHSEED: seed } });

/** What the watchdog typed into panes, as herdr was asked to. */
const typed = (mac: Home): Array<string> => mac.log("herdr").split("\n").filter((line) => line.startsWith("pane run "));

/** Every stand-in herdr call starting with `prefix`, as herdr was asked to. */
const herdrCalls = (mac: Home, prefix: string): Array<string> => mac.log("herdr").split("\n").filter((line) => line.startsWith(prefix));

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

/** Writes one Notice line and the record of its being taken in -- `delivered` at `deliveredAt`, as project-manager/notices.ts records it when pi pulls a Notice into the conversation -- with no later record of a session acting on it, as when the turn holding it failed or was stopped. */
const leaveDeliveredNotice = (mac: Home, label: string, deliveredAt: number): void => {
	const line = "2026-12-30 10:00 a line taken in whose turn failed";
	const id = createHash("sha256").update(line).digest("hex").slice(0, 16);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", `${label}.md`), `${line}\n`);
	writeFileSync(join(mac.factory, "notices", `${label}.status`), `${JSON.stringify({ id, status: "delivered", at: deliveredAt })}\n`);
};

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

/** Ages every Epic standstill kept in seen.json by `minutes`, so the next look stands that much later than the look that first saw the Epic still. */
const ageEpicStill = (mac: Home, minutes: number): void => {
	const file = join(mac.factory, "watchdog", "seen.json");

	if (!existsSync(file)) {return;}

	const held = promised<{ still?: Record<string, { since: number }> }>(readFileSync(file, "utf8"));

	for (const entry of Object.values(held.still ?? {})) {
		entry.since -= minutes * 60;
	}

	writeFileSync(file, JSON.stringify(held) + "\n");
};

/** An Epic marked as being built whose claimed piece has no Run going, nothing waiting and no question open: from the first look at it, it stands still. */
const stillEpic = (mac: Home): string => mac.project("app", {
	beads: [
		{ id: "app-1", issue_type: "epic", parent: "app-root", labels: ["building", "epic-branch:app-1-work"] },
		{ id: "app-1.1", parent: "app-1", status: "closed" },
		{ id: "app-1.2", parent: "app-1", status: "in_progress" },
		{ id: "app-2", issue_type: "epic", parent: "app-root", labels: ["epic-branch:app-2-work"] },
		{ id: "app-2.1", parent: "app-2", status: "in_progress" },
		{ id: "app-1.3", issue_type: "epic", parent: "app-1" },
		{ id: "app-1.3.1", parent: "app-1.3", status: "in_progress" },
		{ id: "app-9", parent: "app-root", status: "in_progress" },
	],
});

/** A still Epic first looked at and aged past the hour in seen.json, as an hour of looks would leave it. */
const stillAgedPastHour = (mac: Home): string => {
	const folder = stillEpic(mac);

	assert.equal(mac.run("watchdog").status, 0);
	ageEpicStill(mac, 61);

	return folder;
};

/** Two further looks, neither of which writes a standstill line. */
const assertNoStillWritten = (mac: Home, why: string): void => {
	assert.equal(mac.run("watchdog").status, 0, why);
	assert.equal(mac.run("watchdog").status, 0, why);
	assert.deepEqual(faultsOf(mac).filter((fault) => fault.kind === "epic-still"), [], why);
	assert.doesNotMatch(watchdogLog(mac), /Epic app-1 stands still/, why);
	assert.doesNotMatch(noticesOf(mac, "em-app-app-1"), /Epic app-1 is marked as being built/, why);
};

/** Changes one Bead in the Beads stand-in bd reads for `app` between two looks, as bd itself would between them. */
const setBead = (mac: Home, folder: string, id: string, change: (bead: Bead) => Bead): void => {
	const beads = mac.beads("app").map((bead) => bead.id === id ? change({ ...bead }) : bead);
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify(beads));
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

/** Makes every Manager on this Mac look as if it has stood in its state `minutes` ago, so a look can tell idle from just settled. */
const ageState = (mac: Home, minutes: number): void => {
	const store = new DatabaseSync(join(mac.factory, "record.db"));
	store.prepare("UPDATE managers SET state_at = ?").run(hoursAgo(minutes / 60));
	store.close();
};

/** The close request tidying leaves for a Manager process, by its process number. */
const closeRequest = (mac: Home, stands: ReturnType<Home["manager"]>): string => join(mac.factory, "close", String(stands.pid));

/** What a real Manager does when it quits itself: it writes that it ended, and its process goes. */
const goodbye = async (mac: Home, stands: ReturnType<Home["manager"]>): Promise<void> => {
	mac.run("record", ["manager-ended", String(stands.pid)]);
	await died(stands);
};

type StandingPane = { pane_id: string; workspace_id?: string; tab_id?: string; focused?: boolean; label?: string; agent?: string };

/** Stands in herdr's pane list for this Mac. */
const standingPanes = (mac: Home, panes: Array<StandingPane>): void => {
	mac.stand("panes.json", JSON.stringify({ result: { panes } }));
};

/** An Epic Manager still running on a going Run while its Project Manager has closed with a goodbye, on a conversation of its own. */
const runningManagerClosedAbove = async (mac: Home, options: Parameters<Home["project"]>[1] = {}) => {
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }], ...options });
	const managerSession = join(mac.home, "manager.jsonl");
	writeFileSync(managerSession, "{}\n");
	const stands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p7", state: "idle", session: managerSession });
	const projectSession = join(mac.home, "project.jsonl");
	writeFileSync(projectSession, "{}\n");
	const projectStands = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle", session: projectSession });
	await goodbye(mac, projectStands);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	return { folder, stands, managerSession, projectSession };
};

/** The Epic Manager and Project Manager both closed with a goodbye, each on a conversation of its own, while a Run is going. The pane the next space made stands in the pane list already, as herdr would list the Project Manager's pane once it runs there. */
const allClosedWithRun = async (mac: Home, options: Parameters<Home["project"]>[1] = {}) => {
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }], ...options });
	const managerSession = join(mac.home, "manager.jsonl");
	writeFileSync(managerSession, "{}\n");
	const managerStands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p8", state: "idle", session: managerSession });
	const projectSession = join(mac.home, "project.jsonl");
	writeFileSync(projectSession, "{}\n");
	const projectStands = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle", session: projectSession });
	await goodbye(mac, managerStands);
	await goodbye(mac, projectStands);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);
	standingPanes(mac, [{ pane_id: "new-pane", workspace_id: "w1", tab_id: "t1", focused: false }]);

	return { folder, managerSession, projectSession };
};

/** Every line of news.jsonl on this Mac, in the order written. */
const newsOf = (mac: Home): Array<{ kind?: string; project?: string; text?: string }> => {
	const file = join(mac.factory, "news.jsonl");

	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => promised<{ kind?: string; project?: string; text?: string }>(line)) : [];
};

/** How often this Mac's Archon was asked for every Run at once, as the worktree report asks. */
const reportRuns = (mac: Home): number => mac.log("archon").split("\n").filter((line) => line.includes('"workflow", "runs", "--all"')).length;

type LandedSetup = { folder: string; wt: string; branch: string };

/** gh at the edge for one of these projects: its pull requests read successfully as none, standing in for GitHub as the Archon stand-in stands in for Archon. */
const noPullRequests = (mac: Home): void => {
	putProgram(join(dirname(mac.home), "bin", "gh"), "#!/bin/sh\necho '[]'\n");
};

/** Adds a linked worktree on `branch` to a project whose work is then squashed into main and pushed, aged two days at the moment git made it. */
const addLandedWorktree = (mac: Home, folder: string, branch: string, wtName: string): string => {
	const wt = join(mac.home, "projects", wtName);
	mac.git(folder, "worktree", "add", "-q", "-b", branch, wt);
	writeFileSync(join(wt, "file.txt"), `one\nlanded on ${branch}\n`);
	mac.git(wt, "add", "-A");
	mac.git(wt, "commit", "-qm", "change");
	mac.git(wt, "push", "-q", "-u", "origin", branch);
	mac.git(folder, "merge", "-q", "--squash", branch);
	mac.git(folder, "commit", "-qm", `squash ${branch}`);
	mac.git(folder, "push", "-q", "origin", "main");
	const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3_600_000);
	utimesSync(join(wt, ".git"), twoDaysAgo, twoDaysAgo);

	return wt;
};

/** A real linked worktree of a real project whose work was squashed into main and pushed, aged two days at the moment git made it. With `completed`, a completed Run of it is reported, so its row's command is `archon complete`; without one, only its age can finish it, and git removes it. */
const landedWorktree = (mac: Home, branch: string, wtName: string, options: { completed?: boolean; priority?: number; state?: string } = {}): LandedSetup => {
	const folder = mac.project("app", options);
	mac.origin("app", ["main"]);
	// As a clone leaves it: the remote's HEAD branch is known, which a bare `remote add`
	// and push does not set.
	mac.git(folder, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
	noPullRequests(mac);
	const wt = addLandedWorktree(mac, folder, branch, wtName);

	if (options.completed) {mac.runs([{ id: "run-old-1", status: "completed", working_path: wt, metadata: { dispatch: { base_branch: "main" } } }]);}

	return { folder, wt, branch };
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

void test("a died renamed Epic agent is not brought back beside the planning agent still running under its eo label", async () => {
	// restart_in_own_pane for the renamed agent asks its counterpart: the one agent still
	// running under eo-... is this Manager already up, so no second pane is started for it.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const session = join(mac.home, "planning.jsonl");
	writeFileSync(session, "{}\n");
	mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session });
	const stands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle", session });
	mac.stand("process-info.json", atAShellPrompt);
	mac.stand("cwd-p7", folder);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	await died(stands);

	mac.run("watchdog");
	mac.run("watchdog");

	assert.deepEqual(typed(mac), [], "nothing typed: the planning agent is already running under its old label");
});

void test("a died planning agent whose retired agent was set aside at the install is brought back once, on the planning conversation", async () => {
	// The planning agent died; the retired agent's record was set aside at the install
	// (the newer record). The watchdog's way back
	// (restart_in_own_pane) opens the planning conversation once, not the retired agent's
	// newer one, whichever pane it types into first.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const planning = join(mac.home, "planning.jsonl");
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(planning, "{}\n");
	writeFileSync(retired, "{}\n");
	const plannedStands = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "app-1-work", folder, pane: "p5", state: "idle", session: planning });
	const retiredStands = mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "app-1-work", folder, pane: "p7", state: "idle", session: retired });
	mac.stand("process-info.json", atAShellPrompt);
	await died(plannedStands);
	// The set-aside record stands ended, as install marked it: the watchdog does not bring it back.
	await goodbye(mac, retiredStands);

	mac.run("watchdog");
	mac.run("watchdog");

	assert.equal(typed(mac).length, 1, "one start typed, not one for each former agent");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p[57] cd ${folder} && FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session ${planning}$`), "on the planning conversation, under the new name");
	assert.doesNotMatch(typed(mac).join("\n"), new RegExp(retired), "the retired conversation is never opened");
});

void test("an agent that died under its eo- label, brought back under em- and quit with a goodbye, is not brought back again", async () => {
	// died() judges the two labels of the Epic's one agent as one: the goodbye of the
	// process that came back under em-... settles the death under eo-..., so past the
	// ten-minute gate the watchdog does not start it a second time. Before the rename the
	// new record carried the same label and settled it; judging each label alone leaves
	// the eo- row died for good, and quitting the renamed agent at its prompt would have
	// it started again minutes later.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const planning = join(mac.home, "planning.jsonl");
	writeFileSync(planning, "{}\n");
	const plannedStands = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "app-1-work", folder, pane: "p5", state: "idle", session: planning });
	mac.stand("process-info.json", atAShellPrompt);
	await died(plannedStands);

	mac.run("watchdog");
	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "the died agent was brought back once, under its new label");

	const backUp = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p5", state: "idle", session: planning });
	await goodbye(mac, backUp);

	// Past the ten-minute gate, with the start note spent: nothing is due any more.
	ageFaults(mac, 11);
	utimesSync(join(mac.factory, "start-locks", "em-app-app-1.starting"), new Date(), new Date(Date.now() - 11 * 60_000));
	mac.run("watchdog");
	mac.run("watchdog");

	assert.equal(typed(mac).length, 1, "the goodbye under em- settles the death under eo-: no second start is typed");
	assert.deepEqual(otherFaults(mac).map((fault) => fault.kind), ["manager-died"], "and no second death is written down");
});

void test("an agent brought back under em- that dies again within ten minutes is not brought back a second time on the eo- repair", async () => {
	// The repair that brought it back was noted under its eo-... label, the name it died
	// under. The ten-minute gate asks under both labels, so the second death as em-...
	// within the gate is held, not started again at its second empty look.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const planning = join(mac.home, "planning.jsonl");
	writeFileSync(planning, "{}\n");
	const plannedStands = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "app-1-work", folder, pane: "p5", state: "idle", session: planning });
	mac.stand("process-info.json", atAShellPrompt);
	await died(plannedStands);

	mac.run("watchdog");
	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "the died agent was brought back once");

	const backUp = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p5", state: "idle", session: planning });
	await died(backUp);

	mac.run("watchdog");
	mac.run("watchdog");

	assert.equal(typed(mac).length, 1, "the eo- repair still holds the gate for the same agent under em-...");
	assert.deepEqual(otherFaults(mac).map((fault) => [fault.kind, fault.what]), [["manager-died", "eo-app-app-1"]], "and no second repair is noted");
});

void test("a needed Epic agent that died, with the retired agent's record set aside and newer, is opened by the tidying on the planning conversation", async () => {
	const mac = factoryHome();
	mac.panesRun();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const planning = join(mac.home, "planning.jsonl");
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(planning, "{}\n");
	writeFileSync(retired, "{}\n");
	const plannedStands = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "app-1-work", folder, pane: "p5", state: "idle", session: planning });
	const retiredStands = mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "app-1-work", folder, pane: "p7", state: "idle", session: retired });
	standingPanes(mac, []);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.1", codebase_name: "p/app" }]);
	await died(plannedStands);
	await goodbye(mac, retiredStands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "one opening, for the Epic's one agent");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run new-pane FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session ${planning}$`), "on the planning conversation, not the retired agent's newer record");
	assert.doesNotMatch(typed(mac).join("\n"), new RegExp(retired), "and the retired conversation is never opened");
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

void test("a stopped Epic Manager whose newest dead record names no conversation is brought back in its pane on its older conversation, and a line after that start names the same file", async () => {
	// pi ended in its first seconds after a restart in the pane, so the newest record names no
	// conversation while the older record's file still stands. The watchdog must start it on
	// that file, not on an empty conversation that would become the newest from then on.
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const session = join(mac.home, "the-managers.jsonl");
	writeFileSync(session, "{}\n");
	await died(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle", session }));
	await died(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle" }));
	mac.stand("process-info.json", atAShellPrompt);

	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first look at its empty prompt types nothing");

	mac.run("watchdog");

	assert.equal(typed(mac).length, 1);
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p7 cd ${folder} && FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=work \\S+/project-manager/start --session ${session}$`), "the watchdog started it in its own pane on the older conversation");

	// The start the watchdog typed records itself with no conversation and ends at once, in
	// the same pane: a line for the stopped Manager afterwards still names the same file.
	await died(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle" }));
	const told = mac.run("tell-pm", ["app-1", "after the watchdog start"], { cwd: folder });

	assert.equal(told.status, 0, told.stderr);
	assert.equal(typed(mac).length, 2, "tell-pm opened the stopped Manager again");
	assert.match(typed(mac)[1] ?? "", new RegExp(`--session ${session}$`), "tell-pm names the same conversation file");
});

void test("a stopped Epic Manager whose Epic is deferred is brought back, a deferred Epic standing as an open one does", async () => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic", status: "deferred" }, { id: "app-1.1", parent: "app-1" }] });
	const session = join(mac.home, "the-managers.jsonl");
	writeFileSync(session, "{}\n");
	await died(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p7", state: "idle", session }));
	mac.stand("process-info.json", atAShellPrompt);

	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first look at its empty prompt types nothing");

	mac.run("watchdog");
	assert.equal(typed(mac).length, 1, "the second look brings the Manager back, though its Epic is deferred");
	assert.match(typed(mac)[0] ?? "", /FACTORY_EM_EPIC=app-1/, "in its own pane, for its Epic");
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

void test("a Manager that died in a project below the floor is left alone though its P0 Epic is open", async () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P1\n");
	const { stands } = epicManager(mac, "idle", { priority: 4, beads: [{ id: "app-1", issue_type: "epic", priority: 0 }, { id: "app-1.1", parent: "app-1" }] });
	mac.stand("process-info.json", atAShellPrompt);
	await died(stands);
	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the first look at its empty prompt types nothing");
	mac.run("watchdog");
	assert.deepEqual(typed(mac), [], "the second look brings back no Manager the floor holds back, judged by the project's own level");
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
	assert.deepEqual(Object.keys(promised<{ hung: unknown }>(readFileSync(seen, "utf8"))), ["hung", "dead", "still"], "the look leaves a seen.json that can be read again, now holding Epic standstills beside hung and dead Managers");
});

void test("a Manager stuck on a prompt nobody was shown is started again and told so, and one the person may know of is left", async () => {
	for (const [why, minutes, focused, asks, again, askingAs] of [
		["nobody was shown it", 11, false, false, true],
		["it has only just opened", 5, false, false, false],
		["the person looks at the pane", 11, true, false, false],
		["a question of its own is open for him", 11, false, true, false],
		["its own question was asked under eo- before the rename, so he may know of it", 11, false, true, false, "eo-app-app-1"],
	] as const) {
		const mac = factoryHome();
		const { folder } = epicManager(mac, "asking");
		mac.stand("process-info.json", atAShellPrompt);
		mac.stand("panes.json", paneOf(focused));

		if (asks) {mac.run("factory", ["ask", "app-1", "decision", "Which?"], { cwd: folder, env: { FACTORY_PM_AGENT: askingAs ?? "em-app-app-1" } });}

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
		{ id: silentRun, status: "completed", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.1", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${silentRun}`), completed_at: hoursAgo(1) },
		{ id: refusedRun, status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.2", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${refusedRun}`), completed_at: hoursAgo(1) },
		{ id: stepsLeftRun, status: "completed", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.3", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${stepsLeftRun}`), completed_at: hoursAgo(1) },
		{ id: landedRun, status: "completed", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.4", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${landedRun}`), completed_at: hoursAgo(1) },
		{ id: manualRun, status: "completed", workflow_name: "factory-build", user_message: "em-app-app-2 \u00b7 app-2.1", codebase_name: "p/app", working_path: join(workspace, "worktrees", "archon", `task-factory-build-${manualRun}`), completed_at: hoursAgo(1) },
	]);

	mac.run("watchdog");

	const told = noticesOf(mac, "em-app-app-1");
	assert.doesNotMatch(told, /11111111/, "no line for the build whose silent note stands");
	assert.match(told, /Run 22222222-2222-2222-2222-222222222222 \(factory-build\) for app-1\.2 ended failed and its own Notice never came/, "the refused build no Notice names is still told of");
	assert.doesNotMatch(told, /44444444/, "and no line for a landed build that closed its piece while its Epic is being built");
	assert.equal(faultsOf(mac).filter((fault) => fault.kind === "run-unheard" && fault.what === silentRun).length, 0, "and no fault note for the silent build");
	assert.equal(faultsOf(mac).filter((fault) => fault.kind === "run-unheard" && fault.what === refusedRun).length, 1, "with one fault note for the refused build");
	assert.match(told, /Run 33333333-3333-3333-3333-333333333333 \(factory-build\) for app-1\.3 ended completed and its own Notice never came/, "a landed build whose piece has steps left was told by design, so its lost Notice still gets a line");
	assert.match(noticesOf(mac, "em-app-app-2"), /Run 55555555-5555-5555-5555-555555555555 \(factory-build\) for app-2\.1 ended completed and its own Notice never came/, "a landed build of an Epic not being built, holding no silent note, still gets its line");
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
		{ id: "11111111-1111-1111-1111-111111111111", status: "completed", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.1", codebase_name: "p/app", working_path: runsOf("11111111-1111-1111-1111-111111111111"), completed_at: hoursAgo(2) },
		{ id: "22222222-2222-2222-2222-222222222222", status: "completed", workflow_name: "factory-build", user_message: "em-app-app-2 \u00b7 app-2.1", codebase_name: "p/app", working_path: runsOf("22222222-2222-2222-2222-222222222222"), completed_at: hoursAgo(2) },
		{ id: "33333333-3333-3333-3333-333333333333", status: "failed", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.2", codebase_name: "p/app", working_path: runsOf("33333333-3333-3333-3333-333333333333"), completed_at: hoursAgo(2) },
	]);

	mac.run("watchdog");

	assert.doesNotMatch(noticesOf(mac, "em-app-app-1"), /11111111/, "no line for app-1's landed last piece");
	assert.doesNotMatch(noticesOf(mac, "em-app-app-2"), /22222222/, "no line for app-2's landed last piece");
	assert.match(noticesOf(mac, "em-app-app-1"), /Run 33333333-3333-3333-3333-333333333333 \(factory-build\) for app-1\.2 ended failed and its own Notice never came/, "the refused build still gets its line");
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

void test("an Epic that stands still for over an hour writes one log line on record over several looks, and none in a Notice file", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	stillEpic(mac);

	assert.equal(mac.run("watchdog").status, 0);
	ageEpicStill(mac, 30);
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(faultsOf(mac).filter((fault) => fault.kind === "epic-still"), [], "half an hour still is no fault yet");
	ageEpicStill(mac, 31);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(mac.run("watchdog").status, 0);

	const faults = faultsOf(mac).filter((fault) => fault.kind === "epic-still");

	assert.equal(faults.length, 1, "one standstill is written once over several looks");
	assert.deepEqual([faults[0]?.what, faults[0]?.acted], ["app-1", false]);
	assert.match(watchdogLog(mac), /would have: told em-app-app-1 that Epic app-1 stands still/);
	assert.equal(noticesOf(mac, "em-app-app-1"), "", "on record no line reaches a Notice file");
	assert.equal(noticesOf(mac, "em-app-app-1"), "");
});

void test("an Epic that stands still for over an hour tells its agent once when the watchdog is on", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\n");
	stillEpic(mac);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(noticesOf(mac, "em-app-app-1"), "", "nothing at the first look");
	ageEpicStill(mac, 61);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(mac.run("watchdog").status, 0);

	const told = noticesOf(mac, "em-app-app-1").trim().split("\n").filter(Boolean);

	assert.equal(told.length, 1, "its agent gets one line for that standstill");
	assert.match(told[0] ?? "", /Epic app-1 is marked as being built and has stood still for \d+ minutes/);
	const faults = faultsOf(mac).filter((fault) => fault.kind === "epic-still");

	assert.deepEqual(faults.map((fault) => [fault.what, fault.acted]), [["app-1", true]]);
});

void test("no standstill line is written while a build of the Epic is going", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\n");
	stillAgedPastHour(mac);
	mac.runs([
		{ id: "11111111-1111-1111-1111-111111111111", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.2", codebase_name: "p/app", last_activity_at: hoursAgo(0.1) },
	]);

	assertNoStillWritten(mac, "a build is going");
});

void test("no standstill line is written while a build paused at a gate is older than the newest hundred Runs", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\n");
	stillEpic(mac);

	// A hundred and one newer ended Runs crowd the paused gate Run for app-1.2 out of the
	// newest hundred: asking Archon by status still finds it, as a list of the newest does not.
	const ended = Array.from({ length: 101 }, (_, index) => ({
		id: `${2000 + index}-0000-0000`, status: "completed", workflow_name: "factory-build",
		user_message: "em-app-app-1 \u00b7 app-1.2", codebase_name: "p/app", completed_at: hoursAgo(0.05),
	}));

	mac.runs([
		...ended,
		{ id: "11111111-1111-1111-1111-111111111111", status: "paused", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.2", codebase_name: "p/app", last_activity_at: hoursAgo(50), question: "Approve the demo?" },
	]);

	assert.equal(mac.run("watchdog").status, 0);
	ageEpicStill(mac, 61);
	assertNoStillWritten(mac, "a paused build older than the newest hundred Runs");
});

void test("no standstill line is written while a build of the Epic is waiting", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\n");
	const folder = stillAgedPastHour(mac);
	// A start queued through the real run-slots, its one place taken by a Run of another piece.
	mac.profile("MAX_RUNS=1\nWATCHDOG=on\n");
	mac.runs([
		{ id: "99999999-9999-9999-9999-999999999999", status: "running", workflow_name: "factory-research", user_message: "pm-app \u00b7 app-9", codebase_name: "p/app" },
	]);
	const archon = join((mac.env.PATH ?? "").split(":")[0] ?? "", "archon");
	const queued = mac.run("run-slots", ["--", archon, "workflow", "run", "factory-build", "--detach", "em-app-app-1 \u00b7 app-1.2"], { cwd: folder, env: { FACTORY_RUN_SPACING_SECONDS: "0" } });

	assert.equal(queued.status, 0, queued.stderr);
	assertNoStillWritten(mac, "a build is waiting");
});

void test("no standstill line is written while a piece of the Epic is ready", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\n");
	const folder = stillAgedPastHour(mac);
	setBead(mac, folder, "app-1.2", (bead) => ({ ...bead, status: "open" }));

	assertNoStillWritten(mac, "a piece is ready");
});

void test("no standstill line is written while a question to the person is open on a piece of the Epic", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\n");
	const folder = stillAgedPastHour(mac);
	const asked = mac.run("factory", ["ask", "app-1.2", "decision", "Which?"], { cwd: folder, env: { FACTORY_PM_AGENT: "em-app-app-1" } });

	assert.equal(asked.status, 0, asked.stderr);
	assertNoStillWritten(mac, "a question is open");
});

void test("no standstill line is written while a piece waits for another Epic", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\n");
	const folder = stillAgedPastHour(mac);
	setBead(mac, folder, "app-1.2", (bead) => ({ ...bead, status: "open", waits_for: ["app-2.1"] }));

	assertNoStillWritten(mac, "a piece waits for another Epic");
});

void test("no standstill line is written while the Epic itself waits for another Epic", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\n");
	const folder = stillAgedPastHour(mac);
	setBead(mac, folder, "app-1", (bead) => ({ ...bead, waits_for: ["app-2"] }));
	setBead(mac, folder, "app-1.2", (bead) => ({ ...bead, status: "open" }));

	assertNoStillWritten(mac, "the Epic itself waits for another Epic");
});

void test("no standstill line is written while a piece under a sub-Epic waits for another Epic", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\n");
	const folder = stillAgedPastHour(mac);
	setBead(mac, folder, "app-1.3.1", (bead) => ({ ...bead, status: "open", waits_for: ["app-2.1"] }));

	assertNoStillWritten(mac, "a piece under a sub-Epic waits for another Epic");
});

void test("a standstill is written while a piece waits for a Bead that sits in no Epic", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const folder = stillAgedPastHour(mac);
	// app-9 hangs directly under the project root, which is an Epic by type but no other Epic.
	setBead(mac, folder, "app-1.2", (bead) => ({ ...bead, status: "open", waits_for: ["app-9"] }));

	assert.equal(mac.run("watchdog").status, 0);
	const faults = faultsOf(mac).filter((fault) => fault.kind === "epic-still");

	assert.equal(faults.length, 1, "waiting on a loose Bead is no exemption: the Epic stands still");
	assert.deepEqual([faults[0]?.what, faults[0]?.acted], ["app-1", false]);
	assert.match(watchdogLog(mac), /would have: told em-app-app-1 that Epic app-1 stands still/);
});

void test("a standstill written on record is told once the watchdog is switched on", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	stillEpic(mac);

	assert.equal(mac.run("watchdog").status, 0);
	ageEpicStill(mac, 61);
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(faultsOf(mac).filter((fault) => fault.kind === "epic-still").map((fault) => fault.acted), [false], "written on record, and only written");
	assert.equal(noticesOf(mac, "em-app-app-1"), "");

	mac.profile("WATCHDOG=on\n");
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(mac.run("watchdog").status, 0);

	const told = noticesOf(mac, "em-app-app-1").trim().split("\n").filter(Boolean);

	assert.equal(told.length, 1, "switched on, its agent is told once");
	assert.match(told[0] ?? "", /Epic app-1 is marked as being built and has stood still/);
	assert.deepEqual(faultsOf(mac).filter((fault) => fault.kind === "epic-still").map((fault) => fault.acted), [false, true]);
});

void test("after the Epic moved and stood still again a second standstill line is written", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const folder = stillEpic(mac);

	assert.equal(mac.run("watchdog").status, 0);
	ageEpicStill(mac, 61);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(faultsOf(mac).filter((fault) => fault.kind === "epic-still").length, 1);

	// The Epic moves: its claimed piece stands open and ready again.
	setBead(mac, folder, "app-1.2", (bead) => ({ ...bead, status: "open" }));
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(faultsOf(mac).filter((fault) => fault.kind === "epic-still").length, 1, "and while it has moved no new line is written");

	// Still again: claimed, with nothing going, waiting or ready.
	setBead(mac, folder, "app-1.2", (bead) => ({ ...bead, status: "in_progress" }));
	assert.equal(mac.run("watchdog").status, 0);
	ageEpicStill(mac, 61);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(mac.run("watchdog").status, 0);

	const faults = faultsOf(mac).filter((fault) => fault.kind === "epic-still");

	assert.equal(faults.length, 2, "a new standstill after the Epic moved is written again");
	assert.equal(repairLogLines(mac).filter((line) => line.includes("Epic app-1 stands still")).length, 2);
	assert.equal(noticesOf(mac, "em-app-app-1"), "", "on record still no Notice");
});

void test("a standstill in a held project writes nothing, and its hour runs again when the project opens", () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=record\n");
	const folder = stillEpic(mac);

	assert.equal(mac.run("watchdog").status, 0);
	setRootStatus(mac, folder, "deferred");
	ageEpicStill(mac, 61);
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(faultsOf(mac).filter((fault) => fault.kind === "epic-still"), [], "a paused project's Epic stands still on purpose");

	setRootStatus(mac, folder, "open");
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(faultsOf(mac).filter((fault) => fault.kind === "epic-still"), [], "and the held hour does not count when it opens again");
	ageEpicStill(mac, 61);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(faultsOf(mac).filter((fault) => fault.kind === "epic-still").length, 1, "still for a full hour once open, it is written");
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

	mac.profile("WATCHDOG=off\nTIDYING=off\n");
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
	mac.profile("WATCHDOG=off\nTIDYING=off\n");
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

void test("a Manager idle for two minutes that nobody needs is asked to close at one look, says goodbye itself, has its pane closed, and is never reported as died", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)), "the look left a close request for its process");
	assert.match(watchdogLog(mac), /asked em-app-app-1 to close/);
	assert.deepEqual(otherFaults(mac), [], "a closing is no fault and goes in no fault note");
	assert.doesNotMatch(mac.log("herdr"), /pane close|tab close|workspace close/, "its pane stands until the Manager itself has gone");

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)), "the request still stands at the next look");
	assert.equal(watchdogLog(mac).split("asked em-app-app-1 to close").length - 1, 1, "and it is asked once, not at every look");

	await goodbye(mac, stands);
	assert.equal(mac.run("watchdog").status, 0);

	const rows = mac.record("SELECT ended_at FROM managers WHERE label = 'em-app-app-1'");
	assert.ok(rows[0]?.ended_at, "its record holds its goodbye");
	assert.match(mac.log("herdr"), /workspace close w1/, "with its last pane the space goes too");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "the close request is taken away once its pane is gone");
	assert.doesNotMatch(watchdogLog(mac), /left alone em-app-app-1/, "the next look writes no died line for it");
	assert.deepEqual(otherFaults(mac), [], "and still no fault note");
});

const keepCases: Array<{ why: string; setup: (mac: Home) => Array<ReturnType<Home["manager"]>> }> = [
	{
		why: "the GM always stays",
		setup: (mac) => {
			const stands = [mac.manager("gm", { role: "gm", folder: mac.home, pane: "pg", state: "idle" })];
			ageState(mac, 3);

			return stands;
		},
	},
	{
		why: "one that is working stays",
		setup: (mac) => {
			const stands = [epicManager(mac, "working").stands];
			ageState(mac, 3);

			return stands;
		},
	},
	{
		why: "one with a prompt open stays",
		setup: (mac) => {
			const stands = [epicManager(mac, "asking").stands];
			ageState(mac, 3);

			return stands;
		},
	},
	{
		why: "one whose Run is going stays",
		setup: (mac) => {
			const stands = [epicManager(mac, "idle").stands];
			mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.1", codebase_name: "p/app" }]);
			ageState(mac, 3);

			return stands;
		},
	},
	{
		why: "one whose Run waits at a gate stays",
		setup: (mac) => {
			const stands = [epicManager(mac, "idle").stands];
			mac.runs([{ id: "77777777-aaaa", status: "paused", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.1", codebase_name: "p/app", question: "Approve?" }]);
			ageState(mac, 3);

			return stands;
		},
	},
	{
		why: "one with an open question of its own stays",
		setup: (mac) => {
			const { folder, stands } = epicManager(mac, "idle");
			mac.run("factory", ["ask", "app-1", "decision", "Which?"], { cwd: folder, env: { FACTORY_PM_AGENT: "em-app-app-1" } });
			ageState(mac, 3);

			return [stands];
		},
	},
	{
		why: "one with a line in its Notice file never taken in stays",
		setup: (mac) => {
			const { stands } = epicManager(mac, "idle");
			mkdirSync(join(mac.factory, "notices"), { recursive: true });
			writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line never taken in\n");
			ageState(mac, 3);

			return [stands];
		},
	},
	{
		why: "one with a line it took in less than a day ago but did not act on stays",
		setup: (mac) => {
			const { stands } = epicManager(mac, "idle");
			leaveDeliveredNotice(mac, "em-app-app-1", Date.now() - 3_600_000);
			ageState(mac, 3);

			return [stands];
		},
	},
	{
		why: "the Project Manager above an Epic Manager that stays stays",
		setup: (mac) => {
			const { folder, stands } = epicManager(mac, "working");
			const project = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
			ageState(mac, 3);

			return [stands, project];
		},
	},
	{
		why: "one whose pane is on screen stays",
		setup: (mac) => {
			const stands = [epicManager(mac, "idle").stands];
			standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: true }]);
			ageState(mac, 3);

			return stands;
		},
	},
	{
		why: "one in a tab on screen stays, although another pane in the tab holds focus",
		setup: (mac) => {
			const stands = [epicManager(mac, "idle").stands];
			standingPanes(mac, [
				{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
				{ pane_id: "p98", workspace_id: "w1", tab_id: "t1", label: "Sidebar", focused: true },
			]);
			ageState(mac, 3);

			return stands;
		},
	},
	{
		why: "one idle for less than two minutes stays",
		setup: (mac) => [epicManager(mac, "idle").stands],
	},
	{
		why: "every Manager of a project whose questions could not be read stays",
		setup: (mac) => {
			const { folder, stands } = epicManager(mac, "idle");
			const project = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
			writeFileSync(join(folder, ".beads", "broken"), "");
			ageState(mac, 3);

			return [stands, project];
		},
	},
	{
		why: "every Manager of a project whose folder is gone stays",
		setup: (mac) => {
			const { folder, stands } = epicManager(mac, "idle");
			const project = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
			renameSync(folder, `${folder}-gone`);
			ageState(mac, 3);

			return [stands, project];
		},
	},
	{
		why: "every Manager when Archon could not be read stays",
		setup: (mac) => {
			const { folder, stands } = epicManager(mac, "idle");
			const project = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
			mac.stand("archon-broken", "");
			ageState(mac, 3);

			return [stands, project];
		},
	},
];

for (const keep of keepCases) {
	void test(`the tidying keeps a Manager: ${keep.why}`, async () => {
		const mac = factoryHome();
		const askedStands = keep.setup(mac);

		assert.equal(mac.run("watchdog").status, 0, keep.why);

		for (const stands of askedStands) {
			assert.equal(existsSync(closeRequest(mac, stands)), false, keep.why);
		}

		if (keep.why === "the GM always stays") {
			assert.doesNotMatch(watchdogLog(mac), /could not read .*questions|not on this Mac's project list, so its Managers were left alone/, "the GM is kept by the GM rule, not by a read that failed");
		}
	});
}

void test("a Manager with a line it took in more than a day ago but did not act on is asked to close, and that line does not open it again once it has closed", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	leaveDeliveredNotice(mac, "em-app-app-1", Date.now() - 48 * 3_600_000);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)), "past a day the line counts as handled, so the Manager is asked to close like any other");
	assert.match(watchdogLog(mac), /asked em-app-app-1 to close/);

	await goodbye(mac, stands);
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "the day-old line does not open it again");
	assert.doesNotMatch(watchdogLog(mac), /opened em-app-app-1 again/);
	assert.match(watchdogLog(mac), /closed em-app-app-1's pane, its tab and its space/, "its pane is closed instead");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "the close request is taken away once its pane is gone");
});

void test("a line left while a Manager closes opens it again elsewhere, and its old pane is closed after it", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { session, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)));

	// The line lands in its Notice file while it is closing, as bin/tell-pm writes one, and no session acts on it.
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "it was opened again, in a pane bring_back made for it");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run (new-pane|split-pane) FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session ${session}$`));
	assert.match(mac.log("herdr"), /workspace close w1/, "its old pane's space is closed once it runs elsewhere");
	assert.match(watchdogLog(mac), /opened em-app-app-1 again/);
	assert.equal(existsSync(closeRequest(mac, stands)), false, "the close request is taken away once its old pane is gone");
});

void test("a --later line left while a Manager closes does not open it again", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)));

	// The --later line lands in its Notice file while it is closing, as bin/tell-pm writes one, and no session acts on it.
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 [later] a landing elsewhere\n");
	await goodbye(mac, stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "a --later line opens nobody again");
	assert.doesNotMatch(watchdogLog(mac), /opened em-app-app-1 again/);
	assert.match(watchdogLog(mac), /closed em-app-app-1's pane, its tab and its space/, "its pane is settled as any other closing Manager's");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "the close request is taken away once its pane is gone");
	assert.match(noticesOf(mac, "em-app-app-1"), /\[later\] a landing elsewhere/, "the line stands unread for the Manager's next waking");
});

void test("an idle Manager holding only a --later line is asked to close", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 [later] a landing elsewhere\n");
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)), "a --later line alone keeps nobody open: it is read when the Manager is next awake");
	assert.match(watchdogLog(mac), /asked em-app-app-1 to close/);
});

void test("an ordinary line beside a --later line left while a Manager closes opens it again elsewhere", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)));

	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 [later] a landing elsewhere\n2026-12-30 10:01 a line left while you closed\n");
	await goodbye(mac, stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "the ordinary line opens it again, in a pane bring_back made for it");
	assert.match(watchdogLog(mac), /opened em-app-app-1 again/);
	assert.match(mac.log("herdr"), /workspace close w1/, "its old pane's space is closed once it runs elsewhere");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "the close request is taken away once its old pane is gone");
});

void test("a Manager already opened again in another pane leaves its old pane to be closed, with the line it reads there", async () => {
	const mac = factoryHome();
	const { folder, session, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
		{ pane_id: "p8", workspace_id: "w1", tab_id: "t2", focused: false },
	]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);
	// The line's sender opened it again in another pane before this look, where it now runs.
	mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p8", state: "idle", session });

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "nothing is typed into a pane for a Manager already running");
	assert.match(mac.log("herdr"), /tab close t1/, "its old pane's tab is closed, since only its pane stood there");
	assert.doesNotMatch(mac.log("herdr"), /tab close t2|workspace close|pane close p8/, "the pane it runs in now stands");
});

void test("a pane close herdr refuses is logged once at the look, its request standing, and is tried again at the next look", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	await goodbye(mac, stands);

	const herdr = join(dirname(mac.home), "bin", "herdr");
	renameSync(herdr, `${herdr}-shared`);
	putProgram(herdr, `#!/bin/sh\ncase "$1 $2" in\n\t"pane close"|"tab close"|"workspace close") echo "herdr refused the close" >&2; exit 1 ;;\nesac\nexec "$0-shared" "$@"\n`);

	assert.equal(mac.run("watchdog").status, 0);
	assert.match(watchdogLog(mac), /could not close em-app-app-1's pane: herdr refused the close/);
	assert.ok(existsSync(closeRequest(mac, stands)), "its request stands for the next look");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(watchdogLog(mac).split("could not close em-app-app-1's pane").length - 1, 2, "tried again at the next look, one line each");
});

void test("a pane that never held a Manager keeps its tab open, and a pane in which something else now runs is not closed", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
		{ pane_id: "p99", workspace_id: "w1", tab_id: "t1", label: "the-persons-own" },
	]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	await goodbye(mac, stands);
	assert.equal(mac.run("watchdog").status, 0);
	assert.match(mac.log("herdr"), /pane close p7/, "the Manager's own pane is closed");
	assert.doesNotMatch(mac.log("herdr"), /pane close p99/, "a pane that never held a Manager is not closed");
	assert.doesNotMatch(mac.log("herdr"), /tab close|workspace close/, "its tab and space stand while the other pane stands");

	const busy = factoryHome();
	const { stands: busyStands } = epicManager(busy, "idle");
	busy.stand("process-info.json", atAShellPrompt);
	standingPanes(busy, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false, agent: "pi" }]);
	ageState(busy, 3);

	assert.equal(busy.run("watchdog").status, 0);
	await goodbye(busy, busyStands);
	assert.equal(busy.run("watchdog").status, 0);
	assert.doesNotMatch(busy.log("herdr"), /pane close|tab close|workspace close/, "a pane in which something else now runs is not closed");
});

void test("the tidying setting is read apart from the watchdog's: on beside a watchdog on record or off it asks a Manager to close, on record it only writes that it would have, and off it reads nothing", async () => {
	for (const [profile, closes, word] of [
		["WATCHDOG=record\nTIDYING=on\n", true, "asked em-app-app-1 to close"],
		["WATCHDOG=off\nTIDYING=on\n", true, "asked em-app-app-1 to close"],
		["WATCHDOG=on\nTIDYING=record\n", false, "would have: asked em-app-app-1 to close"],
	] as const) {
		const mac = factoryHome();
		mac.profile(profile);
		const { stands } = epicManager(mac, "idle");
		ageState(mac, 3);

		assert.equal(mac.run("watchdog").status, 0, profile);
		assert.equal(existsSync(closeRequest(mac, stands)), closes, profile);
		assert.match(watchdogLog(mac), new RegExp(word), profile);
		assert.deepEqual(otherFaults(mac), [], profile);
	}

	const mac = factoryHome();
	mac.profile("WATCHDOG=record\nTIDYING=off\n");
	const { stands } = epicManager(mac, "idle");
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(existsSync(closeRequest(mac, stands)), false, "off asks nothing");
	assert.doesNotMatch(watchdogLog(mac), /asked em-app-app-1 to close/, "off writes no tidying line");
	assert.equal(mac.log("herdr"), "", "off reads no pane");
});

void test("a line left while a Manager closes, while another caller is already opening it, stands for the next look and is not reported opened", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);
	// Another caller has just typed this Manager's start, so its start is noted and its record has not reported it yet.
	mkdirSync(join(mac.factory, "start-locks"), { recursive: true });
	writeFileSync(join(mac.factory, "start-locks", "em-app-app-1.starting"), "now\n");

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "nothing is typed into the pane for a Manager whose start is already under way");
	assert.doesNotMatch(watchdogLog(mac), /opened em-app-app-1 again/, "the look does not say it opened a Manager it left to the other caller");
	assert.ok(existsSync(closeRequest(mac, stands)), "its close request stands for the next look to settle its pane");
	assert.doesNotMatch(mac.log("herdr"), /pane close|tab close|workspace close/, "its pane is not closed over the line");

	rmSync(join(mac.factory, "start-locks", "em-app-app-1.starting"));
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "at the next look the line opens it again elsewhere");
	assert.match(mac.log("herdr"), /workspace close w1/, "and its old pane's space is closed after it");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "and its close request is then taken away");
});

void test("a tab holding only a closed Manager's pane and herdr's own sidebar is closed with the pane", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
		{ pane_id: "p98", workspace_id: "w1", tab_id: "t1", label: "Sidebar" },
		{ pane_id: "p99", workspace_id: "w1", tab_id: "t2", label: "the-persons-own" },
	]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	await goodbye(mac, stands);
	assert.equal(mac.run("watchdog").status, 0);
	assert.match(mac.log("herdr"), /tab close t1/, "the tab goes, although the sidebar stood in it beside the pane");
	assert.doesNotMatch(mac.log("herdr"), /tab close t2|workspace close/, "the person's other tab and the space stand");
});

void test("a line left while a Manager closes opens it again elsewhere although its pane is gone", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, []);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "it was opened again in the pane bring_back made for it");
	assert.match(watchdogLog(mac), /opened em-app-app-1 again/);
	assert.equal(existsSync(closeRequest(mac, stands)), false, "the close request is taken away, so the line does not lie unread");
});

void test("a line left while a Manager closes opens it again elsewhere although something else now runs in its pane", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false, agent: "pi" }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "it was opened again in the pane bring_back made for it");
	assert.match(watchdogLog(mac), /opened em-app-app-1 again/);
	assert.doesNotMatch(mac.log("herdr"), /pane close p7|tab close|workspace close/, "the pane something else runs in is not closed");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "the close request is taken away, so the line does not lie unread either");
});

void test("a line left while a Manager closes opens it again elsewhere although a program stands in front of its pane's shell", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", JSON.stringify({ result: { process_info: { shell_pid: 4242, foreground_process_group_id: 9999 } } }));
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "it was opened again without waiting for that program to end");
	assert.match(watchdogLog(mac), /opened em-app-app-1 again/);
	assert.doesNotMatch(mac.log("herdr"), /pane close|tab close|workspace close/, "its pane is not closed while a program stands in front of its shell");
	assert.ok(existsSync(closeRequest(mac, stands)), "its close request stands until that pane can be settled");
});

void test("a line left while a Manager closes is not opened again in a retired project, and its pane is closed", async () => {
	const mac = factoryHome();
	const { folder, stands } = epicManager(mac, "idle");
	setRootStatus(mac, folder, "closed");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "nothing is opened in a retired project");
	assert.match(watchdogLog(mac), /did not open em-app-app-1 again: its project is retired/);
	assert.doesNotMatch(watchdogLog(mac), /opened em-app-app-1 again/);
	assert.match(mac.log("herdr"), /workspace close w1/, "its empty pane is closed");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "its close request is taken away with its pane");
});

void test("a Manager in a retired project is asked to close although its own question is still open, and so is the Manager above it", async () => {
	const mac = factoryHome();
	const { folder, stands } = epicManager(mac, "idle");
	const project = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Which?"], { cwd: folder, env: { FACTORY_PM_AGENT: "em-app-app-1" } });
	assert.equal(asked.status, 0, asked.stderr);
	setRootStatus(mac, folder, "closed");
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);

	assert.ok(existsSync(closeRequest(mac, stands)), "its open question does not keep it in a retired project");
	assert.ok(existsSync(closeRequest(mac, project)), "nor the Project Manager above it");
	assert.match(watchdogLog(mac), /asked em-app-app-1 to close/);
	assert.match(watchdogLog(mac), /asked pm-app to close/);
});

void test("a line left while a Manager closes is not opened again when its folder is gone, and its pane is closed", async () => {
	const mac = factoryHome();
	const { folder, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);
	renameSync(folder, `${folder}-gone`);

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "no start is typed for a folder that is gone");
	assert.match(watchdogLog(mac), /did not open em-app-app-1 again: em-app-app-1 has a folder that is gone/);
	assert.match(mac.log("herdr"), /workspace close w1/, "its empty pane is closed");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "its close request is taken away with its pane");
});

void test("a closed Manager's pane in the tab on screen is not closed, although another pane in the tab holds focus", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
		{ pane_id: "p98", workspace_id: "w1", tab_id: "t1", label: "Sidebar", focused: false },
	]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	await goodbye(mac, stands);

	// The person is now looking at the tab, in its sidebar pane.
	standingPanes(mac, [
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
		{ pane_id: "p98", workspace_id: "w1", tab_id: "t1", label: "Sidebar", focused: true },
	]);
	assert.equal(mac.run("watchdog").status, 0);
	assert.doesNotMatch(mac.log("herdr"), /pane close|tab close|workspace close/, "nothing in the tab on screen is closed");
	assert.ok(existsSync(closeRequest(mac, stands)), "its close request stands while the tab is on screen");

	standingPanes(mac, [
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
		{ pane_id: "p98", workspace_id: "w1", tab_id: "t1", label: "Sidebar", focused: false },
	]);
	assert.equal(mac.run("watchdog").status, 0);
	assert.match(mac.log("herdr"), /workspace close w1/, "once the tab is no longer on screen, its pane and the sidebar's space go");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "its close request is then taken away");
});

void test("a herdr that never answers process-info does not hold the tidying look, and the pane is left standing", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)), "the first look asked it to close");
	await goodbye(mac, stands);

	const herdr = join(dirname(mac.home), "bin", "herdr");
	renameSync(herdr, `${herdr}-shared`);
	// The sleeper touches a marker only if it is left to finish its sleep, so a look cut off at the read's limit leaves none, however loaded the Mac is.
	const finished = join(dirname(mac.home), "process-info-finished");
	putProgram(herdr, `#!/bin/sh\ncase "$1 $2" in\n\t"pane process-info") sleep 45; touch "${finished}" ;;\nesac\nexec "$0-shared" "$@"\n`);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(existsSync(finished), false, "the look ended on the read's limit, not on the sleeping herdr's");
	assert.ok(existsSync(closeRequest(mac, stands)), "no answer counts as not at a shell prompt, so its request stands");
	assert.doesNotMatch(mac.log("herdr"), /pane close|tab close|workspace close/, "its pane was not closed on no answer");
});

void test("a bd that never answers show does not hold the tidying look when a line opens its Manager again", async () => {
	const mac = factoryHome();
	mac.panesRun();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);

	const bd = join(dirname(mac.home), "bin", "bd");
	renameSync(bd, `${bd}-shared`);
	// The sleeper touches a marker only if it is left to finish its sleep, so a look cut off at the read's limit leaves none, however loaded the Mac is.
	const finished = join(dirname(mac.home), "bd-show-finished");
	putProgram(bd, `#!/bin/sh\ncase "$3" in\n\tshow) sleep 45; touch "${finished}" ;;\nesac\nexec "$0-shared" "$@"\n`);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(existsSync(finished), false, "the look ended on the read's limit, not on the sleeping bd");
	assert.equal(typed(mac).length, 1, "the Manager was still opened again, on a tab named by its Epic's id");
	assert.match(watchdogLog(mac), /opened em-app-app-1 again/);
	assert.match(mac.log("herdr"), /workspace close w1/, "and its old pane's space was closed after it");
});

void test("with a Run going whose Epic Manager runs while its Project Manager is closed, one look opens it on its own conversation, without a first message and without taking the focus", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { stands, projectSession } = await runningManagerClosedAbove(mac);

	assert.equal(mac.run("watchdog").status, 0);

	const opened = typed(mac);
	assert.equal(opened.length, 1, "the Project Manager above the running Epic Manager was opened");
	assert.ok(opened.some((line) => new RegExp(`^pane run \\S+ \\S+/project-manager/start --session ${projectSession}$`).test(line)), "the Project Manager was opened on its own conversation and given no first message");
	assert.doesNotMatch(mac.log("herdr"), /^(workspace|tab|pane) focus/m, "no focus was taken");
	assert.ok(mac.log("herdr").split("\n").filter((line) => line.includes("focus")).every((line) => line.includes("--no-focus")), "every pane made was made without taking the focus");
	assert.match(watchdogLog(mac), /opened pm-app in \d+(\.\d+)? seconds/, "the Project Manager's opening is one log line with the seconds it took");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "the running Epic Manager was not asked to close");
	assert.deepEqual(otherFaults(mac), [], "an opening is no fault and goes in no fault note");
});

void test("a closed Manager with an open question of its own is opened, and the Project Manager above it too", async () => {
	const mac = factoryHome();
	mac.panesRun();
	standingPanes(mac, [{ pane_id: "new-pane", workspace_id: "w1", tab_id: "t1", focused: false }]);
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const managerSession = join(mac.home, "manager.jsonl");
	writeFileSync(managerSession, "{}\n");
	const emStands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p7", state: "idle", session: managerSession });
	const pmSession = join(mac.home, "project.jsonl");
	writeFileSync(pmSession, "{}\n");
	const pmStands = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle", session: pmSession });
	await goodbye(mac, emStands);
	await goodbye(mac, pmStands);
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Which?"], { cwd: folder, env: { FACTORY_PM_AGENT: "em-app-app-1" } });
	assert.equal(asked.status, 0, asked.stderr);

	assert.equal(mac.run("watchdog").status, 0);

	const opened = typed(mac);
	assert.equal(opened.length, 2, "the Manager whose question is open and the Project Manager above it were opened");
	assert.ok(opened.some((line) => new RegExp(`^pane run \\S+ FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session ${managerSession}$`).test(line)), "opened on its own conversation, with no first message");
	assert.ok(opened.some((line) => new RegExp(`^pane run \\S+ \\S+/project-manager/start --session ${pmSession}$`).test(line)), "the Project Manager above it was opened on its own conversation too");
	assert.match(watchdogLog(mac), /opened em-app-app-1 in \d+(\.\d+)? seconds/);
	assert.match(watchdogLog(mac), /opened pm-app in \d+(\.\d+)? seconds/);
});

void test("the look after an opening closes none of the Managers just opened, and the look after that changes nothing", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { stands } = await runningManagerClosedAbove(mac);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "one look opened the Project Manager above the running Epic Manager");

	// The opened Managers came up on the record in the panes made for them, pi running there.
	ageState(mac, 3);
	const afterOpening = watchdogLog(mac);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "the look after the opening opens nobody again");
	assert.equal(watchdogLog(mac), afterOpening, "and writes no new line");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "and closes none of the Managers just opened");
	assert.deepEqual(existsSync(join(mac.factory, "close")) ? readdirSync(join(mac.factory, "close")) : [], [], "no Manager was asked to close");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "the look after that opens nobody");
	assert.equal(watchdogLog(mac), afterOpening, "and changes nothing");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "and still closes none of them");
});

for (const opening of [
	{ why: "in a paused project a needed Manager is opened", opened: true, options: { state: "paused" }, profile: "", tweak: (_mac: Home, _folder: string) => {} },
	{ why: "in a project below the priority floor a needed Manager is opened", opened: true, options: { priority: 4 }, profile: "PRIORITY_FLOOR=P1\n", tweak: (_mac: Home, _folder: string) => {} },
	{ why: "in a retired project no needed Manager is opened, and the log says why once", opened: false, options: {}, profile: "", tweak: (mac: Home, folder: string) => setRootStatus(mac, folder, "closed") },
	{ why: "when its folder is gone no needed Manager is opened, and the log says why once", opened: false, options: {}, profile: "", tweak: (_mac: Home, folder: string) => renameSync(folder, `${folder}-gone`) },
] as const) {
	void test(`the tidying opening holds where it must: ${opening.why}`, async () => {
		const mac = factoryHome();
		mac.panesRun();

		if (opening.profile) {mac.profile(opening.profile);}

		const { folder, stands } = await runningManagerClosedAbove(mac, opening.options);
		opening.tweak(mac, folder);

		assert.equal(mac.run("watchdog").status, 0, opening.why);
		assert.equal(mac.run("watchdog").status, 0, opening.why);

		if (opening.opened) {
			assert.equal(typed(mac).length, 1, opening.why);
			assert.match(watchdogLog(mac), /opened pm-app in \d+(\.\d+)? seconds/, opening.why);
		} else {
			assert.deepEqual(typed(mac), [], opening.why);

			for (const label of ["pm-app"]) {
				assert.equal(watchdogLog(mac).split(`did not open ${label}:`).length - 1, 1, `${opening.why}: the reason for ${label} is logged once and not at every look`);
			}
		}

		assert.equal(existsSync(closeRequest(mac, stands)), false, opening.why);
	});
}

void test("with WATCHDOG and TIDYING both on, a needed Manager that died at an empty prompt is started once in its pane and not twice over three looks", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=on\nTIDYING=on\n");
	const { folder, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.1", codebase_name: "p/app" }]);
	await died(stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "the first look at its empty prompt types nothing, in either turn of the look");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "the watchdog's own look brought it back at the second empty look");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p7 cd ${folder} && FACTORY_EM_EPIC=app-1`), "in its own pane, as the watchdog's look does");
	assert.doesNotMatch(watchdogLog(mac), /opened em-app-app-1 in \d+(\.\d+)? seconds/, "the tidying did not open it elsewhere");
	assert.deepEqual([...herdrCalls(mac, "workspace create"), ...herdrCalls(mac, "tab create"), ...herdrCalls(mac, "pane split")], [], "no second pane, tab or space was made for it");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "and it is never opened twice");
	assert.deepEqual(otherFaults(mac).map((fault) => fault.kind), ["manager-died"], "the one start is the watchdog's own repair, written down once");
});

void test("with WATCHDOG on record, a Manager that died without a goodbye is left alone while herdr is starting it again in its old pane, and opened by the tidying in its own pane once that pane has stood empty at two looks in a row", async () => {
	const mac = factoryHome();
	mac.panesRun();
	mac.profile("WATCHDOG=record\nTIDYING=on\n");
	const { folder, stands } = epicManager(mac, "idle");
	mac.stand("cwd-p7", folder);
	// As after a restart of the Mac or of herdr: herdr runs the Manager's launcher again in its
	// old pane, so the launcher script stands in front of the pane's shell.
	mac.stand("process-info.json", launcherInFront);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.1", codebase_name: "p/app" }]);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	await died(stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "nothing is typed while its old pane is still being started");
	assert.doesNotMatch(mac.log("herdr"), /workspace create|pane split|tab create/, "no new space or pane is made for it beside the pane herdr is starting it in");
	assert.doesNotMatch(watchdogLog(mac), /opened em-app-app-1 in \d+(\.\d+)? seconds/, "the tidying did not open it elsewhere");

	// The pane stands empty at last. The watchdog on record has already written this death down
	// once as left-alone, so at its second empty look it only writes that it would have started
	// the Manager in its pane; the tidying needs the pane seen empty at two looks in a row
	// before it starts the Manager there itself, as the watchdog's own look judges it.
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "the first empty look types nothing: herdr may still be about to start it there");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "at the second empty look in a row the tidying starts it, the watchdog's look being only on record");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p7 cd ${folder} && FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session \\S+$`), "in its own pane, on its own conversation");
	assert.match(watchdogLog(mac), /opened em-app-app-1 in \d+(\.\d+)? seconds/);
	assert.doesNotMatch(mac.log("herdr"), /^(workspace|tab|pane) focus/m, "no focus was taken");
});

void test("with WATCHDOG off, a Manager that died without a goodbye and is needed is opened by the tidying at once when its pane is gone, and only once", async () => {
	const mac = factoryHome();
	mac.panesRun();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { session, stands } = epicManager(mac, "idle");
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 \u00b7 app-1.1", codebase_name: "p/app" }]);
	standingPanes(mac, []);
	await died(stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "its pane is gone, so nothing stands there to race: the tidying opens it at this look");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run new-pane FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session ${session}$`), "on its own conversation, with no first message");
	assert.match(watchdogLog(mac), /opened em-app-app-1 in \d+(\.\d+)? seconds/);
	assert.doesNotMatch(mac.log("herdr"), /^(workspace|tab|pane) focus/m, "no focus was taken");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "and not twice");
});

void test("a start that does not come up is not typed again at the next look, and is tried again once ten minutes have passed", async () => {
	const mac = factoryHome();
	const { stands } = await runningManagerClosedAbove(mac);
	// No pi runs in the panes made, so no start becomes ready: each opening gives up waiting
	// after the seconds named here, instead of the minute a real start may take.
	const impatient = { env: { FACTORY_OPENING_TIMEOUT_SECONDS: "2" } };

	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).length, 1, "one look typed a start for the Project Manager above the running Epic Manager");
	assert.equal(watchdogLog(mac).split("could not open pm-app:").length - 1, 1, "the Project Manager's start that never becomes ready is one log line");

	// The start never came up -- its launcher exits early, say -- so past the start note's minute
	// the looks stand two minutes apart with nothing recorded for the Manager.
	for (const label of ["pm-app"]) {
		const note = join(mac.factory, "start-locks", `${label}.starting`);
		const longAgo = new Date(Date.now() - 125_000);
		utimesSync(note, longAgo, longAgo);
	}

	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).length, 1, "the next look does not type the start again in another new pane");
	assert.equal(watchdogLog(mac).split("could not open pm-app:").length - 1, 1);

	// Ten minutes and more after the starts were typed, a look may try each again.
	const openings = join(mac.factory, "watchdog", "tidying-openings.json");
	const held = promised<Record<string, number>>(readFileSync(openings, "utf8"));

	for (const label of Object.keys(held)) {
		held[label] = (held[label] ?? 0) - 601;
	}

	writeFileSync(openings, `${JSON.stringify(held)}\n`);
	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).length, 2, "once ten minutes have passed the Manager is tried again");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "the running Epic Manager was never asked to close");
});

void test("on record a needed renamed agent whose open Ask names eo- is opened once in the log, not once per label", async () => {
	// who_is_needed holds both labels of the Epic's agent when its open Ask names eo-...:
	// the Ask's own label and the held Manager's em-... label. The opening list must take
	// the one agent up once -- on record nothing is typed, so a second taking-up would
	// show only as a second would-have line for the same opening.
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=record\n");
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const session = join(mac.home, "planning.jsonl");
	writeFileSync(session, "{}\n");
	const stands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p7", state: "idle", session });
	await goodbye(mac, stands);
	mac.run("factory", ["ask", "app-1", "decision", "Which?"], { cwd: folder, env: { FACTORY_PM_AGENT: "eo-app-app-1" } });

	assert.equal(mac.run("watchdog").status, 0);

	assert.deepEqual(typed(mac), [], "on record nothing is typed");
	assert.equal(watchdogLog(mac).split("would have: opened em-app-app-1").length - 1, 1, "the one agent is opened once in the log, not once per label");
});

void test("a needed renamed agent named only by its eo- Ask is opened at that look, and a start that does not come up is not typed again under another hash seed", async () => {
	// The Ask names only eo-app-app-1, the agent's label before the rename; its own record
	// is em-app-app-1, so who_is_needed holds both labels. The opening must be taken under
	// the record's own label at every look: under PYTHONHASHSEED 0 the set reads eo- first
	// and under 1 em- first, so a note kept under whichever label was read first would be
	// lost to the next look and the failed start typed again there.
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const session = join(mac.home, "planning.jsonl");
	writeFileSync(session, "{}\n");
	const stands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p7", state: "idle", session });
	await goodbye(mac, stands);
	mac.run("factory", ["ask", "app-1", "decision", "Which?"], { cwd: folder, env: { FACTORY_PM_AGENT: "eo-app-app-1" } });

	// No pi runs in the panes made, so the start never becomes ready within the wait named here.

	assert.equal(mac.run("watchdog", [], impatientOnSeed("0")).status, 0);
	assert.equal(typed(mac).length, 1, "named only under its eo- label, the agent is opened at the same look as one named under em-");
	assert.equal(watchdogLog(mac).split("could not open em-app-app-1").length - 1, 1, "and is named by its own label when its start does not come up");
	const openings = join(mac.factory, "watchdog", "tidying-openings.json");
	assert.deepEqual(Object.keys(promised<Record<string, number>>(readFileSync(openings, "utf8"))), ["em-app-app-1"], "the failed start is noted under the label in its own record");

	assert.equal(mac.run("watchdog", [], impatientOnSeed("1")).status, 0);
	assert.equal(typed(mac).length, 1, "under another hash seed the next look still does not type the start again");
	assert.equal(watchdogLog(mac).split("could not open em-app-app-1").length - 1, 1, "and does not say so again");
});

void test("with TIDYING on record each opening is only a would-have line", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=record\n");
	const { stands } = await runningManagerClosedAbove(mac);

	assert.equal(mac.run("watchdog").status, 0);

	assert.deepEqual(typed(mac), [], "on record nothing is typed");
	assert.match(watchdogLog(mac), /would have: opened pm-app/, "the Project Manager's opening is only a would-have line");
	assert.doesNotMatch(watchdogLog(mac), /opened pm-app in \d+(\.\d+)? seconds/, "no real opening is written down");
	assert.equal(existsSync(closeRequest(mac, stands)), false);
	assert.deepEqual(otherFaults(mac), [], "and no fault note");
});

void test("with the Epic Manager and Project Manager both closed and a Run going, one look makes one space for the project, not two, the Manager above first", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const { managerSession, projectSession } = await allClosedWithRun(mac);

	assert.equal(mac.run("watchdog").status, 0);

	const spaces = herdrCalls(mac, "workspace create");
	assert.equal(spaces.length, 1, "one space was made for the project, not one for each Manager");
	assert.match(spaces[0] ?? "", /--label app --no-focus/, "the space is named after the project");
	assert.equal(herdrCalls(mac, "tab create").length, 1, "one more Manager was opened on a tab in that space");
	assert.match(herdrCalls(mac, "tab create")[0] ?? "", /tab create --workspace w1 /, "in the space the Project Manager opened");

	assert.deepEqual(herdrCalls(mac, "pane split"), [], "no split was made beside another Manager");

	const opened = typed(mac);
	assert.equal(opened.length, 2, "both Managers were opened");
	assert.match(opened[0] ?? "", new RegExp(`^pane run \\S+ \\S+/project-manager/start --session ${projectSession}$`), "the Project Manager first, above the others");
	assert.match(opened[1] ?? "", new RegExp(`^pane run \\S+ FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session ${managerSession}$`), "then the Epic Manager");
	assert.match(watchdogLog(mac), /opened pm-app in \d+(\.\d+)? seconds/);
	assert.match(watchdogLog(mac), /opened em-app-app-1 in \d+(\.\d+)? seconds/);
	assert.doesNotMatch(mac.log("herdr"), /^(workspace|tab|pane) focus/m, "no focus was taken");
});

void test("a needed Manager that died, whose old pane stands at an empty prompt at two looks in a row, is started again in that pane by the tidying, and no second pane is made for it", async () => {
	const mac = factoryHome();
	mac.panesRun();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { folder, session, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	mac.stand("cwd-p7", folder);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);
	await died(stands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "the first look at its empty prompt starts nothing: the pane may be about to be started there again");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "at the second empty look it is started again");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p7 cd ${folder} && FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session ${session}$`), "in its old pane, on its own conversation, as the watchdog's own repair does");
	assert.deepEqual([...herdrCalls(mac, "workspace create"), ...herdrCalls(mac, "tab create"), ...herdrCalls(mac, "pane split")], [], "no second pane, tab or space was made for it");
	assert.match(watchdogLog(mac), /opened em-app-app-1 in \d+(\.\d+)? seconds/);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "and not again once it is up");
});

// SAFETY: every case below names its why and profile and project options in exactly the shape Home["project"] takes.
for (const opening of [
	{ why: "with WATCHDOG on its pane is gone and the watchdog's own look passes it over", profile: "WATCHDOG=on\nTIDYING=on\n", options: {} },
	{ why: "with WATCHDOG on record its pane is gone", profile: "WATCHDOG=record\nTIDYING=on\n", options: {} },
	{ why: "with WATCHDOG off its pane is gone", profile: "WATCHDOG=off\nTIDYING=on\n", options: {} },
	{ why: "in a paused project with WATCHDOG on its pane is gone", profile: "WATCHDOG=on\nTIDYING=on\n", options: { state: "paused" } },
	{ why: "in a project below the priority floor with WATCHDOG on its pane is gone", profile: "WATCHDOG=on\nTIDYING=on\nPRIORITY_FLOOR=P1\n", options: { priority: 4 } },
] as Array<{ why: string; profile: string; options: Parameters<Home["project"]>[1] }>) {
	void test(`a needed Manager that died and whose pane is gone is opened by the tidying ${opening.why}`, async () => {
		const mac = factoryHome();
		mac.panesRun();
		mac.profile(opening.profile);
		const { session, stands } = epicManager(mac, "idle", opening.options);
		standingPanes(mac, []);
		mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);
		await died(stands);

		assert.equal(mac.run("watchdog").status, 0, opening.why);

		assert.equal(typed(mac).length, 1, opening.why);
		assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run new-pane FACTORY_EM_EPIC=app-1 FACTORY_PM_BRANCH=app-1-work \\S+/project-manager/start --session ${session}$`), `${opening.why}: opened on its own conversation, with no first message`);
		assert.equal(herdrCalls(mac, "workspace create").length, 1, opening.why);
		assert.match(watchdogLog(mac), /opened em-app-app-1 in \d+(\.\d+)? seconds/, opening.why);
	});
}

void test("the seconds in an opening's log line run until the Manager is ready, and one that does not become ready in time is one log line that stops neither the look nor the other openings", async () => {
	const mac = factoryHome();
	mac.panesRun();
	await allClosedWithRun(mac);
	// The Project Manager's session is three seconds becoming ready; the Epic Manager's takes
	// longer than the wait named here, so it never becomes ready within it.
	mac.stand("pi-delay-pm-app", "3");
	mac.stand("pi-delay-em-app-app-1", "20");

	assert.equal(mac.run("watchdog", [], { env: { FACTORY_OPENING_TIMEOUT_SECONDS: "6" } }).status, 0);
	assert.equal(typed(mac).length, 2, "every Manager was attempted");

	const seconds = watchdogLog(mac).match(/opened pm-app in ([\d.]+) seconds/);
	assert.ok(seconds, "the Project Manager's opening is one log line with its seconds");
	assert.ok(Number(seconds[1]) >= 3, `its seconds run until it was ready, three seconds becoming ready: ${seconds[1]}`);
	assert.equal(watchdogLog(mac).split("could not open em-app-app-1:").length - 1, 1, "the one that did not become ready in time is one log line");
	assert.equal(herdrCalls(mac, "workspace create").length, 1, "still one space for the project");
});

void test("a look that has spent ninety seconds on openings starts no further one and leaves the rest to the next look", async () => {
	const mac = factoryHome();
	mac.panesRun();
	await allClosedWithRun(mac);

	// Each start takes six seconds becoming ready, past the budget named here in place of the
	// ninety seconds a real look may spend, which the budget is named for in tidying.py.
	for (const label of ["pm-app", "em-app-app-1"]) {
		mac.stand(`pi-delay-${label}`, "6");
	}

	assert.equal(mac.run("watchdog", [], { env: { FACTORY_OPENINGS_BUDGET_SECONDS: "5" } }).status, 0);
	assert.equal(typed(mac).length, 1, "the first opening spent the look's budget, so no further Manager was started");
	assert.match(watchdogLog(mac), /opened pm-app in \d+(\.\d+)? seconds/);
	assert.doesNotMatch(watchdogLog(mac), /opened em-app-app-1 in/, "the rest were left to the next look");
	assert.equal(herdrCalls(mac, "workspace create").length, 1);

	for (const label of ["pm-app", "em-app-app-1"]) {
		rmSync(join(dirname(mac.home), "stand-ins", `pi-delay-${label}`));
	}

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 2, "the next look opened the Managers left to it");
	assert.match(watchdogLog(mac), /opened em-app-app-1 in \d+(\.\d+)? seconds/);
	assert.equal(herdrCalls(mac, "workspace create").length, 1, "still one space for the project");
});

void test("openings made while closed Managers' panes are settled take the same order and the same ninety seconds as the other openings of the look", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const managerSession = join(mac.home, "manager.jsonl");
	writeFileSync(managerSession, "{}\n");
	const managerStands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p8", state: "idle", session: managerSession });
	const projectSession = join(mac.home, "project.jsonl");
	writeFileSync(projectSession, "{}\n");
	const projectStands = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle", session: projectSession });
	standingPanes(mac, [
		{ pane_id: "p8", workspace_id: "w1", tab_id: "t2", focused: false },
		{ pane_id: "p9", workspace_id: "w1", tab_id: "t3", focused: false },
		{ pane_id: "new-pane", workspace_id: "w1", tab_id: "t1", focused: false },
	]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);

	for (const stands of [managerStands, projectStands]) {
		assert.ok(existsSync(closeRequest(mac, stands)), "each Manager was asked to close");
	}

	// A line lands in each Notice file while they close, and each start is three seconds becoming ready.
	for (const label of ["em-app-app-1", "pm-app"]) {
		mkdirSync(join(mac.factory, "notices"), { recursive: true });
		writeFileSync(join(mac.factory, "notices", `${label}.md`), "2026-12-30 10:00 a line left while you closed\n");
		mac.stand(`pi-delay-${label}`, "3");
	}

		await goodbye(mac, managerStands);
	await goodbye(mac, projectStands);

	assert.equal(mac.run("watchdog", [], { env: { FACTORY_OPENINGS_BUDGET_SECONDS: "1" } }).status, 0);
	assert.equal(typed(mac).length, 1, "the look spent its openings budget on the first of them and started no further one");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run \\S+ \\S+/project-manager/start --session ${projectSession}$`), "the Project Manager, above the others, was opened first");
	assert.match(watchdogLog(mac), /opened pm-app/);
	assert.doesNotMatch(watchdogLog(mac), /opened em-app-app-1/, "the rest were left to the next look");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 2, "the next look opened the Managers left to it");
	assert.match(typed(mac)[1] ?? "", new RegExp(`FACTORY_EM_EPIC=app-1 .* --session ${managerSession}$`), "then the Epic Manager");
	assert.equal(herdrCalls(mac, "workspace create").length, 1, "still one space for the project");
});

void test("a Manager that closed with a line waiting and is needed by a going Run is started once in one look when its start does not come up, and not again at the next look", async () => {
	const mac = factoryHome();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
		{ pane_id: "new-pane", workspace_id: "w1", tab_id: "t9", focused: false },
	]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)), "the Manager was asked to close");

	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");
	await goodbye(mac, stands);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);

	// No pi runs in the pane made, so its start never becomes ready within the wait named here.
	const impatient = { env: { FACTORY_OPENING_TIMEOUT_SECONDS: "2" } };

	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).length, 1, "one start was typed for it in the look, not one for its line and one for its Run");
	assert.equal(watchdogLog(mac).split("could not open em-app-app-1").length - 1, 1, "and the start that did not come up is one log line");
	assert.equal(herdrCalls(mac, "workspace create").length, 1, "in one space, once");

	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).length, 1, "the next look still does not type it again: the failed start is noted for ten minutes by both paths alike");
	assert.equal(watchdogLog(mac).split("could not open em-app-app-1").length - 1, 1, "and does not say so again");
});

void test("a look that runs out of its openings budget keeps the empty panes it had not reached, so the next look opens those Managers", async () => {
	const mac = factoryHome();
	mac.panesRun();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const managerSession = join(mac.home, "manager.jsonl");
	writeFileSync(managerSession, "{}\n");
	const managerStands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p8", state: "idle", session: managerSession });
	const projectSession = join(mac.home, "project.jsonl");
	writeFileSync(projectSession, "{}\n");
	const projectStands = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle", session: projectSession });
	mac.stand("process-info.json", atAShellPrompt);

	for (const pane of ["p8", "p9"]) {
		mac.stand(`cwd-${pane}`, folder);
	}

	standingPanes(mac, [
		{ pane_id: "p8", workspace_id: "w1", tab_id: "t2", focused: false },
		{ pane_id: "p9", workspace_id: "w1", tab_id: "t3", focused: false },
	]);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);
		await died(managerStands);
	await died(projectStands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "the first look at their empty prompts starts nothing");

	// The Project Manager's start takes three seconds becoming ready, past the budget named
	// here, so this look reaches no Manager after it.
	mac.stand("pi-delay-pm-app", "3");
	assert.equal(mac.run("watchdog", [], { env: { FACTORY_OPENINGS_BUDGET_SECONDS: "1" } }).status, 0);
	assert.equal(typed(mac).length, 1, "the budget was spent on the Project Manager");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p9 cd ${folder} && \\S+/project-manager/start --session ${projectSession}$`), "in its own pane");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 2, "the next look opened the Manager it had not reached, its empty pane counted from the look before");
	assert.match(typed(mac)[1] ?? "", new RegExp(`^pane run p8 cd ${folder} && FACTORY_EM_EPIC=app-1 .* --session ${managerSession}$`), "the Epic Manager in its own pane");
	assert.deepEqual([...herdrCalls(mac, "workspace create"), ...herdrCalls(mac, "tab create"), ...herdrCalls(mac, "pane split")], [], "no second pane was made for any of them");
});

void test("when only the Epic Manager has a line waiting, the Manager above it is still opened first and the budget is spent on it, not on it", async () => {
	const mac = factoryHome();
	mac.panesRun();
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const managerSession = join(mac.home, "manager.jsonl");
	writeFileSync(managerSession, "{}\n");
	const managerStands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p8", state: "idle", session: managerSession });
	const projectSession = join(mac.home, "project.jsonl");
	writeFileSync(projectSession, "{}\n");
	const projectStands = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle", session: projectSession });
	standingPanes(mac, [
		{ pane_id: "p8", workspace_id: "w1", tab_id: "t2", focused: false },
		{ pane_id: "p9", workspace_id: "w1", tab_id: "t3", focused: false },
		{ pane_id: "new-pane", workspace_id: "w1", tab_id: "t1", focused: false },
	]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);

	for (const stands of [managerStands, projectStands]) {
		assert.ok(existsSync(closeRequest(mac, stands)), "each Manager was asked to close");
	}

	// Only the Epic Manager has a line waiting while it closed; each start is three seconds becoming ready.
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	writeFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "2026-12-30 10:00 a line left while you closed\n");

	for (const label of ["em-app-app-1", "pm-app"]) {
		mac.stand(`pi-delay-${label}`, "3");
	}

		await goodbye(mac, managerStands);
	await goodbye(mac, projectStands);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);

	assert.equal(mac.run("watchdog", [], { env: { FACTORY_OPENINGS_BUDGET_SECONDS: "1" } }).status, 0);
	assert.equal(typed(mac).length, 1, "the look spent its budget and started no further Manager");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run \\S+ \\S+/project-manager/start --session ${projectSession}$`), "the Project Manager first, though only the Epic Manager had a line waiting");
	assert.doesNotMatch(watchdogLog(mac), /opened em-app-app-1/, "the Epic Manager was not opened before it");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 2, "the next look opened the rest");
	assert.match(typed(mac)[1] ?? "", new RegExp(`FACTORY_EM_EPIC=app-1 .* --session ${managerSession}$`), "then the Epic Manager, for its waiting line and its Run in one opening");
	assert.equal(watchdogLog(mac).split("opened em-app-app-1").length - 1, 1, "the Epic Manager was opened once, not once for each reason");
});

void test("a failed start's ten-minute note is kept when the next look passes the Manager over for a pane in front of its shell", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { folder, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	mac.stand("cwd-p7", folder);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);
	await died(stands);
	// No pi runs in its pane, so the start typed at the second empty look never becomes ready.
	const impatient = { env: { FACTORY_OPENING_TIMEOUT_SECONDS: "2" } };
	const openingsFile = join(mac.factory, "watchdog", "tidying-openings.json");

	const notedOutcome = (): string => {
		try {
			return Object.keys(promised<Record<string, number>>(readFileSync(openingsFile, "utf8"))).join(",");
		} catch {
			return "";
		}
	};

	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).length, 1, "at the second empty look its start was typed in its pane");
	assert.equal(watchdogLog(mac).split("could not open em-app-app-1").length - 1, 1, "and its failure is one log line");
	assert.equal(notedOutcome(), "em-app-app-1", "and the failed start is noted");

	// The pane now has a launcher in front of its shell, as while a start there hangs and then exits.
	mac.stand("process-info.json", launcherInFront);
	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).length, 1, "nothing is typed while its pane is not empty");
	assert.equal(notedOutcome(), "em-app-app-1", "and the look that passes it over keeps its note standing");

	const note = join(mac.factory, "start-locks", "em-app-app-1.starting");
	const longAgo = new Date(Date.now() - 125_000);
	utimesSync(note, longAgo, longAgo);
	mac.stand("process-info.json", atAShellPrompt);
	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).length, 1, "two empty looks later its failed start is still not typed again within the ten minutes");
	assert.equal(watchdogLog(mac).split("could not open em-app-app-1").length - 1, 1, "and no second failure is logged");
});

void test("a failed start's ten-minute note is kept when a look spends its budget on Managers above it", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { folder, stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	mac.stand("cwd-p7", folder);
	standingPanes(mac, [
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
		{ pane_id: "new-pane", workspace_id: "w1", tab_id: "t9", focused: false },
	]);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);
	await died(stands);
	// No pi runs in a pane made, so every start fails to become ready within the wait named here.
	const impatient = { env: { FACTORY_OPENING_TIMEOUT_SECONDS: "2" } };
	const openingsFile = join(mac.factory, "watchdog", "tidying-openings.json");

	const notedOutcome = (): string => {
		try {
			return Object.keys(promised<Record<string, number>>(readFileSync(openingsFile, "utf8"))).sort().join(",");
		} catch {
			return "";
		}
	};

	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).length, 1, "its start was typed in its own pane and failed");
	assert.equal(notedOutcome(), "em-app-app-1");

	// The Manager above it closes with a goodbye, so the next look takes it first.
	const projectSession = join(mac.home, "project.jsonl");
	writeFileSync(projectSession, "{}\n");
	const projectStands = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle", session: projectSession });
	await goodbye(mac, projectStands);

	assert.equal(mac.run("watchdog", [], { env: { FACTORY_OPENING_TIMEOUT_SECONDS: "2", FACTORY_OPENINGS_BUDGET_SECONDS: "1" } }).status, 0);
	assert.equal(notedOutcome(), "em-app-app-1,pm-app", "the Project Manager's failed start spent the budget, and the Epic Manager's note still stands though it was not reached");

	assert.equal(mac.run("watchdog", [], impatient).status, 0);
	assert.equal(typed(mac).filter((line) => line.startsWith("pane run p7 ")).length, 1, "its start is still not typed again within the ten minutes");
	assert.equal(watchdogLog(mac).split("could not open em-app-app-1").length - 1, 1, "and no second failure is logged for it");
});

void test("a start is not typed into an old pane that another program was opened in while an earlier opening was waited for", async () => {
	const mac = factoryHome();
	mac.panesRun();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = mac.project("app", { beads: [{ id: "app-1", issue_type: "epic" }, { id: "app-1.1", parent: "app-1" }] });
	const managerSession = join(mac.home, "manager.jsonl");
	writeFileSync(managerSession, "{}\n");
	const managerStands = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "app-1-work", folder, pane: "p8", state: "idle", session: managerSession });
	const projectSession = join(mac.home, "project.jsonl");
	writeFileSync(projectSession, "{}\n");
	const projectStands = mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle", session: projectSession });
	mac.stand("process-info.json", atAShellPrompt);

	for (const pane of ["p8", "p9"]) {
		mac.stand(`cwd-${pane}`, folder);
	}

	standingPanes(mac, [
		{ pane_id: "p8", workspace_id: "w1", tab_id: "t2", focused: false },
		{ pane_id: "p9", workspace_id: "w1", tab_id: "t3", focused: false },
	]);
	mac.runs([{ id: "77777777-aaaa", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.1", codebase_name: "p/app" }]);
		await died(managerStands);
	await died(projectStands);

	assert.equal(mac.run("watchdog").status, 0);
	assert.deepEqual(typed(mac), [], "the first look at their empty prompts starts nothing");

	// While the Project Manager's start is waited for, an editor comes to stand in front of the shell.
	mac.stand("pi-delay-pm-app", "3");
	mac.stand("pi-flip-pm-app", inAnEditor);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "only the Project Manager was started in its pane");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run p9 cd ${folder} && `), "in p9, which stood empty when its start was typed");
	assert.match(watchdogLog(mac), /opened pm-app in \d+(\.\d+)? seconds/);
	assert.doesNotMatch(mac.log("herdr"), /pane run p8 /, "nothing was typed into the pane the editor now stands in");

	mac.stand("process-info.json", atAShellPrompt);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "the panes since taken start the count of empty looks anew");
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 2, "at the next empty look it is started in its own pane");
	assert.match(typed(mac)[1] ?? "", new RegExp(`^pane run p8 cd ${folder} && FACTORY_EM_EPIC=app-1 `), "the Epic Manager in p8");
});

/** An Epic Manager asked to close and gone, its empty pane alone in its tab and space, and
 * another project's Project Manager closed with a goodbye and needed by a going Run, its
 * start three seconds becoming ready. The next look opens that Project Manager (slowly) and
 * settles the Epic Manager's pane in the same look. */
const closedEmWithSlowOtherPm = async (mac: Home) => {
	mac.panesRun();
	const { stands } = epicManager(mac, "idle");
	mac.stand("process-info.json", atAShellPrompt);
	standingPanes(mac, [{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false }]);
	ageState(mac, 3);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(closeRequest(mac, stands)), "the Epic Manager was asked to close");
	await goodbye(mac, stands);

	const otherFolder = mac.project("other");
	const otherSession = join(mac.home, "other.jsonl");
	writeFileSync(otherSession, "{}\n");
	const otherStands = mac.manager("pm-other", { role: "pm", folder: otherFolder, pane: "p10", state: "idle", session: otherSession });
	await goodbye(mac, otherStands);
	mac.runs([{ id: "88888888-bbbb", status: "running", workflow_name: "factory-build", user_message: "pm-other \u00b7 other-1.1", codebase_name: "p/other" }]);
	mac.stand("pi-delay-pm-other", "3");

	return { stands, otherSession };
};

void test("a pane with an agent opened in a closed Manager's tab while another Manager's opening is waited for keeps that tab and its space standing", async () => {
	const mac = factoryHome();
	const { stands, otherSession } = await closedEmWithSlowOtherPm(mac);

	// While the other Project Manager's start is waited for, a pane holding an agent comes to
	// stand in the closed Epic Manager's tab: herdr's pane list gains it from its start on.
	mac.stand("panes-after.json", JSON.stringify({ result: { panes: [
		{ pane_id: "p7", workspace_id: "w1", tab_id: "t1", focused: false },
		{ pane_id: "p20", workspace_id: "w1", tab_id: "t1", focused: false, agent: "pi" },
	] } }));
	const herdr = join(dirname(mac.home), "bin", "herdr");
	renameSync(herdr, `${herdr}-shared`);
	putProgram(herdr, `#!/bin/sh\ncase "$1 $2" in\n\t"pane run") [ ! -e "$STAND_INS/panes-after.json" ] || cp "$STAND_INS/panes-after.json" "$STAND_INS/panes.json" ;;\nesac\nexec "$0-shared" "$@"\n`);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "the other Project Manager was opened");
	assert.match(typed(mac)[0] ?? "", new RegExp(`^pane run \\S+ \\S+/project-manager/start --session ${otherSession}$`), "on its own conversation");
	assert.match(watchdogLog(mac), /opened pm-other in \d+(\.\d+)? seconds/, "its opening was waited for");
	assert.doesNotMatch(mac.log("herdr"), /tab close t1|workspace close/, "neither the tab the new pane stands in nor its space is closed over it");
	assert.match(mac.log("herdr"), /pane close p7/, "the closed Manager's own empty pane is closed alone");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "its close request is taken away with its pane");
});

void test("when herdr's pane list cannot be read again after the openings, no pane is closed and the close request stands for the next look", async () => {
	const mac = factoryHome();
	const { stands } = await closedEmWithSlowOtherPm(mac);

	// Herdr answers its pane list until the other Project Manager's start is typed, and not
	// after it: the list the closing is judged by cannot be read at all.
	const herdr = join(dirname(mac.home), "bin", "herdr");
	renameSync(herdr, `${herdr}-shared`);
	putProgram(herdr, `#!/bin/sh\ncase "$1 $2" in\n\t"pane run") touch "$STAND_INS/panes-broken" ;;\n\t"pane list") if [ -e "$STAND_INS/panes-broken" ]; then echo "no server is running" >&2; exit 1; fi ;;\nesac\nexec "$0-shared" "$@"\n`);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(typed(mac).length, 1, "the other Project Manager was opened");
	assert.match(watchdogLog(mac), /opened pm-other in \d+(\.\d+)? seconds/, "its opening was waited for");
	assert.doesNotMatch(mac.log("herdr"), /pane close|tab close|workspace close/, "nothing is closed on a pane list that could not be read");
	assert.ok(existsSync(closeRequest(mac, stands)), "its close request stands for the next look");
	assert.match(watchdogLog(mac), /herdr could not be read, so no closed Manager's pane was closed/);

	rmSync(join(dirname(mac.home), "stand-ins", "panes-broken"));
	assert.equal(mac.run("watchdog").status, 0);
	assert.match(mac.log("herdr"), /workspace close w1/, "at the next look, herdr answering again, its pane, tab and space are closed");
	assert.equal(existsSync(closeRequest(mac, stands)), false, "and its close request is then taken away");
});

void test("at the first look a day or more after the last, a clean worktree whose work landed is removed with its row's command, one news line is left for its project, and a look an hour later runs no worktree report", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	// No Run and no pull request ever held this worktree: only its age and its landed
	// content finish it, and git -- not Archon -- removes it, so its branch stays.
	const { folder, wt, branch } = landedWorktree(mac, "hand-made-old-1", "hand-made-old-1");

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(existsSync(wt), false, "the first daily look removed it with the command its row gave");
	assert.match(mac.git(folder, "branch", "--list", branch), /hand-made-old-1/, "its branch still exists, because no build made it");
	assert.match(watchdogLog(mac), new RegExp(`removed ${wt}`), "the removal is one line in the watchdog's log");
	assert.deepEqual(newsOf(mac).filter((line) => line.project === "app").map((line) => line.text), [`Removed finished worktrees: ${wt}`], "what was removed is one line in the news for the project");
	assert.equal(reportRuns(mac), 1, "the worktree report ran once");

	// An hour after that daily look, with another finished worktree standing, no report
	// runs and nothing is removed: the stamp is an hour old, less than a day.
	const standing = addLandedWorktree(mac, folder, "hand-made-old-1b", "hand-made-old-1b");
	const stamp = join(mac.factory, "watchdog", "daily-worktrees.json");
	writeFileSync(stamp, `${JSON.stringify({ last: Date.now() / 1000 - 60 * 60 })}\n`);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(reportRuns(mac), 1, "a look an hour later runs no worktree report, though a finished worktree stands");
	assert.ok(existsSync(standing), "and it removes nothing");
	assert.deepEqual(newsOf(mac).filter((line) => line.project === "app").length, 1, "and no second news line is left");

	// A day or more after the stamp, that look is daily again and removes the worktree.
	writeFileSync(stamp, `${JSON.stringify({ last: Date.now() / 1000 - 2 * 86_400 })}\n`);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(existsSync(standing), false, "the look a day or more after the last removed it");
	assert.equal(reportRuns(mac), 2, "and the report ran again");
	assert.deepEqual(
		newsOf(mac).filter((line) => line.project === "app").map((line) => line.text),
		[`Removed finished worktrees: ${wt}`, `Removed finished worktrees: ${standing}`],
		"each daily look left its one news line for the project",
	);
});

void test("a clean worktree a completed Run landed is removed once a day with its row's archon complete command", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { wt } = landedWorktree(mac, "factory-build-old-1", "factory-build-old-1", { completed: true });

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(existsSync(wt), false, "archon complete removed the Run's worktree");
	assert.match(mac.log("archon"), /"complete", "--force", "factory-build-old-1"/, "it was removed with the exact command its row gave");
	assert.deepEqual(newsOf(mac).filter((line) => line.project === "app").length, 1);
});

void test("with TIDYING on record the daily look only writes would-have lines and removes nothing", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=record\n");
	const { wt } = landedWorktree(mac, "hand-made-old-2", "hand-made-old-2");

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "on record nothing is removed");
	assert.match(watchdogLog(mac), new RegExp(`would have: removed ${wt}`), "only a would-have line is written");
	assert.deepEqual(newsOf(mac).filter((line) => /Removed finished/.test(line.text ?? "")), [], "and no news line, because nothing was removed");
	assert.equal(reportRuns(mac), 1);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(reportRuns(mac), 1, "the next look runs no report either, its stamp being fresh");
});

void test("when git could not reach the remote, the daily look removes nothing", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { folder, wt } = landedWorktree(mac, "hand-made-old-3", "hand-made-old-3");
	mac.git(folder, "remote", "set-url", "origin", join(mac.home, "missing.git"));

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "a failed fetch removes nothing that day, though the row reads DEAD on the last fetch");
	assert.deepEqual(newsOf(mac).filter((line) => /Removed finished/.test(line.text ?? "")), []);
});

void test("the daily look removes nothing in a paused, retired or below-the-floor project", async () => {
	for (const [why, profile, options] of [
		["paused", "WATCHDOG=off\nTIDYING=on\n", { state: "paused" }],
		["retired", "WATCHDOG=off\nTIDYING=on\n", { state: "retired" }],
		["below the priority floor", "WATCHDOG=off\nTIDYING=on\nPRIORITY_FLOOR=P1\n", { priority: 4 }],
	] as const) {
		const mac = factoryHome();
		mac.profile(profile);
		const { wt } = landedWorktree(mac, "hand-made-old-4", "hand-made-old-4", options);

		assert.equal(mac.run("watchdog").status, 0, why);
		assert.ok(existsSync(wt), why);
		assert.deepEqual(newsOf(mac).filter((line) => /Removed finished/.test(line.text ?? "")), [], why);
	}
});

void test("when the Runs could not be read, the daily look removes nothing", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { wt } = landedWorktree(mac, "hand-made-old-5", "hand-made-old-5");
	mac.stand("archon-broken", "");

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "an unreadable list of Runs is never taken for no Runs");
	assert.deepEqual(newsOf(mac).filter((line) => /Removed finished/.test(line.text ?? "")), []);
});

void test("when the open Epics could not be read, the daily look removes nothing", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { folder, wt } = landedWorktree(mac, "hand-made-old-6", "hand-made-old-6");
	writeFileSync(join(folder, ".beads", "broken"), "");

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "an unreadable list of Epics is never taken for no open Epic");
	assert.deepEqual(newsOf(mac).filter((line) => /Removed finished/.test(line.text ?? "")), []);
});

void test("a removal that failed is one line in the watchdog's log and stops neither the other removal nor the look", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	// The completed Run's worktree is judged first and removed with `archon complete`;
	// the old hand-made one second, with git. Refusing every complete call fails the
	// first removal only.
	const failed = landedWorktree(mac, "factory-build-old-7", "factory-build-old-7", { completed: true });
	const wt = addLandedWorktree(mac, failed.folder, "hand-made-old-7", "hand-made-old-7");
	mac.stand("archon-broken-args", "complete --force");

	assert.equal(mac.run("watchdog").status, 0, "the look itself ends");
	assert.ok(existsSync(failed.wt), "the worktree whose removal failed stays");
	assert.equal(existsSync(wt), false, "the other removal still happened");
	const failedLines = watchdogLog(mac).trim().split("\n").filter((line) => line.includes("could not remove"));
	assert.deepEqual(failedLines.length, 1, "the failed removal is one line in the watchdog's log");
	assert.ok((failedLines[0] ?? "").includes(failed.wt), "the failed line names the worktree it could not remove");
	assert.deepEqual(
		newsOf(mac).filter((line) => line.project === "app").map((line) => line.text),
		[`Removed finished worktrees: ${wt}`],
		"the news line names only what was removed",
	);
});

/** A project with an origin and no pull requests, as `landedWorktree`'s projects are. */
const originProject = (mac: Home, beads?: Array<{ id: string; issue_type?: string; status?: string; parent?: string; labels?: Array<string> }>, options: { state?: string; priority?: number } = {}): string => {
	const folder = mac.project("app", { beads, ...options });
	mac.origin("app", ["main"]);
	mac.git(folder, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
	noPullRequests(mac);

	return folder;
};

/** Ages every file and folder in a worktree to two days ago, by its own modification time, as a checkout two days old would stand. */
const ageFiles = (wt: string): void => {
	const then = new Date(Date.now() - 2 * 24 * 3_600_000);

	const ageTree = (folder: string): void => {
		for (const entry of readdirSync(folder, { withFileTypes: true })) {
			const path = join(folder, entry.name);

			if (entry.isDirectory()) {ageTree(path);} else {utimesSync(path, then, then);}
		}

		utimesSync(folder, then, then);
	};

	ageTree(wt);
};

/** Adds a linked worktree holding one commit that is in no destination and one uncommitted file, aged two days unless `aged` is false: its commit is dated two days ago and its files are aged with it. */
const addUnfinishedWorktree = (mac: Home, folder: string, branch: string, wtName: string, aged = true): string => {
	const wt = join(mac.home, "projects", wtName);
	mac.git(folder, "worktree", "add", "-q", "-b", branch, wt);
	writeFileSync(join(wt, "file.txt"), `one\nunfinished on ${branch}\n`);
	mkdirSync(join(wt, "docs", "old"), { recursive: true });
	writeFileSync(join(wt, "docs", "old", "a.md"), "tracked in a folder\n");
	const past = new Date(Date.now() - 2 * 24 * 3_600_000).toISOString();
	execFileSync("git", ["-C", wt, "add", "-A"], { env: mac.env });
	execFileSync("git", ["-C", wt, "commit", "-qm", "change"], { env: aged ? { ...mac.env, GIT_AUTHOR_DATE: past, GIT_COMMITTER_DATE: past } : mac.env });
	mac.git(wt, "push", "-q", "-u", "origin", branch);
	writeFileSync(join(wt, "notes.txt"), "not committed\n");

	if (aged) {ageFiles(wt);}

	return wt;
};

/** Records a Manager standing idle in a folder, so a line left for it is left in its Notice file at once. */
const standingManager = (mac: Home, label: string, role: string, folder: string, epic?: string, branch?: string): void => {
	const session = join(mac.home, `${label}.jsonl`);
	const recorded: Parameters<Home["manager"]>[1] = { role, folder, pane: `pane-${label}`, state: "idle", session };

	writeFileSync(session, "{}\n");

	if (epic) {recorded.epic = epic; recorded.branch = branch;}

	mac.manager(label, recorded);
};

/** Makes the daily worktree look due again, as a day passing does. */
const dailyAgain = (mac: Home): void => {writeFileSync(join(mac.factory, "watchdog", "daily-worktrees.json"), `${JSON.stringify({ last: Date.now() / 1000 - 2 * 86_400 })}\n`);};

void test("a DEAD row whose Archon holds no environment is not reported removed, though Archon exits 0: the worktree stays, one line says the removal failed, and no news is left", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	// An archon/ branch with no Run recorded: its row's command is `archon complete`, and
	// Archon holds no environment for it, so it answers Not found and exits 0, removing
	// nothing -- as the real Archon does.
	const { wt } = landedWorktree(mac, "archon/task-old-9", "archon-task-old-9");

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "the worktree is still there, so nothing was removed");
	const lines = watchdogLog(mac).trim().split("\n");
	const failedLines = lines.filter((line) => line.includes("could not remove"));
	assert.deepEqual(failedLines.length, 1, "the failed removal is one line in the watchdog's log");
	assert.ok((failedLines[0] ?? "").includes(wt), "and it names the worktree");
	assert.equal(lines.some((line) => line.includes(`removed ${wt}`) && !line.includes("could not remove")), false, "no line says it was removed");
	assert.deepEqual(newsOf(mac).filter((line) => /Removed finished/.test(line.text ?? "")), [], "and no news line says so either");
});

void test("a worktree with uncommitted work left by a build whose Epic is open is named to its Epic Manager in one look, with what it holds and the rule", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");

	const folder = originProject(mac, [
		{ id: "app-1", issue_type: "epic", status: "open", labels: ["epic-branch:app-1-work"] },
		{ id: "app-1.1", issue_type: "task", status: "in_progress", parent: "app-1" },
	]);

	mac.git(folder, "branch", "app-1-work", "main");
	mac.git(folder, "push", "-q", "origin", "app-1-work");

	const wt = addUnfinishedWorktree(mac, folder, "build-1", "build-1");
	mac.runs([{ id: "run-1", status: "failed", working_path: wt, user_message: "em-app-app-1 · app-1.1", metadata: { dispatch: { base_branch: "app-1-work" } } }]);
	standingManager(mac, "em-app-app-1", "em", folder, "app-1", "app-1-work");
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	const told = noticesOf(mac, "em-app-app-1");
	assert.equal(told.trim().split("\n").length, 1, "one line for the Epic Manager");
	assert.match(told, new RegExp(wt), "the line names the worktree");
	assert.match(told, /uncommitted work/, "and what it holds");
	assert.match(told, /commits not in app-1-work/, "including its commits not landed");
	assert.match(told, /a failed build \(Run run-1\)/, "including its failed build");
	assert.match(told, /land it where it ought to land if the work is approved, and get to work on it if it is not/, "and the rule");
	assert.equal(noticesOf(mac, "pm-app"), "", "the Project Manager is told nothing while the Epic is open");
	assert.deepEqual(newsOf(mac), [], "and the person hears nothing of it, in the news either");
});

void test("a worktree whose Epic is closed is named to the Project Manager, to commit what is uncommitted to its branch and remove it", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");

	const folder = originProject(mac, [
		{ id: "app-1", issue_type: "epic", status: "closed", labels: ["epic-branch:app-1-work"] },
		{ id: "app-1.1", issue_type: "task", status: "closed", parent: "app-1" },
	]);

	mac.git(folder, "branch", "app-1-work", "main");
	mac.git(folder, "push", "-q", "origin", "app-1-work");

	const wt = addUnfinishedWorktree(mac, folder, "build-2", "build-2");
	mac.runs([{ id: "run-2", status: "failed", working_path: wt, user_message: "em-app-app-1 · app-1.1", metadata: { dispatch: { base_branch: "app-1-work" } } }]);
	standingManager(mac, "em-app-app-1", "em", folder, "app-1", "app-1-work");
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	const told = noticesOf(mac, "pm-app");
	assert.equal(told.trim().split("\n").length, 1, "one line for the Project Manager");
	assert.match(told, new RegExp(wt), "the line names the worktree");
	assert.match(told, /uncommitted work/, "and what it holds");
	assert.match(told, /commits not in app-1-work/, "including its commits not landed");
	assert.match(told, /commit any uncommitted work to its branch and remove the worktree, so nothing is lost/, "and how closed work is given up");
	assert.equal(noticesOf(mac, "em-app-app-1"), "", "the closed Epic's Manager is told nothing");
	assert.deepEqual(newsOf(mac), [], "and the person hears nothing of it, in the news either");
});

void test("a worktree belonging to no Epic is named to the Project Manager, to land approved work and get to work on the rest", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = originProject(mac);
	const wt = addUnfinishedWorktree(mac, folder, "hand-1", "hand-1");
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	const told = noticesOf(mac, "pm-app");
	assert.equal(told.trim().split("\n").length, 1, "one line for the Project Manager");
	assert.match(told, new RegExp(wt), "the line names the worktree");
	assert.match(told, /land it where it ought to land if the work is approved, and get to work on it if it is not/, "and the rule");
	assert.doesNotMatch(told, /commit any uncommitted work/, "work belonging to no closed Bead or Epic is not given up");
	assert.deepEqual(newsOf(mac), [], "and the person hears nothing of it, in the news either");
});

void test("a worktree with no Run whose destination is an open Epic's branch is named to its Epic Manager", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");

	const folder = originProject(mac, [
		{ id: "app-1", issue_type: "epic", status: "open", labels: ["epic-branch:app-1-work"] },
	]);

	mac.git(folder, "branch", "app-1-work", "main");
	mac.git(folder, "push", "-q", "origin", "app-1-work");

	const wt = addUnfinishedWorktree(mac, folder, "build-9", "build-9");
	rmSync(join(dirname(mac.home), "bin", "gh"), { force: true });
	putProgram(join(dirname(mac.home), "bin", "gh"), "#!/bin/sh\necho '[{\"number\":9,\"state\":\"OPEN\",\"baseRefName\":\"app-1-work\",\"url\":\"\"}]'\n");
	standingManager(mac, "em-app-app-1", "em", folder, "app-1", "app-1-work");
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	const told = noticesOf(mac, "em-app-app-1");
	assert.equal(told.trim().split("\n").length, 1, "one line for the Epic Manager");
	assert.match(told, new RegExp(wt), "the line names the worktree");
	assert.equal(noticesOf(mac, "pm-app"), "", "the Project Manager is told nothing while the Epic is open");
});

void test("two unfinished worktrees of one Manager come in one line", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = originProject(mac);
	const first = addUnfinishedWorktree(mac, folder, "hand-2", "hand-2");
	const second = addUnfinishedWorktree(mac, folder, "hand-3", "hand-3");
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	const told = noticesOf(mac, "pm-app");
	assert.equal(told.trim().split("\n").length, 1, "both worktrees in one line");
	assert.match(told, new RegExp(first), "naming the first");
	assert.match(told, new RegExp(second), "and the second");
});

void test("worktrees of two ownerless open Epics and one of no Epic come to their Project Manager in one line", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");

	const folder = originProject(mac, [
		{ id: "app-1", issue_type: "epic", status: "open", labels: ["epic-branch:app-1-work"] },
		{ id: "app-1.1", issue_type: "task", status: "in_progress", parent: "app-1" },
		{ id: "app-2", issue_type: "epic", status: "open", labels: ["epic-branch:app-2-work"] },
		{ id: "app-2.1", issue_type: "task", status: "in_progress", parent: "app-2" },
	]);

	const first = addUnfinishedWorktree(mac, folder, "build-a", "build-a");
	const second = addUnfinishedWorktree(mac, folder, "build-b", "build-b");
	const third = addUnfinishedWorktree(mac, folder, "hand-10", "hand-10");
	mac.runs([
		{ id: "run-a", status: "failed", working_path: first, user_message: "em-app-app-1 · app-1.1", metadata: { dispatch: { base_branch: "app-1-work" } } },
		{ id: "run-b", status: "failed", working_path: second, user_message: "em-app-app-2 · app-2.1", metadata: { dispatch: { base_branch: "app-2-work" } } },
	]);
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	const told = noticesOf(mac, "pm-app");
	assert.equal(told.trim().split("\n").length, 1, "one line for the Manager who receives them all");
	assert.match(told, /For Epic app-1:/, "naming the first Epic it was for");
	assert.match(told, /For Epic app-2:/, "and the second");
	assert.match(told, new RegExp(first), "naming the first worktree");
	assert.match(told, new RegExp(second), "and the second");
	assert.match(told, new RegExp(third), "and the one belonging to no Epic");
	assert.deepEqual(newsOf(mac), [], "and the person hears nothing of it, in the news either");
});

void test("an unfinished worktree is named once, not the next day, and again after a week when the remembered time is set back", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = originProject(mac);
	const wt = addUnfinishedWorktree(mac, folder, "hand-4", "hand-4");
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(noticesOf(mac, "pm-app").trim().split("\n").length, 1, "named at the first daily look");
	assert.equal(reportRuns(mac), 1);

	dailyAgain(mac);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(reportRuns(mac), 2, "the next daily look judges again");
	assert.equal(noticesOf(mac, "pm-app").trim().split("\n").length, 1, "but names nothing the next day");

	const toldStamp = join(mac.factory, "watchdog", "worktree-told.json");
	const held = promised<Record<string, number>>(readFileSync(toldStamp, "utf8"));
	writeFileSync(toldStamp, `${JSON.stringify(Object.fromEntries(Object.entries(held).map(([key]) => [key, Date.now() / 1000 - 8 * 86_400])))}`);
	dailyAgain(mac);
	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(noticesOf(mac, "pm-app").trim().split("\n").length, 2, "named again once more than a week has passed");
	assert.match(noticesOf(mac, "pm-app").trim().split("\n").at(-1) ?? "", new RegExp(wt));
});

void test("no line comes for a worktree in which something changed less than a day ago", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = originProject(mac);
	const wt = addUnfinishedWorktree(mac, folder, "hand-5", "hand-5", false);
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "the worktree stands");
	assert.equal(noticesOf(mac, "pm-app"), "", "its Manager is still at work on it, so nobody is told");
});

void test("no line comes for a worktree in which a tracked file was deleted less than a day ago", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = originProject(mac);
	const wt = addUnfinishedWorktree(mac, folder, "hand-11", "hand-11");
	rmSync(join(wt, "file.txt"));
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "the worktree stands");
	assert.equal(noticesOf(mac, "pm-app"), "", "deleting a tracked file is a change there, so its Manager is still at work on it");
});

void test("a worktree whose tracked folder was deleted two days ago is named to its Manager", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = originProject(mac);
	const wt = addUnfinishedWorktree(mac, folder, "hand-12", "hand-12");
	rmSync(join(wt, "docs", "old"), { recursive: true });
	ageFiles(wt);
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	const told = noticesOf(mac, "pm-app");
	assert.equal(told.trim().split("\n").length, 1, "one line for the Project Manager");
	assert.match(told, new RegExp(wt), "naming the worktree whose folder is gone");
});

void test("no line comes for a worktree whose tracked folder was deleted less than a day ago", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = originProject(mac);
	const wt = addUnfinishedWorktree(mac, folder, "hand-13", "hand-13");
	rmSync(join(wt, "docs", "old"), { recursive: true });
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "the worktree stands");
	assert.equal(noticesOf(mac, "pm-app"), "", "deleting a tracked folder is a change there, so its Manager is still at work on it");
});

void test("no line comes for a worktree that is in use", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = originProject(mac);
	const wt = addUnfinishedWorktree(mac, folder, "hand-6", "hand-6");
	mac.runs([{ id: "run-live", status: "running", working_path: wt, user_message: "em-app-app-1 · app-1.1", metadata: { dispatch: { base_branch: "main" } } }]);
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "the worktree stands");
	assert.equal(noticesOf(mac, "pm-app"), "", "a going Run holds it, so nobody is told");
});

void test("no line comes for an unfinished worktree in a paused, retired or below-the-floor project", async () => {
	for (const [why, profile, options] of [
		["paused", "WATCHDOG=off\nTIDYING=on\n", { state: "paused" }],
		["retired", "WATCHDOG=off\nTIDYING=on\n", { state: "retired" }],
		["below the priority floor", "WATCHDOG=off\nTIDYING=on\nPRIORITY_FLOOR=P1\n", { priority: 4 }],
	] as const) {
		const mac = factoryHome();
		mac.profile(profile);
		const folder = originProject(mac, undefined, options);
		const wt = addUnfinishedWorktree(mac, folder, "hand-7", "hand-7");
		standingManager(mac, "pm-app", "pm", folder);

		assert.equal(mac.run("watchdog").status, 0, why);
		assert.ok(existsSync(wt), why);
		assert.equal(noticesOf(mac, "pm-app"), "", why);
	}
});

void test("a line that could not be left is not counted as told, and is tried again the next day", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const folder = originProject(mac);
	const wt = addUnfinishedWorktree(mac, folder, "hand-8", "hand-8");
	standingManager(mac, "pm-app", "pm", folder);
	// While the notices folder is a file, the message program cannot write its line and fails.
	const noticesPath = join(mac.factory, "notices");
	writeFileSync(noticesPath, "not a folder\n");

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "the worktree stands");
	const toldStamp = join(mac.factory, "watchdog", "worktree-told.json");
	const held = existsSync(toldStamp) ? promised<Record<string, number>>(readFileSync(toldStamp, "utf8")) : {};
	assert.equal(Object.keys(held).some((key) => key.startsWith(wt)), false, "the failed line is not counted as told");

	rmSync(noticesPath);
	mkdirSync(noticesPath, { recursive: true });
	dailyAgain(mac);
	assert.equal(mac.run("watchdog").status, 0);
	const told = noticesOf(mac, "pm-app");
	assert.equal(told.trim().split("\n").length, 1, "tried again the next day, and left then");
	assert.match(told, new RegExp(wt));
});

void test("a worktree the report could not judge is named to nobody, one look each for unreadable pull requests, Runs and Epics", async () => {
	for (const why of ["pull requests", "Runs", "Epics"] as const) {
		const mac = factoryHome();
		mac.profile("WATCHDOG=off\nTIDYING=on\n");
		const folder = originProject(mac);
		const wt = addUnfinishedWorktree(mac, folder, "hand-9", "hand-9");
		standingManager(mac, "pm-app", "pm", folder);

		if (why === "pull requests") {
			rmSync(join(dirname(mac.home), "bin", "gh"), { force: true });
			putProgram(join(dirname(mac.home), "bin", "gh"), "#!/bin/sh\necho 'gh: authentication required' >&2\nexit 1\n");
		} else if (why === "Runs") {
			mac.stand("archon-broken", "");
		} else {
			writeFileSync(join(folder, ".beads", "broken"), "");
		}

		assert.equal(mac.run("watchdog").status, 0, why);
		assert.ok(existsSync(wt), why);
		assert.equal(noticesOf(mac, "pm-app"), "", `an unreadable list of ${why} says nothing about the work, so nobody is told`);
	}
});

void test("a finished worktree still standing after its removal command is named to its Manager as finished but not removed, with git worktree remove as the way", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	// An aged, clean archon/ worktree whose work was squashed into main, with no Archon
	// environment: its removal command answers Not found and removes nothing.
	const folder = originProject(mac);
	const wt = addUnfinishedWorktree(mac, folder, "archon/task-old-10", "archon-task-old-10");
	rmSync(join(wt, "notes.txt"));
	mac.git(folder, "merge", "-q", "--squash", "archon/task-old-10");
	mac.git(folder, "commit", "-qm", "squash archon/task-old-10");
	mac.git(folder, "push", "-q", "origin", "main");
	ageFiles(wt);
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "the worktree is still there, so nothing was removed");
	const told = noticesOf(mac, "pm-app");
	assert.equal(told.trim().split("\n").length, 1, "one line for the Project Manager");
	assert.match(told, new RegExp(wt), "naming the worktree");
	assert.match(told, /finished but was not removed/, "as finished but not removed");
	assert.match(told, new RegExp(`git worktree remove --force ${wt}`), "with git worktree remove as the way to clear it");
	assert.deepEqual(newsOf(mac), [], "and the person hears nothing of it, in the news either");
});

void test("no line comes for a finished worktree whose removal failed today, until a day after anything last changed in it", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const { folder, wt } = landedWorktree(mac, "archon/task-old-14", "archon-task-old-14");
	standingManager(mac, "pm-app", "pm", folder);

	assert.equal(mac.run("watchdog").status, 0);
	assert.ok(existsSync(wt), "the worktree is still there, so nothing was removed");
	assert.match(watchdogLog(mac), /could not remove/, "its removal was tried today");
	assert.equal(noticesOf(mac, "pm-app"), "", "but its Manager is told nothing until a day after it last changed");
});

void test("a finished worktree whose folder is gone counts as removed, whatever its removal command answered", async () => {
	const mac = factoryHome();
	mac.profile("WATCHDOG=off\nTIDYING=on\n");
	const setup = landedWorktree(mac, "factory-build-old-11", "factory-build-old-11", { completed: true });
	// An adopted Run's row removes the path with git first and closes its record with
	// Archon after; refusing every complete call fails the command after the path has gone.
	mac.runs([{ id: "run-old-11", status: "completed", working_path: setup.wt, adopted_from_run_id: "run-old-10", metadata: { dispatch: { base_branch: "main" } } }]);
	mac.stand("archon-broken-args", "complete --force");
	standingManager(mac, "pm-app", "pm", setup.folder);

	assert.equal(mac.run("watchdog").status, 0);
	assert.equal(existsSync(setup.wt), false, "the folder is gone");
	const lines = watchdogLog(mac).trim().split("\n").filter(Boolean);
	assert.ok(lines.some((line) => line.includes(`removed ${setup.wt}`)), "the removal is logged as removed");
	assert.deepEqual(lines.filter((line) => line.includes("could not remove")), [], "and no line says it could not be removed");
	assert.deepEqual(newsOf(mac).filter((line) => line.project === "app").map((line) => line.text), [`Removed finished worktrees: ${setup.wt}`], "and the news says so");
	assert.equal(noticesOf(mac, "pm-app"), "", "and its Manager is told nothing");
});
