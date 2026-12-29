/**
 * The upkeep turn (factory_core/upkeep.py): what an install waits for, when it holds starts back, and
 * what happens when something cuts across it. The installer here is a stand-in that says what a real one
 * says of itself; the real one is asked in tests/factory-update.test.ts, on a whole installed Mac. Starts
 * are made by the real bin/run-slots, through the stand-in Archon.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised, root } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";

/** A person's home where a waiting turn looks again after a moment, and not after ten seconds. */
const quickHome = (): Home => {
	const mac = factoryHome();
	mac.env.FACTORY_UPKEEP_LOOK_SECONDS = "0.1";

	return mac;
};

/** Makes the installed release's own installer, which the `apply` job runs, do this and count its calls, and
 * say why it needs the Mac to itself where it does. */
const installerDoes = (mac: Home, script: string, whyAlone = ""): void => {
	const folder = join(mac.factory, "release", "scripts");
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "install.sh"), `#!/bin/sh\n[ "$1" != --beside-runs ] || { echo "${whyAlone}"; exit 0; }\necho ran >> "$STAND_INS/installer.log"\n${script}\n`, { mode: 0o755 });
};

/** What an installer says that brings another Archon. */
const anotherArchon = "it brings another Archon";

/** A release tree in the Mac's local source, whose installer logs the version it installed and
 * records it, as a real one does through the version its caller passes it. */
const releaseTree = (mac: Home, version: string, whyAlone: string): void => {
	const folder = join(mac.home, "releases", version, "scripts");
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "install.sh"), [
		"#!/bin/sh",
		`if [ "$1" = --beside-runs ]; then echo "${whyAlone}"; exit 0; fi`,
		`echo installed-${version} >> "$STAND_INS/installer.log"`,
		`printf '{"version":"%s","source":"%s"}\n' "$FACTORY_VERSION" "$FACTORY_SOURCE" > "$HOME/.local/share/factory/version.json"`,
		"",
	].join("\n"), { mode: 0o755 });
	writeFileSync(join(mac.factory, "version.json"), JSON.stringify({ version: "1.0", source: join(mac.home, "releases") }));
};

const held = (mac: Home): boolean => existsSync(join(mac.factory, "run-queue.held"));

/** Has bin/run-slots ask for a start that Archon takes a second and a half to accept, and returns once Archon has
 * been handed it. `answered` ends when the call has its answer. */
const startHandedOver = async (mac: Home): Promise<{ answered: Promise<unknown> }> => {
	mac.stand("archon-slow", "1.5");
	const archon = join((mac.env.PATH ?? "").split(":")[0] ?? "", "archon");
	const call = spawn(join(root, "bin", "run-slots"), ["--", archon, "workflow", "run", "factory-build", "pm-app · app-1.1"], { cwd: mac.home, env: mac.env, stdio: "ignore" });
	const answered = new Promise((resolve) => {call.on("close", resolve);});
	await until(() => mac.log("archon").includes('"workflow", "run"'), "handed the start to Archon");

	return { answered };
};

/** What the Runs that are going, paused or about to go are, by their states. */
const runsAre = (mac: Home, ...states: Array<string>): void => {mac.runs(states.map((status, index) => ({ id: `run-${index + 1}`, status })));};

type Said = { waiting: Array<string>; waits_for: Record<string, { runs: number | null; why: string }>; running: string };

const asJson = (mac: Home): Said => promised<Said>(mac.run("factory", ["upkeep", "--json"]).stdout);

const timesInstalled = (mac: Home): number => mac.log("installer").split("\n").filter(Boolean).length;

const until = async (holds: () => boolean, what: string): Promise<void> => {
	for (let tries = 0; tries < 200 && !holds(); tries += 1) {
		await new Promise((resolve) => {setTimeout(resolve, 50);});
	}

	assert.ok(holds(), what);
};

const upkeep = (mac: Home): string => mac.run("factory", ["upkeep"]).stdout;

void test("upkeep that a restart of the Mac cut short is done at the next login", async () => {
	const mac = quickHome();
	installerDoes(mac, "exit 0");
	writeFileSync(join(mac.factory, "upkeep.json"), JSON.stringify({ waiting: ["apply"], running: "update", ended: {} }));

	mac.run("gm-login");
	await until(() => /apply done/.test(existsSync(join(mac.factory, "upkeep.json")) ? upkeep(mac) : ""), "did what waited");
	assert.equal(timesInstalled(mac), 1);
	assert.doesNotMatch(upkeep(mac), /running/, "a job that died with the Mac is not named as running");
	assert.equal(existsSync(join(mac.factory, "run-queue.held")), false, "new builds may start again");
});

void test("a job asked for while a turn runs joins that turn, and a failed one is kept for the catch-up", async () => {
	const mac = quickHome();
	const factory = join(import.meta.dirname, "..", "bin", "factory");
	installerDoes(mac, `[ "$(wc -l < "$STAND_INS/installer.log")" -gt 1 ] || { "${factory}" upkeep apply; exit 0; }\necho "the disk is full" >&2\nexit 1`);

	mac.run("factory", ["upkeep", "apply"]);
	await until(() => timesInstalled(mac) === 2 && /apply failed/.test(upkeep(mac)), "ran it again for the second asking");
	assert.match(upkeep(mac), /the disk is full/);
	assert.match(readFileSync(join(mac.factory, "news.jsonl"), "utf8"), /upkeep 'apply' failed: the disk is full/);
});

void test("an install goes in at once with one Run going and one paused, and starts are held back only while it runs", async () => {
	const mac = quickHome();
	runsAre(mac, "running", "paused");
	installerDoes(mac, 'cp "$HOME/.local/share/factory/run-queue.held" "$STAND_INS/held-meanwhile.log"');

	assert.match(mac.run("factory", ["upkeep", "apply"]).stdout, /goes in now|apply done/);
	await until(() => /apply done/.test(upkeep(mac)), "done with both Runs still there");
	assert.match(mac.log("held-meanwhile"), /upkeep is running: apply/, "no start began under the installer");
	await until(() => !held(mac), "starts go again");
});

void test("an install that needs the Mac to itself holds starts back while going Runs alone are in its way, and goes in once they have ended", async () => {
	const mac = quickHome();
	runsAre(mac, "running", "pending");
	installerDoes(mac, "exit 0", anotherArchon);

	assert.match(mac.run("factory", ["upkeep", "apply"]).stdout, /waits until 2 Runs have ended, going and paused ones, because it brings another Archon/);
	await until(() => held(mac), "holds starts back");
	assert.equal(timesInstalled(mac), 0);

	runsAre(mac);
	await until(() => /apply done/.test(upkeep(mac)), "went in");
	assert.equal(held(mac), false, "starts go again");
});

void test("while a paused Run is in the way of an install that needs the Mac to itself, no start is held back though others are going", async () => {
	const mac = quickHome();
	runsAre(mac, "running");
	installerDoes(mac, "exit 0", anotherArchon);
	mac.run("factory", ["upkeep", "apply"]);
	await until(() => held(mac), "holds starts back while a going Run alone is in the way");

	runsAre(mac, "running", "paused");
	await until(() => !held(mac), "lets them go");

	for (let look = 0; look < 20; look += 1) {
		await new Promise((resolve) => {setTimeout(resolve, 50);});
		assert.equal(held(mac), false, "and never holds them again meanwhile");
	}

	runsAre(mac, "paused");
	assert.match(upkeep(mac), /waiting: apply/);
	assert.equal(timesInstalled(mac), 0);
	mac.run("factory", ["upkeep", "cancel"]);
});

const longAgo = "2026-01-01T00:00:00.000Z";

for (const { what, run } of [
	{ what: "a running Run whose process was killed", run: { id: "run-2", status: "running", owner: "unreachable", last_activity_at: longAgo } },
	{ what: "a pending Run whose process was killed", run: { id: "run-2", status: "pending", last_activity_at: longAgo } },
]) {
	void test(`while ${what} is in the way of an install that needs the Mac to itself, no start is held back, and the install still waits for it`, async () => {
		const mac = quickHome();
		const going = { id: "run-1", status: "running", last_activity_at: longAgo };
		mac.runs([going]);
		installerDoes(mac, "exit 0", anotherArchon);
		mac.run("factory", ["upkeep", "apply"]);
		await until(() => held(mac), "holds starts back while a living Run alone is in the way, however long ago it moved");

		mac.runs([going, run]);
		await until(() => !held(mac), "lets them go");
		mac.runs([run]);
		await until(() => asJson(mac).waits_for.apply?.runs === 1, "looked again");
		assert.equal(held(mac), false);
		assert.equal(timesInstalled(mac), 0, "the dead Run can still be resumed, on the version it started with");

		mac.runs([]);
		await until(() => /apply done/.test(upkeep(mac)), "went in once it was cancelled");
	});
}

void test("while an install waits for a paused Run, another that can go in beside it does so at once", async () => {
	const mac = quickHome();
	runsAre(mac, "paused");
	mac.env.FACTORY_UPKEEP_LOOK_SECONDS = "10";
	releaseTree(mac, "1.1", anotherArchon);
	assert.match(mac.run("factory", ["update"]).stdout, /release 1\.1 waits until 1 Run has ended/);

	installerDoes(mac, "exit 0");
	mac.run("factory", ["upkeep", "apply"]);
	await until(() => /apply done/.test(upkeep(mac)), "went in before the next look, which is a minute away");
	assert.match(upkeep(mac), /waiting: update waits until 1 Run has ended/);
	mac.run("factory", ["upkeep", "cancel"]);
});

void test("the installer does not begin while Archon has not answered a start that began before it", async () => {
	const mac = quickHome();
	const { answered } = await startHandedOver(mac);
	installerDoes(mac, 'cp "$STAND_INS/runs.json" "$STAND_INS/runs-meanwhile.log"');
	mac.run("factory", ["upkeep", "apply"]);
	await until(() => /apply done/.test(upkeep(mac)), "went in once Archon had accepted it");
	assert.match(mac.log("runs-meanwhile"), /app-1\.1/, "Archon listed the Run before the installer began");
	await answered;
});

void test("a start that Archon accepts while an install waits for the Mac is one more Run in its way", async () => {
	const mac = quickHome();
	const { answered } = await startHandedOver(mac);
	installerDoes(mac, "exit 0", anotherArchon);
	mac.run("factory", ["upkeep", "apply"]);
	await answered;
	assert.equal(asJson(mac).waits_for.apply.runs, 1);
	assert.equal(timesInstalled(mac), 0);
	mac.run("factory", ["upkeep", "cancel"]);
});

void test("factory upkeep --json says how many Runs a waiting job waits for, and null while Archon does not say", async () => {
	const mac = quickHome();
	runsAre(mac, "running", "paused", "running");
	installerDoes(mac, "exit 0", anotherArchon);
	mac.run("factory", ["upkeep", "apply"]);
	assert.deepEqual(asJson(mac).waits_for, { apply: { runs: 3, why: anotherArchon } });

	mac.stand("archon-broken", "");
	await until(() => asJson(mac).waits_for.apply.runs === null, "says that it is not known");
	assert.equal(timesInstalled(mac), 0, "and takes no silence for an empty Mac");
	mac.run("factory", ["upkeep", "cancel"]);
	await until(() => Object.keys(asJson(mac).waits_for).length === 0, "waits for nothing once it is dropped");
});

void test("upkeep that waits for a build can be dropped, and then never runs", async () => {
	const mac = quickHome();
	installerDoes(mac, "exit 0", anotherArchon);
	runsAre(mac, "running");
	mac.run("factory", ["upkeep", "apply"]);
	await until(() => held(mac), "held new builds back while it waits");
	assert.equal(mac.run("factory", ["upkeep", "cancel"]).stdout, "dropped: apply\n");
	runsAre(mac);
	await until(() => !held(mac), "let new builds start again");
	assert.match(upkeep(mac), /no upkeep waits/);
	assert.equal(timesInstalled(mac), 0);
});

void test("a release that arrives while an update waits takes the waiting one's place, and installs", async () => {
	const mac = quickHome();
	runsAre(mac, "paused");
	releaseTree(mac, "1.1", anotherArchon);

	assert.match(mac.run("factory", ["update"]).stdout, /release 1\.1 waits until 1 Run has ended/);

	// A newer release, one that can go in beside Runs, appears while 1.1 still waits.
	releaseTree(mac, "1.2", "");
	assert.match(mac.run("factory", ["update"]).stdout, /release 1\.2/);

	// The installer writes its log line first and version.json after it, so the wait is for the later one.
	await until(() => readFileSync(join(mac.factory, "version.json"), "utf8").includes('"version":"1.2"'), "installed the newer release beside the paused Run");
	assert.doesNotMatch(mac.log("installer"), /installed-1\.1/, "the release that waited was never installed");
});

void test("an update whose newest release cannot be read yet keeps waiting, and installs once it can", async () => {
	const mac = quickHome();
	mkdirSync(join(mac.home, "releases"), { recursive: true });
	writeFileSync(join(mac.factory, "version.json"), JSON.stringify({ version: "1.0", source: join(mac.home, "releases") }));

	mac.run("factory", ["upkeep", "update"]);
	await until(() => asJson(mac).waits_for.update?.runs === null, "waits without a count");
	assert.match(upkeep(mac), /waiting: update/, "and is not dropped as failed");
	assert.match(upkeep(mac), /could not be read yet: factory: the release source at .* holds no release/, "and says why");

	releaseTree(mac, "1.1", "");
	await until(() => /update done/.test(upkeep(mac)), "installed once it could be read");
	assert.match(mac.log("installer"), /installed-1\.1/);
});

void test("an update that needs the Mac to itself lets starts go when its release cannot be read once going builds have ended, says why, and goes in when it can be read again", async () => {
	const mac = quickHome();
	runsAre(mac, "running");
	releaseTree(mac, "1.1", anotherArchon);

	assert.match(mac.run("factory", ["update"]).stdout, /release 1\.1 waits until 1 Run has ended, going and paused ones, because it brings another Archon/);
	await until(() => held(mac), "holds starts back while a going Run is in its way");

	// The source goes away, and the going Run ends.
	renameSync(join(mac.home, "releases"), join(mac.home, "releases-gone"));
	runsAre(mac);

	await until(() => !held(mac), "lets starts go when the release cannot be read once going builds have ended");

	for (let look = 0; look < 40; look += 1) {
		await new Promise((resolve) => {setTimeout(resolve, 50);});
		assert.equal(held(mac), false, `no hold stands between the looks (look ${look + 1})`);
	}

	assert.equal(mac.log("installer"), "", "and nothing was installed while the release could not be read");
	assert.match(upkeep(mac), /waiting: update waits, because its newest release could not be read yet: factory: the release source .*releases names no GitHub repo, so nothing was installed/);

	renameSync(join(mac.home, "releases-gone"), join(mac.home, "releases"));
	await until(() => /update done/.test(upkeep(mac)), "went in by itself once the release could be read again");
	assert.match(mac.log("installer"), /installed-1\.1/);
	await until(() => !held(mac), "starts go again after it went in");
});

void test("factory update --now installs at once while a turn holds the lock, as a turn begun by an earlier version asks it to", async () => {
	const mac = quickHome();
	runsAre(mac, "running");
	releaseTree(mac, "1.1", anotherArchon);

	// The lock a running turn holds: asking for a turn would wait on it for ever, so --now must not ask.
	const lockHeld = join(mac.home, "lock-held");

	const holder = spawn("python3", ["-c", `
import fcntl, sys, time
lock = open(sys.argv[1], "a+")
fcntl.flock(lock, fcntl.LOCK_EX)
open(sys.argv[2], "w").close()
time.sleep(60)
`, join(mac.factory, "upkeep.lock"), lockHeld], { stdio: "ignore" });

	try {
		await until(() => existsSync(lockHeld), "held the turn's lock");
		const updated = spawn(join(root, "bin", "factory"), ["update", "--now"], { env: mac.env, stdio: "pipe" });
		let said = "";
		updated.stdout.on("data", (chunk) => {said += String(chunk);});
		updated.stderr.on("data", (chunk) => {said += String(chunk);});
		const ended = new Promise((resolve) => {updated.on("close", resolve);});

		const status = await Promise.race([
			ended,
			new Promise((resolve) => {setTimeout(() => {resolve("still running");}, 15_000);}),
		]);

		assert.equal(status, 0, `--now ended while the lock was held: ${said}`);
		assert.match(said, /updated from 1\.0 to 1\.1/);
		assert.equal(timesInstalled(mac), 1);
		assert.match(upkeep(mac), /no upkeep waits/, "it asked for no turn");
	} finally {
		holder.kill("SIGKILL");
	}
});

void test("a refresh of extensions an earlier version left waiting is dropped, with no failure in the news", () => {
	const mac = quickHome();
	const failed = { at: "2026-12-26 17:00", worked: false, last_lines: ["an earlier failure"] };
	writeFileSync(join(mac.factory, "upkeep.json"), JSON.stringify({ waiting: ["extensions"], running: "extensions", ended: { extensions: failed } }));

	assert.equal(mac.run("factory", ["upkeep", "--turn"]).status, 0);
	assert.equal(upkeep(mac), "no upkeep waits\n");
	assert.equal(existsSync(join(mac.factory, "news.jsonl")), false, "no failure in the news");
});

void test("a refresh of extensions is no upkeep, so asking for one is refused with the usage", () => {
	const mac = quickHome();

	const asked = mac.run("factory", ["upkeep", "extensions"]);
	assert.notEqual(asked.status, 0);
	assert.equal(asked.stderr, "usage: factory upkeep [update|apply|cancel]\n");
	assert.equal(upkeep(mac), "no upkeep waits\n");
});
