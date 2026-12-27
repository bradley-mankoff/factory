/**
 * The priority floor (fac-as77.22.1): `factory floor` shows, sets or removes the Mac's
 * priority floor in its Profile, and `factory roadmap` draws the floor line and says in
 * its JSON form whether each project is at or above it. The seam is the factory command,
 * run in a home with a scratch Profile and projects whose Beads a stand-in bd holds, so the
 * tests read what a person and the GM would see. Nothing here looks inside bin/factory.
 */
import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Answer, Bead, Home, Json } from "./fixtures/factory-home.ts";

const profilePath = (mac: Home): string => join(mac.home, ".config", "factory", "profile");

const profileOf = (mac: Home): string => readFileSync(profilePath(mac), "utf8");

/**
 * Run `factory floor P1` with the Profile at the given mode, restoring its mode afterwards
 * even when the run throws, so the readback that follows reads the file as it was left.
 */
const runFloorSetWithProfileMode = (mac: Home, mode: number): Answer => {
	chmodSync(profilePath(mac), mode);

	try {
		return mac.run("factory", ["floor", "P1"]);
	} finally {
		chmodSync(profilePath(mac), 0o644);
	}
};

void test("factory floor shows no floor when the Profile names no PRIORITY_FLOOR line and changes nothing", () => {
	const mac = factoryHome();
	const profile = "PM_MODEL=chain/pm\nBOARD_PORT=3917\n";
	mac.profile(profile);

	const result = mac.run("factory", ["floor"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /no priority floor/i, "it says there is no floor");
	assert.equal(profileOf(mac), profile, "showing the floor leaves the Profile as it was");
});

void test("factory floor shows no floor when PRIORITY_FLOOR is empty and changes nothing", () => {
	const mac = factoryHome();
	const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=\n";
	mac.profile(profile);

	const result = mac.run("factory", ["floor"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /no priority floor/i, "an empty line means no floor");
	assert.doesNotMatch(result.stdout, /P[0-4]/, "it names no priority as the floor");
	assert.equal(profileOf(mac), profile, "showing the floor leaves the Profile as it was");
});

void test("factory floor shows the priority the Profile names", () => {
	const mac = factoryHome();
	mac.profile("PM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\n");

	const result = mac.run("factory", ["floor"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /priority floor is P2/, "it names the floor it reads");
});

void test("factory floor P2 sets the floor, prints the old and new value, and leaves every other line as it was", () => {
	const mac = factoryHome();
	// Lines with spacing and a comment after the floor line, so a rewrite that
	// reformats the file or drops a line fails the byte-for-byte readback.
	const profile = "# a comment\nPM_MODEL=chain/pm\nPRIORITY_FLOOR=P1\nBOARD_PORT=3917  \n";
	mac.profile(profile);

	const result = mac.run("factory", ["floor", "P2"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /from P1 to P2/, "it prints the old and new value");
	assert.equal(
		profileOf(mac),
		"# a comment\nPM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917  \n",
		"only the PRIORITY_FLOOR line changed, byte for byte the rest stayed",
	);
});

void test("factory floor adds the PRIORITY_FLOOR line when the Profile names none, printing no floor as the old value", () => {
	const mac = factoryHome();
	mac.profile("PM_MODEL=chain/pm\n");

	const result = mac.run("factory", ["floor", "P3"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /from no floor to P3/, "it prints the old and new value");
	assert.equal(
		profileOf(mac),
		"PM_MODEL=chain/pm\nPRIORITY_FLOOR=P3\n",
		"the line is added and the line that was there stays",
	);
});

void test("factory floor none removes the floor, prints the old and new value, and leaves every other line as it was", () => {
	const mac = factoryHome();
	const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917\n";
	mac.profile(profile);

	const result = mac.run("factory", ["floor", "none"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /from P2 to no floor/, "it prints the old and new value");
	// Returning the floor to its default goes through the settings list
	// (fac-as77.145.1), whose rule is that a return to the default removes
	// the key's line, so the line goes rather than standing empty.
	assert.equal(
		profileOf(mac),
		"PM_MODEL=chain/pm\nBOARD_PORT=3917\n",
		"the floor line is removed and the rest stays byte for byte",
	);
});

void test("factory floor refuses a value that is not a priority and changes nothing", () => {
	const mac = factoryHome();
	const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=P1\n";
	mac.profile(profile);

	const result = mac.run("factory", ["floor", "P9"]);

	assert.notEqual(result.status, 0, "a value that is not P0 to P4 or none is refused");
	assert.match(result.stdout + result.stderr, /not a priority|P0 to P4/, "the refusal says what a floor may be");
	assert.equal(profileOf(mac), profile, "a refused value leaves the Profile as it was");
});

void test("factory floor accepts a priority in lower case and writes it as P2", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=\n");

	const result = mac.run("factory", ["floor", "p2"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /from no floor to P2/, "it prints the new value as a named priority");
	assert.equal(profileOf(mac), "PRIORITY_FLOOR=P2\n", "the line names the priority in capitals");
});

void test("factory floor refuses cleanly when the Profile cannot be written, leaving it as it was", () => {
	const mac = factoryHome();
	const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917\n";
	mac.profile(profile);

	const result = runFloorSetWithProfileMode(mac, 0o444);

	assert.notEqual(result.status, 0, "an unwritable Profile refuses the change");
	assert.doesNotMatch(result.stdout + result.stderr, /Traceback/, "the refusal is a plain factory: line, not a Python traceback");
	assert.match(result.stdout + result.stderr, /factory:.*not changed/, "the refusal says the floor was not changed");
	assert.equal(profileOf(mac), profile, "a refused write leaves every Profile line as it was");
});

void test("factory floor refuses when the Profile cannot be read but could be written, instead of replacing it with only the floor line", () => {
	const mac = factoryHome();
	const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917\n";
	mac.profile(profile);
	// Write-only, so a rewrite that treats a failed read as a missing Profile
	// would succeed in writing and lose every other line.
	const result = runFloorSetWithProfileMode(mac, 0o200);

	assert.notEqual(result.status, 0, "an unreadable Profile refuses the change");
	assert.doesNotMatch(result.stdout + result.stderr, /Traceback/, "the refusal is a plain factory: line, not a Python traceback");
	assert.match(result.stdout + result.stderr, /factory:.*not changed/, "the refusal says the floor was not changed");
	assert.equal(profileOf(mac), profile, "no other Profile line is lost to a failed read");
});

void test("roadmap draws the priority floor line above the first project when every project is below the floor", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\n");
	mac.project("bravo", { priority: 4 });
	mac.project("alpha", { priority: 3 });

	const result = mac.run("factory", ["roadmap"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const lines = result.stdout.split("\n");
	assert.equal(
		lines.filter((line) => /priority floor/i.test(line)).length,
		1,
		"the floor line is drawn even though no project sits above it",
	);
	const floorLine = lines.findIndex((line) => /priority floor/i.test(line));
	assert.match(lines[floorLine] ?? "", /P2/, "the floor line names the floor");
	assert.equal(lines[floorLine - 1], "Active:", "the line sits above the first project in the group");
	assert.equal(lines[floorLine + 1], "alpha  P3", "the line sits before the first project below the floor");
	assert.equal(lines[floorLine + 2], "bravo  P4", "every project in the group sits below the line");
});

void test("roadmap draws the priority floor line between the last project at or above it and the first below it", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\n");
	mac.project("delta", { priority: 4 });
	mac.project("charlie", { priority: 3 });
	mac.project("alpha", { priority: 1 });
	mac.project("bravo", { priority: 2 });

	const result = mac.run("factory", ["roadmap"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const lines = result.stdout.split("\n");
	assert.equal(
		lines.filter((line) => /priority floor/i.test(line)).length,
		1,
		"the floor line is drawn once, however many projects sit below it",
	);
	const floorLine = lines.findIndex((line) => /priority floor/i.test(line));
	assert.notEqual(floorLine, -1, "the text roadmap draws a floor line");
	assert.match(lines[floorLine], /P2/, "the floor line names the floor");
	assert.equal(lines[floorLine - 1], "bravo  P2", "the line sits after the last project at the floor");
	assert.equal(lines[floorLine + 1], "charlie  P3", "the line sits before the first project below the floor");
});

void test("roadmap draws no floor line when every project is at or above the floor", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\n");
	mac.project("alpha", { priority: 1 });
	mac.project("bravo", { priority: 2 });

	const result = mac.run("factory", ["roadmap"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.doesNotMatch(result.stdout, /priority floor/i, "with nothing below the floor there is no line to draw");
});

void test("a mistyped priority floor keeps the last good floor on the roadmap, and correcting it to P1 moves the line", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\n");
	mac.project("alpha", { priority: 1 });
	mac.project("bravo", { priority: 3 });

	const good = mac.run("factory", ["roadmap"]);

	assert.equal(good.status, 0, good.stderr || good.stdout);
	assert.match(good.stdout, /priority floor.*P2/i, "the roadmap draws the line at the good floor");

	mac.profile("PRIORITY_FLOOR=P9\n");
	const mistyped = mac.run("factory", ["roadmap"]);

	assert.equal(mistyped.status, 0, mistyped.stderr || mistyped.stdout);
	assert.equal(mistyped.stdout, good.stdout, "the roadmap still uses the last good floor");
	assert.equal(profileOf(mac), "PRIORITY_FLOOR=P9\n", "the roadmap leaves the mistyped line as it was");

	mac.profile("PRIORITY_FLOOR=P1\n");
	const corrected = mac.run("factory", ["roadmap"]);

	assert.equal(corrected.status, 0, corrected.stderr || corrected.stdout);
	assert.match(corrected.stdout, /priority floor.*P1/i, "the corrected floor P1 is the one the roadmap uses");
	assert.notEqual(corrected.stdout, good.stdout, "the line moved from the last good floor to the corrected one");
});

void test("roadmap prints exactly as it does today when the Profile names no PRIORITY_FLOOR line", () => {
	const mac = factoryHome();
	mac.profile("PM_MODEL=chain/pm\n");
	mac.project("charlie", { priority: 3 });
	mac.project("alpha", { priority: 1 });

	const result = mac.run("factory", ["roadmap"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, "Active:\nalpha  P1\ncharlie  P3\n", "no floor, so no line and no other change");
});

void test("roadmap prints exactly as it does today when PRIORITY_FLOOR is empty", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=\n");
	mac.project("charlie", { priority: 3 });
	mac.project("alpha", { priority: 1 });

	const result = mac.run("factory", ["roadmap"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, "Active:\nalpha  P1\ncharlie  P3\n", "an empty floor line is no floor, so the output is unchanged");
});

void test("roadmap --json says for each project whether it is at or above the floor", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\n");
	mac.project("charlie", { priority: 3 });
	mac.project("noroot", { rootless: true, beads: [{ id: "noroot-1", title: "loose work" }] });
	// No priority named: the root Bead stands at bd's default, which the roadmap reads as P2.
	mac.project("delta");
	mac.project("alpha", { priority: 1 });
	mac.project("bravo", { priority: 2 });

	const result = mac.run("factory", ["roadmap", "--json"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const parsed = promised<Array<Record<string, Json>>>(result.stdout);

	const aboveByProject = Object.fromEntries(
		parsed.map((entry) => [entry["project"], entry["at_or_above_floor"]]),
	);

	assert.deepEqual(aboveByProject, {
		alpha: true,
		bravo: true,
		charlie: false,
		delta: true,
		noroot: true,
	});
});

/** An open Epic at P0 under a project's root Bead. */
const emergencyEpic = (project: string): Bead => ({ id: `${project}-1`, title: "Emergency", issue_type: "epic", priority: 0, parent: `${project}-root` });

/** Floor P2: bravo at P1, charlie at P3, and alpha at P4 with a P0 Epic, so alpha sorts under charlie's floor line. */
const emergencyUnderTheLine = (): Home => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\n");
	mac.project("alpha", { priority: 4, beads: [emergencyEpic("alpha")] });
	mac.project("charlie", { priority: 3 });
	mac.project("bravo", { priority: 1 });

	return mac;
};

void test("roadmap says under another project's floor line that the floor does not hold a project with a P0 Epic", () => {
	const result = emergencyUnderTheLine().run("factory", ["roadmap"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, [
		"Active:",
		"bravo  P1",
		"--- priority floor P2: projects below this line wait ---",
		"charlie  P3",
		"alpha  P4  has a P0 Epic, so the floor does not hold it",
		"",
	].join("\n"));
});

void test("roadmap --json counts a project with an open P0 Epic as at or above the floor", () => {
	const result = emergencyUnderTheLine().run("factory", ["roadmap", "--json"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(
		promised<Array<Record<string, Json>>>(result.stdout).map((entry) => [entry["project"], entry["at_or_above_floor"], entry["has_open_p0_epic"]]),
		[["bravo", true, undefined], ["charlie", false, undefined], ["alpha", true, true]],
	);
});

void test("with no floor roadmap says only that a project has a P0 Epic", () => {
	const mac = emergencyUnderTheLine();
	mac.profile("PM_MODEL=chain/pm\n");

	const result = mac.run("factory", ["roadmap"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, "Active:\nbravo  P1\ncharlie  P3\nalpha  P4  has a P0 Epic\n");
});

void test("roadmap says a project with a P0 Epic above the floor line has a P0 Epic alone", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=P2\n");
	mac.project("charlie", { priority: 4 });
	mac.project("alpha", { priority: 3, beads: [emergencyEpic("alpha")] });
	mac.project("bravo", { priority: 1 });

	const result = mac.run("factory", ["roadmap"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(result.stdout, [
		"Active:",
		"bravo  P1",
		"alpha  P3  has a P0 Epic",
		"--- priority floor P2: projects below this line wait ---",
		"charlie  P4",
		"",
	].join("\n"));
});

void test("roadmap --json carries no floor answer when there is no floor", () => {
	const mac = factoryHome();
	mac.profile("PRIORITY_FLOOR=\n");
	mac.project("alpha", { priority: 1 });

	const result = mac.run("factory", ["roadmap", "--json"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const parsed = promised<Array<Record<string, Json>>>(result.stdout);
	assert.equal(parsed.length, 1, "the one project is listed");
	assert.equal("at_or_above_floor" in (parsed[0] ?? {}), false, "with no floor the JSON is exactly as it was");
});

void test("factory floor on a CRLF line with no comment writes that one line with a plain line ending and leaves every other CRLF line byte for byte", () => {
	const mac = factoryHome();
	mac.profile("PM_MODEL=chain/pm\r\nPRIORITY_FLOOR=P1\r\nBOARD_PORT=3917\r\n");

	const result = mac.run("factory", ["floor", "P2"]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /from P1 to P2/, "it prints the old and new value");
	assert.equal(profileOf(mac), "PM_MODEL=chain/pm\r\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917\r\n", "only the changed line's ending became a plain newline, so the shell reads the new floor; every other byte stays");

	const shown = mac.run("factory", ["floor"]);

	assert.equal(shown.status, 0, shown.stderr || shown.stdout);
	assert.match(shown.stdout, /priority floor is P2/, "the new floor reads back");
});
