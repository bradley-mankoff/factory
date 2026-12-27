/**
 * The priority floor (fac-as77.22.1): `factory floor` shows, sets or removes the Mac's
 * priority floor in its Profile, and `factory roadmap` draws the floor line and says in
 * its JSON form whether each project is at or above it. The seam is the factory command:
 * it runs in a temporary HOME holding a scratch Profile and scratch git repos with real
 * Beads databases, made with the real bd and git, so the tests read what a person and the
 * GM would see. Nothing here looks inside bin/factory.
 */
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const factoryCommand = join(root, "bin", "factory");

/** Run a command in a folder, failing the test with the command's own words when it refuses. */
const runOrFail = (repo: string, args: Array<string>): string => {
	const result = spawnSync("bd", args, { cwd: repo, encoding: "utf8" });
	assert.equal(result.status, 0, `bd ${args.join(" ")}: ${result.stderr || result.stdout}`);

	return result.stdout.trim();
};

type Harness = {
	dir: string;
	home: string;
	profile: string;
	scratch: (name: string) => string;
	rootBead: (repo: string, options?: { priority?: number }) => string;
	setProjects: (repos: Array<string>) => void;
	setProfile: (text: string) => void;
	readProfile: () => string;
	run: (args: Array<string>) => { status: number | null; stdout: string; stderr: string };
};

/** One project's root Bead in a scratch repo, at the priority and state the options name. */
const rootBead = (repo: string, options: { priority?: number } = {}): string => {
	const args = ["create", "--silent", "--type=epic", `--title=${basename(repo)}`, "--labels=project-root"];

	if (options.priority !== undefined) {
		args.push(`-p=${options.priority}`);
	}

	const id = runOrFail(repo, args);
	assert.match(id, /^[a-z]+-[a-z0-9]+$/, "bd hands back the new root Bead's id");

	return id;
};

/** One temporary Mac: a HOME holding its Profile and project list, and scratch repos with real Beads. */
const makeHarness = (): Harness => {
	const dir = scratchDir("factory-floor-");
	const home = join(dir, "home");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "projects"), "");
	const profilePath = join(home, ".config", "factory", "profile");

	const scratch = (name: string): string => {
		const repo = join(dir, name);
		mkdirSync(repo, { recursive: true });
		execFileSync("git", ["init", "-q", "-b", "main", repo]);
		execFileSync("git", ["-C", repo, "config", "user.name", "Factory Test"]);
		execFileSync("git", ["-C", repo, "config", "user.email", "factory-test@example.com"]);
		execFileSync("bd", ["init", "--role", "maintainer", "--quiet"], { cwd: repo });

		return repo;
	};

	return {
		dir,
		home,
		profile: profilePath,
		scratch,
		rootBead,
		setProjects: (listed: Array<string>) => {
			writeFileSync(join(home, ".config", "factory", "projects"), listed.map((repo) => `${repo}\n`).join(""));
		},
		setProfile: (text: string) => {
			writeFileSync(profilePath, text);
		},
		readProfile: () => readFileSync(profilePath, "utf8"),
		run: (args: Array<string>) => {
			const result = spawnSync(factoryCommand, args, {
				encoding: "utf8",
				env: { ...process.env, HOME: home },
			});

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
	};
};

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (body: (harness: Harness) => void): void => {
	const harness = makeHarness();

	try {
		body(harness);
	} finally {
		rmSync(harness.dir, { recursive: true, force: true });
	}
};

/**
 * Run `factory floor P1` with the Profile at the given mode, restoring its mode afterwards
 * even when the run throws, so the readback that follows reads the file as it was left.
 */
const runFloorSetWithProfileMode = (
	harness: Harness,
	mode: number,
): { status: number | null; stdout: string; stderr: string } => {
	chmodSync(harness.profile, mode);

	try {
		return harness.run(["floor", "P1"]);
	} finally {
		chmodSync(harness.profile, 0o644);
	}
};

/** The JSON values a parsed body can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A guard that checks a parsed JSON object before the test reads its fields. */
function isRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks parsed JSON before the test reads it as a list of records. */
function isRecordList(value: unknown): value is Array<Record<string, JsonValue>> {
	return Array.isArray(value) && value.every(isRecord);
}

void test("factory floor shows no floor when the Profile names no PRIORITY_FLOOR line and changes nothing", () => {
	onMac((harness) => {
		const profile = "PM_MODEL=chain/pm\nBOARD_PORT=3917\n";
		harness.setProfile(profile);

		const result = harness.run(["floor"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /no priority floor/i, "it says there is no floor");
		assert.equal(harness.readProfile(), profile, "showing the floor leaves the Profile as it was");
	});
});

void test("factory floor shows no floor when PRIORITY_FLOOR is empty and changes nothing", () => {
	onMac((harness) => {
		const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=\n";
		harness.setProfile(profile);

		const result = harness.run(["floor"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /no priority floor/i, "an empty line means no floor");
		assert.doesNotMatch(result.stdout, /P[0-4]/, "it names no priority as the floor");
		assert.equal(harness.readProfile(), profile, "showing the floor leaves the Profile as it was");
	});
});

void test("factory floor shows the priority the Profile names", () => {
	onMac((harness) => {
		harness.setProfile("PM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\n");

		const result = harness.run(["floor"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /priority floor is P2/, "it names the floor it reads");
	});
});

void test("factory floor P2 sets the floor, prints the old and new value, and leaves every other line as it was", () => {
	onMac((harness) => {
		// Lines with spacing and a comment after the floor line, so a rewrite that
		// reformats the file or drops a line fails the byte-for-byte readback.
		const profile = "# a comment\nPM_MODEL=chain/pm\nPRIORITY_FLOOR=P1\nBOARD_PORT=3917  \n";
		harness.setProfile(profile);

		const result = harness.run(["floor", "P2"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from P1 to P2/, "it prints the old and new value");
		assert.equal(
			harness.readProfile(),
			"# a comment\nPM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917  \n",
			"only the PRIORITY_FLOOR line changed, byte for byte the rest stayed",
		);
	});
});

void test("factory floor adds the PRIORITY_FLOOR line when the Profile names none, printing no floor as the old value", () => {
	onMac((harness) => {
		harness.setProfile("PM_MODEL=chain/pm\n");

		const result = harness.run(["floor", "P3"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from no floor to P3/, "it prints the old and new value");
		assert.equal(
			harness.readProfile(),
			"PM_MODEL=chain/pm\nPRIORITY_FLOOR=P3\n",
			"the line is added and the line that was there stays",
		);
	});
});

void test("factory floor none removes the floor, prints the old and new value, and leaves every other line as it was", () => {
	onMac((harness) => {
		const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917\n";
		harness.setProfile(profile);

		const result = harness.run(["floor", "none"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from P2 to no floor/, "it prints the old and new value");
		// Returning the floor to its default goes through the settings list
		// (fac-as77.145.1), whose rule is that a return to the default removes
		// the key's line, so the line goes rather than standing empty.
		assert.equal(
			harness.readProfile(),
			"PM_MODEL=chain/pm\nBOARD_PORT=3917\n",
			"the floor line is removed and the rest stays byte for byte",
		);
	});
});

void test("factory floor refuses a value that is not a priority and changes nothing", () => {
	onMac((harness) => {
		const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=P1\n";
		harness.setProfile(profile);

		const result = harness.run(["floor", "P9"]);

		assert.notEqual(result.status, 0, "a value that is not P0 to P4 or none is refused");
		assert.match(result.stdout + result.stderr, /not a priority|P0 to P4/, "the refusal says what a floor may be");
		assert.equal(harness.readProfile(), profile, "a refused value leaves the Profile as it was");
	});
});

void test("factory floor accepts a priority in lower case and writes it as P2", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=\n");

		const result = harness.run(["floor", "p2"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from no floor to P2/, "it prints the new value as a named priority");
		assert.equal(harness.readProfile(), "PRIORITY_FLOOR=P2\n", "the line names the priority in capitals");
	});
});

void test("factory floor refuses cleanly when the Profile cannot be written, leaving it as it was", () => {
	onMac((harness) => {
		const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917\n";
		harness.setProfile(profile);

		const result = runFloorSetWithProfileMode(harness, 0o444);

		assert.notEqual(result.status, 0, "an unwritable Profile refuses the change");
		assert.doesNotMatch(result.stdout + result.stderr, /Traceback/, "the refusal is a plain factory: line, not a Python traceback");
		assert.match(result.stdout + result.stderr, /factory:.*not changed/, "the refusal says the floor was not changed");
		assert.equal(harness.readProfile(), profile, "a refused write leaves every Profile line as it was");
	});
});

void test("factory floor refuses when the Profile cannot be read but could be written, instead of replacing it with only the floor line", () => {
	onMac((harness) => {
		const profile = "PM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917\n";
		harness.setProfile(profile);
		// Write-only, so a rewrite that treats a failed read as a missing Profile
		// would succeed in writing and lose every other line.
		const result = runFloorSetWithProfileMode(harness, 0o200);

		assert.notEqual(result.status, 0, "an unreadable Profile refuses the change");
		assert.doesNotMatch(result.stdout + result.stderr, /Traceback/, "the refusal is a plain factory: line, not a Python traceback");
		assert.match(result.stdout + result.stderr, /factory:.*not changed/, "the refusal says the floor was not changed");
		assert.equal(harness.readProfile(), profile, "no other Profile line is lost to a failed read");
	});
});

void test("roadmap draws the priority floor line above the first project when every project is below the floor", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=P2\n");
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 3 });
		const bravo = harness.scratch("bravo");
		harness.rootBead(bravo, { priority: 4 });
		harness.setProjects([bravo, alpha]);

		const result = harness.run(["roadmap"]);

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
});

void test("roadmap draws the priority floor line between the last project at or above it and the first below it", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=P2\n");
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 1 });
		const bravo = harness.scratch("bravo");
		harness.rootBead(bravo, { priority: 2 });
		const charlie = harness.scratch("charlie");
		harness.rootBead(charlie, { priority: 3 });
		const delta = harness.scratch("delta");
		harness.rootBead(delta, { priority: 4 });
		harness.setProjects([delta, charlie, alpha, bravo]);

		const result = harness.run(["roadmap"]);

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
});

void test("roadmap draws no floor line when every project is at or above the floor", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=P2\n");
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 1 });
		const bravo = harness.scratch("bravo");
		harness.rootBead(bravo, { priority: 2 });
		harness.setProjects([alpha, bravo]);

		const result = harness.run(["roadmap"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.doesNotMatch(result.stdout, /priority floor/i, "with nothing below the floor there is no line to draw");
	});
});

void test("a mistyped priority floor keeps the last good floor on the roadmap, and correcting it to P1 moves the line", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=P2\n");
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 1 });
		const bravo = harness.scratch("bravo");
		harness.rootBead(bravo, { priority: 3 });
		harness.setProjects([alpha, bravo]);

		const good = harness.run(["roadmap"]);

		assert.equal(good.status, 0, good.stderr || good.stdout);
		assert.match(good.stdout, /priority floor.*P2/i, "the roadmap draws the line at the good floor");

		harness.setProfile("PRIORITY_FLOOR=P9\n");
		const mistyped = harness.run(["roadmap"]);

		assert.equal(mistyped.status, 0, mistyped.stderr || mistyped.stdout);
		assert.equal(mistyped.stdout, good.stdout, "the roadmap still uses the last good floor");
		assert.equal(harness.readProfile(), "PRIORITY_FLOOR=P9\n", "the roadmap leaves the mistyped line as it was");

		harness.setProfile("PRIORITY_FLOOR=P1\n");
		const corrected = harness.run(["roadmap"]);

		assert.equal(corrected.status, 0, corrected.stderr || corrected.stdout);
		assert.match(corrected.stdout, /priority floor.*P1/i, "the corrected floor P1 is the one the roadmap uses");
		assert.notEqual(corrected.stdout, good.stdout, "the line moved from the last good floor to the corrected one");
	});
});

void test("roadmap prints exactly as it does today when the Profile names no PRIORITY_FLOOR line", () => {
	onMac((harness) => {
		harness.setProfile("PM_MODEL=chain/pm\n");
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 1 });
		const charlie = harness.scratch("charlie");
		harness.rootBead(charlie, { priority: 3 });
		harness.setProjects([charlie, alpha]);

		const result = harness.run(["roadmap"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(result.stdout, "Active:\nalpha  P1\ncharlie  P3\n", "no floor, so no line and no other change");
	});
});

void test("roadmap prints exactly as it does today when PRIORITY_FLOOR is empty", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=\n");
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 1 });
		const charlie = harness.scratch("charlie");
		harness.rootBead(charlie, { priority: 3 });
		harness.setProjects([charlie, alpha]);

		const result = harness.run(["roadmap"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(result.stdout, "Active:\nalpha  P1\ncharlie  P3\n", "an empty floor line is no floor, so the output is unchanged");
	});
});

void test("roadmap --json says for each project whether it is at or above the floor", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=P2\n");
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 1 });
		const bravo = harness.scratch("bravo");
		harness.rootBead(bravo, { priority: 2 });
		const charlie = harness.scratch("charlie");
		harness.rootBead(charlie, { priority: 3 });
		const delta = harness.scratch("delta");
		// No priority named: bd leaves the root Bead at the default the roadmap reads as P2.
		harness.rootBead(delta);
		const noroot = harness.scratch("noroot");
		runOrFail(noroot, ["create", "--silent", "--type=task", "--title=loose work"]);
		harness.setProjects([charlie, noroot, delta, alpha, bravo]);

		const result = harness.run(["roadmap", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed: unknown = JSON.parse(result.stdout);
		assert.ok(isRecordList(parsed), "roadmap --json prints a list of entries");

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
});

/** An open Epic at P0 under a project's root Bead. */
const emergencyEpic = (repo: string, rootId: string): void => {
	const id = runOrFail(repo, ["create", "--silent", "--type=epic", "--title=Emergency", "-p=0"]);
	runOrFail(repo, ["update", id, "--parent", rootId]);
};

/** Floor P2: bravo at P1, charlie at P3, and alpha at P4 with a P0 Epic, so alpha sorts under charlie's floor line. */
const emergencyUnderTheLine = (harness: Harness): void => {
	harness.setProfile("PRIORITY_FLOOR=P2\n");
	const alpha = harness.scratch("alpha");
	emergencyEpic(alpha, harness.rootBead(alpha, { priority: 4 }));
	const bravo = harness.scratch("bravo");
	harness.rootBead(bravo, { priority: 1 });
	const charlie = harness.scratch("charlie");
	harness.rootBead(charlie, { priority: 3 });
	harness.setProjects([alpha, charlie, bravo]);
};

void test("roadmap says under another project's floor line that the floor does not hold a project with a P0 Epic", () => {
	onMac((harness) => {
		emergencyUnderTheLine(harness);

		const result = harness.run(["roadmap"]);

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
});

void test("roadmap --json counts a project with an open P0 Epic as at or above the floor", () => {
	onMac((harness) => {
		emergencyUnderTheLine(harness);

		const result = harness.run(["roadmap", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed: unknown = JSON.parse(result.stdout);
		assert.ok(isRecordList(parsed), "roadmap --json prints a list of entries");
		assert.deepEqual(
			parsed.map((entry) => [entry["project"], entry["at_or_above_floor"], entry["has_open_p0_epic"]]),
			[["bravo", true, undefined], ["charlie", false, undefined], ["alpha", true, true]],
		);
	});
});

void test("with no floor roadmap says only that a project has a P0 Epic", () => {
	onMac((harness) => {
		emergencyUnderTheLine(harness);
		harness.setProfile("PM_MODEL=chain/pm\n");

		const result = harness.run(["roadmap"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(result.stdout, "Active:\nbravo  P1\ncharlie  P3\nalpha  P4  has a P0 Epic\n");
	});
});

void test("roadmap says a project with a P0 Epic above the floor line has a P0 Epic alone", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=P2\n");
		const alpha = harness.scratch("alpha");
		emergencyEpic(alpha, harness.rootBead(alpha, { priority: 3 }));
		const bravo = harness.scratch("bravo");
		harness.rootBead(bravo, { priority: 1 });
		const charlie = harness.scratch("charlie");
		harness.rootBead(charlie, { priority: 4 });
		harness.setProjects([charlie, alpha, bravo]);

		const result = harness.run(["roadmap"]);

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
});

void test("roadmap --json carries no floor answer when there is no floor", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=\n");
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 1 });
		harness.setProjects([alpha]);

		const result = harness.run(["roadmap", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed: unknown = JSON.parse(result.stdout);
		assert.ok(isRecordList(parsed), "roadmap --json prints a list of entries");
		assert.equal(parsed.length, 1, "the one project is listed");
		assert.equal("at_or_above_floor" in (parsed[0] ?? {}), false, "with no floor the JSON is exactly as it was");
	});
});

void test("factory floor on a CRLF line with no comment writes that one line with a plain line ending and leaves every other CRLF line byte for byte", () => {
	onMac((harness) => {
		harness.setProfile("PM_MODEL=chain/pm\r\nPRIORITY_FLOOR=P1\r\nBOARD_PORT=3917\r\n");

		const result = harness.run(["floor", "P2"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from P1 to P2/, "it prints the old and new value");
		assert.equal(harness.readProfile(), "PM_MODEL=chain/pm\r\nPRIORITY_FLOOR=P2\nBOARD_PORT=3917\r\n", "only the changed line's ending became a plain newline, so the shell reads the new floor; every other byte stays");

		const shown = harness.run(["floor"]);

		assert.equal(shown.status, 0, shown.stderr || shown.stdout);
		assert.match(shown.stdout, /priority floor is P2/, "the new floor reads back");
	});
});
