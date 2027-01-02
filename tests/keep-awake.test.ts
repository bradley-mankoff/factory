/**
 * bin/keep-awake, one look at a time as its login job makes it, on a person's home with the stand-in
 * Archon, pmset and caffeinate, and beside the real bin/full-check. Its job is in the install tests.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { factoryHome, pmsetSays, root } from "./fixtures/factory-home.ts";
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

for (const [name, says, held] of [
	["charging", pmsetSays("AC Power", "12%; charging; 2:10 remaining"), 1],
	["on battery at 80%", pmsetSays("Battery Power", "80%; discharging; 5:02 remaining"), 1],
	["on battery at 20%", pmsetSays("Battery Power", "20%; discharging; 1:04 remaining"), 1],
	["on battery at 19%", pmsetSays("Battery Power", "19%; discharging; 1:00 remaining"), 0],
	["on a Mac without a battery", pmsetSays("AC Power"), 1],
	["with an answer that cannot be read", "pmset: error\n", 1],
] as const) {
	void test(`${name}, a look ${held ? "keeps the Mac held" : "gives the hold back"}`, async () => {
		const mac = home();
		mac.runs([aRun("running")]);
		look(mac);
		const [before] = await settled(mac, 1);

		mac.stand("pmset-batt", says);
		look(mac);
		const after = await settled(mac, held);

		assert.ok(after.every((hold) => hold.pid !== before?.pid), "renewed or given back, never just left");
	});
}
