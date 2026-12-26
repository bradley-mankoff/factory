/**
 * bin/run-slots by itself, on a person's home with an Archon whose Runs last until the test ends them:
 * what a changed limit does to starts that wait, which calls never wait, and the build order waiting
 * starts go in. How starts are accepted and refused, and when a waiting one takes its place, through
 * the installed wrapper, is in tests/install-archon-wrapper.test.ts.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";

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

const aWhile = (): Promise<void> => new Promise((resolve) => {setTimeout(resolve, 600);});

/** A start made in a project's folder, so its holder's stand-in bd answers for that project's Beads. */
const startInWith = (mac: Home, archonAt: string, folder: string, extra: NodeJS.ProcessEnv, ...args: Array<string>): string =>
	mac.run("run-slots", ["--", archonAt, ...args], { cwd: folder, env: { FACTORY_RUN_POLL_SECONDS: "0.05", FACTORY_RUN_SPACING_SECONDS: "0", FACTORY_RUN_PRIORITY_RETRY_SECONDS: "0.2", ...extra } }).stderr;

const startIn = (mac: Home, archonAt: string, folder: string, ...args: Array<string>): string => startInWith(mac, archonAt, folder, {}, ...args);

type QueueEntry = { bead?: string; state?: string; sorted_place?: boolean; bead_priority?: number; epic_priority?: number; project_priority?: number; piece_priority?: number; description?: string; order?: number; project_known?: boolean; epic_known?: boolean; piece_known?: boolean };

type WaitingListed = { waiting: Array<{ bead: string; pane: string; workflow: string; what: string; why: string }> };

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

/** Free the built Runs one by one until `count` Runs were started in all, and every holder has given its place back. */
const freeRunsInTurn = async (mac: Home, count: number): Promise<void> => {
	for (let run = 0; run < count; run++) {
		ends(mac, run);
		await until(() => startedRuns(mac) === run + 2 || startedRuns(mac) === count, `Run ${run + 1} gave its place to the next start`);
	}

	await until(() => queueEntries(mac).length === 0, "every holder gave its place back");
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
	await until(() => readdirSync(join(mac.factory, "run-queue")).every((name) => !/^\d+-\d+$/.test(name)), "every place was given back");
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
	await until(() => queueEntries(mac).length === 0, "every holder gave its place back");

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
	assert.match(unanswered, /counts as P2 until Beads answers for it/, "the queued line says the unanswered levels count as P2");

	rmSync(join(appb, ".beads", "broken"));
	await untilAnswered(mac);
	await until(() => /appb-epic1\.1 is place 1 of 2/.test(queueLogsText(mac)), "the start took its real place ahead when bd answered");
	assert.equal(startedRuns(mac), 1, "nobody started the waiting start again");

	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "the answered start took the freed place");
	ends(mac, 1);
	await until(() => startedRuns(mac) === 3, "the earlier start took the next place");
	ends(mac, 2);
	await until(() => queueEntries(mac).length === 0, "every holder gave its place back");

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

	const listed = promised<WaitingListed>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(listed.waiting.map((entry) => entry.bead), ["appd-epic0.1", "appb-epic1.1"], "factory runs lists the lifted start first");
	assert.deepEqual(listed.waiting[0], { bead: "appd-epic0.1", pane: "pm-appd", workflow: "factory-build", what: "factory-build Run for Bead appd-epic0.1", why: liftedWhy }, "the lifted entry keeps its fields and gains why");
	assert.deepEqual(listed.waiting[1], { bead: "appb-epic1.1", pane: "pm-appb", workflow: "factory-build", what: "factory-build Run for Bead appb-epic1.1", why: ordinaryWhy }, "the ordinary entry keeps its fields and gains why");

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

	const listedWaiting = promised<WaitingListed>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(listedWaiting.waiting.map((entry) => entry.bead), ["legacy-1", "appb-epic1.1"], "factory runs also lists the old entry before the new start");

	ends(mac, 0);
	await aWhile();
	assert.equal(startedRuns(mac), 1, "the new start does not go while the old entry stands, though the place is free");

	rmSync(join(queue, legacyName));
	await until(() => startedRuns(mac) === 2, "the new start went once the old entry was gone");
	ends(mac, 1);
	await until(() => queueEntries(mac).length === 0, "every holder gave its place back");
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
	const listed = promised<WaitingListed>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.equal(listed.waiting.find((entry) => entry.bead === "appf-1")?.why, "Its project is P1 and the piece is its own Epic at P0. The piece is P0, an emergency, and as its own Epic that does not raise its project.", "the direct piece's why says it is its own Epic and does not raise its project");

	await freeRunsInTurn(mac, 5);

	assert.deepEqual(startedBeads(mac).slice(1), ["appd-epic0.1", "appf-1", "appf-epic2.1", "appg-epic1.1"], "the lifted P0 Epic first, the direct P0 piece second within its P1 project, then its project's P2 Epic, then the P2 project");
});

void test("a start with no piece takes the level of the Epic it was asked for from", async () => {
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
	assert.match(startInWith(mac, archonAt, appd, { FACTORY_EM_EPIC: "appd-epic0" }, "workflow", "run", "factory-research", "pm-appd · which of the two is faster?"), /queued/, "the research start waits");

	await untilAnswered(mac);
	const listed = promised<WaitingListed>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(listed.waiting.map((entry) => entry.bead), ["", "appb-epic1.1"], "the research start stands first");
	assert.equal(listed.waiting[0]?.why, "Its project is P4, its Epic is P0 and the piece is P0. Its Epic is P0, an emergency, so it goes ahead of every project's ordinary work.", "the research start's why names its asked-from Epic's levels");

	await freeRunsInTurn(mac, 3);

	assert.deepEqual(startedBeads(mac).slice(1), ["which of the two is faster?", "appb-epic1.1"], "the research start went before the ordinary piece");
});

void test("a start with no piece and no Epic named stands by its project's level, its Epic and piece settled at P2", async () => {
	// One place held. A research start from a P1 project names no Bead and no Epic in either
	// environment variable, so its project level is read from that project's root Bead (P1)
	// like any other's, while its Epic and piece are a settled P2 nobody will answer for.
	// It stands behind that project's P3 piece of its P1 Epic and ahead of a P1 piece of a
	// P1 Epic in a P2 project, and its words name P1 for the project without promising that
	// Beads will answer for anything (fac-as77.168.1, rework after Run d8bfecb0).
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
	const listed = promised<WaitingListed>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(listed.waiting.map((entry) => entry.bead), ["approot-epic1.1", "", "appother-epic1.1"], "the research start stands behind its own project's P1 Epic piece and ahead of the P2 project's piece");
	assert.equal(listed.waiting[1]?.why, "Its project is P1, its Epic is P2 and the piece is P2.", "the research start's why names P1 for its project and a settled P2 for Epic and piece");
	assert.doesNotMatch(listed.waiting[1]?.why ?? "", /until Beads answers/, "nobody is waiting for an answer Beads will never be asked for");

	await freeRunsInTurn(mac, 4);
	assert.deepEqual(startedBeads(mac).slice(1), ["approot-epic1.1", "which cache lasts longer?", "appother-epic1.1"], "the starts went in the order their projects, then Epics, then pieces rank them");
});

void test("a parentless P0 piece does not raise its project, and a parentless Epic that is not the root is its pieces' Epic", async () => {
	// A P0 task with no parent in a P4 project counts as its own Epic but takes its project's
	// level from the P4 root Bead, so it starts behind a P3 piece of a P3 Epic in a P1 project.
	// A piece of a parentless P1 Epic that carries no project-root label has that Epic's level,
	// and its project's level from the root Bead, not from the topmost Bead the walk ends at
	// (fac-as77.168.1, rework after Run d8bfecb0).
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
	const listed = promised<WaitingListed>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(listed.waiting.map((entry) => entry.bead), ["appn-epic3.1", "appq-orphan0", "appq-plain1.1"], "the P1 project's piece first, then the parentless P0 piece standing as its own Epic within its P4 project, then the parentless Epic's piece");
	assert.equal(listed.waiting[1]?.why, "Its project is P4 and the piece is its own Epic at P0. The piece is P0, an emergency, and as its own Epic that does not raise its project.", "the parentless P0 piece's why names P4 for its project");
	assert.equal(listed.waiting[2]?.why, "Its project is P4, its Epic is P1 and the piece is P2.", "the parentless Epic's piece takes its Epic's level and its project's level from the root Bead");

	await freeRunsInTurn(mac, 4);
	assert.deepEqual(startedBeads(mac).slice(1), ["appn-epic3.1", "appq-orphan0", "appq-plain1.1"], "the starts went in that order once the place freed");
});

void test("a start with no piece asked for from an Epic Owner's Epic stands where an Epic Manager's does", async () => {
	// The same research start as the Epic Manager case above, asked for from a P0 Epic in a
	// P4 project named by FACTORY_EO_EPIC instead of FACTORY_EM_EPIC: it takes that Epic's
	// level, is lifted ahead of an ordinary P1 project's piece, and says why in the same words
	// (fac-as77.168.1, rework after Run d8bfecb0).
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
	assert.match(startInWith(mac, archonAt, appd, { FACTORY_EO_EPIC: "appd-epic0" }, "workflow", "run", "factory-research", "pm-appd · which of the two is faster?"), /queued/, "the research start waits");

	await untilAnswered(mac);
	const listed = promised<WaitingListed>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(listed.waiting.map((entry) => entry.bead), ["", "appb-epic1.1"], "the research start stands first, as it does for FACTORY_EM_EPIC");
	assert.equal(listed.waiting[0]?.why, "Its project is P4, its Epic is P0 and the piece is P0. Its Epic is P0, an emergency, so it goes ahead of every project's ordinary work.", "the research start's why names its asked-from Epic's levels");

	await freeRunsInTurn(mac, 3);
	assert.deepEqual(startedBeads(mac).slice(1), ["which of the two is faster?", "appb-epic1.1"], "the research start went before the ordinary piece");
});

void test("a resume Archon cannot name yet keeps an unanswered piece at P2 until Archon names its P3 piece", async () => {
	// One place held in a P2 project. A known P2 piece of the P1 Epic waits first, then a resume
	// whose Run Archon cannot name yet, asked for from that P1 Epic, then another known P2 piece
	// of the same Epic and a P1 piece of the P2 Epic. While Archon has not answered, the resume's
	// piece level is unanswered and counts as P2 — its Epic's and project's levels from the session
	// stand — so it ties the known P2 pieces and waits behind the earlier one. Once Archon answers
	// that the resume builds a P3 piece of the P1 Epic, the resume falls behind both P2 pieces and
	// ahead of the P2 Epic's piece, by its own level (fac-as77.168.1, rework after Run d8bfecb0).
	const { mac, archonAt } = withArchon(1);

	const appc = mac.project("appc", { priority: 2, beads: [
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
	assert.match(startInWith(mac, archonAt, appc, { FACTORY_EM_EPIC: "appc-epic1", STUB_GET_MESSAGE: "pm-appc · appc-epic1.2" }, "workflow", "resume", resumedRun), /resume of Run 22222222/, "the resume waits for a place");
	startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic1.3");
	startIn(mac, archonAt, appc, "workflow", "run", "factory-build", "pm-appc · appc-epic2.1");
	assert.equal(startedRuns(mac), 1, "only the holding Run is building");

	await until(() => {
		const resume = resumeEntry();
		const others = queueEntries(mac).filter((entry) => entry.state === "waiting" && !(entry.description ?? "").includes("resume of Run"));

		return resume?.project_known === true && resume?.epic_known === true && resume?.piece_known !== true && others.length === 3 && others.every((entry) => entry.project_known && entry.epic_known && entry.piece_known);
	}, "the resume's session Epic and project answered while its piece stayed unanswered");
	const whileUnanswered = promised<WaitingListed>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(whileUnanswered.waiting.map((entry) => entry.bead), ["appc-epic1.1", "", "appc-epic1.3", "appc-epic2.1"], "counting its piece as P2, the resume waits behind the earlier P2 piece of its Epic and ahead of the later one");
	assert.equal(whileUnanswered.waiting[1]?.why, "Its project is P2, its Epic is P1 and the piece counts as P2 until Beads answers for it.", "the resume's why gives its piece no level nobody answered for");

	rmSync(join(mac.env.STAND_INS ?? "", "get-broken"));
	await until(() => resumeEntry()?.piece_known === true && resumeEntry()?.piece_priority === 3, "Archon named the resume's P3 piece");
	const onceAnswered = promised<WaitingListed>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(onceAnswered.waiting.map((entry) => entry.bead), ["appc-epic1.1", "appc-epic1.3", "appc-epic1.2", "appc-epic2.1"], "at its own P3, the resume falls behind both P2 pieces of its Epic");
	assert.equal(onceAnswered.waiting[2]?.why, "Its project is P2, its Epic is P1 and the piece is P3.", "the resume's why now names its piece's own level");

	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "the earlier P2 piece took the freed place");
	ends(mac, 1);
	await until(() => startedRuns(mac) === 3, "the later P2 piece took the next place");
	ends(mac, 2);
	await until(() => startedRuns(mac) === 4, "the resume took the next place");
	mac.stand("ended-22222222", "");
	await until(() => startedRuns(mac) === 5, "the P2 Epic's piece took the last place");
	ends(mac, 4);
	await until(() => queueEntries(mac).length === 0, "every holder gave its place back");

	assert.deepEqual(startedBeads(mac).slice(1), ["appc-epic1.1", "appc-epic1.3", "resume", "appc-epic2.1"], "the starts went in the order their levels rank them once Archon answered");
});
