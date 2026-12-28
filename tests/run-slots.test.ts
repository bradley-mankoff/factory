/**
 * bin/run-slots by itself, on a person's home with an Archon whose Runs last until the test ends them:
 * what a changed limit does to starts that wait, which calls never wait, and the build order waiting
 * starts go in. How starts are accepted and refused, and when a waiting one takes its place, through
 * the installed wrapper, is in tests/install-archon-wrapper.test.ts.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised, root, stopManager } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";
import { putStandInBd } from "./fixtures/copy-template.ts";

const archon = `#!/usr/bin/env python3
import json, os, sys, time
args, folder = sys.argv[1:], os.environ["STAND_INS"]
with open(os.path.join(folder, "archon.log"), "a") as log:
    log.write(json.dumps(args) + "\\n")
started = os.path.join(folder, "started")
flags = args[:args.index("--")] if "--" in args else args
if "--help" in flags or "-h" in flags:
    print("usage: archon")
elif args[:2] == ["workflow", "run"]:
    run = f"{len(os.listdir(started)):08d}-1111-1111-1111-111111111111"
    open(os.path.join(started, run), "w").close()
    print(f"Transcript: /runs/{run}.jsonl")
elif args[:2] == ["workflow", "resume"]:
    run = f"{len(os.listdir(started)):08d}-1111-1111-1111-111111111111"
    open(os.path.join(started, run), "w").close()
    print(f"Started 'resume' for run {args[2]} in the background.")
elif args[:2] == ["workflow", "wait"]:
    # A test that is over takes its folder away, and a Run nobody ended must not wait on after it.
    while os.path.isdir(folder) and not os.path.exists(os.path.join(folder, "ended-" + args[2][:8])):
        time.sleep(0.05)
elif args[:2] == ["workflow", "get"]:
    if os.path.exists(os.path.join(folder, "get-broken")):
        print("archon: cannot answer yet", file=sys.stderr); sys.exit(1)
    print(json.dumps({"status": "completed" if os.path.exists(os.path.join(folder, "ended-" + args[2][:8])) else "running", "user_message": os.environ.get("STUB_GET_MESSAGE", "")}))
`;

const withArchon = (maxRuns: number) => {
	const mac = factoryHome();
	const archonAt = join(mac.home, "archon");
	mkdirSync(join(mac.env.STAND_INS ?? "", "started"));
	writeFileSync(archonAt, archon, { mode: 0o755 });
	mac.profile(`MAX_RUNS=${maxRuns}\n`);

	return { mac, archonAt };
};

const start = (mac: Home, archonAt: string, ...args: Array<string>): string =>
	mac.run("run-slots", ["--", archonAt, ...args], { env: { FACTORY_RUN_POLL_SECONDS: "0.05", FACTORY_RUN_SPACING_SECONDS: "0" } }).stderr;

const startedRuns = (mac: Home): number => readdirSync(join(mac.env.STAND_INS ?? "", "started")).length;

const waiting = (mac: Home): number => {
	const queue = join(mac.factory, "run-queue");

	return existsSync(queue) ? readdirSync(queue).filter((name) => /^\d+-\d+$/.test(name) && readFileSync(join(queue, name), "utf8").includes('"waiting"')).length : 0;
};

const ends = (mac: Home, run: number): void => {mac.stand(`ended-${String(run).padStart(8, "0")}`, "");};

const until = async (holds: () => boolean, what: string): Promise<void> => {
	for (let tries = 0; tries < 400 && !holds(); tries += 1) {
		await new Promise((resolve) => {setTimeout(resolve, 50);});
	}

	assert.ok(holds(), what);
};

const aWhile = (milliseconds = 600): Promise<void> => new Promise((resolve) => {setTimeout(resolve, milliseconds);});

/** A start made in a project's folder, so its holder's stand-in bd answers for that project's Beads. */
const startInWith = (mac: Home, archonAt: string, folder: string, extra: NodeJS.ProcessEnv, ...args: Array<string>): string =>
	mac.run("run-slots", ["--", archonAt, ...args], { cwd: folder, env: { FACTORY_RUN_POLL_SECONDS: "0.05", FACTORY_RUN_SPACING_SECONDS: "0", FACTORY_RUN_PRIORITY_RETRY_SECONDS: "0.2", ...extra } }).stderr;

const startIn = (mac: Home, archonAt: string, folder: string, ...args: Array<string>): string => startInWith(mac, archonAt, folder, {}, ...args);

type QueueEntry = { bead?: string; state?: string; sorted_place?: boolean; bead_priority?: number; epic_priority?: number; project_priority?: number; piece_priority?: number; description?: string; order?: number; project_known?: boolean; epic_known?: boolean; piece_known?: boolean };

type WaitingListed = { bead: string; pane: string; workflow: string; what: string; why: string };

type ByOldKey = { bead: string; key: [number, number, number, number] };

function isQueueEntry(value: unknown): value is QueueEntry {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
	return typeof value === "string";
}

function isStringList(value: unknown): value is Array<string> {
	return Array.isArray(value) && value.every(isString);
}

/** The queue entries standing in a Mac's queue folder, as the holders write them. */
const queueEntries = (mac: Home): Array<QueueEntry> => {
	const queue = join(mac.factory, "run-queue");

	if (!existsSync(queue)) {return [];}

	const entries: Array<QueueEntry> = [];

	for (const name of readdirSync(queue)) {
		if (!/^\d+-\d+$/.test(name)) {continue;}

		try {
			const parsed: unknown = JSON.parse(readFileSync(join(queue, name), "utf8"));

			if (isQueueEntry(parsed)) {entries.push(parsed);}
		} catch {
			// An entry being replaced whole can be read between one write and the next in a poll; the next poll reads it whole.
		}
	}

	return entries;
};

/** Every call the stand-in Archon was handed, as its argument lists, in the order it got them. */
const archonCalls = (mac: Home): Array<Array<string>> => {
	const calls: Array<Array<string>> = [];

	for (const line of mac.log("archon").split("\n").filter(Boolean)) {
		const parsed: unknown = JSON.parse(line);

		if (isStringList(parsed)) {calls.push(parsed);}
	}

	return calls;
};

/** The starts Archon was asked for, in the order it was asked, the holding one included: a new Run by the Bead its message ends in, a resume as "resume". */
const startedBeads = (mac: Home): Array<string> =>
	archonCalls(mac).filter((args) => args[0] === "workflow" && (args[1] === "run" || args[1] === "resume"))
		.map((args) => args[1] === "resume" ? "resume" : (args.find((each) => each.includes(" · ")) ?? "").split(" · ").at(-1) ?? "");

/** The starts that wait, best first, as `factory runs --json` lists them. */
const waitingListed = (mac: Home): Array<WaitingListed> =>
	promised<{ waiting: Array<WaitingListed> }>(mac.run("factory", ["runs", "--json"]).stdout).waiting;

/** What every holder has printed to its log so far. */
const queueLogsText = (mac: Home): string => {
	const queue = join(mac.factory, "run-queue");

	return existsSync(queue) ? readdirSync(queue).filter((name) => name.endsWith(".log")).map((name) => readFileSync(join(queue, name), "utf8")).join("\n") : "";
};

/** Wait until every waiting start's three levels have been answered for, so freeing a slot judges the final order and not a holder still reading. */
const untilAnswered = async (mac: Home): Promise<void> => {
	await until(() => {
		const waitingEntries = queueEntries(mac).filter((entry) => entry.state === "waiting");

		return waitingEntries.length > 0 && waitingEntries.every((entry) => entry.project_known && entry.epic_known && entry.piece_known);
	}, "every waiting start's project, Epic and piece were answered for");
};

/** A Bead's priority in a project's stand-in Beads, set as bd would store it, so a holder's next reading sees the change. */
const setPriority = (folder: string, id: string, priority: number): void => {
	const path = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<{ id: string; priority?: number }>>(readFileSync(path, "utf8"));

	for (const bead of beads) {
		if (bead.id === id) {bead.priority = priority;}
	}

	writeFileSync(path, JSON.stringify(beads));
};

type LevelsHeld = { project?: number; epic?: number; piece?: number; known: Array<boolean | undefined> };

/** The three levels a queue entry holds, and whether each was answered for. */
const levelsOf = (entry: QueueEntry | undefined): LevelsHeld =>
	({ project: entry?.project_priority, epic: entry?.epic_priority, piece: entry?.piece_priority, known: [entry?.project_known, entry?.epic_known, entry?.piece_known] });

/** Every bd call logged at `path`, or none when nothing was ever asked. */
const bdCallsIn = (path: string): Array<string> =>
	existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];

/** How often the bd calls logged at `path` asked for a project's root Bead. */
const rootAsksIn = (path: string): number =>
	bdCallsIn(path).filter((line) => line.includes("list --all --label project-root")).length;

/** How many of the bd calls logged at `path` asked to show one Bead. */
const bdShowsIn = (path: string, bead: string): number =>
	bdCallsIn(path).filter((line) => line === `show ${bead} --json`).length;

const placesGivenBack = async (mac: Home): Promise<void> => {
	await until(() => readdirSync(join(mac.factory, "run-queue")).every((name) => !/^\d+-\d+$/.test(name)), "every place was given back");
};

/** Free the built Runs one by one until `count` Runs were started in all, and every holder has given its place back. */
const freeRunsInTurn = async (mac: Home, count: number): Promise<void> => {
	for (let run = 0; run < count; run++) {
		ends(mac, run);
		await until(() => startedRuns(mac) === run + 2 || startedRuns(mac) === count, `Run ${run + 1} gave its place to the next start`);
	}

	await placesGivenBack(mac);
};

void test("a raised limit counts at once for a start that waits, and a lowered one stops nothing that builds", async () => {
	const { mac, archonAt } = withArchon(1);
	const build = (bead: string): string => start(mac, archonAt, "workflow", "run", "factory-build", `pm-app · ${bead}`);
	assert.match(build("app-1"), /started factory-build Run for Bead app-1/);
	assert.match(build("app-2"), /queued|place 1/);
	await aWhile();
	assert.equal(startedRuns(mac), 1, "the only place is taken");

	mac.profile("MAX_RUNS=2\n");
	await until(() => startedRuns(mac) === 2, "the start that waited went once the limit was raised");

	mac.profile("MAX_RUNS=1\n");
	build("app-3");
	ends(mac, 0);
	await aWhile();
	assert.equal(startedRuns(mac), 2, "one still builds, which is as many as the lowered limit allows");
	ends(mac, 1);
	await until(() => startedRuns(mac) === 3, "the next went when that one ended");
	ends(mac, 2);
	await placesGivenBack(mac);
});

void test("a start that waits says which project it is of and what it was asked, from an Epic's worktree too", async () => {
	const { mac, archonAt } = withArchon(1);
	const folder = mac.project("app");
	const worktree = join(mac.home, "epics", "app-1");
	mac.git(folder, "worktree", "add", "-q", "--detach", worktree);
	start(mac, archonAt, "workflow", "run", "factory-build", "pm-app · app-1");
	startIn(mac, archonAt, worktree, "workflow", "run", "factory-research", "em-app-app-1 · Which feed is best?");
	const { waiting: starts } = promised<{ waiting: Array<{ project: string; asked: string; workflow: string }> }>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(starts.map((each) => [each.project, each.asked, each.workflow]), [["app", "Which feed is best?", "factory-research"]]);
	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "it went in its turn");
	ends(mac, 1);
});

void test("a queued Run that has started tells its pane without opening its stopped Manager", async () => {
	// Nobody has to act on a queued Run having started, so run-slots leaves that line with
	// --no-open: it is in the stopped Project Manager's Notice file, and herdr is never asked
	// to open it (fac-as77.179.5).
	const { mac, archonAt } = withArchon(1);
	const folder = mac.project("app");
	start(mac, archonAt, "workflow", "run", "factory-build", "pm-app · app-1");
	assert.match(start(mac, archonAt, "workflow", "run", "factory-build", "pm-app · app-2"), /queued/, "the second start waits for the only place");
	await stopManager(mac.manager("pm-app", { role: "pm", folder, pane: "p1", state: "idle" }));

	ends(mac, 0);
	const notice = join(mac.factory, "notices", "pm-app.md");
	// note_accepted_start unlinks the queued start's log right after tell_pane returns, so
	// waiting for that file to go is waiting until tell-pm has ended: only then could herdr
	// have been asked, and the assertion below can catch it opening the Manager.
	const queueFolder = join(mac.factory, "run-queue");
	await until(() => existsSync(notice) && readFileSync(notice, "utf8").includes("is now Run") && (!existsSync(queueFolder) || readdirSync(queueFolder).every((name) => !name.endsWith(".log"))), "the queued start's Run id reached pm-app and tell-pm ended");
	assert.equal(mac.log("herdr"), "", "the started line opened nobody");

	ends(mac, 1);
	await placesGivenBack(mac);
});

void test("a call for help goes straight to Archon as it was written, and the same letters in a message wait like any start", async () => {
	const { mac, archonAt } = withArchon(1);
	start(mac, archonAt, "workflow", "run", "factory-build", "pm-app · app-1");
	const helps = [["workflow", "run", "--help"], ["workflow", "run", "factory-build", "--help"], ["workflow", "run", "factory-build", "pm-app · app-2", "-h"], ["workflow", "resume", "some-run", "--help"]];

	for (const args of helps) {
		start(mac, archonAt, ...args);
		assert.ok(mac.log("archon").includes(JSON.stringify(args).replaceAll(",", ", ").replaceAll("·", String.raw`\u00b7`)), args.join(" "));
	}

	assert.equal(waiting(mac), 0, "none of them waits");
	start(mac, archonAt, "workflow", "run", "factory-build", "say what --help does · app-2");
	start(mac, archonAt, "workflow", "run", "factory-build", "--", "--help");
	assert.equal(waiting(mac), 2);
	mac.profile("MAX_RUNS=3\n");
	await until(() => startedRuns(mac) === 3, "both start like any other");

	for (const run of [0, 1, 2]) {ends(mac, run);}

	await placesGivenBack(mac);
});

void test("waiting starts go by project, then Epic, then piece, once the one place is free", async () => {
	// One place held. Asked for in this order: a P0 piece of a P1 Epic in a P2 project, a P1 piece of
	// a P2 Epic in a P1 project, and a P3 piece of a P1 Epic in that P1 project. By project first, then
	// Epic, then piece they start third, second, first once the place is free (fac-as77.168.1).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.1", issue_type: "task", priority: 0, parent: "appa-epic1" },
	] });

	const appb = mac.project("appb", { priority: 1, beads: [
		{ id: "appb-epic1", issue_type: "epic", priority: 1, parent: "appb-root" },
		{ id: "appb-epic1.1", issue_type: "task", priority: 3, parent: "appb-epic1" },
		{ id: "appb-epic2", issue_type: "epic", priority: 2, parent: "appb-root" },
		{ id: "appb-epic2.1", issue_type: "task", priority: 1, parent: "appb-epic2" },
	] });

	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1"), /started/, "the holding start took the one place");
	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1.1"), /queued/, "the P0 piece of the P2 project waits");
	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic2.1"), /queued/, "the P1 piece of the P2 Epic waits");
	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1.1"), /queued/, "the P3 piece of the P1 Epic waits");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await untilAnswered(mac);
	await freeRunsInTurn(mac, 4);

	assert.deepEqual(startedBeads(mac).slice(1), ["appb-epic1.1", "appb-epic2.1", "appa-epic1.1"], "third asked starts first, then second, then first");
});

void test("a P0 Epic lifts its builds ahead of every project, and a P0 piece only ahead within its own", async () => {
	// One place held, four starts waiting. A P3 piece of a P0 Epic in a P4 project goes before a P1
	// piece of a P1 Epic in a P1 project, because the P0 Epic counts as its project being P0. In one
	// P2 project, a P0 piece of a P3 Epic goes before a P1 piece of a P1 Epic, because the P0 piece
	// counts as if its Epic were P0 — but neither jumps the P1 project (fac-as77.168.1).
	const { mac, archonAt } = withArchon(1);

	const appb = mac.project("appb", { priority: 1, beads: [
		{ id: "appb-epic1", issue_type: "epic", priority: 1, parent: "appb-root" },
		{ id: "appb-epic1.1", issue_type: "task", priority: 1, parent: "appb-epic1" },
	] });

	const appd = mac.project("appd", { priority: 4, beads: [
		{ id: "appd-epic0", issue_type: "epic", priority: 0, parent: "appd-root" },
		{ id: "appd-epic0.1", issue_type: "task", priority: 3, parent: "appd-epic0" },
	] });

	const appe = mac.project("appe", { priority: 2, beads: [
		{ id: "appe-epic1", issue_type: "epic", priority: 1, parent: "appe-root" },
		{ id: "appe-epic1.1", issue_type: "task", priority: 1, parent: "appe-epic1" },
		{ id: "appe-epic3", issue_type: "epic", priority: 3, parent: "appe-root" },
		{ id: "appe-epic3.1", issue_type: "task", priority: 0, parent: "appe-epic3" },
	] });

	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appe, "workflow", "run", "factory-build", "pm-appe · appe-epic1.1");
	startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1.1");
	startIn(mac, archonAt, appe, "workflow", "run", "factory-build", "pm-appe · appe-epic3.1");
	startIn(mac, archonAt, appd, "workflow", "run", "factory-build", "pm-appd · appd-epic0.1");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await untilAnswered(mac);
	await freeRunsInTurn(mac, 5);

	assert.deepEqual(startedBeads(mac).slice(1), ["appd-epic0.1", "appb-epic1.1", "appe-epic3.1", "appe-epic1.1"], "the P0 Epic's piece first, then the P1 project, then the P0 piece ahead within its project");
});

void test("a review of an Epic and a resume of its piece go before a P1 piece of a P2 Epic in the same project", async () => {
	// One place held in a P2 project. Asked for first: a P1 piece of a P2 Epic. Then a resume of a
	// paused Run for a P2 piece of a P1 Epic, and a review of that P1 Epic itself, whose piece level
	// is its Epic's. Both of the P1 Epic's starts go before the P2 Epic's piece, review first
	// because its piece level is P1 against the resumed piece's P2 (fac-as77.168.1).
	const { mac, archonAt } = withArchon(1);

	const appc = mac.project("appc", { priority: 2, beads: [
		{ id: "appc-epic1", issue_type: "epic", priority: 1, parent: "appc-root" },
		{ id: "appc-epic1.1", issue_type: "task", priority: 2, parent: "appc-epic1" },
		{ id: "appc-epic2", issue_type: "epic", priority: 2, parent: "appc-root" },
		{ id: "appc-epic2.1", issue_type: "task", priority: 1, parent: "appc-epic2" },
	] });

	const resumedRun = "22222222-2222-2222-2222-222222222222";

	assert.match(startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic2"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic2.1");
	assert.match(startInWith(mac, archonAt, appc, { STUB_GET_MESSAGE: "pm-appc · appc-epic1.1" }, "workflow", "resume", resumedRun), /resume of Run 22222222/, "the resume waits for a place");
	startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic1");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await untilAnswered(mac);
	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "the review took the freed place");
	ends(mac, 1);
	await until(() => startedRuns(mac) === 3, "the resumed Run took the next place");
	mac.stand("ended-22222222", "");
	await until(() => startedRuns(mac) === 4, "the P2 Epic's piece took the last place");
	ends(mac, 3);
	await placesGivenBack(mac);

	assert.deepEqual(startedBeads(mac).slice(1), ["appc-epic1", "resume", "appc-epic2.1"], "the review first, the resume of the P1 Epic's P2 piece second, the P2 Epic's P1 piece last");
});

void test("a start bd cannot answer for counts as P2 at every level until bd answers, then takes its real place", async () => {
	// One place held and an earlier start waiting: a P1 piece of a P2 Epic in a P1 project. A later
	// start, a P3 piece of a P1 Epic in the same project, would stand ahead of it once its levels
	// are known. While bd cannot answer for it, every level counts as P2 and it waits behind; when
	// bd answers again its holder moves it ahead by itself, with nobody starting it again
	// (fac-as77.168.1).
	const { mac, archonAt } = withArchon(1);

	const appb = mac.project("appb", { priority: 1, beads: [
		{ id: "appb-epic1", issue_type: "epic", priority: 1, parent: "appb-root" },
		{ id: "appb-epic1.1", issue_type: "task", priority: 3, parent: "appb-epic1" },
		{ id: "appb-epic2", issue_type: "epic", priority: 2, parent: "appb-root" },
		{ id: "appb-epic2.1", issue_type: "task", priority: 1, parent: "appb-epic2" },
	] });

	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic2"), /started/, "the holding start took the one place");
	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic2.1"), /place 1 of 1 in the queue/, "the earlier start waits alone");

	writeFileSync(join(appb, ".beads", "broken"), "");
	const unanswered = startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1.1");
	assert.match(unanswered, /place 2 of 2 in the queue/, "unanswered, the later start counts as P2 and waits behind");
	assert.match(unanswered, /counts as P2 until it is answered for/, "the queued line says the unanswered levels count as P2");

	rmSync(join(appb, ".beads", "broken"));
	await untilAnswered(mac);
	await until(() => /appb-epic1\.1 is place 1 of 2/.test(queueLogsText(mac)), "the start took its real place ahead when bd answered");
	assert.equal(startedRuns(mac), 1, "nobody started the waiting start again");

	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "the answered start took the freed place");
	ends(mac, 1);
	await until(() => startedRuns(mac) === 3, "the earlier start took the next place");
	ends(mac, 2);
	await placesGivenBack(mac);

	assert.deepEqual(startedBeads(mac).slice(1), ["appb-epic1.1", "appb-epic2.1"], "the start bd answered for went first");
});

void test("the queued line, the waiting lines and the JSON why name the three levels, and say when a P0 Epic lifted the start", async () => {
	// One place held, two starts waiting: a P3 piece of a P0 Epic in a P4 project, lifted by its
	// Epic ahead of every project's ordinary work, and a P1 piece of a P1 Epic in a P1 project,
	// lifted by nothing. The line each start prints when queued, the waiting lines of
	// `factory runs` and the `why` field of `factory runs --json` all name the three levels in
	// plain words, and say so only for the lifted one (fac-as77.168.1).
	const { mac, archonAt } = withArchon(1);

	const appb = mac.project("appb", { priority: 1, beads: [
		{ id: "appb-epic1", issue_type: "epic", priority: 1, parent: "appb-root" },
		{ id: "appb-epic1.1", issue_type: "task", priority: 1, parent: "appb-epic1" },
	] });

	const appd = mac.project("appd", { priority: 4, beads: [
		{ id: "appd-epic0", issue_type: "epic", priority: 0, parent: "appd-root" },
		{ id: "appd-epic0.1", issue_type: "task", priority: 3, parent: "appd-epic0" },
	] });

	const liftedWhy = "Its project is P4, its Epic is P0 and the piece is P3. Its Epic is P0, an emergency, so it goes ahead of every project's ordinary work.";
	const ordinaryWhy = "Its project is P1, its Epic is P1 and the piece is P1.";

	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1.1");
	startIn(mac, archonAt, appd, "workflow", "run", "factory-build", "pm-appd · appd-epic0.1");

	await untilAnswered(mac);
	// Each holder prints its line again as its levels land, so wait for the line that carries every level answered for, not a snapshot that can catch the earlier partial one.
	await until(() => queueLogsText(mac).split("\n").some((line) => line.includes("appd-epic0.1 is place 1 of 2") && line.includes(liftedWhy)), "the lifted start's queued line names its levels and its lift");
	await until(() => queueLogsText(mac).split("\n").some((line) => line.includes("appb-epic1.1 is place 2 of 2") && line.includes(ordinaryWhy)), "the ordinary start's queued line names its three levels");
	const queuedLines = queueLogsText(mac).split("\n");
	// A holder prints its line again as each answer lands, so each start's last line is the one with every level answered for.
	const liftedLine = queuedLines.filter((line) => line.includes("appd-epic0.1 is place 1 of 2")).at(-1) ?? "";
	const ordinaryLine = queuedLines.filter((line) => line.includes("appb-epic1.1 is place 2 of 2")).at(-1) ?? "";
	assert.match(liftedLine, /queued for a free Run slot/, "the lifted start prints its queued line");
	assert.ok(liftedLine.includes(liftedWhy), "the lifted queued line says why it stands first");
	assert.ok(ordinaryLine.includes(ordinaryWhy), "the ordinary queued line names its three levels");
	assert.doesNotMatch(ordinaryLine, /emergency/, "nothing lifted the ordinary start, so its line says no emergency");

	const listed = waitingListed(mac);
	assert.deepEqual(listed.map((entry) => entry.bead), ["appd-epic0.1", "appb-epic1.1"], "factory runs lists the lifted start first");
	assert.deepEqual(listed[0], { project: "appd", asked: "appd-epic0.1", bead: "appd-epic0.1", pane: "pm-appd", workflow: "factory-build", what: "factory-build Run for Bead appd-epic0.1", why: liftedWhy }, "the lifted entry keeps its fields and gains why");
	assert.deepEqual(listed[1], { project: "appb", asked: "appb-epic1.1", bead: "appb-epic1.1", pane: "pm-appb", workflow: "factory-build", what: "factory-build Run for Bead appb-epic1.1", why: ordinaryWhy }, "the ordinary entry keeps its fields and gains why");

	const text = mac.run("factory", ["runs"]).stdout;
	assert.ok(text.includes(`waiting 1  factory-build Run for Bead appd-epic0.1: ${liftedWhy}\n`), "the first waiting line names the lifted levels");
	assert.ok(text.includes(`waiting 2  factory-build Run for Bead appb-epic1.1: ${ordinaryWhy}\n`), "the second waiting line names the ordinary levels");

	await freeRunsInTurn(mac, 3);
});

void test("a waiting entry written by the old program stands before every new start, and new entries sort behind it by the old key", async () => {
	// A live entry in the form the old program writes — a sorted place, a bead and an Epic
	// priority, no project level — stands in the queue while this program queues its own start
	// behind a held place. The old entry goes first even when the place frees, and the new start
	// goes once it is gone. Sorted by the old program's key (a sorted place, bead priority, Epic
	// priority, asking order), the new entry stands behind the old one, so the old program, still
	// holding its starts, sorts them behind its own and neither waits for the other (fac-as77.168.1).
	const { mac, archonAt } = withArchon(1);

	const appb = mac.project("appb", { priority: 1, beads: [
		{ id: "appb-epic1", issue_type: "epic", priority: 1, parent: "appb-root" },
		{ id: "appb-epic1.1", issue_type: "task", priority: 1, parent: "appb-epic1" },
		{ id: "appb-epic2", issue_type: "epic", priority: 2, parent: "appb-root" },
	] });

	const queue = join(mac.factory, "run-queue");

	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic2"), /started/, "the holding start took the one place");
	mkdirSync(queue, { recursive: true });
	const legacyName = "00000001-42424242";
	writeFileSync(join(queue, legacyName), JSON.stringify({ pid: process.pid, state: "waiting", bead: "legacy-1", bead_priority: 4, epic_priority: 4, order: 0, sorted_place: true, pane: "pm-appb", workflow: "factory-build", description: "factory-build Run for Bead legacy-1" }));

	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1.1"), /place 2 of 2 in the queue/, "the new start queues behind the old entry");

	const byOldKey = queueEntries(mac).filter((entry) => entry.state === "waiting")
		.map((entry): ByOldKey => ({ bead: entry.bead ?? "", key: [entry.sorted_place ? 0 : 1, entry.bead_priority ?? 2, entry.epic_priority ?? 2, entry.order ?? 0] }))
		.sort((one, other) => one.key[0] - other.key[0] || one.key[1] - other.key[1] || one.key[2] - other.key[2] || one.key[3] - other.key[3]);

	assert.deepEqual(byOldKey.map((entry) => entry.bead), ["legacy-1", "appb-epic1.1"], "by the old key the old entry stands before the new one, even at bead and Epic P4");

	const listedWaiting = waitingListed(mac);
	assert.deepEqual(listedWaiting.map((entry) => entry.bead), ["legacy-1", "appb-epic1.1"], "factory runs also lists the old entry before the new start");

	ends(mac, 0);
	await aWhile();
	assert.equal(startedRuns(mac), 1, "the new start does not go while the old entry stands, though the place is free");

	rmSync(join(queue, legacyName));
	await until(() => startedRuns(mac) === 2, "the new start went once the old entry was gone");
	ends(mac, 1);
	await placesGivenBack(mac);
});

void test("a piece directly under the root Bead counts as its own Epic and at P0 does not raise its project", async () => {
	// A P0 piece with no Epic of its own, directly under a P1 project's root, counts as its own
	// Epic at P0 ahead of that project's P2 Epic, but its project stays P1: a P3 piece of a P0 Epic
	// in a P4 project, lifted to project P0, still goes ahead of it (fac-as77.168.1).
	const { mac, archonAt } = withArchon(1);

	const appd = mac.project("appd", { priority: 4, beads: [
		{ id: "appd-epic0", issue_type: "epic", priority: 0, parent: "appd-root" },
		{ id: "appd-epic0.1", issue_type: "task", priority: 3, parent: "appd-epic0" },
	] });

	const appf = mac.project("appf", { priority: 1, beads: [
		{ id: "appf-1", issue_type: "task", priority: 0, parent: "appf-root" },
		{ id: "appf-epic2", issue_type: "epic", priority: 2, parent: "appf-root" },
		{ id: "appf-epic2.1", issue_type: "task", priority: 1, parent: "appf-epic2" },
	] });

	const appg = mac.project("appg", { priority: 2, beads: [
		{ id: "appg-epic1", issue_type: "epic", priority: 1, parent: "appg-root" },
		{ id: "appg-epic1.1", issue_type: "task", priority: 1, parent: "appg-epic1" },
	] });

	assert.match(startIn(mac, archonAt, appg, "workflow", "run", "factory-build", "pm-appg · appg-epic1"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appg, "workflow", "run", "factory-build", "pm-appg · appg-epic1.1");
	startIn(mac, archonAt, appf, "workflow", "run", "factory-build", "pm-appf · appf-epic2.1");
	startIn(mac, archonAt, appf, "workflow", "run", "factory-build", "pm-appf · appf-1");
	startIn(mac, archonAt, appd, "workflow", "run", "factory-build", "pm-appd · appd-epic0.1");

	await untilAnswered(mac);
	const listed = waitingListed(mac);
	assert.equal(listed.find((entry) => entry.bead === "appf-1")?.why, "Its project is P1 and the piece is its own Epic at P0. The piece is P0, an emergency, and as its own Epic that does not raise its project.", "the direct piece's why says it is its own Epic and does not raise its project");

	await freeRunsInTurn(mac, 5);

	assert.deepEqual(startedBeads(mac).slice(1), ["appd-epic0.1", "appf-1", "appf-epic2.1", "appg-epic1.1"], "the lifted P0 Epic first, the direct P0 piece second within its P1 project, then its project's P2 Epic, then the P2 project");
});

/** What names the Epic a start was asked for from: an Epic Manager's session, and an Epic Owner's. */
for (const sessionEpic of ["FACTORY_EM_EPIC", "FACTORY_EO_EPIC"]) {
	void test(`a start with no piece takes the level of the Epic ${sessionEpic} names`, async () => {
		// A research start names no Bead. Asked for from a P0 Epic in a P4 project, it takes that
		// Epic's level as its piece level and its project's level read like any other's, lifted to
		// P0 by the Epic, so it goes ahead of an ordinary P1 project's piece (fac-as77.168.1).
		const { mac, archonAt } = withArchon(1);

		const appb = mac.project("appb", { priority: 1, beads: [
			{ id: "appb-epic1", issue_type: "epic", priority: 1, parent: "appb-root" },
			{ id: "appb-epic1.1", issue_type: "task", priority: 1, parent: "appb-epic1" },
		] });

		const appd = mac.project("appd", { priority: 4, beads: [
			{ id: "appd-epic0", issue_type: "epic", priority: 0, parent: "appd-root" },
		] });

		assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1"), /started/, "the holding start took the one place");
		startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1.1");
		assert.match(startInWith(mac, archonAt, appd, { [sessionEpic]: "appd-epic0" }, "workflow", "run", "factory-research", "pm-appd · which of the two is faster?"), /queued/, "the research start waits");

		await untilAnswered(mac);
		const listed = waitingListed(mac);
		assert.deepEqual(listed.map((entry) => entry.bead), ["", "appb-epic1.1"], "the research start stands first");
		assert.equal(listed[0]?.why, "Its project is P4, its Epic is P0 and the piece is P0. Its Epic is P0, an emergency, so it goes ahead of every project's ordinary work.", "the research start's why names its asked-from Epic's levels");

		await freeRunsInTurn(mac, 3);

		assert.deepEqual(startedBeads(mac).slice(1), ["which of the two is faster?", "appb-epic1.1"], "the research start went before the ordinary piece");
	});
}

void test("a start with no piece and no Epic named stands by its project's level, its Epic and piece settled at P2", async () => {
	// One place held. A research start from a P1 project names no Bead and no Epic in either
	// environment variable, so its project level is read from that project's root Bead (P1)
	// like any other's, while its Epic and piece are a settled P2 nobody will answer for.
	// It stands behind that project's P3 piece of its P1 Epic and ahead of a P1 piece of a
	// P1 Epic in a P2 project, and its words name P1 for the project without promising that
	// Beads will answer for anything (fac-as77.168.1).
	const { mac, archonAt } = withArchon(1);

	const approot = mac.project("approot", { priority: 1, beads: [
		{ id: "approot-epic1", issue_type: "epic", priority: 1, parent: "approot-root" },
		{ id: "approot-epic1.1", issue_type: "task", priority: 3, parent: "approot-epic1" },
	] });

	const appother = mac.project("appother", { priority: 2, beads: [
		{ id: "appother-epic1", issue_type: "epic", priority: 1, parent: "appother-root" },
		{ id: "appother-epic1.1", issue_type: "task", priority: 1, parent: "appother-epic1" },
	] });

	assert.match(startIn(mac, archonAt, approot, "workflow", "run", "factory-build", "pm-approot · approot-epic1"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, approot, "workflow", "run", "factory-build", "pm-approot · approot-epic1.1");
	assert.match(startInWith(mac, archonAt, approot, {}, "workflow", "run", "factory-research", "pm-approot · which cache lasts longer?"), /queued/, "the research start waits");
	startIn(mac, archonAt, appother, "workflow", "run", "factory-build", "pm-appother · appother-epic1.1");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await untilAnswered(mac);
	const listed = waitingListed(mac);
	assert.deepEqual(listed.map((entry) => entry.bead), ["approot-epic1.1", "", "appother-epic1.1"], "the research start stands behind its own project's P1 Epic piece and ahead of the P2 project's piece");
	assert.equal(listed[1]?.why, "Its project is P1, its Epic is P2 and the piece is P2.", "the research start's why names P1 for its project and a settled P2 for Epic and piece");
	assert.doesNotMatch(listed[1]?.why ?? "", /until it is answered for/, "nobody is waiting for an answer that will never be asked for");

	await freeRunsInTurn(mac, 4);
	assert.deepEqual(startedBeads(mac).slice(1), ["approot-epic1.1", "which cache lasts longer?", "appother-epic1.1"], "the starts went in the order their projects, then Epics, then pieces rank them");
});

void test("a parentless P0 piece does not raise its project, and a parentless Epic that is not the root is its pieces' Epic", async () => {
	// A P0 task with no parent in a P4 project counts as its own Epic but takes its project's
	// level from the P4 root Bead, so it starts behind a P3 piece of a P3 Epic in a P1 project.
	// A piece of a parentless P1 Epic that carries no project-root label has that Epic's level,
	// and its project's level from the root Bead, not from the topmost Bead the walk ends at
	// (fac-as77.168.1).
	const { mac, archonAt } = withArchon(1);

	const appn = mac.project("appn", { priority: 1, beads: [
		{ id: "appn-epic3", issue_type: "epic", priority: 3, parent: "appn-root" },
		{ id: "appn-epic3.1", issue_type: "task", priority: 3, parent: "appn-epic3" },
	] });

	const appq = mac.project("appq", { priority: 4, beads: [
		{ id: "appq-orphan0", issue_type: "task", priority: 0 },
		{ id: "appq-plain1", issue_type: "epic", priority: 1 },
		{ id: "appq-plain1.1", issue_type: "task", priority: 2, parent: "appq-plain1" },
	] });

	assert.match(startIn(mac, archonAt, appn, "workflow", "run", "factory-build", "pm-appn · appn-epic3"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appq, "workflow", "run", "factory-build", "pm-appq · appq-orphan0");
	startIn(mac, archonAt, appq, "workflow", "run", "factory-build", "pm-appq · appq-plain1.1");
	startIn(mac, archonAt, appn, "workflow", "run", "factory-build", "pm-appn · appn-epic3.1");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await untilAnswered(mac);
	const listed = waitingListed(mac);
	assert.deepEqual(listed.map((entry) => entry.bead), ["appn-epic3.1", "appq-orphan0", "appq-plain1.1"], "the P1 project's piece first, then the parentless P0 piece standing as its own Epic within its P4 project, then the parentless Epic's piece");
	assert.equal(listed[1]?.why, "Its project is P4 and the piece is its own Epic at P0. The piece is P0, an emergency, and as its own Epic that does not raise its project.", "the parentless P0 piece's why names P4 for its project");
	assert.equal(listed[2]?.why, "Its project is P4, its Epic is P1 and the piece is P2.", "the parentless Epic's piece takes its Epic's level and its project's level from the root Bead");

	await freeRunsInTurn(mac, 4);
	assert.deepEqual(startedBeads(mac).slice(1), ["appn-epic3.1", "appq-orphan0", "appq-plain1.1"], "the starts went in that order once the place freed");
});

void test("a resume Archon cannot name yet keeps an unanswered Epic and piece at P2 until Archon names its P3 piece", async () => {
	// One place held in a P2 project. A known P2 piece of the P1 Epic waits first, then a resume
	// whose Run Archon cannot name yet, asked for from a session naming a P0 Epic, then another
	// known P2 piece of the same Epic and a P1 piece of the P2 Epic. While Archon has not answered,
	// the resume's Epic and piece levels are unanswered and count as P2 — the Epic the session
	// names never stands in for a resume's own, though its project's level is read from the root
	// Bead — so it waits behind both P2 pieces of the P1 Epic and behind the P1 piece of the P2
	// Epic. Once Archon answers that the resume builds a P3 piece of the P1 Epic, the resume falls
	// behind both P2 pieces and ahead of the P2 Epic's piece, by its own level (fac-as77.168.1,
	// fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appc = mac.project("appc", { priority: 2, beads: [
		{ id: "appc-epic0", issue_type: "epic", priority: 0, parent: "appc-root" },
		{ id: "appc-epic1", issue_type: "epic", priority: 1, parent: "appc-root" },
		{ id: "appc-epic1.1", issue_type: "task", priority: 2, parent: "appc-epic1" },
		{ id: "appc-epic1.2", issue_type: "task", priority: 3, parent: "appc-epic1" },
		{ id: "appc-epic1.3", issue_type: "task", priority: 2, parent: "appc-epic1" },
		{ id: "appc-epic2", issue_type: "epic", priority: 2, parent: "appc-root" },
		{ id: "appc-epic2.1", issue_type: "task", priority: 1, parent: "appc-epic2" },
	] });

	const resumedRun = "22222222-2222-2222-2222-222222222222";
	const resumeEntry = (): QueueEntry | undefined => queueEntries(mac).find((entry) => (entry.description ?? "").includes("resume of Run"));

	assert.match(startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic2"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic1.1");
	mac.stand("get-broken", "");
	assert.match(startInWith(mac, archonAt, appc, { FACTORY_EM_EPIC: "appc-epic0", STUB_GET_MESSAGE: "pm-appc · appc-epic1.2" }, "workflow", "resume", resumedRun), /resume of Run 22222222/, "the resume waits for a place");
	startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic1.3");
	startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic2.1");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await until(() => {
		const resume = resumeEntry();
		const others = queueEntries(mac).filter((entry) => entry.state === "waiting" && !(entry.description ?? "").includes("resume of Run"));

		return resume?.project_known === true && resume?.epic_known !== true && resume?.piece_known !== true && others.length === 3 && others.every((entry) => entry.project_known && entry.epic_known && entry.piece_known);
	}, "the resume's project answered from the root Bead while its Epic and piece stayed unanswered");
	const whileUnanswered = waitingListed(mac);
	assert.deepEqual(whileUnanswered.map((entry) => entry.bead), ["appc-epic1.1", "appc-epic1.3", "appc-epic2.1", ""], "counting its Epic and piece as P2, the resume waits behind the P1 Epic's P2 pieces and the P2 Epic's P1 piece");
	assert.equal(whileUnanswered[3]?.why, "Its project is P2, its Epic counts as P2 until it is answered for and the piece counts as P2 until it is answered for.", "the resume's why gives its Epic and piece no level nobody answered for, though the session names a P0 Epic");
	const resumeLines = queueLogsText(mac).split("\n").filter((line) => line.includes("resume of Run 22222222"));
	assert.ok(resumeLines.some((line) => line.includes("the piece counts as P2 until it is answered for")), "the resume's queued line says its piece counts as P2 until it is answered for");
	assert.ok(!resumeLines.some((line) => line.includes("Beads answers")), "the resume's queued line does not say Beads will answer for its piece, when the answer awaited is Archon's");

	rmSync(join(mac.env.STAND_INS ?? "", "get-broken"));
	await until(() => resumeEntry()?.piece_known === true && resumeEntry()?.piece_priority === 3, "Archon named the resume's P3 piece");
	const onceAnswered = waitingListed(mac);
	assert.deepEqual(onceAnswered.map((entry) => entry.bead), ["appc-epic1.1", "appc-epic1.3", "appc-epic1.2", "appc-epic2.1"], "at its own P3, the resume falls behind both P2 pieces of its Epic");
	assert.equal(onceAnswered[2]?.why, "Its project is P2, its Epic is P1 and the piece is P3.", "the resume's why now names its piece's own level");

	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "the earlier P2 piece took the freed place");
	ends(mac, 1);
	await until(() => startedRuns(mac) === 3, "the later P2 piece took the next place");
	ends(mac, 2);
	await until(() => startedRuns(mac) === 4, "the resume took the next place");
	mac.stand("ended-22222222", "");
	await until(() => startedRuns(mac) === 5, "the P2 Epic's piece took the last place");
	ends(mac, 4);
	await placesGivenBack(mac);

	assert.deepEqual(startedBeads(mac).slice(1), ["appc-epic1.1", "appc-epic1.3", "resume", "appc-epic2.1"], "the starts went in the order their levels rank them once Archon answered");
});

void test("a piece raised to P0 while its start waits moves it ahead in the line, and it starts first", async () => {
	// One place held in a P2 project. Two starts wait there, both answered for: a P2 piece asked
	// for first, then a P3 piece of the same P1 Epic behind it. Raising the later piece to P0 in
	// Beads moves its start ahead at once, and it is the one that starts when the place is given
	// back (fac-as77.168.2). The time between readings is shortened through the environment.
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.1", issue_type: "task", priority: 2, parent: "appa-epic1" },
		{ id: "appa-epic1.2", issue_type: "task", priority: 3, parent: "appa-epic1" },
	] });

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1.1");
	assert.match(startInWith(mac, archonAt, appa, { FACTORY_RUN_PRIORITY_REREAD_SECONDS: "0.2" }, "workflow", "run", "factory-build", "pm-appa · appa-epic1.2"), /queued/, "the later start waits");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await untilAnswered(mac);
	const before = waitingListed(mac);
	assert.deepEqual(before.map((entry) => entry.bead), ["appa-epic1.1", "appa-epic1.2"], "answered for, the P3 piece waits behind the P2 piece of its Epic");

	setPriority(appa, "appa-epic1.2", 0);
	await until(() => waitingListed(mac)[0]?.bead === "appa-epic1.2", "raising the piece to P0 moved its start ahead in the line");

	await freeRunsInTurn(mac, 3);
	assert.deepEqual(startedBeads(mac).slice(1), ["appa-epic1.2", "appa-epic1.1"], "the raised piece started first when the place was given back");
});

void test("a root Bead raised while starts of two projects wait moves its project's start ahead, and it starts first", async () => {
	// One place held. A P1 piece of a P1 Epic in a P2 project waits first, then a parentless P1
	// piece in a P3 project, whose project level is read from its root Bead because its walk
	// does not end there. Raising that root Bead to P0 moves the later start ahead of the
	// earlier one, and it starts first when the place is given back (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.1", issue_type: "task", priority: 1, parent: "appa-epic1" },
	] });

	const appb = mac.project("appb", { priority: 3, beads: [
		{ id: "appb-1", issue_type: "task", priority: 1 },
	] });

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1.1");
	assert.match(startInWith(mac, archonAt, appb, { FACTORY_RUN_PRIORITY_REREAD_SECONDS: "0.2" }, "workflow", "run", "factory-build", "pm-appb · appb-1"), /queued/, "the later project's start waits");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await untilAnswered(mac);
	const before = waitingListed(mac);
	assert.deepEqual(before.map((entry) => entry.bead), ["appa-epic1.1", "appb-1"], "the P3 project's start waits behind the P2 project's");

	setPriority(appb, "appb-root", 0);
	await until(() => waitingListed(mac)[0]?.bead === "appb-1", "raising the root Bead to P0 moved its project's start ahead in the line");

	await freeRunsInTurn(mac, 3);
	assert.deepEqual(startedBeads(mac).slice(1), ["appb-1", "appa-epic1.1"], "the P0 project's start went first when the place was given back");
});

void test("an Epic named by the session and raised while a start with no piece waits moves that start ahead", async () => {
	// One place held in a P2 project. A P2 piece of a P1 Epic waits first, then a research start
	// with no piece of its own, asked for from a P2 Epic, so its Epic and piece levels are that
	// Epic's. Raising that Epic to P0 in Beads moves the research start ahead, and it starts
	// first when the place is given back (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.1", issue_type: "task", priority: 2, parent: "appa-epic1" },
		{ id: "appa-epic2", issue_type: "epic", priority: 2, parent: "appa-root" },
	] });

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1.1");
	assert.match(startInWith(mac, archonAt, appa, { FACTORY_RUN_PRIORITY_REREAD_SECONDS: "0.2", FACTORY_EM_EPIC: "appa-epic2" }, "workflow", "run", "factory-research", "pm-appa · which cache lasts longer?"), /queued/, "the research start waits");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await untilAnswered(mac);
	const before = waitingListed(mac);
	assert.deepEqual(before.map((entry) => entry.bead), ["appa-epic1.1", ""], "at its Epic's P2 the research start ties the P2 piece and waits behind it");

	setPriority(appa, "appa-epic2", 0);
	await until(() => waitingListed(mac)[0]?.bead === "", "raising the session Epic to P0 moved the research start ahead in the line");

	await freeRunsInTurn(mac, 3);
	assert.deepEqual(startedBeads(mac).slice(1), ["which cache lasts longer?", "appa-epic1.1"], "the research start went first when the place was given back");
});

void test("a start whose later reading bd cannot answer keeps the levels it had", async () => {
	// One place held. A P2 piece waits first, then a P3 piece of the same P1 Epic in the same P2
	// project, both answered for. Beads then cannot answer at all, and the piece's stored level
	// is changed underneath it: past several later readings — counted in bd's call log after the
	// break, so the readings are known to have been made — the start still stands at the levels
	// it had, behind the earlier piece (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.1", issue_type: "task", priority: 2, parent: "appa-epic1" },
		{ id: "appa-epic1.2", issue_type: "task", priority: 3, parent: "appa-epic1" },
	] });

	const bdCalls = join(mac.env.STAND_INS ?? "", "bd-calls.log");
	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1.1");
	startInWith(mac, archonAt, appa, { FACTORY_RUN_PRIORITY_REREAD_SECONDS: "0.2", BD_CALLS_LOG: bdCalls }, "workflow", "run", "factory-build", "pm-appa · appa-epic1.2");

	await untilAnswered(mac);
	const answered = queueEntries(mac).find((entry) => entry.bead === "appa-epic1.2");
	assert.equal(answered?.piece_priority, 3, "the later start was answered for at P3");

	const callsBeforeBreak = bdCallsIn(bdCalls).length;
	writeFileSync(join(appa, ".beads", "broken"), "");
	setPriority(appa, "appa-epic1.2", 0);
	await until(() => bdCallsIn(bdCalls).length > callsBeforeBreak, "bd was asked again after it broke, so a later reading bd cannot answer was made");
	await aWhile(1000);

	const kept = queueEntries(mac).find((entry) => entry.bead === "appa-epic1.2");
	assert.deepEqual(
		levelsOf(kept),
		{ project: 2, epic: 1, piece: 3, known: [true, true, true] },
		"a reading bd cannot answer changes none of the levels the start had",
	);
	const listed = waitingListed(mac);
	assert.deepEqual(listed.map((entry) => entry.bead), ["appa-epic1.1", "appa-epic1.2"], "the start kept its place behind the earlier piece");

	await freeRunsInTurn(mac, 3);
	assert.deepEqual(startedBeads(mac).slice(1), ["appa-epic1.1", "appa-epic1.2"], "the starts went in the order their kept levels rank them");
});

void test("a start whose project is not yet answered has no sorted place, so a P4 project's piece does not pass an earlier P3 project's", async () => {
	// One place held. A piece of a P3 project waits, answered for. A piece of a P4 project is asked
	// for next, and its root Bead's record takes eight seconds, well inside the fifteen seconds a
	// start waits for its sorted place. Its piece and Epic are answered at once, and until its project
	// is too it stands behind the earlier start, though a project counted as P2 would rank it first.
	// The place is given back in that time, and the earlier start takes it (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appc = mac.project("appc", { priority: 3, beads: [
		{ id: "appc-epic1", issue_type: "epic", priority: 1, parent: "appc-root" },
		{ id: "appc-epic1.1", issue_type: "task", priority: 1, parent: "appc-epic1" },
	] });

	const appd = mac.project("appd", { priority: 4, beads: [
		{ id: "appd-epic1", issue_type: "epic", priority: 1, parent: "appd-root" },
		{ id: "appd-epic1.1", issue_type: "task", priority: 1, parent: "appd-epic1" },
	] });

	assert.match(startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic1"), /started/, "the holding start took the one place");
	assert.match(startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic1.1"), /place 1 of 1/, "the P3 project's piece waits");
	await untilAnswered(mac);

	writeFileSync(join(appd, ".beads", "slow.json"), JSON.stringify({ "show appd-root": 8 }));
	// Left to run beside the test, because the call returns only once its start has a sorted place.
	spawn(join(root, "bin", "run-slots"), ["--", archonAt, "workflow", "run", "factory-build", "pm-appd · appd-epic1.1"], {
		cwd: appd,
		env: { ...mac.env, FACTORY_RUN_POLL_SECONDS: "0.05", FACTORY_RUN_SPACING_SECONDS: "0" },
		stdio: "ignore",
	});

	const later = (): QueueEntry | undefined => queueEntries(mac).find((entry) => entry.bead === "appd-epic1.1");
	await until(() => later()?.piece_known === true && later()?.epic_known === true, "the later start's piece and Epic were answered");

	const listed = waitingListed(mac);
	assert.deepEqual(listed.map((entry) => entry.bead), ["appc-epic1.1", "appd-epic1.1"], "the P4 project's piece stands behind the earlier one");

	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "a start took the freed place");
	assert.equal(later()?.project_known, false, "the place was given back while the root Bead's record was still slow");
	ends(mac, 1);
	await until(() => startedRuns(mac) === 3, "the other start took the next place");
	assert.deepEqual(startedBeads(mac).slice(1), ["appc-epic1.1", "appd-epic1.1"], "the earlier start went first");
	ends(mac, 2);
	await placesGivenBack(mac);
});

void test("a start in a folder with no Beads returns its queued line without waiting for the priority wait to pass", async () => {
	// One place held, and the priority wait left at its fifteen seconds. Nothing is asked for a start
	// in a folder with no Beads, so it has its sorted place at once (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);
	const nowhere = join(mac.home, "nowhere");
	mkdirSync(nowhere);
	assert.match(startIn(mac, archonAt, nowhere, "workflow", "run", "factory-research", "pm-nowhere · which cache?"), /started/, "the holding start took the one place");

	const askedAt = Date.now();
	assert.match(startIn(mac, archonAt, nowhere, "workflow", "run", "factory-research", "pm-nowhere · which cache lasts longer?"), /place 1 of 1/, "the second start waits");
	assert.ok(Date.now() - askedAt < 7500, "the call returned well before the fifteen seconds had passed");

	await freeRunsInTurn(mac, 2);
});

void test("a start with no piece in a project bd cannot read keeps asking bd for the root Bead", async () => {
	// One place held. A research start with no piece and no Epic named, made in a real project
	// whose Beads cannot be read, is not settled: its holder keeps asking bd for the root Bead,
	// and its words still promise an answer for its project (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appb = mac.project("appb", { priority: 1, beads: [
		{ id: "appb-epic1", issue_type: "epic", priority: 1, parent: "appb-root" },
	] });

	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1"), /started/, "the holding start took the one place");
	writeFileSync(join(appb, ".beads", "broken"), "");
	const bdCalls = join(mac.env.STAND_INS ?? "", "bd-calls.log");
	assert.match(startInWith(mac, archonAt, appb, { FACTORY_RUN_PRIORITY_REREAD_SECONDS: "0.2", BD_CALLS_LOG: bdCalls }, "workflow", "run", "factory-research", "pm-appb · which cache lasts longer?"), /queued/, "the research start waits");

	await until(() => rootAsksIn(bdCalls) >= 3, "bd was asked for the root Bead again and again while it could not answer");

	const listed = waitingListed(mac);
	const unanswered = listed.find((entry) => entry.bead === "");
	assert.equal(unanswered?.why, "Its project counts as P2 until it is answered for, its Epic is P2 and the piece is P2.", "its words still promise an answer for its project while bd is down in a real project");

	rmSync(join(appb, ".beads", "broken"));
	await freeRunsInTurn(mac, 2);
});

void test("a piece of a P1 Epic keeps its own Epic when only its record cannot be read on a later reading, though the session names a P0 Epic", async () => {
	// One place held. A P3 piece of a P1 Epic waits, asked for from a session whose
	// FACTORY_EO_EPIC names a P0 Epic of the same project. All three levels answer, with its
	// own Epic at P1. Then only bd's answer for the piece itself runs past the ask's time
	// limit on later readings — counted in bd's call log, past that limit, so a failed later
	// reading is known to have completed — and the start keeps its own Epic's P1: the Epic the
	// session names counts only for a start with no piece, never for this one (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic0", issue_type: "epic", priority: 0, parent: "appa-root" },
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.2", issue_type: "task", priority: 3, parent: "appa-epic1" },
	] });

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	const bdCalls = join(mac.env.STAND_INS ?? "", "bd-calls.log");
	startInWith(
		mac,
		archonAt,
		appa,
		{
			FACTORY_EO_EPIC: "appa-epic0",
			FACTORY_RUN_PRIORITY_REREAD_SECONDS: "0.2",
			FACTORY_RUN_PRIORITY_RETRY_SECONDS: "0.2",
			FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "0.5",
			BD_CALLS_LOG: bdCalls,
		},
		"workflow", "run", "factory-build", "pm-appa · appa-epic1.2",
	);

	await untilAnswered(mac);
	const answered = queueEntries(mac).find((entry) => entry.bead === "appa-epic1.2");
	assert.deepEqual(
		levelsOf(answered),
		{ project: 2, epic: 1, piece: 3, known: [true, true, true] },
		"answered for, the piece stands by its own P1 Epic, not the session's P0 Epic",
	);

	const showsBefore = bdShowsIn(bdCalls, "appa-epic1.2");
	writeFileSync(join(appa, ".beads", "slow.json"), JSON.stringify({ "show appa-epic1.2": 2 }));
	await until(() => bdShowsIn(bdCalls, "appa-epic1.2") > showsBefore, "bd was asked for the piece again on a later reading");
	// Past the half-second limit one ask is given, so that failed reading has completed.
	await aWhile(900);

	const kept = queueEntries(mac).find((entry) => entry.bead === "appa-epic1.2");
	assert.deepEqual(
		levelsOf(kept),
		{ project: 2, epic: 1, piece: 3, known: [true, true, true] },
		"when only the piece's record cannot be read, the start keeps its own Epic's P1",
	);
	const listed = waitingListed(mac);
	assert.equal(listed[0]?.why, "Its project is P2, its Epic is P1 and the piece is P3.", "its words keep its own Epic's P1 and name no P0 lift");

	rmSync(join(appa, ".beads", "slow.json"));
	await freeRunsInTurn(mac, 2);
});

void test("in a folder with no Beads, a no-piece start with or without a session Epic, a piece start and a resume ask bd nothing and promise no answer", async () => {
	// One place held in a real project. Four starts wait from a folder holding no Beads at
	// all: a research start with no piece whose session names no Epic, one whose session names
	// an Epic, a start naming a piece, and a resume whose piece Archon names. The folder is looked at at the start of every round,
	// before any question to bd, so past several retry spacings bd was asked nothing for any of
	// them, and every start's words settle its three levels at P2 without promising an answer
	// (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appb = mac.project("appb", { priority: 1, beads: [
		{ id: "appb-epic1", issue_type: "epic", priority: 1, parent: "appb-root" },
	] });

	assert.match(startIn(mac, archonAt, appb, "workflow", "run", "factory-build", "pm-appb · appb-epic1"), /started/, "the holding start took the one place");

	const nowhere = join(mac.home, "nowhere");
	mkdirSync(nowhere, { recursive: true });
	const bdCalls = join(mac.env.STAND_INS ?? "", "bd-calls.log");
	const spacings = { FACTORY_RUN_PRIORITY_RETRY_SECONDS: "0.2", FACTORY_RUN_PRIORITY_REREAD_SECONDS: "0.2", BD_CALLS_LOG: bdCalls };
	startInWith(mac, archonAt, nowhere, spacings, "workflow", "run", "factory-research", "pm-nowhere · which cache is smaller?");
	startInWith(mac, archonAt, nowhere, { ...spacings, FACTORY_EO_EPIC: "appb-epic1" }, "workflow", "run", "factory-research", "pm-nowhere · which cache lasts longer?");
	startInWith(mac, archonAt, nowhere, spacings, "workflow", "run", "factory-build", "pm-nowhere · nowhere-1");
	startInWith(mac, archonAt, nowhere, { ...spacings, STUB_GET_MESSAGE: "pm-nowhere · nowhere-1" }, "workflow", "resume", "22222222-2222-2222-2222-222222222222");

	await untilAnswered(mac);
	await aWhile(800);
	assert.equal(bdCallsIn(bdCalls).length, 0, "bd was asked nothing for the no-piece starts, the piece start or the resume");

	const listed = waitingListed(mac);
	assert.equal(listed.length, 4, "all four starts wait");
	assert.deepEqual(
		listed.map((entry) => entry.why),
		[
			"Its project is P2, its Epic is P2 and the piece is P2.",
			"Its project is P2, its Epic is P2 and the piece is P2.",
			"Its project is P2, its Epic is P2 and the piece is P2.",
			"Its project is P2, its Epic is P2 and the piece is P2.",
		],
		"every start's words settle its levels at P2 and promise no answer",
	);

	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "the first settled start took the freed place");
	ends(mac, 1);
	await until(() => startedRuns(mac) === 3, "the second settled start took the next place");
	ends(mac, 2);
	await until(() => startedRuns(mac) === 4, "the third settled start took the next place");
	ends(mac, 3);
	await until(() => startedRuns(mac) === 5, "the resumed Run took the last place");
	mac.stand("ended-22222222", "");
	await placesGivenBack(mac);
});

void test("after every level was answered, a bd that stops answering is asked at the reread spacing, not the retry spacing", async () => {
	// One place held. A P3 piece of a P1 Epic in a P2 project waits, answered for at every
	// level, with the time between readings shortened to three seconds and the time between
	// retries for an unanswered level to a fifth of a second. Beads then stops answering:
	// the first failed later reading is counted in bd's call log, and in the second that
	// follows it bd is not asked again — the reread spacing, remembered from when every
	// level had been answered, still governs, not the retry spacing (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.2", issue_type: "task", priority: 3, parent: "appa-epic1" },
	] });

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	const bdCalls = join(mac.env.STAND_INS ?? "", "bd-calls.log");
	startInWith(mac, archonAt, appa, { FACTORY_RUN_PRIORITY_REREAD_SECONDS: "3", FACTORY_RUN_PRIORITY_RETRY_SECONDS: "0.2", BD_CALLS_LOG: bdCalls }, "workflow", "run", "factory-build", "pm-appa · appa-epic1.2");

	await untilAnswered(mac);
	const answered = queueEntries(mac).find((entry) => entry.bead === "appa-epic1.2");
	assert.equal(answered?.piece_priority, 3, "the waiting start was answered for at P3");

	const callsBeforeBreak = bdCallsIn(bdCalls).length;
	writeFileSync(join(appa, ".beads", "broken"), "");
	await until(() => bdCallsIn(bdCalls).length > callsBeforeBreak, "bd was asked for a later reading after it stopped answering");
	const callsAtFirstFailedReading = bdCallsIn(bdCalls).length;
	await aWhile(1000);
	// One more call is allowed for the second ask of the same failed reading, which may not
	// have been logged yet when the first was counted; a retry-spaced holder would have made
	// several failed readings in that second.
	assert.ok(
		bdCallsIn(bdCalls).length <= callsAtFirstFailedReading + 1,
		"bd was asked at the reread spacing after it broke, not at the retry spacing",
	);
	const kept = queueEntries(mac).find((entry) => entry.bead === "appa-epic1.2");
	assert.deepEqual(
		levelsOf(kept),
		{ project: 2, epic: 1, piece: 3, known: [true, true, true] },
		"the start kept the levels it had when bd stopped answering",
	);

	rmSync(join(appa, ".beads", "broken"));
	await freeRunsInTurn(mac, 2);
});

void test("a piece bd cannot read yet keeps an unanswered Epic at P2 though the session names a P0 Epic, then takes its own P1", async () => {
	// One place held. A P3 piece of a P1 Epic waits, asked for from a session whose
	// FACTORY_EO_EPIC names a P0 Epic, while bd cannot answer for the piece at all: counted in
	// bd's call log over several rounds, its Epic and piece levels stay unanswered and count as
	// P2 — the session Epic never stands in for a piece's own — though its project's level is
	// read from the root Bead. When bd can answer for the piece again, it takes its own Epic's
	// P1 at once (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic0", issue_type: "epic", priority: 0, parent: "appa-root" },
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.2", issue_type: "task", priority: 3, parent: "appa-epic1" },
	] });

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	const bdCalls = join(mac.env.STAND_INS ?? "", "bd-calls.log");
	writeFileSync(join(appa, ".beads", "slow.json"), JSON.stringify({ "show appa-epic1.2": 2 }));
	startInWith(
		mac,
		archonAt,
		appa,
		{
			FACTORY_EO_EPIC: "appa-epic0",
			FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "0.5",
			BD_CALLS_LOG: bdCalls,
		},
		"workflow", "run", "factory-build", "pm-appa · appa-epic1.2",
	);

	await until(() => {
		const entry = queueEntries(mac).find((each) => each.bead === "appa-epic1.2");

		return entry?.project_known === true && entry?.epic_known !== true && entry?.piece_known !== true && bdShowsIn(bdCalls, "appa-epic1.2") >= 2;
	}, "the project was read from the root Bead over several rounds bd cannot answer for the piece");
	const whileUnread = waitingListed(mac);
	assert.equal(
		whileUnread[0]?.why,
		"Its project is P2, its Epic counts as P2 until it is answered for and the piece counts as P2 until it is answered for.",
		"the words give the piece no Epic level the session named, while its piece has never been read",
	);

	rmSync(join(appa, ".beads", "slow.json"));
	await until(() => {
		const entry = queueEntries(mac).find((each) => each.bead === "appa-epic1.2");

		return entry?.epic_known === true && entry?.epic_priority === 1 && entry?.piece_known === true && entry?.piece_priority === 3;
	}, "the piece took its own Epic's P1 once bd could answer for it");
	const onceRead = waitingListed(mac);
	assert.equal(onceRead[0]?.why, "Its project is P2, its Epic is P1 and the piece is P3.", "its words now name its own Epic's P1");

	await freeRunsInTurn(mac, 2);
});

void test("a resume of a Run with no piece takes its session Epic's level, or P2 with none, and is then asked about at the reread spacing", async () => {
	// One place held in a P3 project. Two resumes wait whose Runs' messages end in a question: the
	// first from a session naming no Epic, the second from one naming a P1 Epic. Archon has
	// answered that neither builds a piece, so each is a start with no piece: nothing is left
	// unanswered, and the time between readings, not between retries, governs both the calls to
	// Archon and those to bd (fac-as77.168.2).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 3, beads: [
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
	] });

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");

	const resumes = [
		{ run: "22222222-2222-2222-2222-222222222222", session: {}, words: "Its project is P3, its Epic is P2 and the piece is P2." },
		{ run: "33333333-3333-3333-3333-333333333333", session: { FACTORY_EO_EPIC: "appa-epic1" }, words: "Its project is P3, its Epic is P1 and the piece is P1." },
	];

	const bdLogOf = (run: string): string => join(mac.env.STAND_INS ?? "", `bd-calls-${run}.log`);
	const askedArchon = (run: string): number => archonCalls(mac).filter((args) => args[1] === "get" && args[2] === run).length;

	for (const { run, session } of resumes) {
		startInWith(mac, archonAt, appa, { ...session, FACTORY_RUN_PRIORITY_REREAD_SECONDS: "4", BD_CALLS_LOG: bdLogOf(run), STUB_GET_MESSAGE: "pm-appa · which cache lasts longer?" }, "workflow", "resume", run);
	}

	await untilAnswered(mac);

	await Promise.all(resumes.map(async ({ run, words }) => {
		await until(() => queueLogsText(mac).split("\n").some((line) => line.includes(`resume of Run ${run.slice(0, 8)}`) && line.includes(words)), `the queued line of ${run} says: ${words}`);
		const asked = askedArchon(run);
		await until(() => askedArchon(run) > asked, "Archon was asked again for a later reading");
		const askedAtReading = askedArchon(run);
		const bdCallsAtReading = bdCallsIn(bdLogOf(run)).length;
		await aWhile(1500);
		assert.equal(askedArchon(run), askedAtReading, "Archon was asked at the reread spacing, not the retry spacing");
		// The reading just begun may still ask bd for the Epic and the root Bead.
		assert.ok(bdCallsIn(bdLogOf(run)).length <= bdCallsAtReading + 2, "bd was asked at the reread spacing, not the retry spacing");
	}));

	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "a resume took the freed place");
	mac.stand("ended-33333333", "");
	await until(() => startedRuns(mac) === 3, "the other resume took the next place");
	mac.stand("ended-22222222", "");
	await placesGivenBack(mac);
	assert.deepEqual(archonCalls(mac).filter((args) => args[1] === "resume").map((args) => args[2]), resumes.map(({ run }) => run).toReversed(), "the resume asked for from the P1 Epic went first");
});

/**
 * One place held. A P3 piece of a P1 Epic in a P2 project waits while bd answers its levels over
 * two rounds: first the root Bead's record runs past the ask's time limit, so the Epic and piece
 * are answered and the project is not; then the piece's record does too, so the project is read
 * by looking up the root Bead while the piece's reading fails. Once each level has been answered
 * in some round, the start keeps its own Epic's P1 through later failed readings of the piece and
 * is asked about at the reread spacing, not the retry spacing (fac-as77.168.2).
 */
const splitAnsweredStart = async (session: NodeJS.ProcessEnv): Promise<void> => {
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic0", issue_type: "epic", priority: 0, parent: "appa-root" },
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.2", issue_type: "task", priority: 3, parent: "appa-epic1" },
	] });

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	const bdCalls = join(mac.env.STAND_INS ?? "", "bd-calls.log");
	writeFileSync(join(appa, ".beads", "slow.json"), JSON.stringify({ "show appa-root": 2 }));

	const env: NodeJS.ProcessEnv = {
		...session,
		FACTORY_RUN_PRIORITY_REREAD_SECONDS: "3",
		FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "0.5",
		BD_CALLS_LOG: bdCalls,
	};

	startInWith(mac, archonAt, appa, env, "workflow", "run", "factory-build", "pm-appa · appa-epic1.2");

	const entry = (): QueueEntry | undefined => queueEntries(mac).find((each) => each.bead === "appa-epic1.2");
	await until(() => entry()?.piece_known === true && entry()?.epic_known === true && entry()?.project_known !== true, "the first rounds answered the Epic and piece while the root Bead's record could not be read");

	// The root Bead's record stays slow, so the round under way cannot still answer the project and
	// so answer all three levels at once; the later rounds find the root Bead through bd list.
	writeFileSync(join(appa, ".beads", "slow.json"), JSON.stringify({ "show appa-epic1.2": 2, "show appa-root": 2 }));
	const showsAtSwitch = bdShowsIn(bdCalls, "appa-epic1.2");
	await until(() => entry()?.project_known === true && entry()?.epic_known === true && entry()?.piece_known === true && bdShowsIn(bdCalls, "appa-epic1.2") > showsAtSwitch, "a later round answered the project from the root Bead while the piece's record failed");
	const callsWhenAllAnswered = bdCallsIn(bdCalls).length;
	await aWhile(1200);
	// One more call is allowed for a call logged just as the count was taken; a retry-spaced
	// holder would have made several failed readings in that time, each asking for the piece
	// and then for the root Bead.
	assert.ok(
		bdCallsIn(bdCalls).length <= callsWhenAllAnswered + 1,
		"bd was asked at the reread spacing once every level had been answered, in whatever rounds, not at the retry spacing",
	);
	assert.deepEqual(
		levelsOf(entry()),
		{ project: 2, epic: 1, piece: 3, known: [true, true, true] },
		"the start keeps its own Epic's P1 while only the piece's record cannot be read",
	);
	const listed = waitingListed(mac);
	assert.equal(listed[0]?.why, "Its project is P2, its Epic is P1 and the piece is P3.", "its words keep its own Epic's P1 and name no P0 lift");

	rmSync(join(appa, ".beads", "slow.json"));
	await freeRunsInTurn(mac, 2);
};

void test("levels answered over two rounds are all answered and asked about at the reread spacing, with no session Epic", async () => {
	await splitAnsweredStart({});
});

void test("levels answered over two rounds are all answered and asked about at the reread spacing, though the session names a P0 Epic", async () => {
	await splitAnsweredStart({ FACTORY_EO_EPIC: "appa-epic0" });
});

/**
 * A PATH for one holder whose only bd is a stand-in the test can take away and put back, as Homebrew
 * does while it replaces the program. The PATH of the tests' own process is left out, because this
 * Mac's real bd stands on it and would answer in the stand-in's place.
 */
const pathWithRemovableBd = (mac: Home) => {
	const bin = join(mac.home, "holder-bin");
	mkdirSync(bin);
	putStandInBd(bin);
	// The python3 the tests run on: the system's own is another version, for which nothing is compiled.
	symlinkSync(execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim(), join(bin, "python3"));

	return {
		PATH: `${bin}:/usr/bin:/bin`,
		takeBdAway: (): void => {renameSync(join(bin, "bd"), join(bin, "bd-away"));},
		putBdBack: (): void => {renameSync(join(bin, "bd-away"), join(bin, "bd"));},
	};
};

void test("a start that waits keeps its levels and place while bd cannot be launched, and moves ahead when its piece is raised to P0 after bd is back", async () => {
	// One place held. A P2 piece waits first, then a P3 piece of the same P1 Epic, answered for at
	// every level. The later start's bd is then missing for several rereads (fac-as77.168.5).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.1", issue_type: "task", priority: 2, parent: "appa-epic1" },
		{ id: "appa-epic1.2", issue_type: "task", priority: 3, parent: "appa-epic1" },
	] });

	const { PATH, takeBdAway, putBdBack } = pathWithRemovableBd(mac);
	const later = (): QueueEntry | undefined => queueEntries(mac).find((entry) => entry.bead === "appa-epic1.2");
	const line = (): Array<string> => waitingListed(mac).map((entry) => entry.bead);

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1.1");
	startInWith(mac, archonAt, appa, { PATH, FACTORY_RUN_PRIORITY_REREAD_SECONDS: "0.2" }, "workflow", "run", "factory-build", "pm-appa · appa-epic1.2");
	await untilAnswered(mac);

	takeBdAway();
	await aWhile(1500);
	assert.deepEqual(levelsOf(later()), { project: 2, epic: 1, piece: 3, known: [true, true, true] }, "the levels already answered stay while bd is missing");
	assert.deepEqual(line(), ["appa-epic1.1", "appa-epic1.2"], "the start keeps its place in the line while bd is missing");
	assert.doesNotMatch(queueLogsText(mac), /Traceback/, "the holder's log holds no Python traceback");

	putBdBack();
	setPriority(appa, "appa-epic1.2", 0);
	await until(() => later()?.piece_priority === 0, "the start's queue entry took P0 once bd was back");
	assert.deepEqual(line(), ["appa-epic1.2", "appa-epic1.1"], "the raised piece's start moved ahead of the one it stood behind");

	await freeRunsInTurn(mac, 3);
});

void test("a start that begins to wait while bd cannot be launched takes its three levels once bd is back", async () => {
	// One place held. A P3 piece of a P1 Epic in a P0 project begins to wait with no bd on its
	// holder's PATH, so no level is P2, the level an unanswered one counts as (fac-as77.168.5).
	const { mac, archonAt } = withArchon(1);

	const appa = mac.project("appa", { priority: 0, beads: [
		{ id: "appa-epic1", issue_type: "epic", priority: 1, parent: "appa-root" },
		{ id: "appa-epic1.1", issue_type: "task", priority: 3, parent: "appa-epic1" },
	] });

	const { PATH, takeBdAway, putBdBack } = pathWithRemovableBd(mac);
	const waits = (): QueueEntry | undefined => queueEntries(mac).find((entry) => entry.bead === "appa-epic1.1");

	assert.match(startIn(mac, archonAt, appa, "workflow", "run", "factory-build", "pm-appa · appa-epic1"), /started/, "the holding start took the one place");
	takeBdAway();
	startInWith(mac, archonAt, appa, { PATH }, "workflow", "run", "factory-build", "pm-appa · appa-epic1.1");
	await aWhile();
	assert.deepEqual(levelsOf(waits()).known, [false, false, false], "no level is answered while bd is missing");

	putBdBack();
	await untilAnswered(mac);
	assert.deepEqual(levelsOf(waits()), { project: 0, epic: 1, piece: 3, known: [true, true, true] }, "the start took its three levels once bd was back");

	await freeRunsInTurn(mac, 2);
});
