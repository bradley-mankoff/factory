/**
 * bin/keep-awake, one look at a time as its login job makes it, on a person's home with the stand-in
 * Archon, pmset and caffeinate, and beside the real bin/full-check. Its job is in the install tests.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { factoryHome, pmsetSays, promised, root } from "./fixtures/factory-home.ts";
import type { ArchonRun, Home } from "./fixtures/factory-home.ts";

type Hold = { pid: number; seconds: number };

/** The caffeinate processes a home's looks left running. */
const holds = (mac: Home): Array<Hold> => {
	const program = `${join(dirname(mac.home), "bin", "caffeinate")} -i -t `;

	return execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" }).split("\n").filter((line) => line.includes(program))
		.map((line) => ({ pid: Number.parseInt(line, 10), seconds: Number(line.split(program)[1]) }));
};

const pause = (): Promise<void> => new Promise((resolve) => {setTimeout(resolve, 20);});

/** The holds once there are this many: one that was told to end takes a moment to go. */
const settled = async (mac: Home, count: number): Promise<Array<Hold>> => {
	for (let tries = 0; tries < 250 && holds(mac).length !== count; tries += 1) {await pause();}

	const found = holds(mac);
	assert.equal(found.length, count, "the caffeinate processes standing");

	return found;
};

const homes: Array<Home> = [];

after(() => {
	for (const hold of homes.flatMap(holds)) {process.kill(hold.pid, "SIGKILL");}
});

const home = (): Home => {
	const mac = factoryHome();
	mac.project("appa");
	mac.runs([]);
	homes.push(mac);

	return mac;
};

/** One look. Archon is asked at every look, unless the test is about how often it is asked. */
const look = (mac: Home, env: NodeJS.ProcessEnv = {}): void => {
	const answer = mac.run("keep-awake", [], { env: { FACTORY_KEEP_AWAKE_ASK_SECONDS: "0", ...env } });
	assert.equal(answer.status, 0, answer.stderr);
};

const aRun = (status: string): ArchonRun => ({ id: "11111111-1111-1111-1111-111111111111", status, workflow_name: "factory-research", user_message: "pm-appa · appa-1" });

for (const status of ["running", "pending"]) {
	void test(`with one ${status} Run, looks keep one caffeinate -i standing`, async () => {
		const mac = home();
		mac.runs([aRun(status)]);

		look(mac);
		const [first] = await settled(mac, 1);
		look(mac);
		look(mac);
		const [later] = await settled(mac, 1);

		assert.notEqual(later?.pid, first?.pid, "a later look renews the hold");
	});
}

void test("a hold ends by itself within a few minutes, and not before the next looks", async () => {
	const mac = home();
	mac.runs([aRun("running")]);

	look(mac);
	const [hold] = await settled(mac, 1);

	assert.ok(hold !== undefined && hold.seconds >= 90 && hold.seconds <= 300, `-t ${hold?.seconds}`);
});

for (const [name, runs] of [["only a paused Run", [aRun("paused")]], ["nothing going", []]] as const) {
	void test(`with ${name}, a look gives the hold back`, async () => {
		const mac = home();
		mac.runs([aRun("running")]);
		look(mac);
		await settled(mac, 1);

		mac.runs([...runs]);
		look(mac);

		await settled(mac, 0);
	});
}

void test("Archon is asked which Runs are going at most once in two minutes", () => {
	const mac = home();
	look(mac, { FACTORY_KEEP_AWAKE_ASK_SECONDS: "" });
	const asked = mac.log("archon");
	look(mac, { FACTORY_KEEP_AWAKE_ASK_SECONDS: "" });

	assert.notEqual(asked, "");
	assert.equal(mac.log("archon"), asked);
});

void test("while Archon cannot say which Runs are going, the hold is left to run out by itself", async () => {
	const mac = home();
	mac.runs([aRun("running")]);
	look(mac);
	const [held] = await settled(mac, 1);

	mac.stand("archon-broken", "");
	look(mac);

	assert.deepEqual(await settled(mac, 1), [held], "neither given back nor renewed");
});

/** Starts the real bin/full-check on a check that lasts until `release` is written. */
const fullCheck = (mac: Home, release: string) => {
	const began = `${release}-began`;
	const child = spawn(join(root, "bin", "full-check"), ["checks", `touch '${began}'; while [ ! -e '${release}' ]; do sleep 0.05; done`], { cwd: mac.home, env: mac.env });
	let said = "";
	child.stderr.on("data", (chunk: Buffer) => {said += chunk.toString();});
	child.stdout.resume();

	return {
		began: async () => { while (!existsSync(began)) {await pause();} },
		waiting: async () => { while (!said.includes("waiting for a free slot")) {await pause();} },
		ended: new Promise((resolve) => {child.once("exit", resolve);}),
	};
};

void test("with no Run going, a full check that runs, and one that waits for its turn, keep the Mac held", async (context) => {
	const mac = home();
	mac.profile("FULL_CHECKS=1\n");
	const first = join(mac.home, "release-first");
	const second = join(mac.home, "release-second");
	context.after(() => {for (const release of [first, second]) {writeFileSync(release, "");}});
	const running = fullCheck(mac, first);
	await running.began();
	const waiting = fullCheck(mac, second);
	await waiting.waiting();

	look(mac);
	await settled(mac, 1);

	writeFileSync(first, "");
	await waiting.began();
	look(mac);
	await settled(mac, 1);

	writeFileSync(second, "");
	await Promise.all([running.ended, waiting.ended]);
	look(mac);
	await settled(mac, 0);
});

/** Takes the lock on a file and lets it go, as a starting check does, until `stop` exists; then prints how often it found it held. */
const prober = `
import fcntl, os, sys
slot, stop = sys.argv[1:]
held = 0
print("probing", flush=True)
with open(slot) as handle:
    while not os.path.exists(stop):
        for _ in range(1000):
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                fcntl.flock(handle, fcntl.LOCK_UN)
            except OSError:
                held += 1
print(held)
`;

void test("a look takes no full-check slot", async (context) => {
	const mac = home();
	// A real check leaves the slot's file, free now.
	assert.equal(mac.run("full-check", ["checks", "true"]).status, 0);
	const stop = join(mac.home, "stop");
	context.after(() => {writeFileSync(stop, "");});
	const probe = spawn("python3", ["-c", prober, join(mac.factory, "check-slots", "slot-1.lock"), stop], { stdio: ["ignore", "pipe", "inherit"] });
	let said = "";
	const probing = new Promise((resolve) => {probe.stdout.once("data", resolve);});
	probe.stdout.on("data", (chunk: Buffer) => {said += chunk.toString();});
	await probing;

	// A lock taken and let go at once is open to the probe for microseconds, so several looks give it several chances.
	for (let looks = 0; looks < 6; looks += 1) {look(mac);}

	writeFileSync(stop, "");
	await new Promise((resolve) => {probe.once("close", resolve);});

	assert.equal(said, "probing\n0\n", "the probe never found the slot held");
});

void test("a look whose new hold cannot start leaves the one standing, so a hold is never ended before the next begins", async () => {
	const mac = home();
	mac.runs([aRun("running")]);
	look(mac);
	const [standing] = await settled(mac, 1);
	// A PATH with no real caffeinate on it, and a stand-in that cannot be started.
	const python = join(mac.home, "python-only");
	mkdirSync(python);
	symlinkSync(execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim(), join(python, "python3"));
	const bin = join(dirname(mac.home), "bin");
	rmSync(join(bin, "caffeinate"));
	writeFileSync(join(bin, "caffeinate"), "#!/nonexistent\n", { mode: 0o755 });

	const answer = mac.run("keep-awake", [], { env: { PATH: `${bin}:${python}:/bin`, FACTORY_KEEP_AWAKE_ASK_SECONDS: "0" } });

	assert.match(answer.stderr, /caffeinate/, "the new hold could not be started");
	assert.deepEqual(holds(mac), [standing]);
});

void test("a hold is caffeinate against idle sleep alone, and the battery is read with pmset -g batt", async () => {
	const mac = home();
	mac.runs([aRun("running")]);

	look(mac);
	await settled(mac, 1);

	while (mac.log("caffeinate") === "") {await pause();}

	assert.match(mac.log("caffeinate"), /^-i -t \d+\n$/);
	assert.equal(mac.log("pmset"), "-g batt\n");
});

for (const [name, says] of [
	["charging", pmsetSays("AC Power", "12%; charging; 2:10 remaining")],
	["on battery at 80%", pmsetSays("Battery Power", "80%; discharging; 5:02 remaining")],
	["on battery at 20%", pmsetSays("Battery Power", "20%; discharging; 1:04 remaining")],
	["on a Mac without a battery", pmsetSays("AC Power")],
	["with an answer that cannot be read", "pmset: error\n"],
] as const) {
	void test(`${name}, a look keeps the Mac held`, async () => {
		const mac = home();
		mac.runs([aRun("running")]);
		look(mac);
		const [before] = await settled(mac, 1);

		mac.stand("pmset-batt", says);
		look(mac);
		const after = await settled(mac, 1);

		assert.ok(after.every((hold) => hold.pid !== before?.pid), "renewed, never just left");
	});
}

const low = pmsetSays("Battery Power", "19%; discharging; 1:00 remaining");

const OTHER = "22222222-2222-2222-2222-222222222222";

const twoRunning = [aRun("running"), { ...aRun("running"), id: OTHER }];

/** What Archon was asked to do with a Run, each call by the verb and the Run's id. */
const asked = (mac: Home, verb: "pause" | "resume"): Array<string> =>
	mac.log("archon").split("\n").filter(Boolean).map((line) => promised<Array<string>>(line)).filter((args) => args[1] === verb && !args.includes("--help"))
		.map((args) => args[2] ?? "").sort();

/** The Runs as the stand-in Archon holds them now. */
const runsNow = (mac: Home): Array<ArchonRun> => promised<Array<ArchonRun>>(readFileSync(join(dirname(mac.home), "stand-ins", "runs.json"), "utf8"));

/** The step of each Run named ends: a Run that was asked to pause is paused for it, as Archon does. */
const stepEnds = (mac: Home, ...ids: Array<string>): void => {
	mac.runs(runsNow(mac).map((run) => ids.includes(run.id) && run.metadata?.operator_pause ? { ...run, status: "paused", metadata: { ...run.metadata, pause_cause: "operator" } } : run));
};

/** Puts the installed `archon` command's rule before the stand-in: a resume goes through the Run queue. */
const queued = (mac: Home): void => {
	const bin = join(dirname(mac.home), "bin");
	const real = join(bin, "archon-itself");
	renameSync(join(bin, "archon"), real);
	writeFileSync(join(bin, "archon"), `#!/bin/sh
[ "$1 $2" != "workflow resume" ] || exec "${join(root, "bin", "run-slots")}" -- "${real}" "$@"
exec "${real}" "$@"
`, { mode: 0o755 });
};

/** A Mac with two Runs going whose battery has fallen under 20%, after one look. */
const runDown = (): Home => {
	const mac = home();
	queued(mac);
	mac.runs(twoRunning);
	mac.stand("pmset-batt", low);
	look(mac);

	return mac;
};

void test("on battery at 19% each running Run is asked to pause once, and the Mac stays held until both are paused", async () => {
	const mac = runDown();
	look(mac);
	look(mac);
	await settled(mac, 1);

	stepEnds(mac, aRun("running").id);
	look(mac);
	await settled(mac, 1);
	stepEnds(mac, OTHER);
	look(mac);

	await settled(mac, 0);
	assert.deepEqual(asked(mac, "pause"), [aRun("running").id, OTHER]);
});

void test("on a low battery a full check that runs does not keep the Mac held", async (context) => {
	const mac = home();
	const release = join(mac.home, "release");
	context.after(() => {writeFileSync(release, "");});
	const running = fullCheck(mac, release);
	await running.began();
	look(mac);
	await settled(mac, 1);

	mac.stand("pmset-batt", low);
	look(mac);

	await settled(mac, 0);
	writeFileSync(release, "");
	await running.ended;
});

void test("a battery that has just fallen low has the Runs asked at once, however recently Archon was", () => {
	const mac = home();
	mac.runs(twoRunning);
	look(mac, { FACTORY_KEEP_AWAKE_ASK_SECONDS: "" });

	mac.stand("pmset-batt", low);
	look(mac, { FACTORY_KEEP_AWAKE_ASK_SECONDS: "" });

	assert.deepEqual(asked(mac, "pause"), [aRun("running").id, OTHER]);
});

void test("with a Run that does not pause, the hold is given back after five minutes", async () => {
	const mac = home();
	mac.runs([aRun("running")]);
	mac.stand("pmset-batt", low);
	look(mac, { FACTORY_KEEP_AWAKE_NOW: "1000" });
	look(mac, { FACTORY_KEEP_AWAKE_NOW: "1299" });
	await settled(mac, 1);

	look(mac, { FACTORY_KEEP_AWAKE_NOW: "1300" });

	await settled(mac, 0);
});

for (const [name, says] of [
	["with power connected", pmsetSays("AC Power", "12%; charging; 2:10 remaining")],
	["on battery at 20%", pmsetSays("Battery Power", "20%; discharging; 1:04 remaining")],
] as const) {
	void test(`${name}, each Run paused for the battery is resumed once through the Run queue`, () => {
		const mac = runDown();
		stepEnds(mac, aRun("running").id, OTHER);
		// A paused Factory keeps a resume that went through the queue waiting.
		writeFileSync(join(mac.factory, "paused"), "for the night\n");

		mac.stand("pmset-batt", says);
		look(mac);
		look(mac);

		assert.deepEqual(asked(mac, "resume"), [], "held in the queue");
		mac.unpause();

		for (let looks = 0; looks < 3; looks += 1) {mac.run("run-slots", ["--", join(dirname(mac.home), "bin", "archon-itself"), "factory", "look"], { env: { FACTORY_RUN_SPACING_SECONDS: "0" } });}

		look(mac);
		assert.deepEqual(asked(mac, "resume"), [aRun("running").id, OTHER]);
	});
}

void test("a Run whose pause takes effect only after the power is back is resumed once it is seen paused", () => {
	const mac = runDown();
	mac.stand("pmset-batt", pmsetSays("AC Power"));
	look(mac);
	assert.deepEqual(asked(mac, "resume"), [], "still running");

	stepEnds(mac, OTHER);
	look(mac);
	look(mac);

	assert.deepEqual(asked(mac, "resume"), [OTHER]);
});

void test("a Run that ended or was cancelled meanwhile is forgotten", () => {
	const mac = runDown();
	stepEnds(mac, aRun("running").id, OTHER);
	const paused = runsNow(mac);
	mac.runs([{ ...aRun("cancelled") }]);
	mac.stand("pmset-batt", pmsetSays("AC Power"));
	look(mac);

	// Had they been kept, a Run seen paused under the program's name would be resumed.
	mac.runs(paused);
	look(mac);

	assert.deepEqual(asked(mac, "resume"), []);
});

void test("a Run waiting at a Human gate and a Run paused by somebody else are neither paused nor resumed", () => {
	const mac = home();
	queued(mac);
	const gate = { ...aRun("paused"), question: "Land it?" };
	const theirs = { ...aRun("paused"), id: OTHER, metadata: { pause_cause: "operator", operator_pause: { requested: { by: { declared: "em-appa" } } } } };
	mac.runs([gate, theirs]);

	mac.stand("pmset-batt", low);
	look(mac);
	mac.stand("pmset-batt", pmsetSays("AC Power"));
	look(mac);

	assert.deepEqual([asked(mac, "pause"), asked(mac, "resume")], [[], []]);
});

void test("a Run asked to pause that somebody else then paused stays as it is", () => {
	const mac = runDown();
	mac.runs(runsNow(mac).map((run) => ({ ...run, status: "paused", metadata: { pause_cause: "operator", operator_pause: { requested: { by: {} } } } })));

	mac.stand("pmset-batt", pmsetSays("AC Power"));
	look(mac);

	assert.deepEqual(asked(mac, "resume"), []);
});

void test("a power that cannot be read resumes nothing", () => {
	const mac = runDown();
	stepEnds(mac, aRun("running").id, OTHER);

	mac.stand("pmset-batt", "pmset: error\n");
	look(mac);

	assert.deepEqual(asked(mac, "resume"), []);
});

for (const [name, said] of [["absent", null], ["standing", "for the night\n"]] as const) {
	void test(`the paused file of factory pause, ${name}, is left so by running down and going on`, () => {
		const mac = runDown();
		const file = join(mac.factory, "paused");

		if (said !== null) {writeFileSync(file, said);}

		look(mac);

		stepEnds(mac, aRun("running").id, OTHER);
		mac.stand("pmset-batt", pmsetSays("AC Power"));
		look(mac);

		assert.equal(existsSync(file) ? readFileSync(file, "utf8") : null, said);
	});
}

void test("a resume Archon refuses is told to the Run's Manager, once", () => {
	const mac = runDown();
	stepEnds(mac, OTHER);
	mac.stand("archon-refuses", OTHER);

	mac.stand("pmset-batt", pmsetSays("AC Power"));
	look(mac);
	look(mac);

	assert.deepEqual(asked(mac, "resume"), [OTHER]);
	assert.match(readFileSync(join(mac.factory, "notices", "pm-appa.md"), "utf8"), /could not be resumed and stays paused: .*refuses/);
});

void test("a Run in a worktree of its own is resumed from the project's main checkout, where its settings are", () => {
	const mac = home();
	queued(mac);
	const checkout = mac.project("appa");
	const worktree = join(mac.home, "run-worktree");
	mac.git(checkout, "worktree", "add", "-q", "--detach", worktree);
	const run = { ...aRun("running"), working_path: worktree };
	mac.runs([run]);
	mac.stand("pmset-batt", low);
	look(mac);
	stepEnds(mac, run.id);

	mac.stand("pmset-batt", pmsetSays("AC Power"));
	look(mac);

	const resumed = promised<{ folder: string }>(readFileSync(join(dirname(mac.home), "stand-ins", `started-${run.id}.json`), "utf8"));
	assert.equal(resumed.folder, realpathSync(checkout));
});
