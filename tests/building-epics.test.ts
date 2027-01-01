/**
 * The look for Epics being built (bin/run-slots and bin/watchdog both make it, through
 * factory_core/epics.py's `building_epics`): while no project's Beads have changed since the
 * last look read them, a look asks bd for no list of marked Epics, whichever program looked
 * first, because the last answer stands in a file in the Factory's building folder beside the
 * state it was read from.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";

/** The stand-in Archon a home's PATH finds first, as bin/run-slots is handed it. */
const archonOf = (mac: Home): string => join((mac.env.PATH ?? "").split(":")[0] ?? "", "archon");

/** One look by bin/run-slots, its two-minute building throttle lifted so the count below judges the kept answer, not the throttle. */
const runSlotsLook = (mac: Home): void => {
	const answer = mac.run("run-slots", ["--", archonOf(mac), "factory", "look"], { env: { FACTORY_RUN_SPACING_SECONDS: "0", FACTORY_BUILDING_LOOK_SECONDS: "0" } });
	assert.equal(answer.status, 0, answer.stderr);
};

/** One look by bin/watchdog. */
const watchdogLook = (mac: Home): void => {
	const answer = mac.run("watchdog");
	assert.equal(answer.status, 0, answer.stderr);
};

/** How often bd was asked for the list of Epics marked as being built. */
const buildingListCalls = (mac: Home): number => {
	const path = join(mac.env.STAND_INS ?? "", "bd.log");

	return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line === "list --all --label building --json --limit 0").length : 0;
};

/** Gives a project's Beads the Dolt manifest a real store carries, so its state can be named without asking bd. */
const plantManifest = (folder: string, bytes = "a store state"): void => {
	const manifest = join(folder, ".beads", "dolt", ".dolt", "noms", "manifest");
	mkdirSync(join(folder, ".beads", "dolt", ".dolt", "noms"), { recursive: true });
	writeFileSync(manifest, bytes);
};

/** The one kept answer a look left in the building folder. */
const keptFile = (mac: Home): string => {
	const kept = readdirSync(join(mac.factory, "building")).filter((name) => name.endsWith(".building-epics.json"));
	assert.equal(kept.length, 1, kept.join(", "));

	return join(mac.factory, "building", kept[0]);
};

void test("a second look asks bd for no list of marked Epics, whichever program looked first", () => {
	for (const runFirst of [true, false]) {
		const mac = factoryHome();
		const appa = mac.project("appa");
		plantManifest(appa);
		mac.runs([]);
		const first = runFirst ? (): void => runSlotsLook(mac) : (): void => watchdogLook(mac);
		const second = runFirst ? (): void => watchdogLook(mac) : (): void => runSlotsLook(mac);

		first();
		assert.equal(buildingListCalls(mac), 1, "the first look asks bd once");

		second();
		assert.equal(buildingListCalls(mac), 1, "the other program's look answers from the kept file and asks bd nothing");

		first();
		assert.equal(buildingListCalls(mac), 1, "and the first program's next look does the same");
	}
});

void test("a project whose Beads state cannot be named is asked every time", () => {
	const mac = factoryHome();
	mac.project("appa");
	mac.runs([]);

	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 1);
	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 2, "no manifest names the state, so nothing is kept");
	watchdogLook(mac);
	assert.equal(buildingListCalls(mac), 3, "the other program asks too");
});

void test("an answer bd did not give is not kept, and the look goes on without it", () => {
	const mac = factoryHome();
	const appa = mac.project("appa");
	plantManifest(appa);
	writeFileSync(join(appa, ".beads", "broken"), "");
	mac.runs([]);

	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 1);
	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 2, "bd gave no answer, so no answer was kept to answer from");

	rmSync(join(appa, ".beads", "broken"));
	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 3, "once bd answers, the look asks");
	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 3, "and that answer is kept");
});

void test("a cut-off kept file leads to asking bd, never a failed look", () => {
	const mac = factoryHome();
	const appa = mac.project("appa");
	plantManifest(appa);
	mac.runs([]);

	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 1);

	const kept = keptFile(mac);
	const whole = readFileSync(kept, "utf8");
	writeFileSync(kept, whole.slice(0, Math.floor(whole.length / 2)));

	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 2, "half a kept file is no answer, so bd is asked");

	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 2, "and the whole answer written in its place is kept");
});

void test("an unreadable kept file leads to asking bd, never a failed look", () => {
	const mac = factoryHome();
	const appa = mac.project("appa");
	plantManifest(appa);
	mac.runs([]);

	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 1);

	const kept = keptFile(mac);
	rmSync(kept);
	mkdirSync(kept);

	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 2, "a kept file that cannot be read is no answer, so bd is asked");
	runSlotsLook(mac);
	assert.equal(buildingListCalls(mac), 3, "and a kept file that cannot be written fails no look either");
});

void test("an Epic marked or unmarked in a real Beads store between two looks is seen by the next one", () => {
	const mac = factoryHome();
	const folder = mac.project("app");

	// The stand-in bd leaves this home's PATH, so every program below asks the real bd, on a
	// real store made in the project folder: its writes are what change the state a kept
	// answer is read under.
	rmSync(join((mac.env.PATH ?? "").split(":")[0] ?? "", "bd"));
	rmSync(join(folder, ".beads"), { recursive: true });
	mac.git(folder, "config", "user.name", "t");
	mac.git(folder, "config", "user.email", "t@example.com");

	const bd = (...args: Array<string>): string => {
		const answer = spawnSync("bd", args, { cwd: folder, env: { ...mac.env, PATH: process.env.PATH ?? "" }, encoding: "utf8" });
		assert.equal(answer.status, 0, `${args.join(" ")}: ${answer.stderr}`);

		return answer.stdout.trim();
	};

	bd("init", "--non-interactive", "--quiet");
	const root = bd("create", "--silent", "--type", "epic", "--title", "app", "--labels", "project-root");
	const epic = bd("create", "--silent", "--type", "epic", "--title", "Epic one", "--parent", root, "--labels", "epic-branch:app-1-work");
	const closedPiece = bd("create", "--silent", "--title", "Done piece", "--parent", epic);
	const claimedPiece = bd("create", "--silent", "--title", "Claimed piece", "--parent", epic);
	bd("update", closedPiece, "--status", "closed");
	bd("update", claimedPiece, "--status", "in_progress");
	bd("label", "add", epic, "building");
	mac.runs([]);

	// A marked Epic nothing of which is ready, asked, waiting or going is judged by the
	// watchdog from the kept list: its standstill entry stands in seen.json.
	const stillMarked = (): boolean => {
		const seen = join(mac.factory, "watchdog", "seen.json");

		return existsSync(seen) && Object.hasOwn(promised<{ still?: Record<string, { since: number }> }>(readFileSync(seen, "utf8")).still ?? {}, `app:${epic}`);
	};

	watchdogLook(mac);
	assert.ok(stillMarked(), "the marked Epic was seen, so the look judged it still");

	bd("label", "remove", epic, "building");
	watchdogLook(mac);
	assert.equal(stillMarked(), false, "the unmarked Epic was seen as such, so its standstill entry was taken away");

	bd("label", "add", epic, "building");
	watchdogLook(mac);
	assert.ok(stillMarked(), "marked again, the next look sees it again");
});
