/**
 * bin/run-slots by itself, on a person's home with the stand-in Archon and bd: which starts wait, what
 * a look starts and in which order, and what the pane that asked is told. The same through the
 * installed `archon` command, and the login job that makes the looks, is in
 * tests/install-archon-wrapper.test.ts.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { factoryHome, pmsetSays, promised, root, stopManager } from "./fixtures/factory-home.ts";
import { hangLimit, stopProgram } from "./fixtures/hang-limit.ts";
import type { Answer, ArchonRun, Home, Json } from "./fixtures/factory-home.ts";

type Start = { folder?: string; env?: NodeJS.ProcessEnv };

type WaitingListed = { project: string; asked: string; bead: string; pane: string; workflow: string; what: string; follows: string; why: string };

/** A Run somebody else started, which takes one of this Mac's places. */
const otherRun = (status = "running", id = "99999999-9999-9999-9999-999999999999"): ArchonRun => ({ id, status, workflow_name: "factory-research", user_message: "pm-other · other-1" });

/** The stand-in Archon a home's PATH finds first. */
const archonOf = (mac: Home): string => join((mac.env.PATH ?? "").split(":")[0] ?? "", "archon");

const withPlaces = (places: number): Home => {
	const mac = factoryHome();
	mac.profile(`MAX_RUNS=${places}\n`);

	return mac;
};

/** Starts are spaced on a real Mac; a test that is about the spacing names its own. */
const slots = (mac: Home, args: Array<string>, { folder, env }: Start = {}): Answer =>
	mac.run("run-slots", ["--", archonOf(mac), ...args], { cwd: folder, env: { FACTORY_RUN_SPACING_SECONDS: "0", ...env } });

/** Asks for a start with these arguments of `archon workflow`, and gives back what the call said. */
const ask = (mac: Home, args: Array<string>, start: Start = {}): string => {
	const answer = slots(mac, ["workflow", ...args], start);
	assert.equal(answer.status, 0, answer.stderr);

	return answer.stderr;
};

/** Asks for a build of a Bead in its project's folder. */
const build = (mac: Home, folder: string, bead: string, env: NodeJS.ProcessEnv = {}): string => ask(mac, ["run", "factory-build", `pm-${bead.split("-")[0]} · ${bead}`], { folder, env });

/** One look, as the login job makes it. */
const look = (mac: Home, env: NodeJS.ProcessEnv = {}): void => {
	const answer = slots(mac, ["factory", "look"], { env });
	assert.equal(answer.status, 0, answer.stderr);
};

/** The starts Archon was asked for, in order: a new Run by the Bead or question its message ends in, a resume as "resume". */
const started = (mac: Home): Array<string> =>
	mac.log("archon").split("\n").filter(Boolean).map((line) => promised<Array<string>>(line)).filter((args) => args[1] === "run" || args[1] === "resume")
		.map((args) => args[1] === "resume" ? "resume" : (args.find((each) => each.includes(" · ")) ?? "").split(" · ").at(-1) ?? "");

/** The starts that wait, best first, as `factory runs --json` lists them. */
const waiting = (mac: Home): Array<WaitingListed> => promised<{ waiting: Array<WaitingListed> }>(mac.run("factory", ["runs", "--json"]).stdout).waiting;

const waitingBeads = (mac: Home): Array<string> => waiting(mac).map((entry) => entry.bead);

/** Ends every Run and makes a look, as many times as starts wait and once more, so each start that waits goes in its turn. */
const goInTurn = (mac: Home): Array<string> => {
	const before = started(mac).length;

	for (let left = waiting(mac).length; left >= 0; left -= 1) {
		mac.runs([]);
		look(mac);
	}

	assert.deepEqual(waiting(mac), [], "nothing waits any longer");

	return started(mac).slice(before);
};

const notices = (mac: Home, pane: string): Array<string> => {
	const path = join(mac.factory, "notices", `${pane}.md`);

	return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
};

/** A Bead's priority in a project's stand-in Beads, set as bd would store it. */
const setPriority = (folder: string, id: string, priority: number): void => {
	const path = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<{ id: string; priority?: number }>>(readFileSync(path, "utf8"));
	writeFileSync(path, JSON.stringify(beads.map((bead) => bead.id === id ? { ...bead, priority } : bead)));
};

/** Has every bd call of these tests' starts and looks counted, and gives back the count. */
const countBd = (mac: Home) => {
	const path = join(mac.env.STAND_INS ?? "", "bd-calls.log");
	mac.env.BD_CALLS_LOG = path;

	return (): number => existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).length : 0;
};

const epic = (id: string, priority: number, parent?: string) => ({ id, issue_type: "epic", priority, parent: parent ?? `${id.split("-")[0]}-root` });

const piece = (id: string, priority: number, parent?: string) => ({ id, issue_type: "task", priority, parent });

/** One place, taken by somebody else's Run, and a P2 project whose P1 Epic has a P2 and a P3 piece. */
const fullMac = () => {
	const mac = withPlaces(1);
	mac.runs([otherRun()]);
	const appa = mac.project("appa", { priority: 2, beads: [epic("appa-epic1", 1), piece("appa-epic1.1", 2, "appa-epic1"), piece("appa-epic1.2", 3, "appa-epic1"), epic("appa-epic2", 2), epic("appa-epic0", 0)] });

	return { mac, appa };
};

void test("with no free place a start says that it waits and why it stands where it does, and leaves no process", () => {
	const { mac, appa } = fullMac();
	const said = build(mac, appa, "appa-epic1.1");

	assert.match(said, /queued for a free Run slot: factory-build Run for Bead appa-epic1\.1 is place 1 of 1 in the queue/);
	assert.ok(said.includes("Its project is P2, its Epic is P1, 1st in its level and the piece is P2."), said);
	assert.match(said, /1 Run may build at once and 1 already does: factory-research Run for Bead other-1/, "it names what builds");
	assert.deepEqual(started(mac), []);

	// Any program of the Factory left for the start would name this home's Archon. The Bead's id alone may stand in anybody's command.
	const processes = execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" }).split("\n");
	assert.deepEqual(processes.filter((line) => line.includes(dirname(mac.home))), [], "no process stands for the start");
});

void test("a start that waits says which project it is of and what it was asked, from an Epic's worktree too", () => {
	const { mac, appa } = fullMac();
	const worktree = join(mac.home, "epics", "appa-epic1");
	mac.git(appa, "worktree", "add", "-q", "--detach", worktree);
	ask(mac, ["run", "factory-research", "em-appa-appa-epic1 · Which feed is best?"], { folder: worktree });
	assert.deepEqual(waiting(mac).map((each) => [each.project, each.asked, each.workflow]), [["appa", "Which feed is best?", "factory-research"]]);
});

void test("on battery under 20% a start waits, says the battery is low, and begins at a look once power is connected", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	mac.runs([]);
	mac.stand("pmset-batt", pmsetSays("Battery Power", "19%; discharging; 1:00 remaining"));

	assert.match(build(mac, appa, "appa-1.1"), /the battery is low/);
	look(mac);
	assert.deepEqual(started(mac), []);

	mac.stand("pmset-batt", pmsetSays("AC Power", "19%; charging; 2:00 remaining"));
	look(mac);
	assert.deepEqual(started(mac), ["appa-1.1"]);
});

void test("factory unqueue takes a waiting start out of the queue, says which one it took, and a later look never starts it", () => {
	const { mac, appa } = fullMac();
	build(mac, appa, "appa-epic1.1");
	build(mac, appa, "appa-epic1.2");

	const taken = mac.run("factory", ["unqueue", "appa-epic1.1"]);
	assert.equal(taken.status, 0, taken.stderr);
	assert.match(taken.stdout, /took out of the queue: factory-build Run for Bead appa-epic1\.1/);
	assert.deepEqual(waitingBeads(mac), ["appa-epic1.2"], "the other waiting start stays");

	mac.runs([]);
	look(mac);
	assert.deepEqual(started(mac), ["appa-epic1.2"], "the start taken out never starts, and the one that stayed does");
	assert.deepEqual(waiting(mac), []);
});

void test("factory unqueue for a Bead with nothing waiting ends nonzero and says so", () => {
	const mac = withPlaces(1);
	mac.project("appa");
	mac.runs([]);

	const result = mac.run("factory", ["unqueue", "appa-1.1"]);
	assert.notEqual(result.status, 0, "nothing was taken out");
	assert.match(result.stderr, /no start for Bead appa-1\.1 is waiting in the queue/);
	assert.doesNotMatch(result.stderr, /archon workflow cancel/, "no Run is going, so none is named");
});

void test("factory unqueue for a Bead whose Run is going ends nonzero and names the command that stops that Run", () => {
	const mac = withPlaces(1);
	mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	const going = "22222222-2222-2222-2222-222222222222";
	mac.runs([{ id: going, status: "running", workflow_name: "factory-build", user_message: "pm-appa · appa-1.1" }]);

	const result = mac.run("factory", ["unqueue", "appa-1.1"]);
	assert.notEqual(result.status, 0, "a going Run is never stopped by unqueue");
	assert.match(result.stderr, /no start for Bead appa-1\.1 is waiting in the queue/);
	assert.match(result.stderr, new RegExp(`has started as Run ${going}`));
	assert.match(result.stderr, new RegExp(`archon workflow cancel ${going}`));
});

void test("factory unqueue when Archon cannot be read says whether a Run for the Bead has started is not known", () => {
	const mac = withPlaces(1);
	mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	mac.runs([{ id: "22222222-2222-2222-2222-222222222222", status: "running", workflow_name: "factory-build", user_message: "pm-appa · appa-1.1" }]);
	mac.stand("archon-broken", "");

	const result = mac.run("factory", ["unqueue", "appa-1.1"]);
	assert.notEqual(result.status, 0, "nothing was taken out");
	assert.match(result.stderr, /no start for Bead appa-1\.1 is waiting in the queue/);
	assert.match(result.stderr, /Archon could not be read, so whether a Run for the Bead has started is not known/);
	assert.doesNotMatch(result.stderr, /archon workflow cancel/, "a Run that cannot be read cannot be named");
});

void test("factory unqueue while a look is starting that request takes nothing out and says that the start has begun", async () => {
	const { mac, appa } = fullMac();
	build(mac, appa, "appa-epic1.1");
	mac.runs([]);
	// The stand-in Archon holds its answer to the look's start until this test lets it go, so
	// the look holds the requests lock while it waits for that answer: no fixed time stands
	// between the look's asking and the unqueue reaching that lock.
	mac.stand("archon-hold-start", "");
	const heldStart = join(mac.env.STAND_INS ?? "", "archon-hold-start");
	// Both programs are spawned detached, so the finally below can stop each in its group. The
	// Archon the look starts is not among them: bin/run-slots starts it with
	// start_new_session=True, in a session of its own, so stopProgram(looking) does not reach
	// it. What lets that held stand-in Archon go in the finally is its rmSync(heldStart)
	// before stopProgram(looking): with the hold file gone, it stops waiting and ends.
	const looking = spawn(join(root, "bin", "run-slots"), ["--", archonOf(mac), "factory", "look"], { cwd: mac.home, detached: true, env: { ...mac.env, FACTORY_RUN_SPACING_SECONDS: "0" }, stdio: "ignore" });
	const looked = new Promise((resolve) => {looking.on("close", resolve);});
	let unqueuing: ReturnType<typeof spawn> | undefined;
	let unqueuedOut = "";
	let unqueuedErr = "";

	try {
		// The waits below take the five-minute hang limit in tests/fixtures/hang-limit.ts, so a
		// program hung for good fails this test naming the wait instead of holding the check,
		// and the finally below stops both programs in their groups and lets the held Archon go.
		const hang = hangLimit();

		while (started(mac).length === 0 && looking.exitCode === null) {
			hang.failIfHung("waiting for the look to ask Archon for the start of appa-epic1.1");
			await new Promise((resolve) => {setTimeout(resolve, 20);});
		}

		// Archon has been asked for the start and has not answered, and the look holds the lock
		// meanwhile: without unqueue taking that lock, the request would be there to take out.
		assert.deepEqual(waitingBeads(mac), ["appa-epic1.1"]);

		unqueuing = spawn(join(root, "bin", "factory"), ["unqueue", "appa-epic1.1"], { cwd: mac.home, detached: true, env: mac.env, stdio: ["ignore", "pipe", "pipe"] });
		unqueuing.stdout.on("data", (chunk: Buffer) => {unqueuedOut += chunk.toString();});
		unqueuing.stderr.on("data", (chunk: Buffer) => {unqueuedErr += chunk.toString();});
		const unqueued = new Promise<number | null>((resolve) => {unqueuing!.on("close", (code) => {resolve(code);});});

		// Up and at the lock is the unqueue process holding the lock file open, blocked on the
		// flock the look holds, as tests/waking.test.ts reads it: until then, letting Archon
		// answer could let the look finish and go before the unqueue ever asked.
		const lockFile = join(mac.factory, "run-requests", "lock");

		const atTheLock = (): boolean => {
			try {
				return execFileSync("/usr/sbin/lsof", ["-t", lockFile], { encoding: "utf8" }).split("\n").filter(Boolean).includes(String(unqueuing!.pid));
			} catch {
				return false;
			}
		};

		while (!atTheLock() && unqueuing.exitCode === null) {
			hang.failIfHung("waiting for the unqueue command to reach the run-requests lock");
			await new Promise((resolve) => {setTimeout(resolve, 20);});
		}

		rmSync(heldStart);
		const status = await hang.untilEnded(unqueued, "waiting for the unqueue command to end");
		await hang.untilEnded(looked, "waiting for the look to end");
		assert.notEqual(status, 0, unqueuedOut);
		assert.match(unqueuedErr, /has started as Run 00000000-1111-1111-1111-111111111111 .*archon workflow cancel 00000000-1111-1111-1111-111111111111/);
		assert.deepEqual(started(mac), ["appa-epic1.1"]);
		assert.deepEqual(waiting(mac), []);
	} finally {
		rmSync(heldStart, { force: true });
		stopProgram(looking);

		if (unqueuing) {stopProgram(unqueuing);}
	}
});

void test("a start with a free place answers with its Run's id and leaves nothing on the list", () => {
	const { mac, appa } = fullMac();
	mac.runs([]);
	const bdCalls = countBd(mac);
	assert.match(build(mac, appa, "appa-epic1.1"), /started factory-build Run for Bead appa-epic1\.1 as Run 00000000-1111-1111-1111-111111111111, holding a Run slot/);
	assert.deepEqual(waiting(mac), []);
	assert.equal(bdCalls(), 0, "one start alone needs no order, so bd is not asked");
	assert.deepEqual(notices(mac, "pm-appa"), [], "the call answered, so no Notice repeats it");
	assert.deepEqual(readdirSync(join(mac.factory, "run-requests")).filter((name) => /\.(json|log)$/.test(name)), []);
});

void test("with 0 Runs building at once a start waits though nothing builds, and begins once the limit is 1", () => {
	const mac = withPlaces(0);
	const appa = mac.project("appa", { beads: [epic("appa-epic1", 2), piece("appa-epic1.1", 2, "appa-epic1")] });
	mac.runs([]);

	const said = build(mac, appa, "appa-epic1.1");
	assert.match(said, /queued for a free Run slot/, said);
	assert.match(said, /0 Runs may build at once and 0 already do\./, "nothing builds, and still no start begins");
	assert.doesNotMatch(said, /already do: \./, "with nothing building there is no list of Runs to name after the colon");
	assert.deepEqual(started(mac), []);
	assert.deepEqual(waitingBeads(mac), ["appa-epic1.1"], "the start waits as a written request");

	look(mac);
	assert.deepEqual(started(mac), [], "a later look starts nothing either, though nothing builds");

	mac.profile("MAX_RUNS=1\n");
	look(mac);
	assert.deepEqual(started(mac), ["appa-epic1.1"], "raising the limit to 1 lets the waiting start go at once");
	assert.deepEqual(waiting(mac), []);
});

void test("a Run limit of one followed by eighteen zeros caps at a billion in the holder too, as the page shows, and does not read as 0", () => {
	const mac = withPlaces(1);
	mac.profile(`MAX_RUNS=${"1" + "0".repeat(18)}\n`);
	const appa = mac.project("appa", { beads: [epic("appa-epic1", 2), piece("appa-epic1.1", 2, "appa-epic1")] });
	mac.runs([]);

	build(mac, appa, "appa-epic1.1");
	assert.deepEqual(started(mac), ["appa-epic1.1"], "the huge limit the page caps at a billion lets the start go, instead of reading as the 0 that stops every start");
});

void test("requests that stand after a restart start each exactly once, by project, then Epic, then piece", () => {
	// Asked for in this order: a P0 piece of a P1 Epic in a P2 project, a P1 piece of a P2 Epic in a P1
	// project, and a P3 piece of a P1 Epic in that P1 project (fac-as77.168.1).
	const mac = withPlaces(4);
	const appa = mac.project("appa", { priority: 2, beads: [epic("appa-epic1", 1), piece("appa-epic1.1", 0, "appa-epic1")] });
	const appb = mac.project("appb", { priority: 1, beads: [epic("appb-epic1", 1), piece("appb-epic1.1", 3, "appb-epic1"), epic("appb-epic2", 2), piece("appb-epic2.1", 1, "appb-epic2")] });

	mac.run("factory", ["pause"]);
	build(mac, appa, "appa-epic1.1");
	build(mac, appb, "appb-epic2.1");
	build(mac, appb, "appb-epic1.1");
	mac.unpause();
	assert.deepEqual(started(mac), []);

	look(mac);
	assert.deepEqual(started(mac), ["appb-epic1.1"], "one look starts one Run, though four may build");

	for (let looks = 0; looks < 4; looks += 1) {look(mac);}

	assert.deepEqual(started(mac), ["appb-epic1.1", "appb-epic2.1", "appa-epic1.1"]);
	assert.deepEqual(waiting(mac), []);
});

/** What a person can raise while a start waits, and which start then goes next: the level raised is the level compared, and no other. */
for (const [raised, appbPriority, next] of [["appb-epic1.1", 2, "appb-epic1.1"], ["appb-epic1", 3, "appa-epic1.2"], ["appb-root", 3, "appb-epic1.1"]] as const) {
	void test(`${raised} raised to P0 between two looks: ${next} starts next`, () => {
		const mac = withPlaces(1);
		mac.runs([otherRun()]);
		const appa = mac.project("appa", { priority: 2, beads: [epic("appa-epic1", 1), piece("appa-epic1.1", 1, "appa-epic1"), piece("appa-epic1.2", 1, "appa-epic1")] });
		// The raised piece leads only where project and Epic already tie; the raised root is the project's own level.
		const appb = mac.project("appb", { priority: appbPriority, beads: [epic("appb-epic1", 1), piece("appb-epic1.1", 2, "appb-epic1")] });
		build(mac, appa, "appa-epic1.1");
		build(mac, appa, "appa-epic1.2");
		build(mac, appb, "appb-epic1.1");

		mac.runs([]);
		look(mac);
		assert.deepEqual(started(mac), ["appa-epic1.1"]);
		setPriority(appb, raised, 0);
		mac.runs([]);
		look(mac);
		assert.deepEqual(started(mac), ["appa-epic1.1", next]);
	});
}

void test("two starts asked for at the same moment with one place free give one Run and one request", async () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1", 2, "appa-root"), piece("appa-2", 2, "appa-root")] });
	mac.stand("archon-slow", "0.5");

	const said = await Promise.all(["appa-1", "appa-2"].map((bead) => new Promise<string>((resolve) => {
		const call = spawn(join(root, "bin", "run-slots"), ["--", archonOf(mac), "workflow", "run", "factory-build", `pm-appa · ${bead}`], { cwd: appa, env: { ...mac.env, FACTORY_RUN_SPACING_SECONDS: "0" }, stdio: ["ignore", "ignore", "pipe"] });
		let text = "";
		call.stderr.on("data", (chunk: Buffer) => {text += chunk.toString();});
		call.on("close", () => {resolve(text);});
	})));

	assert.equal(said.filter((text) => /started factory-build Run/.test(text)).length, 1, said.join(""));
	assert.equal(said.filter((text) => /queued for a free Run slot/.test(text)).length, 1, said.join(""));
	assert.equal(started(mac).length, 1);
	assert.equal(waiting(mac).length, 1);
});

void test("a Run Archon lists as pending counts as building, and a paused one does not", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1", 2, "appa-root")] });
	mac.runs([otherRun("pending")]);
	assert.match(build(mac, appa, "appa-1"), /queued/);
	look(mac);
	assert.deepEqual(started(mac), []);

	mac.runs([otherRun("paused")]);
	look(mac);
	assert.deepEqual(started(mac), ["appa-1"]);
});

/** What keeps a look from starting anything, how it is lifted, and what a start asked for meanwhile is told. */
const holds: Array<{ what: string; hold: (mac: Home) => void; lift: (mac: Home) => void; said: RegExp }> = [
	{ what: "Archon does not answer how many Runs build", hold: (mac) => {mac.stand("archon-broken", "");}, lift: (mac) => {rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));}, said: /Archon does not answer/ },
	{ what: "the Factory is paused", hold: (mac) => {mac.run("factory", ["pause", "a move"]);}, lift: (mac) => {mac.unpause();}, said: /the Factory is paused: a move/ },
	{ what: "upkeep holds starts back", hold: (mac) => {writeFileSync(join(mac.factory, "run-queue.held"), JSON.stringify({ pid: process.pid, why: "an install" }));}, lift: (mac) => {writeFileSync(join(mac.factory, "run-queue.held"), JSON.stringify({ pid: 2 ** 30, why: "an install that died" }));}, said: /an install/ },
];

for (const { what, hold, lift, said } of holds) {
	void test(`while ${what}, a look starts nothing and the requests stay`, () => {
		const mac = withPlaces(4);
		const appa = mac.project("appa", { beads: [piece("appa-1", 2, "appa-root"), piece("appa-2", 2, "appa-root")] });
		hold(mac);
		assert.match(build(mac, appa, "appa-1"), said);
		build(mac, appa, "appa-2");
		look(mac);
		assert.deepEqual(started(mac), []);

		lift(mac);
		assert.deepEqual(waitingBeads(mac), ["appa-1", "appa-2"]);
		look(mac);
		look(mac);
		assert.deepEqual(started(mac), ["appa-1", "appa-2"]);
	});
}

void test("a request Archon refuses leaves the list, and the pane that asked gets one Notice with Archon's words", () => {
	const { mac, appa } = fullMac();
	build(mac, appa, "appa-epic1.1");
	mac.stand("archon-refuses", "appa-epic1.1");
	mac.runs([]);
	look(mac);
	look(mac);

	assert.deepEqual(waiting(mac), []);
	assert.deepEqual(started(mac), ["appa-epic1.1"], "Archon was asked once");
	const told = notices(mac, "pm-appa");
	assert.equal(told.length, 1, told.join("\n"));
	assert.match(told[0], /Archon never started factory-build Run for Bead appa-epic1\.1 .*stand-in archon refuses appa-epic1\.1/);
	const log = /kept at (\S+\.log)/.exec(told[0])?.[1] ?? "";
	assert.match(readFileSync(log, "utf8"), /refuses appa-epic1\.1/, "the log it names is there");
});

void test("a waiting start that begins leaves no line in any Notice file", () => {
	const { mac, appa } = fullMac();
	build(mac, appa, "appa-epic1.1");
	mac.runs([]);
	look(mac);
	assert.deepEqual(started(mac), ["appa-epic1.1"], "the waiting start began");
	const folder = join(mac.factory, "notices");
	const lines = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".md")).flatMap((name) => notices(mac, name.slice(0, -3))) : [];
	assert.deepEqual(lines, [], "no Notice file holds a line saying the start has begun");
});

void test("a request that starts leaves no line and opens no stopped Manager, and one Archon refuses leaves one and opens it", async () => {
	for (const refused of [false, true]) {
		const { mac, appa } = fullMac();
		await stopManager(mac.manager("pm-appa", { role: "pm", folder: appa, pane: "p1", state: "idle" }));
		build(mac, appa, "appa-epic1.1");

		if (refused) {mac.stand("archon-refuses", "appa-epic1.1");}

		mac.runs([]);
		look(mac);
		assert.equal(notices(mac, "pm-appa").length, refused ? 1 : 0, refused ? "the refused start leaves its line" : "the begun start leaves none");
		assert.equal(/workspace create/.test(mac.log("herdr")), refused, mac.log("herdr"));
	}
});

void test("a call whose look starts a request ahead of its own says that its own waits", () => {
	const { mac, appa } = fullMac();
	build(mac, appa, "appa-epic1.1");
	mac.runs([]);
	const said = build(mac, appa, "appa-epic1.2");
	assert.match(said, /Bead appa-epic1\.2 is place 1 of 1 in the queue/);
	assert.match(said, /Bead appa-epic1\.1 stood ahead/);
	assert.deepEqual(started(mac), ["appa-epic1.1"]);
	assert.deepEqual(notices(mac, "pm-appa"), [], "the start ahead of it began without leaving a line");
});

void test("a look with no request asks Archon nothing, and asks Beads only whether an Epic is being built", () => {
	const mac = withPlaces(1);
	mac.project("appa");
	const bdCalls = countBd(mac);
	look(mac);
	assert.equal(mac.log("archon"), "", "no Epic is being built, so Archon is asked nothing");
	assert.equal(bdCalls(), 1, "one listing of Beads says so");
	look(mac);
	assert.equal(bdCalls(), 1, "a second look inside two minutes asks Beads nothing at all");
});

/** An Epic being built on its branch, in a project, with the Epic's own worktree made. */
const buildingEpic = (state?: string) => {
	const mac = factoryHome();

	const options: Parameters<Home["project"]>[1] = {
		beads: [
			{ id: "app-1", issue_type: "epic", parent: "app-root", labels: ["building", "epic-branch:app-1-work"] },
			piece("app-1.1", 2, "app-1"),
			piece("app-1.2", 2, "app-1"),
		],
	};

	if (state) {options.state = state;}

	const folder = mac.project("app", options);

	mac.origin("app", ["main", "app-1-work"]);
	const worktree = join(mac.factory, "epics", "app", "app-1");
	mac.git(folder, "worktree", "add", "-q", worktree, "app-1-work");
	mac.runs([]);

	return { mac, folder };
};

void test("one look hands Archon the start of a ready piece of an Epic being built, and a second look inside two minutes asks nothing about Epics", () => {
	const { mac } = buildingEpic();
	const bdCalls = countBd(mac);

	look(mac);

	assert.deepEqual(started(mac), ["app-1.1"], "the first ready piece was handed to Archon");
	const asked = bdCalls();

	look(mac);

	assert.deepEqual(started(mac), ["app-1.1"], "the second look started nothing more");
	assert.equal(bdCalls(), asked, "and it asked Beads nothing about Epics");
});

void test("one project whose Beads cannot be read does not stop the look for another project's Epic", () => {
	const { mac } = buildingEpic();
	const broken = mac.project("bad");
	writeFileSync(join(broken, ".beads", "broken"), "");
	const bdCalls = countBd(mac);

	look(mac);

	assert.deepEqual(started(mac), ["app-1.1"], "the healthy project's Epic was handed to Archon");
	const asked = bdCalls();

	look(mac);

	assert.deepEqual(started(mac), ["app-1.1"], "the second look started nothing more");
	assert.equal(bdCalls(), asked, "and the broken project was not listed again inside two minutes");
});

for (const mode of ["record", "off"]) {
	void test(`with the watchdog ${mode}, one look still hands Archon the start of a ready piece of an Epic being built`, () => {
		const { mac } = buildingEpic();
		mac.profile(`WATCHDOG=${mode}\n`);

		look(mac);

		assert.deepEqual(started(mac), ["app-1.1"], "the building look does not wait on the watchdog's setting");
	});
}

void test("in a project made active again after a pause, the look hands Archon the start of a ready piece", () => {
	const { mac, folder } = buildingEpic("paused");

	look(mac);
	assert.deepEqual(started(mac), [], "a paused project starts nothing");

	// The project is made active again, as unpausing it does: its root Bead stands open.
	const beads = mac.beads("app").map((bead) => bead.labels?.includes("project-root") ? { ...bead, status: "open" } : bead);
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify(beads));

	look(mac, { FACTORY_BUILDING_LOOK_SECONDS: "0" });

	assert.deepEqual(started(mac), ["app-1.1"], "the building look goes on by itself");
});

void test("two starts are spaced, whether a call or the login job looks", () => {
	const { mac, appa } = fullMac();
	mac.runs([]);
	const spaced = { FACTORY_RUN_SPACING_SECONDS: "" };
	build(mac, appa, "appa-epic1.1", spaced);
	mac.runs([]);
	assert.match(build(mac, appa, "appa-epic1.2", spaced), /queued.*less than twenty seconds ago/);
	look(mac, spaced);
	assert.deepEqual(started(mac), ["appa-epic1.1"]);
	look(mac);
	assert.deepEqual(started(mac), ["appa-epic1.1", "appa-epic1.2"]);
});

void test("a raised limit counts at the next look, and a lowered one stops nothing that builds", () => {
	const { mac, appa } = fullMac();
	build(mac, appa, "appa-epic1.1");
	mac.profile("MAX_RUNS=2\n");
	look(mac);
	assert.deepEqual(started(mac), ["appa-epic1.1"]);

	mac.profile("MAX_RUNS=1\n");
	build(mac, appa, "appa-epic1.2");
	mac.runs([otherRun()]);
	look(mac);
	assert.equal(started(mac).length, 1, "one still builds, which is as many as the lowered limit allows");
	mac.runs([]);
	look(mac);
	assert.equal(started(mac).length, 2);
});

void test("a call for help goes straight to Archon as it was written, and the same letters in a message wait like any start", () => {
	const { mac } = fullMac();
	const helps = [["workflow", "run", "--help"], ["workflow", "run", "factory-build", "--help"], ["workflow", "run", "factory-build", "pm-app · app-2", "-h"], ["workflow", "resume", "some-run", "--help"]];

	for (const args of helps) {
		assert.match(slots(mac, args).stdout, /usage: archon/);
		assert.deepEqual(promised<Array<string>>(mac.log("archon").trimEnd().split("\n").at(-1) ?? ""), args);
	}

	assert.equal(waiting(mac).length, 0, "none of them waits");
	ask(mac, ["run", "factory-build", "say what --help does · app-2"]);
	ask(mac, ["run", "factory-build", "--", "--help"]);
	assert.equal(waiting(mac).length, 2);
	mac.profile("MAX_RUNS=3\n");
	look(mac);
	look(mac);
	assert.deepEqual(waiting(mac), [], "both start like any other");
	assert.deepEqual(promised<Array<string>>(mac.log("archon").split("\n").filter((line) => line.includes('"--help"')).at(-1) ?? "").slice(-3), ["--detach", "--", "--help"], "the message stays the message, and the Run is detached");
});

void test("the Run gets the folder, PATH and FACTORY_ variables of the call that asked, over the look's environment, and none of the look's FACTORY_ ones", () => {
	const { mac, appa } = fullMac();
	const askedPath = `${mac.env.PATH ?? ""}:/asked/from/here`;
	build(mac, appa, "appa-epic1.1", { PATH: askedPath, FACTORY_EM_EPIC: "appa-epic1", FACTORY_FULL_CHECK_HELD: "1", SOME_API_KEY: "a-secret-of-the-pane" });

	const requests = join(mac.factory, "run-requests");
	assert.ok(readdirSync(requests).every((name) => !readFileSync(join(requests, name), "utf8").includes("a-secret-of-the-pane")), "no other variable is written down");

	mac.runs([]);
	look(mac, { FACTORY_EM_EPIC: "of-the-look", FROM_THE_LOOK: "yes" });
	const { env, folder } = promised<{ env: Record<string, string>; folder: string }>(readFileSync(join(mac.env.STAND_INS ?? "", "started-00000000-1111-1111-1111-111111111111.json"), "utf8"));
	assert.equal(folder, appa);
	assert.equal(env.PWD, appa);
	assert.equal(env.PATH, askedPath);
	assert.equal(env.FROM_THE_LOOK, "yes");
	assert.deepEqual(Object.entries(env).filter(([name]) => name.startsWith("FACTORY_")), [["FACTORY_EM_EPIC", "appa-epic1"]], "neither the look's, nor what only the call itself was marked with");
	assert.equal(env.SOME_API_KEY, undefined);
});

void test("a request whose folder is gone is refused with a Notice, and the next one still starts", () => {
	const { mac, appa } = fullMac();
	const gone = join(mac.home, "gone");
	mkdirSync(gone);
	ask(mac, ["run", "factory-build", "pm-gone · gone-1"], { folder: gone });
	build(mac, appa, "appa-epic1.2");
	setPriority(appa, "appa-root", 4);
	rmSync(gone, { recursive: true });
	assert.deepEqual(goInTurn(mac), ["appa-epic1.2"]);
	assert.match(notices(mac, "pm-gone").join("\n"), /never started factory-build Run for Bead gone-1.*No such file or directory/);
});

void test("without room Beads are read for a new request, and otherwise only when the levels are over five minutes old", () => {
	const { mac, appa } = fullMac();
	const bdCalls = countBd(mac);
	build(mac, appa, "appa-epic1.1");
	const asked = bdCalls();
	assert.ok(asked > 0, "a new request is read for at once");
	setPriority(appa, "appa-epic1.1", 4);
	// The building look's two minutes are already spent in this look, so it asks Beads nothing:
	// only the queue look's reading of levels is judged here.
	mkdirSync(join(mac.factory, "building"), { recursive: true });
	writeFileSync(join(mac.factory, "building", "last-look"), "");
	look(mac);
	assert.equal(bdCalls(), asked);
	look(mac, { FACTORY_RUN_LEVELS_OLD_SECONDS: "0" });
	assert.equal(waiting(mac)[0]?.why, "Its project is P2, its Epic is P1, 1st in its level and the piece is P4.", "the screens show the level as it is now");
});

void test("the Epic that stands first in its level starts first, though the other asked earlier and its piece stands higher in its Epic", () => {
	const mac = withPlaces(1);
	mac.runs([otherRun()]);
	const appa = mac.project("appa", { priority: 2, beads: [epic("appa-first", 1), piece("appa-first.1", 3, "appa-first"), epic("appa-second", 1), piece("appa-second.1", 0, "appa-second")] });
	execFileSync("bd", ["-C", appa, "update", "appa-root", "--set-metadata", "epic_order=appa-first,appa-second"], { env: mac.env });
	build(mac, appa, "appa-second.1");
	build(mac, appa, "appa-first.1");

	assert.deepEqual(waitingBeads(mac), ["appa-first.1", "appa-second.1"], "the first Epic in the project's order goes first, whichever piece asked first or stands higher in its Epic");
	assert.deepEqual(waiting(mac).map((entry) => entry.why), [
		"Its project is P2, its Epic is P1, 1st in its level and the piece is P3.",
		"Its project is P2, its Epic is P1, 2nd in its level and the piece is P0.",
	], "the words that say why name the Epic's place in its level");
	assert.deepEqual(goInTurn(mac), ["appa-first.1", "appa-second.1"]);
});

void test("between two projects at one level, a first Epic's piece starts before a third Epic's, though the third asked first", () => {
	const mac = withPlaces(1);
	mac.runs([otherRun()]);
	const appa = mac.project("appa", { priority: 1, beads: [epic("appa-one", 1), piece("appa-one.1", 2, "appa-one"), epic("appa-two", 1), piece("appa-two.1", 2, "appa-two"), epic("appa-three", 1), piece("appa-three.1", 2, "appa-three")] });
	execFileSync("bd", ["-C", appa, "update", "appa-root", "--set-metadata", "epic_order=appa-one,appa-two,appa-three"], { env: mac.env });
	const appb = mac.project("appb", { priority: 1, beads: [epic("appb-one", 1), piece("appb-one.1", 2, "appb-one")] });
	build(mac, appa, "appa-three.1");
	build(mac, appa, "appa-two.1");
	build(mac, appb, "appb-one.1");

	assert.deepEqual(waitingBeads(mac), ["appb-one.1", "appa-two.1", "appa-three.1"], "first against first, second against second, after the level they share");
	assert.deepEqual(goInTurn(mac), ["appb-one.1", "appa-two.1", "appa-three.1"]);
});

void test("Epics that were never placed stand at the end of their level by when they were made, and a deferred Epic stands as an open one does", () => {
	const mac = withPlaces(1);
	mac.runs([otherRun()]);

	const appa = mac.project("appa", { priority: 2, beads: [
		{ ...epic("appa-early", 1), created_at: "2026-01-01T00:00:00Z" }, piece("appa-early.1", 2, "appa-early"),
		{ ...epic("appa-deferred", 1), created_at: "2026-01-02T00:00:00Z", status: "deferred" }, piece("appa-deferred.1", 2, "appa-deferred"),
		{ ...epic("appa-late", 1), created_at: "2026-01-03T00:00:00Z" }, piece("appa-late.1", 0, "appa-late"),
	] });

	build(mac, appa, "appa-late.1");
	build(mac, appa, "appa-deferred.1");
	build(mac, appa, "appa-early.1");

	assert.deepEqual(waitingBeads(mac), ["appa-early.1", "appa-deferred.1", "appa-late.1"], "made first goes first among those never placed, a deferred Epic among them, and no piece's own level jumps the place");
	assert.deepEqual(goInTurn(mac), ["appa-early.1", "appa-deferred.1", "appa-late.1"]);
});

void test("a waiting request written without a place, as the version before writes it, counts as first in its level and starts without an error", () => {
	// Both Epics stand at P1, so only the place can put one before the other: the second Epic's
	// piece asked first and stands higher in its Epic (P0 against P3), and its request carries
	// place 1. The first Epic's request has its place taken out, as the version before wrote it.
	const mac = withPlaces(1);
	mac.runs([otherRun()]);
	const appa = mac.project("appa", { priority: 2, beads: [epic("appa-first", 1), piece("appa-first.1", 3, "appa-first"), epic("appa-second", 1), piece("appa-second.1", 0, "appa-second")] });
	execFileSync("bd", ["-C", appa, "update", "appa-root", "--set-metadata", "epic_order=appa-first,appa-second"], { env: mac.env });
	build(mac, appa, "appa-second.1");
	build(mac, appa, "appa-first.1");
	const folder = join(mac.factory, "run-requests");

	for (const name of readdirSync(folder).filter((each) => each.endsWith(".json"))) {
		const path = join(folder, name);
		const request = promised<Record<string, Json>>(readFileSync(path, "utf8"));

		if (request.bead === "appa-first.1") {
			delete request.epic_place;
			writeFileSync(path, JSON.stringify(request));
		}
	}

	// Read while there is no room, before any look re-reads the levels from Beads and writes a place again.
	assert.deepEqual(waitingBeads(mac), ["appa-first.1", "appa-second.1"], "with no place written it counts as first in its level, ahead of a place of 1 that asked earlier with a higher piece");
	assert.deepEqual(goInTurn(mac), ["appa-first.1", "appa-second.1"], "both start in their turn, and neither errors on the field that is not there");
});

void test("P0 is a level like any other: a P0 Epic in a P2 project starts after a P3 Epic in a P1 project, and a P0 piece of a P2 Epic after a P3 piece of a P1 Epic in the same project", () => {
	const mac = withPlaces(1);
	mac.runs([otherRun()]);
	const appa = mac.project("appa", { priority: 1, beads: [epic("appa-epic1", 1), piece("appa-epic1.1", 3, "appa-epic1"), epic("appa-epic2", 2), piece("appa-epic2.1", 0, "appa-epic2"), epic("appa-epic3", 3), piece("appa-epic3.1", 3, "appa-epic3")] });
	const appb = mac.project("appb", { priority: 2, beads: [epic("appb-epic0", 0), piece("appb-epic0.1", 0, "appb-epic0")] });
	build(mac, appb, "appb-epic0.1");
	build(mac, appa, "appa-epic2.1");
	build(mac, appa, "appa-epic3.1");
	build(mac, appa, "appa-epic1.1");

	assert.deepEqual(waitingBeads(mac), ["appa-epic1.1", "appa-epic2.1", "appa-epic3.1", "appb-epic0.1"], "project first, then Epic, then piece, and P0 lifts none of them");
	assert.deepEqual(waiting(mac).map((entry) => entry.why), [
		"Its project is P1, its Epic is P1, 1st in its level and the piece is P3.",
		"Its project is P1, its Epic is P2, 1st in its level and the piece is P0.",
		"Its project is P1, its Epic is P3, 1st in its level and the piece is P3.",
		"Its project is P2, its Epic is P0, 1st in its level and the piece is P0.",
	]);
	assert.doesNotMatch(waiting(mac).map((entry) => entry.why).join("\n"), /emergency|goes ahead/, "the words name the levels and nothing else");
	const text = mac.run("factory", ["runs"]).stdout;
	assert.ok(text.includes("waiting 1  factory-build Run for Bead appa-epic1.1: Its project is P1, its Epic is P1, 1st in its level and the piece is P3.\n"), text);
	assert.deepEqual(goInTurn(mac), ["appa-epic1.1", "appa-epic2.1", "appa-epic3.1", "appb-epic0.1"]);
});

void test("a review of an Epic and a resume of its piece go before a P1 piece of a P2 Epic in the same project", () => {
	// The review's piece level is its Epic's P1, ahead of the resumed piece's P2 (fac-as77.168.1).
	const mac = withPlaces(1);
	const appc = mac.project("appc", { priority: 2, beads: [epic("appc-epic1", 1), piece("appc-epic1.1", 2, "appc-epic1"), epic("appc-epic2", 2), piece("appc-epic2.1", 1, "appc-epic2")] });
	const paused = "22222222-2222-2222-2222-222222222222";
	mac.runs([otherRun(), { id: paused, status: "paused", user_message: "pm-appc · appc-epic1.1" }]);
	build(mac, appc, "appc-epic2.1");
	assert.match(ask(mac, ["resume", paused], { folder: appc }), /resume of Run 22222222 is place 1 of 2/);
	build(mac, appc, "appc-epic1");
	// The resumed Run's piece was read when it was asked for, so Archon need not name it again.
	assert.deepEqual(goInTurn(mac), ["appc-epic1", "resume", "appc-epic2.1"]);
});

void test("a piece directly under the root Bead counts as its own Epic at its own level", () => {
	const mac = withPlaces(1);
	mac.runs([otherRun()]);
	const appd = mac.project("appd", { priority: 4, beads: [epic("appd-epic0", 0), piece("appd-epic0.1", 3, "appd-epic0")] });
	const appf = mac.project("appf", { priority: 1, beads: [piece("appf-1", 0, "appf-root"), epic("appf-epic2", 2), piece("appf-epic2.1", 1, "appf-epic2")] });
	const appg = mac.project("appg", { priority: 2, beads: [epic("appg-epic1", 1), piece("appg-epic1.1", 1, "appg-epic1")] });
	build(mac, appg, "appg-epic1.1");
	build(mac, appf, "appf-epic2.1");
	build(mac, appf, "appf-1");
	build(mac, appd, "appd-epic0.1");
	assert.equal(waiting(mac).find((entry) => entry.bead === "appf-1")?.why, "Its project is P1 and the piece is its own Epic at P0.");
	assert.deepEqual(goInTurn(mac), ["appf-1", "appf-epic2.1", "appg-epic1.1", "appd-epic0.1"]);
});

void test("a parentless P0 piece stands at its own level, and a parentless Epic that is not the root is its pieces' Epic", () => {
	const mac = withPlaces(1);
	mac.runs([otherRun()]);
	const appn = mac.project("appn", { priority: 1, beads: [epic("appn-epic3", 3), piece("appn-epic3.1", 3, "appn-epic3")] });
	const appq = mac.project("appq", { priority: 4, beads: [piece("appq-orphan0", 0), { id: "appq-plain1", issue_type: "epic", priority: 1 }, piece("appq-plain1.1", 2, "appq-plain1")] });
	build(mac, appq, "appq-orphan0");
	build(mac, appq, "appq-plain1.1");
	build(mac, appn, "appn-epic3.1");
	assert.deepEqual(waiting(mac).slice(1).map((entry) => entry.why), [
		"Its project is P4 and the piece is its own Epic at P0.",
		"Its project is P4, its Epic is P1, 1st in its level and the piece is P2.",
	]);
	assert.deepEqual(goInTurn(mac), ["appn-epic3.1", "appq-orphan0", "appq-plain1.1"]);
});

/** What names the Epic a start was asked for from: the Epic Manager's session. */
void test("a start with no piece takes the level of the Epic FACTORY_EM_EPIC names", () => {
	const { mac, appa } = fullMac();
	build(mac, appa, "appa-epic1.1");
	// The Epic Manager's own start is of its Epic's Beads; a question names none, so it is not refused.
	ask(mac, ["run", "factory-research", "pm-appa · which is faster?"], { folder: appa, env: { FACTORY_EM_EPIC: "appa-epic0" } });
	assert.deepEqual(waitingBeads(mac), ["", "appa-epic1.1"]);
	assert.equal(waiting(mac)[0]?.why, "Its project is P2, its Epic is P0, 1st in its level and the piece is P0.");
	assert.deepEqual(goInTurn(mac), ["which is faster?", "appa-epic1.1"]);
});

void test("a start with no piece and no Epic named stands by its project's level, its Epic and piece settled at P2", () => {
	const { mac, appa } = fullMac();
	const appb = mac.project("appb", { priority: 3, beads: [epic("appb-epic1", 1), piece("appb-epic1.1", 1, "appb-epic1")] });
	build(mac, appb, "appb-epic1.1");
	ask(mac, ["run", "factory-research", "pm-appa · which cache lasts longer?"], { folder: appa });
	build(mac, appa, "appa-epic1.2");
	assert.deepEqual(waitingBeads(mac), ["appa-epic1.2", "", "appb-epic1.1"]);
	assert.equal(waiting(mac)[1]?.why, "Its project is P2, its Epic is P2 and the piece is P2.");
});

void test("a resume Archon cannot name yet counts as P2, never as the session's Epic, until Archon names its piece", () => {
	const { mac, appa } = fullMac();
	const paused: ArchonRun = { id: "22222222-2222-2222-2222-222222222222", status: "paused", user_message: "pm-appa · appa-epic1.2" };
	build(mac, appa, "appa-epic1.1");
	mac.stand("archon-broken", "");
	ask(mac, ["resume", paused.id], { folder: appa, env: { FACTORY_EM_EPIC: "appa-epic0" } });
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));
	assert.deepEqual(waitingBeads(mac), ["appa-epic1.1", ""]);
	assert.equal(waiting(mac)[1]?.why, "Its project is P2, its Epic counts as P2 until it is answered for and the piece counts as P2 until it is answered for.");

	mac.runs([otherRun(), paused]);
	look(mac, { FACTORY_RUN_LEVELS_OLD_SECONDS: "0" });
	assert.equal(waiting(mac)[1]?.why, "Its project is P2, its Epic is P1, 1st in its level and the piece is P3.");
});

/** A start that builds a Bead its project's list does not hold: a new Run that names it, and a resume whose Run's message does. */
const ofAMissingBead: Array<{ what: string; args: Array<string> }> = [
	{ what: "a new Run", args: ["run", "factory-build", "pm-appa · appa-epic1.9"] },
	{ what: "a resume", args: ["resume", "22222222-2222-2222-2222-222222222222"] },
];

for (const { what, args } of ofAMissingBead) {
	void test(`${what} whose Bead cannot be read counts as P2, never as the session's P0 Epic, and then takes its own Epic's level`, () => {
		const { mac, appa } = fullMac();
		mac.runs([otherRun(), { id: "22222222-2222-2222-2222-222222222222", status: "paused", user_message: "pm-appa · appa-epic1.9" }]);
		build(mac, appa, "appa-epic1.1");
		// A new Run naming a Bead takes no session Epic (and the Epic Manager guard refuses a start for a Bead bd cannot place under its Epic); a resume names none, so its session Epic is asked and must not win over P2.
		ask(mac, args, { folder: appa, env: args[0] === "run" ? {} : { FACTORY_EM_EPIC: "appa-epic0" } });
		assert.deepEqual(waiting(mac).map((entry) => [entry.bead, entry.why]), [
			["appa-epic1.1", "Its project is P2, its Epic is P1, 1st in its level and the piece is P2."],
			["appa-epic1.9", "Its project is P2, its Epic counts as P2 until it is answered for and the piece counts as P2 until it is answered for."],
		]);

		mac.project("appa", { priority: 2, beads: [epic("appa-epic1", 1), epic("appa-epic0", 0), piece("appa-epic1.1", 2, "appa-epic1"), piece("appa-epic1.9", 3, "appa-epic1")] });
		look(mac, { FACTORY_RUN_LEVELS_OLD_SECONDS: "0" });
		assert.equal(waiting(mac)[1]?.why, "Its project is P2, its Epic is P1, 1st in its level and the piece is P3.");
	});
}

void test("a resume of a Run with no piece takes its session Epic's level, or P2 with none", () => {
	const { mac, appa } = fullMac();
	const plain = "22222222-2222-2222-2222-222222222222";
	const fromAnEpic = "33333333-3333-3333-3333-333333333333";
	mac.runs([otherRun(), ...[plain, fromAnEpic].map((id) => ({ id, status: "paused", user_message: "pm-appa · which cache lasts longer?" }))]);
	ask(mac, ["resume", plain], { folder: appa });
	ask(mac, ["resume", fromAnEpic], { folder: appa, env: { FACTORY_EM_EPIC: "appa-epic1" } });
	assert.deepEqual(waiting(mac).map((entry) => [entry.what, entry.why]), [
		["resume of Run 33333333", "Its project is P2, its Epic is P1, 1st in its level and the piece is P1."],
		["resume of Run 22222222", "Its project is P2, its Epic is P2 and the piece is P2."],
	]);
});

/** Who types a start in a folder that is gone: a person, and an Epic Manager, whose start is checked against its Epic first. */
for (const session of ["", "appa-epic1"]) {
	void test(`a start asked for in a deleted folder ${session ? "by an Epic Manager " : ""}is refused in one plain line`, () => {
		const { mac } = fullMac();
		const gone = join(mac.home, "gone");
		mkdirSync(gone);
		const call = spawnSync("/bin/sh", ["-c", 'cd "$1" && rmdir "$1" && shift && exec "$@"', "sh", gone, join(root, "bin", "run-slots"), "--", archonOf(mac), "workflow", "run", "factory-build", "pm-appa · appa-epic1.1"], { cwd: mac.home, env: { ...mac.env, FACTORY_EM_EPIC: session }, encoding: "utf8" });
		assert.equal(call.status, 1);
		assert.match(call.stderr, /^archon: .*folder.*deleted.*\n$/);
		assert.deepEqual(waiting(mac), []);
	});
}

void test("a hold that upkeep sets while a look reads Beads keeps that look from starting anything", async () => {
	const { mac, appa } = fullMac();
	build(mac, appa, "appa-epic1.1");
	build(mac, appa, "appa-epic1.2");
	mac.runs([]);
	const bdCalls = countBd(mac);
	writeFileSync(join(appa, ".beads", "slow.json"), JSON.stringify({ list: 2 }));
	const looking = spawn(join(root, "bin", "run-slots"), ["--", archonOf(mac), "factory", "look"], { cwd: mac.home, env: { ...mac.env, FACTORY_RUN_SPACING_SECONDS: "0" }, stdio: "ignore" });
	const ended = new Promise((resolve) => {looking.on("close", resolve);});

	while (bdCalls() === 0 && looking.exitCode === null) {
		await new Promise((resolve) => {setTimeout(resolve, 20);});
	}

	writeFileSync(join(mac.factory, "run-queue.held"), JSON.stringify({ pid: process.pid, why: "an install" }));
	await ended;
	assert.deepEqual(started(mac), []);
	assert.equal(waiting(mac).length, 2);
});

/** The two ways Beads give no answer: a database that cannot be read, and no bd to ask, as while Homebrew replaces it. */
const silences: Array<{ what: string; silence: (folder: string) => NodeJS.ProcessEnv }> = [
	{ what: "cannot be read", silence: (folder) => {
		writeFileSync(join(folder, ".beads", "broken"), "");

		return {};
	} },
	{ what: "has no bd to ask", silence: () => ({ PATH: `${dirname(execFileSync("python3", ["-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8" }).trim())}:/usr/bin:/bin` }) },
];

for (const { what, silence } of silences) {
	void test(`while its Beads ${what}, a waiting start keeps the levels it had, and a new one counts as P2 until it is answered for`, () => {
		const { mac, appa } = fullMac();
		build(mac, appa, "appa-epic1.2");
		setPriority(appa, "appa-epic1.2", 0);
		const env = { ...silence(appa), FACTORY_RUN_LEVELS_OLD_SECONDS: "0" };
		const said = build(mac, appa, "appa-epic1.1", env);
		assert.match(said, /Its project counts as P2 until it is answered for, its Epic counts as P2 until it is answered for and the piece counts as P2 until it is answered for\./);
		assert.doesNotMatch(said, /Traceback/);
		assert.deepEqual(waiting(mac).map((entry) => entry.why.slice(0, 55)), ["Its project is P2, its Epic is P1, 1st in its level and", "Its project counts as P2 until it is answered for, its "]);

		rmSync(join(appa, ".beads", "broken"), { force: true });
		assert.deepEqual(goInTurn(mac), ["appa-epic1.2", "appa-epic1.1"], "with room, both are read again, and the piece raised meanwhile goes first");
	});
}

void test("in a folder with no Beads a start of any kind asks bd nothing and is settled at P2", () => {
	const { mac } = fullMac();
	const nowhere = join(mac.home, "nowhere");
	mkdirSync(nowhere);
	const bdCalls = countBd(mac);
	ask(mac, ["run", "factory-research", "pm-nowhere · which cache is smaller?"], { folder: nowhere });
	ask(mac, ["run", "factory-research", "pm-nowhere · which one lasts?"], { folder: nowhere, env: { FACTORY_EM_EPIC: "appa-epic1" } });
	ask(mac, ["run", "factory-build", "pm-nowhere · nowhere-1"], { folder: nowhere });
	ask(mac, ["resume", "22222222-2222-2222-2222-222222222222"], { folder: nowhere });
	assert.equal(bdCalls(), 0);
	assert.deepEqual(waiting(mac).map((entry) => entry.why), Array.from({ length: 4 }, () => "Its project is P2, its Epic is P2 and the piece is P2."));
});

/** The ISO time `minutes` ago, as Archon stamps a Run's last activity. */
const isoMinutesAgo = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

/** Clears a hanging stand-in Archon and the pid it wrote, as a caller ending the hang would. */
const clearHang = (mac: Home): void => {
	for (const name of ["archon-hang-start", "archon-hang.pid"]) {rmSync(join(mac.env.STAND_INS ?? "", name), { force: true });}
};

/** A look killed while the stand-in Archon hangs on a start it has "accepted" or left "unanswered". The request still waits, and Archon answers again afterwards. */
const lookKilledWhileArchonHangs = async (mac: Home, hang: "accepted" | "unanswered"): Promise<void> => {
	mac.stand("archon-hang-start", hang);
	const looking = spawn(join(root, "bin", "run-slots"), ["--", archonOf(mac), "factory", "look"], { cwd: mac.home, env: { ...mac.env, FACTORY_RUN_SPACING_SECONDS: "0", FACTORY_RUN_START_TIMEOUT_SECONDS: "60" }, stdio: "ignore" });
	const closed = new Promise((resolve) => {looking.once("close", resolve);});
	const pidPath = join(mac.env.STAND_INS ?? "", "archon-hang.pid");

	try {
		const deadline = Date.now() + 10_000;
		let hangPid = 0;

		while (!hangPid) {
			if (existsSync(pidPath)) {
				hangPid = Number.parseInt(readFileSync(pidPath, "utf8").trim(), 10) || 0;
			}

			if (hangPid) {break;}

			assert.ok(Date.now() < deadline && looking.exitCode === null, "the look reaches the hanging start");
			await new Promise((resolve) => {setTimeout(resolve, 20);});
		}

		looking.kill("SIGKILL");
		await closed;

		try {process.kill(hangPid, "SIGKILL");} catch { /* the hanging stand-in already ended with the look */ }
	} finally {
		if (looking.exitCode === null) {looking.kill("SIGKILL");}
	}

	clearHang(mac);
};

/** Asserts the stand-in Archon that hangs on a start is gone: the pid it wrote names no living process. */
const assertHangEnded = async (mac: Home): Promise<void> => {
	const pid = Number.parseInt(readFileSync(join(mac.env.STAND_INS ?? "", "archon-hang.pid"), "utf8").trim(), 10);
	assert.ok(pid > 0, "the hanging stand-in wrote its pid");
	const deadline = Date.now() + 5000;

	for (;;) {
		let alive = true;

		try {process.kill(pid, 0);} catch {alive = false;}

		if (!alive) {return;}

		assert.ok(Date.now() < deadline, `the hanging Archon call ${pid} was ended`);
		await new Promise((resolve) => {setTimeout(resolve, 20);});
	}
};

/** Looks twice after a look was killed while Archon hung on the start it had accepted. */
const lookAfterAKilledLook = async (mac: Home): Promise<void> => {
	await lookKilledWhileArchonHangs(mac, "accepted");
	look(mac);
	look(mac);
};

/** One waiting start and room for it, which the next look finds. */
const oneWaiting = () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root"), piece("appa-1.2", 2, "appa-root")] });
	mac.run("factory", ["pause"]);
	build(mac, appa, "appa-1.1");
	mac.unpause();
	mac.runs([]);

	return { mac, appa };
};

void test("a look killed after Archon accepted a fresh start is followed by looks that delete the request and start nothing again", async () => {
	const { mac } = oneWaiting();
	await lookAfterAKilledLook(mac);
	assert.deepEqual(waiting(mac), [], "the request is deleted");
	assert.deepEqual(started(mac), ["appa-1.1"], "Archon was asked to start it once, by the look that was killed");
	assert.deepEqual(notices(mac, "pm-appa"), [], "the begun start leaves no line");
});

void test("a look killed after Archon accepted a resume is followed by looks that delete the request and start nothing again", async () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	const paused = "22222222-2222-2222-2222-222222222222";
	mac.runs([{ id: paused, status: "paused", user_message: "pm-appa · appa-1.1" }]);
	mac.run("factory", ["pause"]);
	ask(mac, ["resume", paused], { folder: appa });
	mac.unpause();
	await lookAfterAKilledLook(mac);
	assert.deepEqual(waiting(mac), [], "the request is deleted, though the resumed Run holds the one place");
	assert.deepEqual(started(mac), ["resume"], "Archon was asked to resume it once, by the look that was killed");
});

/** The other forms a start is typed in, each of which Archon records as a Workflow and a message. */
const typedStarts: Array<{ what: string; args: Array<string> }> = [
	{ what: "whose message is a sentence", args: ["factory-build", "why is the sky blue"] },
	{ what: "whose message is not quoted", args: ["factory-build", "why", "is", "the", "sky", "blue"] },
	{ what: "with a flag before the Workflow's name", args: ["--no-worktree", "factory-build", "pm-appa · appa-1.1"] },
	{ what: "with no message", args: ["factory-build"] },
	{ what: "that names only the Run it supersedes", args: ["--supersedes", "33333333-3333-3333-3333-333333333333"] },
];

for (const { what, args } of typedStarts) {
	void test(`a start ${what} is not made again after a look was killed once Archon had accepted it`, async () => {
		const mac = withPlaces(1);
		const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
		mac.runs([{ id: "33333333-3333-3333-3333-333333333333", status: "failed", workflow_name: "factory-build", user_message: "pm-appa · appa-1.1", started_at: isoMinutesAgo(60) }]);
		mac.run("factory", ["pause"]);
		ask(mac, ["run", ...args], { folder: appa });
		mac.unpause();
		await lookAfterAKilledLook(mac);
		assert.deepEqual(waiting(mac), [], "the request is deleted");
		assert.equal(started(mac).length, 1, "Archon was asked to start it once, by the look that was killed");
	});
}

/** The ids of the Runs the stand-in Archon has recorded. */
const recordedRuns = (mac: Home): Array<string> => promised<Array<{ id: string }>>(readFileSync(join(mac.env.STAND_INS ?? "", "runs.json"), "utf8")).map((run) => run.id);

/** The request files on disk now, as the look reads and rewrites them: what a test here needs of one is its mark and its message. */
const requestsOnDisk = (mac: Home): Array<{ starting_at?: number; message?: string; description?: string; bead?: string }> => readdirSync(join(mac.factory, "run-requests")).filter((name) => name.endsWith(".json")).map((name) => promised<{ starting_at?: number; message?: string; description?: string; bead?: string }>(readFileSync(join(mac.factory, "run-requests", name), "utf8")));

void test("two waiting starts with the same Workflow and message in two folders each get their own Run", () => {
	const mac = withPlaces(2);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	const appb = mac.project("appb", { beads: [piece("appb-1.1", 2, "appb-root")] });
	mac.run("factory", ["pause"]);
	build(mac, appa, "appa-1.1");
	build(mac, appb, "appa-1.1");
	mac.unpause();
	look(mac);
	look(mac);
	assert.deepEqual(started(mac), ["appa-1.1", "appa-1.1"], "both starts were handed to Archon");
	assert.deepEqual(waiting(mac), []);
	assert.equal(new Set(recordedRuns(mac)).size, 2, "and each became a Run of its own");
});

void test("two waiting starts in one folder that differ only in an --input each get their own Run", () => {
	const mac = withPlaces(2);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	mac.run("factory", ["pause"]);
	ask(mac, ["run", "factory-build", "pm-appa · appa-1.1", "--input", "colour=red"], { folder: appa });
	ask(mac, ["run", "factory-build", "pm-appa · appa-1.1", "--input", "colour=blue"], { folder: appa });
	mac.unpause();
	look(mac);
	look(mac);
	assert.deepEqual(started(mac), ["appa-1.1", "appa-1.1"], "both starts were handed to Archon");
	assert.deepEqual(waiting(mac), []);
	assert.equal(new Set(recordedRuns(mac)).size, 2, "and each became a Run of its own");
});

void test("a look at a request without a mark asks Archon only how many Runs build before it starts it", () => {
	const { mac } = oneWaiting();
	const before = mac.log("archon").split("\n").filter(Boolean).length;
	look(mac);
	const calls = mac.log("archon").split("\n").filter(Boolean).slice(before).map((line) => promised<Array<string>>(line));
	const asked = calls.filter((args) => args[1] !== "run" && args[1] !== "resume");
	assert.deepEqual(asked, [
		["workflow", "runs", "--all", "--status", "pending", "--limit", "200", "--json"],
		["workflow", "runs", "--all", "--status", "running", "--limit", "200", "--json"],
		["workflow", "status", "--all", "--json"],
	], "no list of Runs begun since the request was asked for, and no Run was read by its id");
	assert.deepEqual(started(mac), ["appa-1.1"], "the request then started as any other");
});

void test("a look killed after the mark but before Archon accepted the start is followed by looks that take the mark off and start the request once", async () => {
	const { mac } = oneWaiting();
	await lookKilledWhileArchonHangs(mac, "unanswered");
	assert.deepEqual(waitingBeads(mac), ["appa-1.1"], "the request the killed look marked still waits");
	assert.ok(requestsOnDisk(mac)[0]?.starting_at !== undefined, "and the killed look left its mark on it, written before it called Archon");

	mac.run("factory", ["pause"]);
	look(mac);
	assert.deepEqual(waitingBeads(mac), ["appa-1.1"], "and it waits like any other while the Factory is paused");
	assert.equal(requestsOnDisk(mac)[0]?.starting_at, undefined, "the mark is taken off when no Run began since it");
	assert.equal(started(mac).length, 1, "only the killed look handed it to Archon, and Archon accepted nothing");

	mac.unpause();
	look(mac);
	look(mac);
	assert.deepEqual(started(mac).slice(1), ["appa-1.1"], "the looks after it start the request once");
	assert.deepEqual(waiting(mac), []);
	assert.equal(recordedRuns(mac).length, 1, "exactly one Run was recorded for it");
});

void test("when Archon does not answer about a marked request, the request and its mark stay and nothing starts", async () => {
	const { mac } = oneWaiting();
	await lookKilledWhileArchonHangs(mac, "accepted");
	// Archon answers how many Runs build, but not the list that names a Run begun since the mark.
	mac.stand("archon-broken-args", "runs --all --limit");
	look(mac);
	look(mac);
	assert.deepEqual(waitingBeads(mac), ["appa-1.1"], "the request stays");
	assert.ok(requestsOnDisk(mac)[0]?.starting_at !== undefined, "and its mark stays");
	assert.deepEqual(started(mac), ["appa-1.1"], "nothing starts, and the killed look's start is not made again");
	assert.deepEqual(notices(mac, "pm-appa"), [], "and no pane is told of a start Archon may or may not have accepted");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken-args"));
	look(mac);
	assert.deepEqual(waiting(mac), [], "once Archon answers, the marked request is only deleted");
	assert.deepEqual(started(mac), ["appa-1.1"], "and it is not started again");
	assert.deepEqual(notices(mac, "pm-appa"), [], "and still no pane is told the begun start");
});

void test("a look killed after Archon accepted a fresh start deletes its request even when another request has moved ahead of it since", async () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root"), piece("appa-1.2", 2, "appa-root")] });
	mac.run("factory", ["pause"]);
	build(mac, appa, "appa-1.1");
	build(mac, appa, "appa-1.2");
	mac.unpause();
	mac.runs([]);
	await lookKilledWhileArchonHangs(mac, "accepted");
	assert.deepEqual(started(mac), ["appa-1.1"], "the killed look handed the first start to Archon");

	setPriority(appa, "appa-1.2", 0);
	// A look Archon cannot answer about the mark refreshes the levels and starts nothing.
	mac.stand("archon-broken-args", "runs --all --limit");
	look(mac, { FACTORY_RUN_LEVELS_OLD_SECONDS: "0" });
	assert.deepEqual(waitingBeads(mac), ["appa-1.2", "appa-1.1"], "the other request now stands ahead of the marked one");
	assert.deepEqual(started(mac), ["appa-1.1"], "and nothing started while Archon could not answer");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken-args"));

	look(mac);
	assert.deepEqual(waitingBeads(mac), ["appa-1.2"], "the marked request is deleted wherever it stands, and the one ahead of it still waits");
	assert.deepEqual(started(mac), ["appa-1.1"], "and it is not started again");
	assert.deepEqual(notices(mac, "pm-appa"), [], "the begun start leaves no line");

	mac.runs([]);
	look(mac);
	assert.deepEqual(started(mac), ["appa-1.1", "appa-1.2"], "the request ahead of it then starts in its turn");
});

void test("a look killed after Archon accepted a resume deletes its request even when another request has moved ahead of it since", async () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root"), piece("appa-1.2", 2, "appa-root")] });
	const paused = "22222222-2222-2222-2222-222222222222";
	mac.runs([{ id: paused, status: "paused", user_message: "pm-appa · appa-1.2" }]);
	mac.run("factory", ["pause"]);
	ask(mac, ["resume", paused], { folder: appa });
	build(mac, appa, "appa-1.1");
	mac.unpause();
	await lookKilledWhileArchonHangs(mac, "accepted");
	assert.deepEqual(started(mac), ["resume"], "the killed look handed the resume to Archon");

	setPriority(appa, "appa-1.1", 0);
	// A look Archon cannot answer about the mark (it cannot read the Run) refreshes the levels and starts nothing.
	mac.stand("archon-broken-args", "workflow get");
	look(mac, { FACTORY_RUN_LEVELS_OLD_SECONDS: "0" });
	assert.deepEqual(waitingBeads(mac), ["appa-1.1", "appa-1.2"], "the other request now stands ahead of the marked resume");
	assert.deepEqual(started(mac), ["resume"], "and nothing started while Archon could not answer");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken-args"));

	look(mac);
	assert.deepEqual(waitingBeads(mac), ["appa-1.1"], "the marked resume is deleted wherever it stands, and the one ahead of it still waits");
	assert.deepEqual(started(mac), ["resume"], "and it is not resumed again");

	mac.runs([]);
	look(mac);
	assert.deepEqual(started(mac), ["resume", "appa-1.1"], "the request ahead of it then starts in its turn");
});

void test("factory unqueue of a marked request whose Run exists says that it has started and names the Run", async () => {
	const { mac } = oneWaiting();
	await lookKilledWhileArchonHangs(mac, "accepted");

	const result = mac.run("factory", ["unqueue", "appa-1.1"]);
	assert.notEqual(result.status, 0, result.stdout);
	assert.match(result.stderr, /has started as Run 00000000-1111-1111-1111-111111111111/);
	assert.match(result.stderr, /archon workflow cancel 00000000-1111-1111-1111-111111111111/);
	assert.doesNotMatch(result.stderr, /took out of the queue/, "it never says it took out a start that is building");
	assert.deepEqual(waiting(mac), [], "the marked request is deleted");
	assert.deepEqual(started(mac), ["appa-1.1"], "and it is not started again");
	assert.deepEqual(notices(mac, "pm-appa"), [], "the begun start leaves no line, though unqueue named its Run to its caller");
});

void test("factory unqueue of a marked resume whose Run builds again says that it has started and names the Run", async () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	const paused = "22222222-2222-2222-2222-222222222222";
	mac.runs([{ id: paused, status: "paused", user_message: "pm-appa · appa-1.1" }]);
	mac.run("factory", ["pause"]);
	ask(mac, ["resume", paused], { folder: appa, env: { FACTORY_PM_AGENT: "pm-appa" } });
	mac.unpause();
	await lookKilledWhileArchonHangs(mac, "accepted");

	const result = mac.run("factory", ["unqueue", "appa-1.1"]);
	assert.notEqual(result.status, 0, result.stdout);
	assert.match(result.stderr, new RegExp(`has started as Run ${paused}`));
	assert.match(result.stderr, new RegExp(`archon workflow cancel ${paused}`));
	assert.doesNotMatch(result.stderr, /took out of the queue/, "it never says it took out a start that is building");
	assert.deepEqual(waiting(mac), [], "the marked request is deleted");
	assert.deepEqual(started(mac), ["resume"], "and it is not resumed again");
	assert.deepEqual(notices(mac, "pm-appa"), [], "the begun resume leaves no line, though unqueue named its Run to its caller");
});

void test("a waiting request holds the message of its start, and a resume its Run's once Archon has said it", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	const paused = "22222222-2222-2222-2222-222222222222";
	mac.runs([{ id: paused, status: "paused", workflow_name: "factory-research", user_message: "pm-appa · Which feed?" }]);
	mac.run("factory", ["pause"]);
	build(mac, appa, "appa-1.1");
	ask(mac, ["resume", paused], { folder: appa });
	ask(mac, ["resume", "33333333-3333-3333-3333-333333333333"], { folder: appa });

	const held = requestsOnDisk(mac);
	assert.equal(held.find((each) => each.description === "factory-build Run for Bead appa-1.1")?.message, "pm-appa · appa-1.1", "a fresh start holds what follows its Workflow's name");
	const resumed = held.find((each) => each.description === "resume of Run 22222222");
	assert.deepEqual([resumed?.message, resumed?.workflow], ["pm-appa · Which feed?", "factory-research"]);
	assert.equal(held.find((each) => each.description === "resume of Run 33333333")?.message, "", "Archon knows no such Run");
});

void test("factory unqueue of a marked request Archon cannot answer about ends nonzero, says so, and keeps the request", async () => {
	const { mac } = oneWaiting();
	await lookKilledWhileArchonHangs(mac, "accepted");
	// Archon answers how many Runs build, but not the list that names a Run begun since the mark.
	mac.stand("archon-broken-args", "runs --all --limit");

	const result = mac.run("factory", ["unqueue", "appa-1.1"]);
	assert.notEqual(result.status, 0, result.stdout);
	assert.match(result.stderr, /Archon could not be read, so whether the marked start for Bead appa-1\.1 has started is not known; it stays in the queue/);
	assert.deepEqual(waitingBeads(mac), ["appa-1.1"], "the marked request stays");
	assert.ok(requestsOnDisk(mac)[0]?.starting_at !== undefined, "and its mark stays");
	assert.deepEqual(notices(mac, "pm-appa"), [], "and no pane is told of a start Archon may or may not have accepted");
	assert.deepEqual(started(mac), ["appa-1.1"], "only the killed look handed it to Archon");
});

void test("factory unqueue of a marked request whose Run never began takes it out of the queue", async () => {
	const { mac } = oneWaiting();
	await lookKilledWhileArchonHangs(mac, "unanswered");

	const result = mac.run("factory", ["unqueue", "appa-1.1"]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /took out of the queue: factory-build Run for Bead appa-1\.1/);
	assert.deepEqual(waiting(mac), [], "the marked request is deleted");
	assert.deepEqual(started(mac), ["appa-1.1"], "only the killed look handed it to Archon, and Archon accepted nothing");
	assert.deepEqual(notices(mac, "pm-appa"), [], "and no pane is told of a Run that does not exist");

	look(mac);
	assert.deepEqual(started(mac), ["appa-1.1"], "and a later look never starts it");
});

void test("factory unqueue takes back the start it can name beside a resume Archon cannot name, names the resume and ends nonzero", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	const failed = "44444444-4444-4444-4444-444444444444";
	mac.runs([otherRun(), { id: failed, status: "failed", workflow_name: "factory-build", user_message: "pm-appa · appa-1.1", working_path: appa }]);
	build(mac, appa, "appa-1.1");
	// Asked for while Archon cannot say what the failed Run was started with, so the queued resume
	// names no Bead yet, as bin/run-slots leaves it then.
	mac.stand("archon-broken-args", "workflow get");
	ask(mac, ["resume", failed], { folder: appa });
	const queued = requestsOnDisk(mac);
	assert.ok(queued.some((each) => each.description === "factory-build Run for Bead appa-1.1"), "an ordinary start waits beside the resume");
	assert.equal(queued.find((each) => each.description === "resume of Run 44444444")?.bead, "", "the resume waits holding no Bead");

	const result = mac.run("factory", ["unqueue", "appa-1.1"]);

	assert.notEqual(result.status, 0, "the resume Archon cannot name keeps the command from reporting success");
	assert.match(result.stderr, /took out of the queue: factory-build Run for Bead appa-1\.1/, "the start it can name was taken back");
	assert.match(result.stderr, /resume of Run 44444444 could not be told whose it is/, "and the resume is named");
	assert.doesNotMatch(result.stderr, /no start for Bead appa-1\.1 is waiting/, "it never says no start for the Bead waits while the resume might be its");
	assert.deepEqual(requestsOnDisk(mac).map((each) => each.description), ["resume of Run 44444444"], "only the unnamed resume still waits");

	const again = mac.run("factory", ["unqueue", "appa-1.1"]);

	assert.notEqual(again.status, 0, "a second call ends nonzero too");
	assert.match(again.stderr, /resume of Run 44444444 could not be told whose it is/, "naming the same resume again");
	assert.doesNotMatch(again.stderr, /no start for Bead appa-1\.1 is waiting/, "and still never says no start for the Bead waits");
});

void test("a waiting resume of a Run Archon does not have is refused, and the next request still starts", () => {
	const { mac, appa } = oneWaiting();
	mac.run("factory", ["pause"]);
	ask(mac, ["resume", "44444444-4444-4444-4444-444444444444"], { folder: appa, env: { FACTORY_PM_AGENT: "pm-appa" } });
	setPriority(appa, "appa-1.1", 4);
	mac.unpause();
	mac.stand("archon-refuses", "44444444-4444-4444-4444-444444444444");
	assert.deepEqual(goInTurn(mac), ["resume", "appa-1.1"]);
	assert.match(notices(mac, "pm-appa")[0] ?? "", /Archon never started resume of Run 44444444/);
});

void test("a running Run whose owner is unreachable counts while its last activity is under ten minutes old", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	mac.runs([{ ...otherRun(), owner: "unreachable", last_activity_at: isoMinutesAgo(5) }]);
	assert.match(build(mac, appa, "appa-1.1"), /queued for a free Run slot/);
	assert.deepEqual(started(mac), []);
});

void test("a running Run whose owner is unreachable no longer counts once nothing in it has moved for ten minutes", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	mac.runs([{ ...otherRun(), owner: "unreachable", last_activity_at: isoMinutesAgo(20) }]);
	assert.match(build(mac, appa, "appa-1.1"), /started factory-build Run for Bead appa-1\.1/);
	assert.deepEqual(started(mac), ["appa-1.1"], "the dead Run gave its place back");
});

void test("a pending Run counts as building while its last activity is under ten minutes old", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	mac.runs([{ ...otherRun("pending"), last_activity_at: isoMinutesAgo(5) }]);
	assert.match(build(mac, appa, "appa-1.1"), /queued for a free Run slot/);
	assert.deepEqual(started(mac), []);
});

void test("a pending Run no longer counts once nothing in it has moved for ten minutes", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	mac.runs([{ ...otherRun("pending"), last_activity_at: isoMinutesAgo(20) }]);
	assert.match(build(mac, appa, "appa-1.1"), /started factory-build Run for Bead appa-1\.1/);
	assert.deepEqual(started(mac), ["appa-1.1"], "the dead pending Run gave its place back");
});

void test("a running Run whose owner is reachable counts however long nothing in it has moved", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	mac.runs([{ ...otherRun(), owner: "reachable", last_activity_at: isoMinutesAgo(60 * 24) }]);
	assert.match(build(mac, appa, "appa-1.1"), /queued for a free Run slot/);
	assert.deepEqual(started(mac), []);
});

/** The limit the hang tests give a start, in place of two minutes. */
const startLimit = { FACTORY_RUN_START_TIMEOUT_SECONDS: "2" };

void test("a start Archon hangs on is ended at the limit and counts as accepted when the Run exists, and the lock is free again", async () => {
	const { mac, appa } = oneWaiting();
	// The start records its Run but prints no acceptance: only the question after the limit finds it.
	mac.stand("archon-hang-start", "silent");
	look(mac, startLimit);
	await assertHangEnded(mac);

	assert.deepEqual(waiting(mac), [], "the request leaves the list");
	assert.deepEqual(started(mac), ["appa-1.1"], "Archon was asked once");
	assert.deepEqual(notices(mac, "pm-appa"), [], "the begun start leaves no line");

	clearHang(mac);
	mac.runs([]);
	assert.match(build(mac, appa, "appa-1.2"), /started factory-build Run for Bead appa-1\.2/, "the lock the hung look held is free");
});

void test("a start Archon hangs on is ended at the limit and refused with one Notice when no Run exists, and the lock is free again", async () => {
	const { mac, appa } = oneWaiting();
	mac.stand("archon-hang-start", "unanswered");
	look(mac, startLimit);
	await assertHangEnded(mac);

	assert.deepEqual(waiting(mac), [], "the request leaves the list like a refused one");
	assert.deepEqual(started(mac), ["appa-1.1"], "Archon was asked once");
	const told = notices(mac, "pm-appa");
	assert.equal(told.length, 1, told.join("\n"));
	assert.match(told[0], /Archon never started factory-build Run for Bead appa-1\.1 .*Archon did not answer within two minutes/);

	clearHang(mac);
	mac.runs([]);
	assert.match(build(mac, appa, "appa-1.2"), /started factory-build Run for Bead appa-1\.2/, "the lock the hung look held is free");
});

void test("a start Archon hangs on is ended at the limit and the request stays when Archon does not say whether the Run exists", async () => {
	const { mac } = oneWaiting();
	mac.stand("archon-hang-start", "unanswered");
	// The look's question after the limit is the one list Archon no longer answers.
	mac.stand("archon-broken-after-start", "runs --all --limit");
	look(mac, startLimit);
	await assertHangEnded(mac);

	assert.deepEqual(waitingBeads(mac), ["appa-1.1"], "the request stays for the next look");
	assert.deepEqual(started(mac), ["appa-1.1"], "Archon was asked once");
	assert.deepEqual(notices(mac, "pm-appa"), [], "no refusal is told of a start Archon may have accepted");

	clearHang(mac);
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken-after-start"));
	look(mac);
	assert.deepEqual(waiting(mac), [], "once Archon answers, the next look starts it");
	assert.deepEqual(started(mac), ["appa-1.1", "appa-1.1"]);
});

void test("resuming a running Run whose owner is unreachable resumes it instead of taking it for building again", () => {
	const mac = withPlaces(1);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	const dead = "22222222-2222-2222-2222-222222222222";
	mac.runs([{ id: dead, status: "running", user_message: "pm-appa · appa-1.1", owner: "unreachable", last_activity_at: isoMinutesAgo(20) }]);

	const said = ask(mac, ["resume", dead], { folder: appa });

	assert.match(said, /started resume of Run 22222222 as Run 22222222-2222-2222-2222-222222222222, holding a Run slot/);
	assert.deepEqual(started(mac), ["resume"], "Archon was asked to resume it, not passed over as already building");
	assert.deepEqual(waiting(mac), []);
});

void test("two waiting starts with the same message in different Workflows both start, each in its own Workflow", () => {
	const mac = withPlaces(2);
	const appa = mac.project("appa", { beads: [piece("appa-1.1", 2, "appa-root")] });
	mac.run("factory", ["pause"]);
	build(mac, appa, "appa-1.1");
	ask(mac, ["run", "factory-research", "pm-appa · appa-1.1"], { folder: appa });
	mac.unpause();
	mac.runs([]);
	look(mac);
	look(mac);
	assert.deepEqual(waiting(mac), []);
	const workflows = mac.log("archon").split("\n").filter(Boolean).map((line) => promised<Array<string>>(line)).filter((args) => args[1] === "run").map((args) => args.find((each) => each.startsWith("factory-")));
	assert.deepEqual(workflows, ["factory-build", "factory-research"], "neither start was taken for the other");
});
