/**
 * Every Factory setting from one list (fac-as77.145.1): `factory settings` shows each
 * setting of this Mac with its plain name, key, what it does, value, allowed values,
 * default and when a change takes effect, as text and as JSON data, and changes one
 * setting in the Profile or returns it to its default, refusing a value that is not
 * allowed. The seam is the factory command, run against a scratch HOME holding a
 * scratch Profile, so the tests read what a person and another program would see.
 * Nothing here looks inside bin/factory. `factory floor` keeps its own words and
 * output and is covered by factory-floor.test.ts.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { captureApplied, noteApplied, recordApplied } from "./fixtures/applied-capture.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const factoryCommand = join(root, "bin", "factory");
const shippedProfilePath = join(root, "config", "profile");

type Result = { status: number | null; stdout: string; stderr: string };

type Harness = {
	dir: string;
	home: string;
	profile: string;
	setProfile: (text: string) => void;
	readProfile: () => string;
	run: (args: Array<string>, cwd?: string) => Result;
	runAsync: (args: Array<string>) => Promise<Result>;
};

/** One temporary Mac: a HOME holding a scratch Profile and nothing else the command needs. */
const makeHarness = (): Harness => {
	const dir = scratchDir("factory-settings-");
	const home = join(dir, "home");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	const profile = join(home, ".config", "factory", "profile");

	const run = (args: Array<string>, cwd?: string): Result => {
		const result = spawnSync(factoryCommand, args, {
			cwd,
			encoding: "utf8",
			env: { ...process.env, HOME: home },
		});

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	};

	return {
		dir,
		home,
		profile,
		setProfile: (text: string) => {
			writeFileSync(profile, text);
		},
		readProfile: () => readFileSync(profile, "utf8"),
		run,
		runAsync: (args: Array<string>) =>
			new Promise((resolve, reject) => {
				const child = spawn(factoryCommand, args, { env: { ...process.env, HOME: home } });
				let stdout = "";
				let stderr = "";
				child.stdout.on("data", (chunk: Buffer) => {
					stdout += chunk.toString();
				});
				child.stderr.on("data", (chunk: Buffer) => {
					stderr += chunk.toString();
				});
				child.on("error", reject);
				child.on("close", (status) => {
					resolve({ status, stdout, stderr });
				});
			}),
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

/** The text block for one setting in `factory settings` output: its header to the next header. */
const blockFor = (output: string, key: string): string => {
	const start = output.indexOf(`(${key})`);
	assert.notEqual(start, -1, `the settings list names ${key}`);

	const headerStart = output.lastIndexOf("\n", start) + 1;
	const next = output.indexOf("\n\n", start);

	return output.slice(headerStart, next === -1 ? undefined : next);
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

/** Every key the shipped Profile documents, commented examples included. */
const documentedKeys = (): Array<string> => {
	const text = readFileSync(shippedProfilePath, "utf8");
	const keys = new Set<string>();

	for (const match of text.matchAll(/^[ \t]*#?[ ]?([A-Z][A-Z_]*)=/gm)) {
		keys.add(match[1]);
	}

	for (const match of text.matchAll(/Example:[ ]?([A-Z][A-Z_]*)=/g)) {
		keys.add(match[1]);
	}

	return [...keys].sort();
};

void test("factory settings shows every setting with its name, key, what it does, value, allowed values, default and when a change takes effect", () => {
	onMac((harness) => {
		harness.setProfile("BOARD_PORT=4000\nPRIORITY_FLOOR=P2\nLANDING=squash\nMAX_RUNS=7\n");

		const result = harness.run(["settings"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);

		const boardPort = blockFor(result.stdout, "BOARD_PORT");

		assert.match(boardPort, /Beads board port/, "the block gives the setting's plain name");
		assert.match(boardPort, /Value: 4000/, "the block gives the value the Profile names");
		assert.match(boardPort, /Allowed: a whole number/, "the block gives the allowed values in plain words");
		assert.match(boardPort, /Default: 3917/, "the block gives the default");
		assert.match(boardPort, /Takes effect: when a Manager next starts/, "the block says when a change takes effect");

		const floor = blockFor(result.stdout, "PRIORITY_FLOOR");

		assert.match(floor, /Value: P2/, "the floor block gives its value");
		assert.match(floor, /Allowed:.*P0/, "the floor block names the allowed priorities");
		assert.match(floor, /Default: none/, "the floor's default is no floor");

		const landing = blockFor(result.stdout, "LANDING");

		assert.match(landing, /Value: squash/, "the landing block gives its value");
		assert.match(landing, /pull-request/, "the landing block names an allowed value");
		assert.match(landing, /squash/, "the landing block names the other allowed value");

		const maxRuns = blockFor(result.stdout, "MAX_RUNS");

		assert.match(maxRuns, /Value: 7/, "the Run limit block gives its value");
		assert.match(maxRuns, /Default: 4/, "the Run limit block gives its default");

		for (const key of documentedKeys()) {
			assert.ok(result.stdout.includes(`(${key})`), `the list prints ${key} beside its plain name`);
		}
	});
});

void test("factory settings --json prints the same list as data for other programs", () => {
	onMac((harness) => {
		harness.setProfile("BOARD_PORT=4000\nLANDING=squash\nPRIORITY_FLOOR=\n");

		const result = harness.run(["settings", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed: unknown = JSON.parse(result.stdout);
		assert.ok(isRecordList(parsed), "the JSON form is a list of settings");

		const byKey = new Map(parsed.map((entry) => [entry["key"], entry]));

		const boardPort = byKey.get("BOARD_PORT");

		assert.ok(boardPort, "the board port is in the data");
		assert.equal(boardPort["value"], "4000", "the data gives the value in use");
		assert.equal(boardPort["default"], "3917", "the data gives the default");
		assert.equal(boardPort["minimum"], 1, "the data gives the smallest whole number allowed");
		assert.match(String(boardPort["name"] ?? ""), /\S/, "the data gives the plain name in words");
		assert.ok(String(boardPort["description"] ?? "").length > 0, "the data says what the setting does");
		assert.ok(String(boardPort["effect"] ?? "").length > 0, "the data says when a change takes effect");

		const landing = byKey.get("LANDING");

		assert.ok(landing, "the landing choice is in the data");
		assert.equal(landing["value"], "squash", "the data gives the landing in use");
		assert.deepEqual(landing["choices"], ["pull-request", "squash"], "the data lists the allowed choices");

		const floor = byKey.get("PRIORITY_FLOOR");

		assert.ok(floor, "the floor is in the data");
		assert.equal(floor["value"], "", "an empty floor line reads back as no floor in the data");
		assert.equal(floor["allows_none"], true, "the data says none is allowed for the floor");
	});
});

void test("the settings list holds every key the shipped Profile documents, commented examples included", () => {
	onMac((harness) => {
		harness.setProfile("BOARD_PORT=3917\n");

		const result = harness.run(["settings", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed: unknown = JSON.parse(result.stdout);
		assert.ok(isRecordList(parsed), "the JSON form is a list of settings");

		const listed = parsed.map((entry) => String(entry["key"])).sort();

		assert.deepEqual(listed, documentedKeys(), "a documented key missing from the list fails here");
	});
});

void test("factory settings KEY value changes only that key's line, every other line and comment byte for byte the same, and prints the old and new value", () => {
	onMac((harness) => {
		// A comment and trailing spaces on other lines, so a rewrite that reformats
		// the file or drops a line fails the byte-for-byte readback.
		harness.setProfile("# a comment\nPM_MODEL=chain/pm\nBOARD_PORT=3917  \nPRIORITY_FLOOR=P1\n");

		const result = harness.run(["settings", "BOARD_PORT", "4000"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from 3917 to 4000/, "it prints the old and new value");
		assert.equal(
			harness.readProfile(),
			"# a comment\nPM_MODEL=chain/pm\nBOARD_PORT=4000\nPRIORITY_FLOOR=P1\n",
			"only the BOARD_PORT line changed",
		);
	});
});

void test("factory settings adds the key's line at the end when the Profile names no such line", () => {
	onMac((harness) => {
		harness.setProfile("PM_MODEL=chain/pm\n");

		const result = harness.run(["settings", "MAX_RUNS", "9"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from 4 to 9/, "the old value is the default the line's absence gave");
		assert.equal(harness.readProfile(), "PM_MODEL=chain/pm\nMAX_RUNS=9\n", "the line is added and the line that was there stays");
	});
});

void test("factory settings KEY --default removes the key's line and prints the old and new value", () => {
	onMac((harness) => {
		harness.setProfile("PM_MODEL=chain/pm\nBOARD_PORT=4000\nPRIORITY_FLOOR=P2\n");

		const result = harness.run(["settings", "BOARD_PORT", "--default"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from 4000 to 3917/, "it prints the old and new value");
		assert.equal(
			harness.readProfile(),
			"PM_MODEL=chain/pm\nPRIORITY_FLOOR=P2\n",
			"the BOARD_PORT line is gone and every other line stays",
		);
	});
});

void test("factory settings makes a missing Profile holding only the one line", () => {
	onMac((harness) => {
		const result = harness.run(["settings", "BOARD_PORT", "4000"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(harness.readProfile(), "BOARD_PORT=4000\n", "a missing Profile is made with the one line asked for");
	});
});

void test("factory settings reads the Profile as a shell sourcing it would leave it", () => {
	onMac((harness) => {
		// The last line for a key wins, a quoted value reads without its quotes, and
		// a value naming the home folder reads expanded, as install reads them.
		harness.setProfile("BOARD_PORT=1111\nGIT_NAME='Your Name'\nPROJECTS_DIR=$HOME/Projects\nBOARD_PORT=2222\n");

		const result = harness.run(["settings", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed: unknown = JSON.parse(result.stdout);
		assert.ok(isRecordList(parsed), "the JSON form is a list of settings");
		const byKey = new Map(parsed.map((entry) => [entry["key"], entry]));

		assert.equal(byKey.get("BOARD_PORT")?.["value"], "2222", "the last line for a key wins");
		assert.equal(byKey.get("GIT_NAME")?.["value"], "Your Name", "a quoted value reads back without its quotes");
		assert.equal(byKey.get("PROJECTS_DIR")?.["value"], join(harness.home, "Projects"), "a value naming the home folder reads expanded");
	});
});

void test("a program that looks again and again starts a shell only when the Profile has changed", () => {
	const harness = makeHarness();
	harness.setProfile("MAX_RUNS=2\n");

	const looks = `
import os, subprocess, sys
sys.path.insert(0, sys.argv[1])
from factory_core import settings
started, run = [], subprocess.run
settings.subprocess.run = lambda command, *rest, **named: (started.append(command), run(command, *rest, **named))[1]
seen = [settings.get_value("MAX_RUNS") for _ in range(3)]
once = len(started)
with open(sys.argv[2], "w") as profile:
    profile.write("MAX_RUNS=33\\n")
print(seen, len(started) == once, settings.get_value("MAX_RUNS"), len(started) == 2 * once)
`;

	const read = spawnSync("python3", ["-c", looks, join(root, "bin"), harness.profile], { encoding: "utf8", env: { ...process.env, HOME: harness.home } });
	assert.equal(read.stdout, "['2', '2', '2'] True 33 True\n", read.stderr);
});

void test("a floor set through factory settings is the floor factory floor shows", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=\n");

		const set = harness.run(["settings", "PRIORITY_FLOOR", "P2"]);

		assert.equal(set.status, 0, set.stderr || set.stdout);
		const shown = harness.run(["floor"]);

		assert.equal(shown.status, 0, shown.stderr || shown.stdout);
		assert.match(shown.stdout, /priority floor is P2/, "factory floor reads the value the settings list wrote");
	});
});

/** One refusal case: the run refuses nonzero naming the allowed values, and the Profile is untouched. */
const refused = (harness: Harness, args: Array<string>, allowed: RegExp, why: string): void => {
	const profile = harness.readProfile();
	const result = harness.run(args);

	assert.notEqual(result.status, 0, `${why}: the run refuses`);
	assert.match(result.stdout + result.stderr, allowed, `${why}: the refusal names what is allowed`);
	assert.equal(harness.readProfile(), profile, `${why}: the Profile is unchanged`);
};

void test("factory settings refuses a choice that is not one of the choices", () => {
	onMac((harness) => {
		harness.setProfile("LANDING=pull-request\n");
		refused(harness, ["settings", "LANDING", "banana"], /pull-request/, "a landing that is neither choice");
	});
});

void test("factory settings refuses a whole number that is not a whole number", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=4\n");
		refused(harness, ["settings", "MAX_RUNS", "two"], /whole number/, "words where a number belongs");
	});
});

void test("factory settings refuses a whole number below the smallest allowed", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=4\n");
		refused(harness, ["settings", "MAX_RUNS", "-1"], /'-1' is not allowed for Runs building at once: it takes a whole number of at least 0/, "a negative number of Runs is below the smallest allowed");
		const again = harness.run(["settings", "MAX_RUNS", "-1"]);
		assert.ok(!`${again.stdout}${again.stderr}`.includes("MAX_RUNS"), "the refusal names the setting by its plain name, never its key");
	});
});

void test("factory settings saves 0 for both limits, and an emptied project limit is still no limit", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=4\nMAX_PROJECTS=4\n");
		const runs = harness.run(["settings", "MAX_RUNS", "0"]);
		assert.equal(runs.status, 0, runs.stderr || runs.stdout);
		assert.match(runs.stdout, /MAX_RUNS changed from 4 to 0/, "0 Runs building at once is saved, so no new start begins");
		const projects = harness.run(["settings", "MAX_PROJECTS", "0"]);
		assert.equal(projects.status, 0, projects.stderr || projects.stdout);
		assert.equal(harness.readProfile(), "MAX_RUNS=0\nMAX_PROJECTS=0\n", "0 stands in the Profile for each limit, not none");
		assert.match(blockFor(harness.run(["settings"]).stdout, "MAX_RUNS"), /Value: 0/, "0 reads back as 0");
		assert.match(blockFor(harness.run(["settings"]).stdout, "MAX_PROJECTS"), /Value: 0/, "0 projects going at once reads back as 0, not no limit");
		const none = harness.run(["settings", "MAX_PROJECTS", "none"]);
		assert.equal(none.status, 0, none.stderr || none.stdout);
		assert.equal(harness.readProfile(), "MAX_RUNS=0\nMAX_PROJECTS=none\n", "none still saves as no limit, beside a saved 0");
		refused(harness, ["settings", "MAX_PROJECTS", "-1"], /'-1' is not allowed for Projects going at once: it takes a whole number of at least 0, or none/, "a negative number of projects is below the smallest allowed");
		refused(harness, ["settings", "FULL_CHECKS", "0"], /'0' is not allowed for Full checks at once: it takes a whole number of at least 1/, "0 full checks would land nothing, so that limit keeps 1 as its smallest");
	});
});

void test("factory settings refuses a priority that is not P0 to P4 or none", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=P1\n");
		refused(harness, ["settings", "PRIORITY_FLOOR", "P9"], /P0 to P4/, "a priority past P4");
	});
});

void test("factory settings refuses a yes-or-no setting value that is neither", () => {
	onMac((harness) => {
		harness.setProfile("CLAUDE=\n");
		const shown = harness.run(["settings", "CLAUDE"]);
		assert.equal(shown.status, 0, shown.stderr || shown.stdout);
		assert.match(shown.stdout, /Value: no/, "an empty Claude choice reads as no");
		assert.match(shown.stdout, /Allowed: yes or no\n/, "yes and no are the only allowed words");
		assert.match(shown.stdout, /Default: no/, "no is the default Claude shows");
		harness.setProfile("CLAUDE=none\n");
		assert.match(harness.run(["settings", "CLAUDE"]).stdout, /Value: no/, "a hand-typed none reads as no in the terminal too");
		refused(harness, ["settings", "CLAUDE", "maybe"], /yes or no/, "maybe is neither yes nor no");
	});
});

void test("a hand-typed quoted ~ in a folder setting and capitals in a yes-or-no value read as a saved value would, and reading leaves the Profile's text alone", () => {
	onMac((harness) => {
		const profile = 'CHAINS="~/x.json"\nCLAUDE=YES\n';

		harness.setProfile(profile);
		assert.equal(listedValue(harness, "CHAINS"), join(harness.home, "x.json"), "a quoted ~ names the home folder when read, as it would when saved, never a folder named ~");
		assert.equal(listedValue(harness, "CLAUDE"), "yes", "capitals in a yes-or-no value read in lowercase, as a saved value stands");
		assert.equal(harness.readProfile(), profile, "reading changed no text in the Profile");

		harness.setProfile("CLAUDE=maybe\n");
		assert.equal(listedValue(harness, "CLAUDE"), "yes", "behind a mistyped line the last good value is the yes the good reading noted, in its saved form");
	});
});

void test("a hand-typed none reads as empty where none is allowed and is no choice, and stands where none is itself a choice", () => {
	onMac((harness) => {
		harness.setProfile("DEMOS_URL=NONE\nGIT_NAME=None\n");
		assert.equal(listedValue(harness, "DEMOS_URL"), "", "DEMOS_URL=NONE names no address, in capitals too, never a link through the word none");
		assert.equal(listedValue(harness, "GIT_NAME"), "", "GIT_NAME=None names no commit name an install could take for a person's name");
		harness.setProfile("PHONE=none\nMAX_PROJECTS=NONE\nPRIORITY_FLOOR=none\n");
		assert.equal(listedValue(harness, "PHONE"), "none", "none is a choice for the phone, so it stands as it is");
		assert.equal(listedValue(harness, "MAX_PROJECTS"), "", "MAX_PROJECTS=NONE names no limit, in the empty form every other reader takes for none");
		assert.match(harness.run(["settings", "MAX_PROJECTS"]).stdout, /Value: none/, "the terminal still shows the project limit's none in words");
		assert.equal(listedValue(harness, "PRIORITY_FLOOR"), "", "PRIORITY_FLOOR=none names no floor, as the empty line does");
		harness.setProfile("MAX_PROJECTS=bogus\n");
		assert.equal(listedValue(harness, "MAX_PROJECTS"), "", "behind a mistyped line the noted none is in use again, as no limit");
		const record: unknown = JSON.parse(readFileSync(join(harness.home, ".local", "share", "factory", "settings-last-good.json"), "utf8"));

		assert.ok(isRecord(record), "the last good record parses");
		assert.equal(record["MAX_PROJECTS"], "none", "the record keeps the word none, the form the version before reads as no limit, never the empty form it would misread as zero");
	});
});

void test("a warning names a tilde word that is no path and a folder link as they stand in the file, from a folder under home", () => {
	onMac((harness) => {
		const work = join(harness.home, "work");
		mkdirSync(work, { recursive: true });
		mkdirSync(join(harness.home, "flows"), { recursive: true });
		const link = join(harness.dir, "flows-link");
		symlinkSync(join(harness.home, "flows"), link);

		harness.setProfile("MAX_RUNS=~4\n");
		const tilde = harness.run(["settings", "MAX_RUNS"], work);
		assert.equal(tilde.status, 0, tilde.stderr || tilde.stdout);
		assert.match(tilde.stdout, /names MAX_RUNS='~4'/, "a tilde word that is no path stands as the file holds it, not joined to the folder the command runs in");
		assert.ok(!tilde.stdout.includes(join(work, "~4")), "no working-folder path stands in the warning");

		harness.setProfile(`LIBRARY=${link}\n`);
		assert.equal(harness.run(["settings", "LIBRARY"], work).status, 0);
		harness.setProfile(`LIBRARY=${link}\nGIT_NAME="Ann\n`);
		const broken = harness.run(["settings", "LIBRARY"], work);
		assert.equal(broken.status, 0, broken.stderr || broken.stdout);
		const warningLine = broken.stdout.split("\n").find((line) => line.includes("Warning:")) ?? "";
		assert.ok(warningLine.includes(`'${link}' is in use meanwhile`), "a link outside home pointing in stands as the file holds it, not as its target");
		assert.ok(!warningLine.includes("~/flows"), "the link's target under home does not stand in for the link");
	});
});

void test("factory settings refuses empty text for a setting whose none is not allowed", () => {
	onMac((harness) => {
		harness.setProfile("PM_MODEL=chain/pm\n");
		refused(harness, ["settings", "PM_MODEL", ""], /text on one line/, "an empty model names no Chain; --default returns it");
	});
});

void test("factory settings refuses an address holding a space", () => {
	onMac((harness) => {
		harness.setProfile("GM_PEER=\n");
		refused(harness, ["settings", "GM_PEER", "two words"], /no spaces/, "an ssh host is one word");
	});
});

void test("factory settings refuses an empty folder for a setting whose none is not allowed", () => {
	onMac((harness) => {
		harness.setProfile("PROJECTS_DIR=$HOME/Projects\n");
		refused(harness, ["settings", "PROJECTS_DIR", ""], /folder or file path/, "an empty folder names no place for new projects");
	});
});

void test("factory settings refuses a list of words holding a line break", () => {
	onMac((harness) => {
		harness.setProfile("PROTECTED_TARGETS=\n");
		refused(harness, ["settings", "PROTECTED_TARGETS", "one\ntwo"], /list of words|line break/, "a line break would write a second line");
	});
});

void test("factory settings refuses a part install does not know, and saves the ones it does", () => {
	onMac((harness) => {
		harness.setProfile("PARTS=commands\n");
		refused(harness, ["settings", "PARTS", "commands archon-bar"], /any of commands, login-jobs, archon-web, hub/, "a name that does nothing is never saved");

		const result = harness.run(["settings", "PARTS", "commands hub"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(harness.readProfile(), "PARTS='commands hub'\n");
	});
});

void test("factory settings refuses a key the list does not hold", () => {
	onMac((harness) => {
		harness.setProfile("BOARD_PORT=3917\n");
		refused(harness, ["settings", "NO_SUCH_KEY", "1"], /no setting named/, "a mistyped key changes nothing");
	});
});

void test("factory settings refuses a text value holding a line break, changing nothing", () => {
	onMac((harness) => {
		harness.setProfile("GIT_NAME='Your Name'\n");
		refused(harness, ["settings", "GIT_NAME", "one\ntwo"], /line break/, "a line break would write a second Profile line");
	});
});

void test("a value holding quotes, a dollar sign, backticks or a semicolon is saved and read back exactly, running nothing when a shell sources the Profile", () => {
	onMac((harness) => {
		harness.setProfile("GIT_NAME='Your Name'\n");
		const sentinel = join(harness.dir, "pwned");
		const value = `a'b "c" $HOME \`touch ${sentinel}\` ; touch ${sentinel}`;

		const result = harness.run(["settings", "GIT_NAME", value]);

		assert.equal(result.status, 0, result.stderr || result.stdout);

		const listed = harness.run(["settings", "--json"]);

		assert.equal(listed.status, 0, listed.stderr || listed.stdout);
		const parsed: unknown = JSON.parse(listed.stdout);
		assert.ok(isRecordList(parsed), "the JSON form is a list of settings");
		const gitName = parsed.find((entry) => entry["key"] === "GIT_NAME");

		assert.equal(gitName?.["value"], value, "the settings list reads the value back exactly");

		const sourced = spawnSync("/bin/sh", ["-c", '. "$1"; printf %s "$GIT_NAME"', "sh", harness.profile], { encoding: "utf8" });

		assert.equal(sourced.status, 0, sourced.stderr);
		assert.equal(sourced.stdout, value, "a shell sourcing the Profile leaves the value exactly as set");
		assert.equal(existsSync(sentinel), false, "nothing in the value ran when the Profile was sourced");
	});
});

void test("two settings changed at once both stand", async () => {
	const harness = makeHarness();

	try {
		harness.setProfile("PM_MODEL=chain/pm\n");

		const [board, runs] = await Promise.all([
			harness.runAsync(["settings", "BOARD_PORT", "4001"]),
			harness.runAsync(["settings", "MAX_RUNS", "7"]),
		]);

		assert.equal(board.status, 0, board.stderr || board.stdout);
		assert.equal(runs.status, 0, runs.stderr || runs.stdout);

		const lines = harness.readProfile().split("\n").filter((line) => line.length > 0);

		assert.deepEqual(
			[...lines].sort(),
			["BOARD_PORT=4001", "MAX_RUNS=7", "PM_MODEL=chain/pm"].sort(),
			"neither change at once lost the other",
		);
	} finally {
		rmSync(harness.dir, { recursive: true, force: true });
	}
});

/** A guard that checks a parsed JSON value is text before the test reads it as one. */
const isText = (value: JsonValue | undefined): value is string => typeof value === "string";

/** The value in use one key's JSON listing gives, read back through the command. */
/**
 * A change refused because the Profile holds more than the command understands: one plain
 * sentence naming the line at fault and saying to change the setting by hand, with no
 * traceback and the Profile left as it was.
 */
const assertRefusedByHand = (harness: Harness, result: Result, profile: string, line: number, label: string): void => {
	const shown = result.stderr || result.stdout;

	assert.notEqual(result.status, 0, `${label}: refused, got ${shown}`);
	assert.equal(shown.trim().split("\n").length, 1, `${label}: one plain sentence, got ${shown}`);
	assert.match(shown, new RegExp(`line ${line}\\b`), `${label}: names the first line at fault`);
	assert.match(shown, /by hand/, `${label}: says to change the setting in the file by hand`);
	assert.doesNotMatch(shown, /Traceback/, `${label}: no traceback`);
	assert.equal(harness.readProfile(), profile, `${label}: the Profile is unchanged`);
};

const listedValue = (harness: Harness, key: string): string | undefined => {
	const listed = harness.run(["settings", "--json"]);

	assert.equal(listed.status, 0, listed.stderr || listed.stdout);
	const parsed: unknown = JSON.parse(listed.stdout);
	assert.ok(isRecordList(parsed), "the JSON form is a list of settings");

	const value = parsed.find((entry) => entry["key"] === key)?.["value"];

	return isText(value) ? value : undefined;
};

/** The person's own pi folder on a scratch Mac: `~/.pi/agent` under its HOME. */
const personPiDir = (harness: Harness): string => join(harness.home, ".pi", "agent");

/** The one shipped add-on the list marks for the person's own pi. */
const toolResultCap = "git:github.com/bradley-mankoff/pi-tool-result-cap";

/** A scratch person's own pi with an extensions folder and settings naming the shipped add-on
 * marked for it, so only what a test adds can differ, and the packages the test gives. */
const makePersonPi = (harness: Harness, packages: Array<unknown>): string => {
	const dir = personPiDir(harness);

	mkdirSync(join(dir, "extensions"), { recursive: true });
	writeFileSync(join(dir, "settings.json"), `${JSON.stringify({ packages: [toolResultCap, ...packages] }, null, 2)}\n`);

	return dir;
};

/** Every path under a scratch person's pi, which holds no links, with each file's text. */
const personPiSnapshot = (dir: string): Array<[string, string]> =>
	readdirSync(dir, { recursive: true, encoding: "utf8" }).sort().map((name) => {
		const path = join(dir, name);

		return [name, lstatSync(path).isFile() ? readFileSync(path, "utf8") : "not a file"];
	});

/** The lines of a settings block that name a difference in the person's own pi. */
const differenceLines = (block: string): Array<string> =>
	block.split("\n").filter((line) => line.startsWith("    The person's own pi "));

/** One setting's whole listed entry, warning included, as other programs read it. */
const listedEntry = (harness: Harness, key: string): Record<string, JsonValue> => {
	const listed = harness.run(["settings", "--json"]);

	assert.equal(listed.status, 0, listed.stderr || listed.stdout);
	const parsed: unknown = JSON.parse(listed.stdout);
	assert.ok(isRecordList(parsed), "the JSON form is a list of settings");

	const found = parsed.find((entry) => entry["key"] === key);
	assert.ok(found, `the list names ${key}`);

	return found;
};

void test("a mistyped priority floor keeps its last good value in settings, warns with what the file holds, what is allowed and the value in use, and correcting it clears the warning", () => {
	onMac((harness) => {
		harness.setProfile("PRIORITY_FLOOR=P2\n");
		assert.equal(listedValue(harness, "PRIORITY_FLOOR"), "P2", "the good floor reads as itself");

		harness.setProfile("PRIORITY_FLOOR=P9\n");
		const mistyped = harness.run(["settings", "PRIORITY_FLOOR"]);

		assert.equal(mistyped.status, 0, mistyped.stderr || mistyped.stdout);
		const block = blockFor(mistyped.stdout, "PRIORITY_FLOOR");

		assert.match(block, /Value: P2/, "the last good floor is still the value in use");
		assert.match(block, /Warning:/, "the setting carries a warning");
		assert.match(block, /P9/, "the warning names what the file holds");
		assert.match(block, /P0 to P4/, "the warning names what is allowed");
		assert.match(block, /last good value 'P2'/, "the warning names the value in use");
		assert.equal(harness.readProfile(), "PRIORITY_FLOOR=P9\n", "reading a wrong value leaves the Profile's text as it was");

		const floor = harness.run(["floor"]);

		assert.equal(floor.status, 0, floor.stderr || floor.stdout);
		assert.match(floor.stdout, /priority floor is P2/, "factory floor still shows the last good floor");
		assert.equal(harness.readProfile(), "PRIORITY_FLOOR=P9\n", "showing the floor leaves the mistyped line as it was");

		harness.setProfile("PRIORITY_FLOOR=P1\n");
		const corrected = harness.run(["settings", "PRIORITY_FLOOR"]);

		assert.equal(corrected.status, 0, corrected.stderr || corrected.stdout);
		assert.match(blockFor(corrected.stdout, "PRIORITY_FLOOR"), /Value: P1/, "the corrected floor is the value in use");
		assert.doesNotMatch(blockFor(corrected.stdout, "PRIORITY_FLOOR"), /Warning:/, "the warning is gone once the value is right");
		assert.equal(listedEntry(harness, "PRIORITY_FLOOR")["warning"], null, "the data carries no warning for a right value");
	});
});

void test("saving a setting notes its value, so a later mistyped value keeps the saved one", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=4\n");

		const saved = harness.run(["settings", "MAX_RUNS", "7"]);

		assert.equal(saved.status, 0, saved.stderr || saved.stdout);

		harness.setProfile("MAX_RUNS=lots\n");
		assert.equal(listedValue(harness, "MAX_RUNS"), "7", "the saved value is the last good one when the file is mistyped");
		assert.match(String(listedEntry(harness, "MAX_RUNS")["warning"] ?? ""), /last good value '7'/, "the warning names the saved value in use");
	});
});

void test("a setting that counts only after Apply is marked saved, not applied yet after it changes, by command or by hand, and unmarked after a successful install, and a setting that counts at once never is", () => {
	onMac((harness) => {
		harness.setProfile("PARTS=commands\nMAX_RUNS=4\n");

		// A successful install, as scripts/install.sh calls it at their end: the values its reading
		// captured are handed back and noted, so a later change stands out against them.
		const installed = (): void => {
			noteApplied({ ...process.env, HOME: harness.home });
		};

		installed();
		assert.doesNotMatch(blockFor(harness.run(["settings"]).stdout, "PARTS"), /Saved, not applied yet/, "the values the last install ran with carry no mark");
		assert.equal(listedEntry(harness, "PARTS")["not_applied"], false, "the data says the part install ran with is applied");

		assert.equal(harness.run(["settings", "PARTS", "commands hub"]).status, 0);
		assert.equal(harness.run(["settings", "MAX_RUNS", "7"]).status, 0);

		const shown = harness.run(["settings"]).stdout;

		assert.match(blockFor(shown, "PARTS"), /Saved, not applied yet/, "a saved part install has not run for yet is marked in the command");
		assert.equal(listedEntry(harness, "PARTS")["not_applied"], true, "the data marks it too, for other programs");
		assert.doesNotMatch(blockFor(shown, "MAX_RUNS"), /not applied yet/, "a limit that counts at once is never marked, though it changed with it");
		assert.equal(listedEntry(harness, "MAX_RUNS")["not_applied"], false);

		installed();

		const applied = harness.run(["settings"]).stdout;

		assert.doesNotMatch(blockFor(applied, "PARTS"), /not applied yet/, "the next successful install clears the mark");
		assert.equal(listedEntry(harness, "PARTS")["not_applied"], false);

		harness.setProfile("PARTS=commands\nMAX_RUNS=7\n");
		assert.match(blockFor(harness.run(["settings"]).stdout, "PARTS"), /Saved, not applied yet/, "a hand edit back from what the last install ran with is marked as well");

		installed();
		assert.doesNotMatch(blockFor(harness.run(["settings"]).stdout, "PARTS"), /not applied yet/, "and a successful install clears a hand edit's mark too");
	});
});

void test("a first capture, noted after a second capture took a value saved between them, notes its own values only", () => {
	onMac((harness) => {
		harness.setProfile("PARTS=commands\n");

		// A capture and a noting, through the shell face the installer itself uses:
		// --capture-applied hands the capture over as one assignment's JSON text, and
		// --record-applied notes that text handed back whole.
		const env = { ...process.env, HOME: harness.home };

		recordApplied(env, captureApplied(env));
		const first = captureApplied(env);

		assert.equal(harness.run(["settings", "PARTS", "commands hub"]).status, 0);

		const second: unknown = JSON.parse(captureApplied(env));

		assert.ok(isRecord(second), "the capture a reading hands back is a mapping by key");
		assert.equal(second["PARTS"], "commands hub", "the second capture took the value saved between the captures");

		recordApplied(env, first);

		assert.equal(listedEntry(harness, "PARTS")["not_applied"], true, "the first capture notes its own values only, so the part saved after it stands marked");
		const recordFile: unknown = JSON.parse(readFileSync(join(harness.home, ".local", "share", "factory", "settings-last-good.json"), "utf8"));

		assert.ok(isRecord(recordFile), "the settings record stands there");
		assert.ok(!("applied_pending" in recordFile), "no capture stands pending in the record for another install to mix into its noting");
	});
});

void test("a mistyped Run limit with no good value ever noted uses the default, and the warning says so", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=lots\n");

		const entry = listedEntry(harness, "MAX_RUNS");

		assert.equal(entry["value"], "4", "the default Run limit is in use");
		assert.match(String(entry["warning"] ?? ""), /MAX_RUNS='lots'/, "the warning names what the file holds");
		assert.match(String(entry["warning"] ?? ""), /whole number of at least 0/, "the warning names what is allowed");
		assert.match(String(entry["warning"] ?? ""), /no good value was ever noted/, "the warning says no good value was noted");
		assert.match(String(entry["warning"] ?? ""), /default '4'/, "the warning names the default in use");
		assert.equal(harness.readProfile(), "MAX_RUNS=lots\n", "the mistyped line stands as it was");
	});
});

void test("a mistyped full-check limit keeps its last good value", () => {
	onMac((harness) => {
		harness.setProfile("FULL_CHECKS=3\n");
		assert.equal(listedValue(harness, "FULL_CHECKS"), "3", "the good limit reads as itself");

		harness.setProfile("FULL_CHECKS=banana\n");
		const entry = listedEntry(harness, "FULL_CHECKS");

		assert.equal(entry["value"], "3", "the last good full-check limit is in use");
		assert.match(String(entry["warning"] ?? ""), /FULL_CHECKS='banana'/, "the warning names what the file holds");
		assert.match(String(entry["warning"] ?? ""), /last good value '3'/, "the warning names the value in use");
		assert.equal(harness.readProfile(), "FULL_CHECKS=banana\n", "the mistyped line stands as it was");
	});
});

void test("a mistyped full-check limit with no good value ever noted uses the default, and the warning says so", () => {
	onMac((harness) => {
		harness.setProfile("FULL_CHECKS=banana\n");

		const entry = listedEntry(harness, "FULL_CHECKS");

		assert.equal(entry["value"], "2", "the default full-check limit is in use");
		assert.match(String(entry["warning"] ?? ""), /no good value was ever noted/, "the warning says no good value was noted");
		assert.match(String(entry["warning"] ?? ""), /default '2'/, "the warning names the default in use");
	});
});

void test("a missing or empty key gives the default with no warning", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=\n");

		const runs = listedEntry(harness, "MAX_RUNS");
		const checks = listedEntry(harness, "FULL_CHECKS");

		assert.equal(runs["value"], "4", "an empty Run limit reads as its default");
		assert.equal(runs["warning"], null, "an empty key is no mistake");
		assert.equal(checks["value"], "2", "a missing full-check limit reads as its default");
		assert.equal(checks["warning"], null, "a missing key is no mistake");
	});
});

void test("an empty project limit line means no limit with no warning, and a missing line still gives the default", () => {
	onMac((harness) => {
		harness.setProfile("MAX_PROJECTS=6\n");
		assert.equal(listedValue(harness, "MAX_PROJECTS"), "6", "the good project limit reads as itself before the line is emptied");

		harness.setProfile("MAX_RUNS=\nMAX_PROJECTS=\n");
		const emptied = listedEntry(harness, "MAX_PROJECTS");
		assert.equal(emptied["value"], "", "an emptied project limit line is no limit, in the empty form every other reader takes for none");
		assert.equal(emptied["warning"], null, "an emptied project limit line warns about nothing");
		assert.match(blockFor(harness.run(["settings", "MAX_PROJECTS"]).stdout, "MAX_PROJECTS"), /Value: none/, "the terminal shows the emptied project limit as no limit");
		const runs = listedEntry(harness, "MAX_RUNS");
		assert.equal(runs["value"], "4", "an emptied Run limit still reads as its default");
		assert.equal(runs["warning"], null, "an emptied Run limit warns about nothing");

		harness.setProfile('MAX_PROJECTS=""\n');
		const quoted = listedEntry(harness, "MAX_PROJECTS");
		assert.equal(quoted["value"], "", "a quoted empty project limit line is no limit too");
		assert.equal(quoted["warning"], null, "a quoted empty project limit line warns about nothing");

		harness.setProfile("MAX_RUNS=4\n");
		const missing = listedEntry(harness, "MAX_PROJECTS");
		assert.equal(missing["value"], "4", "a missing project limit line still reads as its default");
		assert.equal(missing["warning"], null, "a missing project limit line warns about nothing");
	});
});

void test("a mistyped project limit falls back to no limit when its last good reading was the empty line", () => {
	onMac((harness) => {
		harness.setProfile("MAX_PROJECTS=\n");
		assert.equal(listedValue(harness, "MAX_PROJECTS"), "", "the empty line reads as no limit");
		const record: unknown = JSON.parse(readFileSync(join(harness.home, ".local", "share", "factory", "settings-last-good.json"), "utf8"));
		assert.ok(isRecord(record), "the last good record parses");
		assert.equal(record["MAX_PROJECTS"], "none", "the empty line notes the word none as its last good value, as a typed none does");

		harness.setProfile("MAX_PROJECTS=bogus\n");
		const mistyped = listedEntry(harness, "MAX_PROJECTS");
		assert.equal(mistyped["value"], "", "behind a mistyped line the noted no limit is in use again");
		assert.match(String(mistyped["warning"] ?? ""), /last good value 'none'/, "the warning names the noted no limit in use meanwhile");
	});
});

void test("changing another setting leaves an empty project limit line as it stands", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=4\nMAX_PROJECTS=\n");
		const changed = harness.run(["settings", "MAX_RUNS", "5"]);
		assert.equal(changed.status, 0, changed.stderr || changed.stdout);
		assert.equal(harness.readProfile(), "MAX_RUNS=5\nMAX_PROJECTS=\n", "only the Run limit line changed");
		assert.doesNotMatch(changed.stdout, /MAX_PROJECTS changed/, "the emptied project limit did not move with the change");
		assert.equal(listedValue(harness, "MAX_PROJECTS"), "", "the emptied line still reads as no limit afterwards");

		harness.setProfile('MAX_RUNS=5\nMAX_PROJECTS=""\n');
		const again = harness.run(["settings", "MAX_RUNS", "6"]);
		assert.equal(again.status, 0, again.stderr || again.stdout);
		assert.equal(harness.readProfile(), 'MAX_RUNS=6\nMAX_PROJECTS=""\n', "a quoted emptied project limit line stands as it was too");
	});
});

void test("a Profile the shell cannot read gives every setting its last good value with a warning, and no reading changes its text", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=5\nPRIORITY_FLOOR=P3\n");
		assert.equal(listedValue(harness, "MAX_RUNS"), "5", "the good Run limit reads as itself");

		const broken = 'MAX_RUNS=5\nPRIORITY_FLOOR=P3\nGIT_NAME="Ann\n';

		harness.setProfile(broken);
		const runs = listedEntry(harness, "MAX_RUNS");
		const floor = listedEntry(harness, "PRIORITY_FLOOR");
		const port = listedEntry(harness, "BOARD_PORT");

		assert.equal(runs["value"], "5", "the Run limit keeps its last good value");
		assert.equal(floor["value"], "P3", "the floor keeps its last good value");
		assert.equal(port["value"], "3917", "a setting with no noted good value keeps its default");

		for (const entry of [runs, floor, port]) {
			assert.match(String(entry["warning"] ?? ""), /could not be read|not a shell file the shell can read/, "every setting warns that the Profile could not be read");
			assert.match(String(entry["warning"] ?? ""), /unexpected EOF/, "the warning names the shell's own error");
		}

		assert.equal(harness.readProfile(), broken, "the broken Profile stands as it was");
	});
});

void test("a saved commit name holding an apostrophe reads back exactly through the settings list", () => {
	onMac((harness) => {
		// The form a saved value takes in the Profile: single-quoted, its apostrophe escaped as '\''.
		harness.setProfile("GIT_NAME='O'\\''Brien'\nGIT_EMAIL='a@example.com'\n");

		assert.equal(listedValue(harness, "GIT_NAME"), "O'Brien", "the name factory new commits under is the name the Profile saves");
	});
});

void test("a CRLF Profile's values read as meant with no warning", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=5\r\nPRIORITY_FLOOR=P2\r\n");

		const runs = listedEntry(harness, "MAX_RUNS");
		const floor = listedEntry(harness, "PRIORITY_FLOOR");

		assert.equal(runs["value"], "5", "the Run limit drops the carriage return its line ending leaves on it");
		assert.equal(runs["warning"], null, "a CRLF Run limit is no mistake");
		assert.equal(floor["value"], "P2", "the floor drops its line ending's carriage return");
		assert.equal(floor["warning"], null, "a CRLF floor is no mistake");
	});
});

void test("a mistyped value on a CRLF line warns in clean words, with no carriage return in the warning", () => {
	onMac((harness) => {
		harness.setProfile("FULL_CHECKS=banana\r\n");

		const entry = listedEntry(harness, "FULL_CHECKS");
		const warning = String(entry["warning"] ?? "");

		assert.equal(entry["value"], "2", "the default full-check limit is in use");
		assert.match(warning, /FULL_CHECKS='banana'/, "the warning names the mistyped value without its line ending");
		assert.equal(warning.includes("\r"), false, "no carriage return stands in the warning");
	});
});

void test("no Python program reads a Profile value except through the settings module", () => {
	const readers = ["bin/factory", "bin/hub-serve", "bin/run-slots", "bin/full-check"];

	for (const reader of readers) {
		const source = readFileSync(join(root, reader), "utf8");

		assert.doesNotMatch(source, /file_value\([^)]*PROFILE/, `${reader} reads no Profile value through file_value`);
		assert.doesNotMatch(source, /open\(PROFILE/, `${reader} opens no Profile of its own`);
		assert.doesNotMatch(source, /__MAX_RUNS__|__FULL_CHECKS__/, `${reader} sources no Profile value of its own`);
	}
});

void test("changing a setting whose old value spans lines replaces the whole assignment and leaves the next line readable as itself", () => {
	onMac((harness) => {
		harness.setProfile('ADDONS="npm:a managers\nnpm:b runs"\nMAX_RUNS=5\n');

		const result = harness.run(["settings", "ADDONS", "npm:c person"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /to npm:c person/, "it prints the new value");
		assert.equal(harness.readProfile(), "ADDONS='npm:c person'\nMAX_RUNS=5\n", "no line of the old value is left behind");
		assert.equal(listedValue(harness, "ADDONS"), "npm:c person", "the new value reads back");
		assert.equal(listedValue(harness, "MAX_RUNS"), "5", "the line after the old value still reads as itself");
	});
});

void test("returning a setting whose value spans lines to its default removes every line of it", () => {
	onMac((harness) => {
		harness.setProfile('ADDONS="npm:a managers\nnpm:b runs"\nMAX_RUNS=5\n');

		const result = harness.run(["settings", "ADDONS", "--default"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /to none/, "it prints the default it returned to");
		assert.equal(harness.readProfile(), "MAX_RUNS=5\n", "both lines of the old value are gone");
	});
});

void test("a Profile holding two statements on one line is listed but refuses a change, a return to the default and a floor change, naming the line at fault", () => {
	onMac((harness) => {
		const profile = "MAX_RUNS=5; MAX_RUNS=7\n";

		harness.setProfile(profile);
		assert.equal(listedValue(harness, "MAX_RUNS"), "7", "listing still reads the Profile as a shell would");

		for (const args of [["settings", "MAX_RUNS", "6"], ["settings", "MAX_RUNS", "--default"], ["floor", "P2"], ["floor", "none"]]) {
			const result = harness.run(args);

			assertRefusedByHand(harness, result, profile, 1, args.join(" "));
		}
	});
});

void test("none returns a text, address, folder or list setting to no value instead of saving the word none", () => {
	onMac((harness) => {
		const cases: Array<[string, string]> = [
			["GIT_NAME", "GIT_NAME=Bradley\n"],
			["GIT_EMAIL", "GIT_EMAIL=a@example.com\n"],
			["GM_PEER", "GM_PEER=other-mac\n"],
			["PM_SKILLS_DIR", "PM_SKILLS_DIR=/tmp/skills\n"],
			["PARTS", 'PARTS="commands hub"\n'],
		];

		for (const [key, line] of cases) {
			harness.setProfile(line);

			const result = harness.run(["settings", key, "none"]);

			assert.equal(result.status, 0, `${key}: ${result.stderr || result.stdout}`);
			assert.match(result.stdout, /to none/, `${key}: it prints none as the new value`);
			assert.equal(harness.readProfile(), "", `${key}: its line is gone, so the word none is never saved as a value`);
			assert.equal(listedValue(harness, key), "", `${key}: the value in use is empty`);
		}
	});
});

void test("setting a folder to a typed ~/ path saves the home folder it names", () => {
	onMac((harness) => {
		harness.setProfile("CHAINS=$HOME/.config/factory/chains.json\n");

		const result = harness.run(["settings", "CHAINS", "~/my chains.json"]);

		const expected = join(harness.home, "my chains.json");

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /to /, "it prints the new value");
		assert.equal(listedValue(harness, "CHAINS"), expected, "the value in use is the folder under the home folder, not a folder named ~");
		assert.equal(harness.readProfile(), `CHAINS='${expected}'\n`, "the line holds the expanded path");
	});
});

void test("setting an exported line keeps the export and prints the values that stand afterwards", () => {
	onMac((harness) => {
		harness.setProfile("export MAX_RUNS=7\n");

		const result = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from 7 to 6/, "it prints the old and new value");
		assert.equal(harness.readProfile(), "export MAX_RUNS=6\n", "the line stays exported");
	});
});

void test("returning an exported line to its default removes it and reports the default that now stands", () => {
	onMac((harness) => {
		harness.setProfile("export MAX_RUNS=7\n");

		const result = harness.run(["settings", "MAX_RUNS", "--default"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /from 7 to 4/, "it prints the old value and the default now in use");
		assert.equal(harness.readProfile(), "", "the exported line is gone");
		assert.equal(listedValue(harness, "MAX_RUNS"), "4", "the default is the value in use");
	});
});

void test("a comment on the changed line stays when the value changes", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=5 # raised for the big Mac\n");

		const result = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(harness.readProfile(), "MAX_RUNS=6 # raised for the big Mac\n", "only the value changed");
	});
});

void test("a non-UTF-8 byte in a Profile comment refuses a change cleanly and changes nothing", () => {
	onMac((harness) => {
		const bytes = Buffer.concat([Buffer.from("# bad "), Buffer.from([0xff]), Buffer.from("\nMAX_RUNS=4\n")]);

		writeFileSync(harness.profile, bytes);

		const result = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.notEqual(result.status, 0, "the run refuses");
		assert.match(result.stdout + result.stderr, /UTF-8/, "the refusal names the trouble in plain words");
		assert.doesNotMatch(result.stdout + result.stderr, /Traceback/, "the refusal is not a crash");
		assert.deepEqual(readFileSync(harness.profile), bytes, "the Profile is byte for byte unchanged");
	});
});

void test("a non-UTF-8 byte in a value gives the defaults with a warning and the floor still shows no floor", () => {
	onMac((harness) => {
		const bytes = Buffer.concat([Buffer.from("GIT_NAME=bad"), Buffer.from([0xff]), Buffer.from("\n")]);

		writeFileSync(harness.profile, bytes);

		const listed = harness.run(["settings", "--json"]);

		assert.equal(listed.status, 0, listed.stderr || listed.stdout);
		const parsed: unknown = JSON.parse(listed.stdout);
		assert.ok(isRecordList(parsed), "the JSON form is a list of settings");
		const name = parsed.find((entry) => entry["key"] === "GIT_NAME");

		assert.ok(name, "the list still names GIT_NAME");
		assert.equal(name["value"], "", "with no good value noted, the name falls back to its default");
		assert.match(String(name["warning"] ?? ""), /UTF-8/, "the warning names the trouble in plain words");
		assert.doesNotMatch(listed.stdout + listed.stderr, /Traceback/, "the warning is not a crash");
		assert.deepEqual(readFileSync(harness.profile), bytes, "the Profile is byte for byte unchanged");

		const floor = harness.run(["floor"]);

		assert.equal(floor.status, 0, floor.stderr);
		assert.match(floor.stdout, /no priority floor/, "showing the floor never breaks on a Profile it cannot read");
	});
});

void test("a whole number with thousands of digits is refused cleanly where a maximum applies", () => {
	onMac((harness) => {
		harness.setProfile("BOARD_PORT=3917\n");
		refused(harness, ["settings", "BOARD_PORT", "9".repeat(5000)], /whole number/, "a port past every allowed value");
	});
});

void test("a whole number with thousands of digits and no maximum is saved and read back exactly", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=4\n");
		const huge = "9".repeat(5000);

		const result = harness.run(["settings", "MAX_RUNS", huge]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(listedValue(harness, "MAX_RUNS"), huge, "the value in use is the number as typed");
	});
});

void test("a value holding a Unicode line separator is saved and read back exactly, and the next change still works", () => {
	onMac((harness) => {
		harness.setProfile("GIT_NAME=\n");
		const value = "a\u2028b";

		const first = harness.run(["settings", "GIT_NAME", value]);

		assert.equal(first.status, 0, first.stderr || first.stdout);
		assert.equal(listedValue(harness, "GIT_NAME"), value, "the separator is not a line break to the list");
		assert.equal(harness.readProfile().split("\n").filter((line) => line.startsWith("GIT_NAME=")).length, 1, "the value stands on one physical line");

		const second = harness.run(["settings", "GIT_NAME", "plain"]);

		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(harness.readProfile(), "GIT_NAME=plain\n", "the next change replaces the one line and leaves nothing behind");
		assert.equal(listedValue(harness, "GIT_NAME"), "plain");
	});
});

void test("changing a setting writes through a symlinked Profile to the file it points at", () => {
	onMac((harness) => {
		const target = join(harness.dir, "real-profile");

		writeFileSync(target, "MAX_RUNS=4\n");
		rmSync(harness.profile, { force: true });
		symlinkSync(target, harness.profile);

		const result = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(lstatSync(harness.profile).isSymbolicLink(), "the Profile is still a symlink");
		assert.equal(readFileSync(target, "utf8"), "MAX_RUNS=6\n", "the file the link points at holds the change");
	});
});

void test("returning ARCHON_HOME, LIBRARY and CHAINS to their defaults removes their lines and leaves the defaults standing", () => {
	onMac((harness) => {
		harness.setProfile("ARCHON_HOME=$HOME/.local/share/factory/archon\nLIBRARY=$HOME/.local/share/factory/archon/workflows\nCHAINS=$HOME/.config/factory/chains.json\n");

		for (const key of ["ARCHON_HOME", "LIBRARY", "CHAINS"]) {
			const result = harness.run(["settings", key, "--default"]);

			assert.equal(result.status, 0, `${key}: ${result.stderr || result.stdout}`);
			assert.doesNotMatch(harness.readProfile(), new RegExp(`^${key}=`, "m"), `${key}: its line is gone`);
		}

		assert.equal(listedValue(harness, "ARCHON_HOME"), join(harness.home, ".local", "share", "factory", "archon"));
		assert.equal(listedValue(harness, "LIBRARY"), join(harness.home, ".local", "share", "factory", "archon", "workflows"));
		assert.equal(listedValue(harness, "CHAINS"), join(harness.home, ".config", "factory", "chains.json"));
	});
});

void test("a Profile with a missing closing quote lists its defaults with a warning naming the shell error, refuses changes, and is unchanged", () => {
	onMac((harness) => {
		const broken = 'MAX_RUNS=5\nGIT_NAME="Ann\nFULL_CHECKS=3\n';

		harness.setProfile(broken);

		for (const args of [["settings"], ["settings", "--json"], ["settings", "MAX_RUNS"]]) {
			const result = harness.run(args);

			assert.equal(result.status, 0, `${args.join(" ")}: a reading still lists, got ${result.stderr || result.stdout}`);
			assert.match(result.stdout, /warning/i, `${args.join(" ")}: the listing warns`);
			assert.ok(result.stdout.includes("~/.config/factory/profile"), `${args.join(" ")}: names the Profile file under ~`);
			assert.match(result.stdout, /unexpected EOF/, `${args.join(" ")}: names the shell's own error`);
			assert.doesNotMatch(result.stdout + result.stderr, /Traceback/, `${args.join(" ")}: no traceback`);
			assert.equal(harness.readProfile(), broken, `${args.join(" ")}: the Profile is unchanged`);
		}

		for (const args of [["settings", "GIT_NAME", "Bob"], ["settings", "FULL_CHECKS", "--default"]]) {
			const result = harness.run(args);
			const shown = result.stderr || result.stdout;

			assert.notEqual(result.status, 0, `${args.join(" ")}: refused, got ${shown}`);
			assert.equal(shown.trim().split("\n").length, 1, `${args.join(" ")}: one plain sentence, got ${shown}`);
			assert.ok(shown.includes("~/.config/factory/profile"), `${args.join(" ")}: names the Profile file under ~`);
			assert.match(shown, /unexpected EOF/, `${args.join(" ")}: names the shell's own error`);
			assert.doesNotMatch(shown, /Traceback/, `${args.join(" ")}: no traceback`);
			assert.equal(harness.readProfile(), broken, `${args.join(" ")}: the Profile is unchanged`);
		}
	});
});

void test("a Profile with an unfinished if lists its defaults with a warning, refuses a change, and is unchanged", () => {
	onMac((harness) => {
		const broken = "if [ -d /tmp ]; then\nFULL_CHECKS=3\n";

		harness.setProfile(broken);

		const listed = harness.run(["settings"]);

		assert.equal(listed.status, 0, listed.stderr || listed.stdout);
		assert.match(listed.stdout, /Warning:/, "the listing warns that the Profile could not be read");
		assert.match(listed.stdout, /unexpected end of file/, "the warning names the shell's own error");
		assert.equal(harness.readProfile(), broken, "listing leaves the Profile unchanged");

		const result = harness.run(["settings", "FULL_CHECKS", "4"]);
		const shown = result.stderr || result.stdout;

		assert.notEqual(result.status, 0, `refused, got ${shown}`);
		assert.equal(shown.trim().split("\n").length, 1, `one plain sentence, got ${shown}`);
		assert.ok(shown.includes("~/.config/factory/profile"), "names the Profile file under ~");
		assert.match(shown, /unexpected end of file/, "names the shell's own error");
		assert.doesNotMatch(shown, /Traceback/, "no traceback");
		assert.equal(harness.readProfile(), broken, "the Profile is unchanged");
	});
});

void test("returning the only line inside an if to its default is refused before any change, naming the if's line, and the Profile is unchanged", () => {
	onMac((harness) => {
		// The command changes only a Profile it fully understands: blank lines,
		// comments and plain assignments. The if line is none of those, so the
		// change is refused there instead of leaving an empty if behind.
		const original = "if [ -d /tmp ]; then\nFULL_CHECKS=3\nfi\n";

		harness.setProfile(original);
		assert.equal(listedValue(harness, "FULL_CHECKS"), "3", "listing still reads the Profile as a shell would");

		const result = harness.run(["settings", "FULL_CHECKS", "--default"]);
		const shown = result.stderr || result.stdout;

		assert.notEqual(result.status, 0, `refused, got ${shown}`);
		assert.equal(shown.trim().split("\n").length, 1, `one plain sentence, got ${shown}`);
		assert.match(shown, /line 1/, "names the first line at fault");
		assert.match(shown, /by hand/, "says to change the setting in the file by hand");
		assert.doesNotMatch(shown, /Traceback/, "no traceback");
		assert.equal(harness.readProfile(), original, "the Profile is unchanged");
	});
});

void test("factory floor still shows no floor on a Profile the shell cannot parse", () => {
	onMac((harness) => {
		harness.setProfile('PRIORITY_FLOOR=P2\nGIT_NAME="Ann\n');

		const result = harness.run(["floor"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /no priority floor/, "a Profile that cannot be read counts as no floor, as it did before");
	});
});

void test("a setting another line refers to can change and return to its default, naming each setting whose value moved with it", () => {
	onMac((harness) => {
		harness.setProfile("ARCHON_HOME=$HOME/a\nLIBRARY=$ARCHON_HOME/workflows\nMAX_RUNS=5\n");
		const movedArchon = join(harness.dir, "x", "y");
		const oldLibrary = join(harness.home, "a", "workflows");
		const newLibrary = join(movedArchon, "workflows");

		const changed = harness.run(["settings", "ARCHON_HOME", movedArchon]);

		assert.equal(changed.status, 0, changed.stderr || changed.stdout);
		assert.ok(changed.stdout.includes("LIBRARY"), "the output names the setting that moved with it");
		assert.ok(changed.stdout.includes(oldLibrary), "the output names LIBRARY's old value");
		assert.ok(changed.stdout.includes(newLibrary), "the output names LIBRARY's new value");
		assert.equal(harness.readProfile(), `ARCHON_HOME=${movedArchon}\nLIBRARY=$ARCHON_HOME/workflows\nMAX_RUNS=5\n`, "only ARCHON_HOME's line changed; LIBRARY's line is byte for byte as it was");
		assert.equal(listedValue(harness, "LIBRARY"), newLibrary);

		const returned = harness.run(["settings", "ARCHON_HOME", "--default"]);

		assert.equal(returned.status, 0, returned.stderr || returned.stdout);
		assert.ok(returned.stdout.includes("LIBRARY"), "returning to the default also names the setting that moved");
		assert.ok(returned.stdout.includes(newLibrary), "the output names LIBRARY's old value on the return");
		assert.ok(returned.stdout.includes("/workflows"), "the output names LIBRARY's new value on the return, with ARCHON_HOME unset in the file");
		assert.equal(harness.readProfile(), "LIBRARY=$ARCHON_HOME/workflows\nMAX_RUNS=5\n", "only ARCHON_HOME's line was removed; LIBRARY's line is byte for byte as it was");
		assert.equal(listedValue(harness, "LIBRARY"), "/workflows");
	});
});

void test("a value that is not valid UTF-8 is refused in plain words with no traceback for every kind, and the Profile is unchanged", () => {
	onMac((harness) => {
		const original = "GIT_NAME='Your Name'\nMAX_RUNS=4\n";

		harness.setProfile(original);

		// Node cannot pass a byte that is not valid UTF-8 as an argument, so a
		// Python helper builds the raw byte (97, 255, 98) and execs the command
		// with it, as a person typing it in a terminal would.
		for (const key of ["GIT_NAME", "MAX_RUNS", "LANDING", "PRIORITY_FLOOR"]) {
			const result = spawnSync("python3", ["-c", "import os,sys; os.execv(sys.argv[1], [sys.argv[1], 'settings', sys.argv[2], bytes([97, 255, 98]).decode('utf-8', 'surrogateescape')])", factoryCommand, key], {
				encoding: "utf8",
				env: { ...process.env, HOME: harness.home },
			});

			const shown = result.stderr || result.stdout || "";

			assert.notEqual(result.status, 0, `${key}: refused, got ${shown}`);
			assert.match(shown, /not UTF-8/, `${key}: refused in plain words`);
			assert.doesNotMatch(shown, /Traceback/, `${key}: no traceback`);
			assert.equal(harness.readProfile(), original, `${key}: the Profile is unchanged`);
		}
	});
});

void test("a leading ~/ on an ADDONS line is saved as the full home path", () => {
	onMac((harness) => {
		harness.setProfile("ADDONS=none\n");

		const result = harness.run(["settings", "ADDONS", "~/a.ts managers\n~/b.ts runs\n/c.ts person"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(listedValue(harness, "ADDONS"), `${join(harness.home, "a.ts")} managers\n${join(harness.home, "b.ts")} runs\n/c.ts person`);
	});
});

void test("factory settings ADDONS takes several lines, one add-on on each, and refuses a line naming an unknown pi or a relative path", () => {
	onMac((harness) => {
		harness.setProfile("");

		const result = harness.run(["settings", "ADDONS", "git:github.com/example/pi-a managers runs\nnpm:@example/pi-b@1.0.0 person"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(listedValue(harness, "ADDONS"), "git:github.com/example/pi-a managers runs\nnpm:@example/pi-b@1.0.0 person", "both lines read back");
		assert.equal(harness.readProfile(), "ADDONS='git:github.com/example/pi-a managers runs\nnpm:@example/pi-b@1.0.0 person'\n", "the value is written as its lines");

		refused(harness, ["settings", "ADDONS", "git:github.com/example/pi-a robots"], /one add-on on each line/, "an unknown pi refuses the whole value");
		refused(harness, ["settings", "ADDONS", "work/a.ts managers"], /one add-on on each line/, "a relative path refuses the whole value");
		assert.equal(listedValue(harness, "ADDONS"), "git:github.com/example/pi-a managers runs\nnpm:@example/pi-b@1.0.0 person", "the refusal changed nothing");
	});
});

void test("the ADDONS entry shows the shipped and this Mac's own add-ons with their marks, says in one line each where the person's own pi lacks one the list marks for it and has one more, and writes nothing into his pi", () => {
	onMac((harness) => {
		harness.setProfile('ADDONS="git:github.com/example/pi-missing managers person\ngit:github.com/example/pi-kept managers runs person"\n');
		const personDir = makePersonPi(harness, ["git:github.com/example/pi-kept", "npm:pi-extra@1.0.0"]);
		const before = personPiSnapshot(personDir);

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const block = blockFor(result.stdout, "ADDONS");

		assert.match(block, /git:github\.com\/bradley-mankoff\/pi-chains \(managers, runs\)/, "a shipped add-on stands in the list with its marks");
		assert.match(block, /git:github\.com\/example\/pi-missing \(managers, person\)/, "this Mac's own add-on stands in the same list with its marks");
		assert.match(block, /git:github\.com\/example\/pi-kept \(managers, runs, person\)/, "and so does the one his pi loads");
		assert.deepEqual(
			differenceLines(block),
			[
				"    The person's own pi does not load git:github.com/example/pi-missing.",
				"    The person's own pi loads npm:pi-extra@1.0.0, which this list does not mark for it.",
			],
			"both differences are said, one line each",
		);
		assert.deepEqual(personPiSnapshot(personDir), before, "his pi's files are byte for byte untouched");
	});
});

void test("the ADDONS entry marks the shipped tool-result cap for all three pis and says so where the person's own pi does not load it", () => {
	onMac((harness) => {
		mkdirSync(personPiDir(harness), { recursive: true });
		writeFileSync(join(personPiDir(harness), "settings.json"), '{"packages": []}\n');

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const block = blockFor(result.stdout, "ADDONS");
		assert.ok(block.split("\n").includes(`    ${toolResultCap} (managers, runs, person) (shipped)`), "the list marks it for all three");
		assert.deepEqual(differenceLines(block), [`    The person's own pi does not load ${toolResultCap}.`], "the lack is said in one line");
	});
});

void test("the ADDONS entry shows no difference where the person's own pi loads a package from a local folder and another as an object with a source, the list naming both by git source, either of two lines for one package matching", () => {
	onMac((harness) => {
		const pkgFolder = join(harness.home, "work", "pi-local-checkout");

		mkdirSync(pkgFolder, { recursive: true });
		writeFileSync(join(pkgFolder, "package.json"), '{"name": "pi-localpkg"}\n');
		makePersonPi(harness, [
			relative(personPiDir(harness), pkgFolder),
			{ source: "git:github.com/example/pi-object@v2" },
		]);
		harness.setProfile('ADDONS="git:github.com/example/pi-localpkg managers person\ngit:github.com/example/pi-object managers person\ngit:github.com/example/pi-object@v1 runs"\n');

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const block = blockFor(result.stdout, "ADDONS");

		assert.match(block, /git:github\.com\/example\/pi-object \(managers, person\)/, "one line for the package stands for the Managers and the person");
		assert.match(block, /git:github\.com\/example\/pi-object@v1 \(runs\)/, "the same package on a second line stands for the Runs");
		assert.deepEqual(differenceLines(block), [], "neither package differs, by name, however his pi fetched it");
	});
});

void test("factory settings --json carries the add-ons, their marks and the differences for ADDONS as data", () => {
	onMac((harness) => {
		harness.setProfile('ADDONS="git:github.com/example/pi-missing managers person\ngit:github.com/example/pi-kept managers runs person"\n');
		makePersonPi(harness, ["git:github.com/example/pi-kept", "npm:pi-extra@1.0.0"]);

		const entry = listedEntry(harness, "ADDONS");
		const addons = entry["addons"];

		assert.ok(isRecordList(addons), "the add-ons are data, one record each");
		const chains = addons.find((addon) => addon["source"] === "git:github.com/bradley-mankoff/pi-chains");
		assert.ok(chains, "a shipped add-on is carried as data");
		assert.equal(chains["name"], "pi-chains", "with its name");
		assert.equal(chains["shipped"], true, "marked as shipped");
		assert.equal(chains["managers"], true, "with its Managers mark");
		assert.equal(chains["runs"], true, "with its Runs mark");
		assert.equal(chains["person"], false, "and no mark for the person's own pi");

		const missing = addons.find((addon) => addon["source"] === "git:github.com/example/pi-missing");
		assert.ok(missing, "this Mac's own add-on is carried as data beside the shipped ones");
		assert.equal(missing["shipped"], false, "marked as this Mac's own");
		assert.equal(missing["managers"], true, "with its Managers mark");
		assert.equal(missing["runs"], false, "and no Runs mark");
		assert.equal(missing["person"], true, "and a mark for the person's own pi");
		assert.equal(addons.some((addon) => addon["source"] === "npm:pi-extra@1.0.0"), false, "the extra is no add-on in the list");

		const differences = entry["differences"];

		assert.ok(isRecordList(differences), "the differences are data, one record each");
		assert.deepEqual(
			differences,
			[
				{ kind: "missing", name: "pi-missing", source: "git:github.com/example/pi-missing" },
				{ kind: "extra", name: "pi-extra", source: "npm:pi-extra@1.0.0" },
			],
			"the lack and the extra are carried as data for the Settings page to draw",
		);
	});
});

void test("on a Mac where the person has no pi folder the ADDONS entry shows the list and no differences", () => {
	onMac((harness) => {
		harness.setProfile('ADDONS="git:github.com/example/pi-missing managers person"\n');

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const block = blockFor(result.stdout, "ADDONS");

		assert.match(block, /git:github\.com\/bradley-mankoff\/pi-chains \(managers, runs\)/, "the shipped add-ons are shown");
		assert.match(block, /git:github\.com\/example\/pi-missing \(managers, person\)/, "and this Mac's own, marks and all");
		assert.deepEqual(differenceLines(block), [], "and no difference is said for a pi that is not there");

		const entry = listedEntry(harness, "ADDONS");
		const addons = entry["addons"];

		assert.ok(isRecordList(addons), "the add-ons are carried as data");
		assert.ok(addons.length > 0, "the list is not empty");
		assert.deepEqual(entry["differences"], [], "and the data carries no differences");
	});
});

void test("the ADDONS entry counts an extension file as the person's own only where his extensions folder holds that file or a link to it", () => {
	onMac((harness) => {
		const extensionFile = (name: string): string => {
			const path = join(harness.home, "work", name);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, "// an extension\n");

			return path;
		};

		const kept = extensionFile("kept.ts");
		const listed = extensionFile("listed.ts");
		const extra = extensionFile("extra.ts");
		const personDir = makePersonPi(harness, []);
		symlinkSync(kept, join(personDir, "extensions", "kept.ts"));
		symlinkSync(extra, join(personDir, "extensions", "extra.ts"));
		harness.setProfile(`ADDONS="${kept} managers person\n${listed} managers person"\n`);

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const block = blockFor(result.stdout, "ADDONS");

		assert.deepEqual(
			differenceLines(block),
			[
				`    The person's own pi does not load ${listed}.`,
				`    The person's own pi loads ${realpathSync(extra)}, which this list does not mark for it.`,
			],
			"the linked kept file differs in nothing, the unlinked listed file and the linked extra each say one line",
		);
	});
});

void test("the ADDONS entry does not count two scoped packages of one last name as the same add-on for the person's own pi", () => {
	onMac((harness) => {
		harness.setProfile('ADDONS="npm:@example/pi-scoped@1.0.0 managers person"\n');
		makePersonPi(harness, ["npm:@other/pi-scoped@2.0.0"]);

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const block = blockFor(result.stdout, "ADDONS");

		assert.deepEqual(
			differenceLines(block),
			[
				"    The person's own pi does not load npm:@example/pi-scoped@1.0.0.",
				"    The person's own pi loads npm:@other/pi-scoped@2.0.0, which this list does not mark for it.",
			],
			"matching last names in two scopes are two add-ons, so both differences stand",
		);
	});
});

void test("the ADDONS entry counts a folder in the person's extensions folder as loaded where a line marks that folder for him, and as an extra where no line does", () => {
	onMac((harness) => {
		const folder = join(harness.home, "work", "subagent");
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "index.ts"), "// an extension folder\n");
		const personDir = makePersonPi(harness, []);
		symlinkSync(folder, join(personDir, "extensions", "subagent"));

		harness.setProfile(`ADDONS="${folder} managers person"\n`);
		const marked = harness.run(["settings", "ADDONS"]);

		assert.equal(marked.status, 0, marked.stderr || marked.stdout);
		const markedBlock = blockFor(marked.stdout, "ADDONS");
		assert.deepEqual(differenceLines(markedBlock), [], "a folder his extensions folder links to is his where the list marks that folder for him");
		assert.match(markedBlock, /git:github\.com\/bradley-mankoff\/pi-chains \(managers, runs\) \(shipped\)/, "the text form says which add-ons are shipped");
		assert.ok(markedBlock.split("\n").includes(`    ${folder} (managers, person)`), "and this Mac's own add-on is not said to be shipped");

		harness.setProfile(`ADDONS="${folder} managers"\n`);
		const unmarked = harness.run(["settings", "ADDONS"]);

		assert.equal(unmarked.status, 0, unmarked.stderr || unmarked.stdout);
		assert.deepEqual(
			differenceLines(blockFor(unmarked.stdout, "ADDONS")),
			[`    The person's own pi loads ${realpathSync(folder)}, which this list does not mark for it.`],
			"without a line marking the folder for him, the folder his pi loads is said in one line",
		);
	});
});

void test("hidden names and dead links in the person's extensions folder are not loaded, and a dead link the list marks for him is said as not loaded", () => {
	onMac((harness) => {
		const gone = join(harness.home, "work", "gone.ts");
		const personDir = makePersonPi(harness, []);
		writeFileSync(join(personDir, "extensions", ".DS_Store"), "not an extension");
		writeFileSync(join(personDir, "extensions", ".hidden.ts"), "// hidden\n");
		symlinkSync(gone, join(personDir, "extensions", "gone.ts"));
		harness.setProfile(`ADDONS="${gone} managers person"\n`);

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(
			differenceLines(blockFor(result.stdout, "ADDONS")),
			[`    The person's own pi does not load ${gone}.`],
			"hidden names give no loads line, and the dead link does not count as loading the file the list marks for him",
		);
	});
});

void test("only what pi would load from the person's extensions folder gives a line: not a .json file, a README.md or a folder with no entry file, but a folder whose package.json names an existing entry", () => {
	onMac((harness) => {
		const extensions = join(makePersonPi(harness, []), "extensions");

		const folder = (name: string, files: Record<string, string>): string => {
			mkdirSync(join(extensions, name));

			for (const [file, content] of Object.entries(files)) {
				writeFileSync(join(extensions, name, file), content);
			}

			return realpathSync(join(extensions, name));
		};

		writeFileSync(join(extensions, "pi-footer.json"), "{}\n");
		writeFileSync(join(extensions, "README.md"), "# Notes\n");
		folder("lib", { "helper.ts": "// no entry file\n" });
		folder("moved", { "package.json": '{"name": "moved", "pi": {"extensions": ["./gone.ts"]}}\n' });
		const named = folder("named", { "package.json": '{"name": "named", "pi": {"extensions": ["./main.ts"]}}\n', "main.ts": "// the entry\n" });

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(
			differenceLines(blockFor(result.stdout, "ADDONS")),
			[`    The person's own pi loads ${named}, which this list does not mark for it.`],
			"the one folder with an entry pi finds is said, and nothing else there",
		);
	});
});

void test("a folder the person's pi settings name that is no longer there does not count as loaded", () => {
	onMac((harness) => {
		const gone = join(harness.home, "work", "pi-gone");
		makePersonPi(harness, [gone]);
		harness.setProfile('ADDONS="git:github.com/example/pi-gone managers person"\n');

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(
			differenceLines(blockFor(result.stdout, "ADDONS")),
			["    The person's own pi does not load git:github.com/example/pi-gone."],
			"pi skips a path that is not there, so the lack is said and no extra is",
		);
	});
});

void test("a settings file in the person's pi that is not JSON is said in one line and names no differences", () => {
	onMac((harness) => {
		harness.setProfile('ADDONS="npm:pi-a managers person"\n');
		const personDir = makePersonPi(harness, ["npm:pi-a"]);
		writeFileSync(join(personDir, "settings.json"), '{"packages": ["npm:pi-a",]}\n');

		const result = harness.run(["settings", "ADDONS"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const block = blockFor(result.stdout, "ADDONS");
		assert.deepEqual(
			differenceLines(block),
			["    The person's own pi settings file cannot be read as JSON, so no differences are named."],
			"one line says the file cannot be read, and no lack or extra is named from it",
		);
		assert.match(block, /npm:pi-a \(managers, person\)/, "the list itself still stands");

		const entry = listedEntry(harness, "ADDONS");
		assert.deepEqual(entry["differences"], [], "the JSON form names no differences");
		assert.equal(entry["person_settings_unreadable"], true, "and the JSON form says his settings file could not be read");
	});
});

void test("a change after a value spanning lines leaves the spanning value byte for byte", () => {
	onMac((harness) => {
		harness.setProfile('ADDONS="npm:a managers\nnpm:b runs" # the packs\nMAX_RUNS=5\n');

		const result = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(harness.readProfile(), 'ADDONS="npm:a managers\nnpm:b runs" # the packs\nMAX_RUNS=6\n');
		assert.equal(listedValue(harness, "ADDONS"), "npm:a managers\nnpm:b runs");
	});
});

void test("a Profile holding an if block refuses a change, a return to the default and a floor change, and still lists and reads", () => {
	onMac((harness) => {
		const profile = "if [ -d /tmp ]; then\nFULL_CHECKS=3\nMAX_RUNS=5\nfi\n";

		harness.setProfile(profile);
		assert.equal(listedValue(harness, "FULL_CHECKS"), "3", "listing still reads the Profile as a shell would");

		const floor = harness.run(["floor"]);

		assert.equal(floor.status, 0, floor.stderr || floor.stdout);
		assert.match(floor.stdout, /no priority floor/, "reading the floor still works");

		for (const args of [["settings", "FULL_CHECKS", "4"], ["settings", "FULL_CHECKS", "--default"], ["settings", "MAX_RUNS", "6"], ["floor", "P2"], ["floor", "none"]]) {
			const result = harness.run(args);

			assertRefusedByHand(harness, result, profile, 1, args.join(" "));
		}
	});
});

void test("a change in a CRLF Profile leaves the other CRLF lines byte for byte", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=5 # hi\r\nGIT_NAME='Ann'\r\n");

		const result = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(harness.readProfile(), "MAX_RUNS=6 # hi\r\nGIT_NAME='Ann'\r\n");
		assert.equal(listedValue(harness, "MAX_RUNS"), "6");
	});
});

void test("a Profile with no final newline keeps having none for a changed last line and gains a clean line for a new setting", () => {
	onMac((harness) => {
		harness.setProfile("GIT_NAME='Ann'\nMAX_RUNS=5");

		const changed = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.equal(changed.status, 0, changed.stderr || changed.stdout);
		assert.equal(harness.readProfile(), "GIT_NAME='Ann'\nMAX_RUNS=6");

		const added = harness.run(["settings", "BOARD_PORT", "4000"]);

		assert.equal(added.status, 0, added.stderr || added.stdout);
		assert.equal(harness.readProfile(), "GIT_NAME='Ann'\nMAX_RUNS=6\nBOARD_PORT=4000\n");
	});
});

void test("a Profile holding a dollar-quoted or command-substitution value refuses a change, a return to the default and a floor change, and still lists and reads the floor", () => {
	onMac((harness) => {
		const profiles: Array<[string, string, string]> = [
			["dollar-quoted", "GIT_NAME=$'O\\'Brien'\n# keep me\nMAX_RUNS=6\nPRIORITY_FLOOR=P1\nEXTRA=1\n", "O'Brien"],
			["command substitution", "GIT_NAME=$(printf Ann # don't ask\n)\n# keep me\nMAX_RUNS=6\nPRIORITY_FLOOR=P1\nEXTRA=1\n", "Ann"],
		];

		for (const [form, profile, listed] of profiles) {
			harness.setProfile(profile);
			assert.equal(listedValue(harness, "GIT_NAME"), listed, `${form}: listing still reads the value as a shell would`);

			const floor = harness.run(["floor"]);

			assert.equal(floor.status, 0, `${form}: ${floor.stderr || floor.stdout}`);
			assert.match(floor.stdout, /priority floor is P1/, `${form}: reading the floor still works`);

			for (const args of [["settings", "GIT_NAME", "Bob"], ["settings", "GIT_NAME", "--default"], ["settings", "MAX_RUNS", "7"], ["floor", "P2"], ["floor", "none"]]) {
				const result = harness.run(args);

				assertRefusedByHand(harness, result, profile, 1, `${form} ${args.join(" ")}`);
			}
		}
	});
});

void test("a Profile holding a here-document with a line that looks like a setting refuses a change, a return to the default and a floor change, and still lists", () => {
	onMac((harness) => {
		const profile = "cat <<EOF >/dev/null\nMAX_RUNS=9\nEOF\nMAX_RUNS=5\n";

		harness.setProfile(profile);
		assert.equal(listedValue(harness, "MAX_RUNS"), "5", "listing still reads the assignment after the here-document as a shell would");

		for (const args of [["settings", "MAX_RUNS", "6"], ["settings", "MAX_RUNS", "--default"], ["floor", "P2"]]) {
			const result = harness.run(args);

			assertRefusedByHand(harness, result, profile, 1, args.join(" "));
		}
	});
});

void test("a refusal names the first line at fault after a value spanning lines", () => {
	onMac((harness) => {
		const profile = 'ADDONS="npm:a managers\nnpm:b runs"\nGIT_NAME=$(printf Ann)\nMAX_RUNS=5\n';

		harness.setProfile(profile);

		const result = harness.run(["settings", "MAX_RUNS", "6"]);
		const shown = result.stderr || result.stdout;

		assert.notEqual(result.status, 0, `refused, got ${shown}`);
		assert.match(shown, /line 3/, "names the command-substitution line, not a line inside the spanning value");
		assert.doesNotMatch(shown, /line [12][^0-9]/, "names no earlier line");
		assert.equal(harness.readProfile(), profile, "the Profile is unchanged");
	});
});

void test("the shipped Profile can be changed, with every byte outside the changed assignment the same", () => {
	onMac((harness) => {
		const shipped = readFileSync(shippedProfilePath, "utf8");

		harness.setProfile(shipped);

		const changed = harness.run(["settings", "PM_MODEL", "chain/conductance"]);

		assert.equal(changed.status, 0, changed.stderr || changed.stdout);
		assert.equal(harness.readProfile(), shipped.replace("PM_MODEL=chain/pm\n", "PM_MODEL=chain/conductance\n"), "only the PM_MODEL line changed");

		const returned = harness.run(["settings", "LANDING", "--default"]);

		assert.equal(returned.status, 0, returned.stderr || returned.stdout);
		assert.equal(harness.readProfile(), shipped.replace("PM_MODEL=chain/pm\n", "PM_MODEL=chain/conductance\n").replace("LANDING=pull-request\n", ""), "only the LANDING line was removed");
	});
});

void test("a change in a Profile with an export prefix, a comment after a spanning value, CRLF line ends and no final newline leaves every other byte the same", () => {
	onMac((harness) => {
		harness.setProfile("export MAX_RUNS=5 # hi\r\nADDONS=\"npm:a managers\r\nnpm:b runs\" # the packs\r\nGIT_NAME='Ann'");

		const changed = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.equal(changed.status, 0, changed.stderr || changed.stdout);
		assert.equal(harness.readProfile(), "export MAX_RUNS=6 # hi\r\nADDONS=\"npm:a managers\r\nnpm:b runs\" # the packs\r\nGIT_NAME='Ann'", "only the MAX_RUNS value changed");

		const renamed = harness.run(["settings", "GIT_NAME", "Bob Bob"]);

		assert.equal(renamed.status, 0, renamed.stderr || renamed.stdout);
		assert.equal(harness.readProfile(), "export MAX_RUNS=6 # hi\r\nADDONS=\"npm:a managers\r\nnpm:b runs\" # the packs\r\nGIT_NAME='Bob Bob'", "the last line changed and still has no final newline");
		assert.equal(listedValue(harness, "GIT_NAME"), "Bob Bob");
	});
});

void test("a change on a CRLF line with no comment writes that one line with a plain line ending and leaves every other CRLF line byte for byte", () => {
	onMac((harness) => {
		harness.setProfile("MAX_RUNS=5\r\nPRIORITY_FLOOR=P1\r\nGIT_NAME='Ann'\r\n");

		const listed = harness.run(["settings", "MAX_RUNS"]);

		assert.equal(listed.status, 0, listed.stderr || listed.stdout);
		assert.match(listed.stdout, /Value: 5\n/, "the listed value drops the carriage return a CRLF line ending leaves on it");
		assert.equal(listed.stdout.includes("\r"), false, "no part of the listing carries a carriage return");

		const result = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /factory: MAX_RUNS changed from 5 to 6\n/, "it prints the whole old and new value sentence, undamaged by a carriage return");
		assert.equal(result.stdout.includes("\r"), false, "no part of the change message carries a carriage return");
		assert.equal(harness.readProfile(), "MAX_RUNS=6\nPRIORITY_FLOOR=P1\r\nGIT_NAME='Ann'\r\n", "only the changed line's ending became a plain newline, so the shell reads the new value without a carriage return; every other byte stays");
		assert.equal(listedValue(harness, "MAX_RUNS"), "6", "the new value reads back");
	});
});

/** Run the command with a timeout, reporting whether the timeout ended it. */
const runTimed = (harness: Harness, args: Array<string>, timeoutMs = 5000): Result & { timedOut: boolean; elapsedMs: number } => {
	const startedAt = Date.now();

	const result = spawnSync(factoryCommand, args, {
		encoding: "utf8",
		timeout: timeoutMs,
		env: { ...process.env, HOME: harness.home },
	});

	// The timeout ends the run with a signal and an ETIMEDOUT error; the
	// command itself never ends by a signal, so either mark means it timed out.
	const timedOut = result.signal !== null || (result.error?.message.includes("ETIMEDOUT") ?? false);

	return {
		status: result.status,
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? "",
		timedOut,
		elapsedMs: Date.now() - startedAt,
	};
};

void test("a fault after a long path or many references is refused promptly, for a settings change and a floor change", () => {
	onMac((harness) => {
		const profiles = [
			`LIBRARY=/Users/${"folder/".repeat(60)}; X=1\nMAX_RUNS=5\nPRIORITY_FLOOR=P1\n`,
			`LIBRARY=${"$HOME/".repeat(200)}; X=1\nMAX_RUNS=5\nPRIORITY_FLOOR=P1\n`,
		];

		for (const profile of profiles) {
			harness.setProfile(profile);

			for (const args of [["settings", "MAX_RUNS", "6"], ["floor", "P2"]]) {
				const result = runTimed(harness, args);
				const shown = result.stderr || result.stdout;

				assert.equal(result.timedOut, false, `${args.join(" ")}: refused within the timeout, not left running (took ${result.elapsedMs}ms, got ${shown})`);
				assertRefusedByHand(harness, result, profile, 1, args.join(" "));
			}
		}
	});
});

void test("a # that starts a second statement or a command substitution refuses a change and a floor change, naming the line at fault", () => {
	onMac((harness) => {
		const cases: Array<{ profile: string; args: Array<string>; listed: Array<[string, string]> }> = [
			{
				profile: "GIT_NAME=Ann#v1; MAX_RUNS=6\n",
				args: ["settings", "GIT_NAME", "--default"],
				listed: [["GIT_NAME", "Ann#v1"], ["MAX_RUNS", "6"]],
			},
			{
				profile: "GIT_NAME=x#$(printf hi)\nMAX_RUNS=5\n",
				args: ["settings", "MAX_RUNS", "6"],
				listed: [["GIT_NAME", "x#hi"], ["MAX_RUNS", "5"]],
			},
		];

		for (const { profile, args, listed } of cases) {
			harness.setProfile(profile);

			for (const [key, value] of listed) {
				assert.equal(listedValue(harness, key), value, `${key}: listing still reads the Profile as a shell would`);
			}

			for (const runArgs of [args, ["floor", "P2"]]) {
				const result = harness.run(runArgs);

				assertRefusedByHand(harness, result, profile, 1, runArgs.join(" "));
			}
		}
	});
});

void test("returning a setting to its default deletes nothing inside a quoted value that holds a line like the setting", () => {
	onMac((harness) => {
		const profile = "EXTRA=x#don't\nMAX_RUNS=6\nOTHER=z#it's\n";

		harness.setProfile(profile);
		assert.equal(listedValue(harness, "MAX_RUNS"), "4", "the MAX_RUNS line stands inside EXTRA's quoted value, so the shell reads the default");

		const result = harness.run(["settings", "MAX_RUNS", "--default"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(harness.readProfile(), profile, "no text inside the quoted value is deleted");
		assert.equal(listedValue(harness, "MAX_RUNS"), "4", "MAX_RUNS still reads as the default");
	});
});

void test("a # inside a value stays part of the value", () => {
	onMac((harness) => {
		harness.setProfile("GIT_NAME=x#c\nMAX_RUNS=5\n");
		assert.equal(listedValue(harness, "GIT_NAME"), "x#c", "the value read back holds the #");

		const changedRuns = harness.run(["settings", "MAX_RUNS", "6"]);

		assert.equal(changedRuns.status, 0, changedRuns.stderr || changedRuns.stdout);
		assert.equal(harness.readProfile(), "GIT_NAME=x#c\nMAX_RUNS=6\n", "the line holding the # value is unchanged");

		const renamed = harness.run(["settings", "GIT_NAME", "y#z"]);

		assert.equal(renamed.status, 0, renamed.stderr || renamed.stdout);
		assert.equal(listedValue(harness, "GIT_NAME"), "y#z", "a # in the new value reads back exactly");
	});
});

/** A scratch project: a git repo with Beads and a .archon/.env holding the text given. */
const makeProject = (harness: Harness, name: string, envText: string): string => {
	const folder = join(harness.dir, name);

	mkdirSync(join(folder, ".beads"), { recursive: true });
	mkdirSync(join(folder, ".archon"), { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", folder]);
	writeFileSync(join(folder, ".archon", ".env"), envText);

	return folder;
};

void test("a project's first own value makes its settings file and leaves the checkout clean, with one exclude line", () => {
	onMac((harness) => {
		const folder = join(harness.dir, "gamma");

		mkdirSync(join(folder, ".beads"), { recursive: true });
		execFileSync("git", ["init", "-q", "-b", "main", folder]);

		for (const value of ["self", "ask"]) {
			const written = harness.run(["settings", "SPEC_REVIEW", value, "--here"], folder);

			assert.equal(written.status, 0, written.stderr || written.stdout);
		}

		assert.equal(readProjectEnv(folder), "SPEC_REVIEW=ask\n");
		assert.equal(execFileSync("git", ["-C", folder, "status", "--porcelain"], { encoding: "utf8" }), "", "git shows no settings file");
		assert.equal(readFileSync(join(folder, ".git", "info", "exclude"), "utf8").split("\n").filter((line) => line === ".archon/.env").length, 1, "the line is added once");
	});
});

/** Every line of a project's .archon/.env, as the file stands. */
const readProjectEnv = (folder: string): string => readFileSync(join(folder, ".archon", ".env"), "utf8");

/** Rewrites a scratch project's settings file, as a hand edit would. */
const setProjectEnv = (folder: string, text: string): void => {
	writeFileSync(join(folder, ".archon", ".env"), text);
};

void test("factory settings KEY value --here writes only the project's own value in the project it runs in, and --default --here takes it away", () => {
	onMac((harness) => {
		const profile = "SPEC_REVIEW=ask\nLANDING=pull-request\n";

		harness.setProfile(profile);
		const alpha = makeProject(harness, "alpha", "# alpha's own settings\nFACTORY_CHECK=true\n");
		const beta = makeProject(harness, "beta", "FACTORY_CHECK=true\n");

		const spec = harness.run(["settings", "SPEC_REVIEW", "self", "--here"], alpha);

		assert.equal(spec.status, 0, spec.stderr || spec.stdout);
		assert.match(spec.stdout, /from ask to self/, "it prints the old and new value in force");
		assert.equal(readProjectEnv(alpha), "# alpha's own settings\nFACTORY_CHECK=true\nSPEC_REVIEW=self\n", "only alpha's own line is added, every other line and comment as it was");

		const landing = harness.run(["settings", "LANDING", "squash", "--here"], alpha);

		assert.equal(landing.status, 0, landing.stderr || landing.stdout);
		assert.equal(readProjectEnv(alpha), "# alpha's own settings\nFACTORY_CHECK=true\nSPEC_REVIEW=self\nFACTORY_LANDING=squash\n", "the landing is alpha's own FACTORY_LANDING line");
		assert.equal(readProjectEnv(beta), "FACTORY_CHECK=true\n", "the other project's file is as it was");
		assert.equal(harness.readProfile(), profile, "this Mac's Profile is as it was");

		const inForce = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(inForce.status, 0, inForce.stderr || inForce.stdout);
		assert.equal(inForce.stdout, "self\n", "--here reads the project's own value");
		assert.equal(harness.run(["settings", "LANDING", "--here"], alpha).stdout, "squash\n", "the landing in force there is the project's own");
		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], beta).stdout, "ask\n", "a project with no value of its own takes this Mac's");

		const gone = harness.run(["settings", "SPEC_REVIEW", "--default", "--here"], alpha);

		assert.equal(gone.status, 0, gone.stderr || gone.stdout);
		assert.equal(readProjectEnv(alpha), "# alpha's own settings\nFACTORY_CHECK=true\nFACTORY_LANDING=squash\n", "--default --here removes only that project's line");
		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "ask\n", "the value in force is this Mac's again");

		const landingGone = harness.run(["settings", "LANDING", "--default", "--here"], alpha);

		assert.equal(landingGone.status, 0, landingGone.stderr || landingGone.stdout);
		assert.equal(readProjectEnv(alpha), "# alpha's own settings\nFACTORY_CHECK=true\n", "the landing line is gone too");
		assert.equal(harness.run(["settings", "LANDING", "--here"], alpha).stdout, "pull-request\n", "the landing in force is this Mac's again");
	});
});

void test("a trailing comment on a project's own line stands when its value changes, and the value still reads", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=ask\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=ask # the person's call\nFACTORY_CHECK=true\n");

		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "ask\n", "the value reads without its comment");

		const changed = harness.run(["settings", "SPEC_REVIEW", "self", "--here"], alpha);

		assert.equal(changed.status, 0, changed.stderr || changed.stdout);
		assert.equal(readProjectEnv(alpha), "SPEC_REVIEW=self # the person's call\nFACTORY_CHECK=true\n", "the comment stands and only the value moved");
		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "self\n", "the new value reads back");
	});
});

void test("a project's own line written with export changes and reads back as the value in force", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=ask\n");
		const alpha = makeProject(harness, "alpha", "export SPEC_REVIEW=self\nFACTORY_CHECK=true\n");

		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "self\n", "an export line reads as the project's value, not this Mac's");

		const changed = harness.run(["settings", "SPEC_REVIEW", "ask", "--here"], alpha);

		assert.equal(changed.status, 0, changed.stderr || changed.stdout);
		assert.equal(readProjectEnv(alpha), "export SPEC_REVIEW=ask\nFACTORY_CHECK=true\n", "the export line took the new value, its form kept");
		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "ask\n", "the changed value reads back");

		const back = harness.run(["settings", "SPEC_REVIEW", "self", "--here"], alpha);

		assert.equal(back.status, 0, back.stderr || back.stdout);
		assert.equal(readProjectEnv(alpha), "export SPEC_REVIEW=self\nFACTORY_CHECK=true\n", "and back again on the same line");
		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "self\n", "this Mac's ask never stands in for it");
	});
});

void test("--here reads and writes the main checkout's file from a linked worktree and from a subfolder", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=ask\nLANDING=pull-request\n");
		const alpha = makeProject(harness, "alpha", "# keep me\nFACTORY_CHECK=true\n");
		const worktree = join(harness.dir, "alpha-build");
		const subfolder = join(alpha, "docs");

		mkdirSync(subfolder, { recursive: true });
		writeFileSync(join(alpha, "README.md"), "alpha\n");
		execFileSync("git", ["-C", alpha, "add", "README.md"]);
		execFileSync("git", ["-C", alpha, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "start"]);
		execFileSync("git", ["-C", alpha, "worktree", "add", "-q", worktree]);

		const fromWorktree = harness.run(["settings", "SPEC_REVIEW", "self", "--here"], worktree);

		assert.equal(fromWorktree.status, 0, fromWorktree.stderr || fromWorktree.stdout);
		assert.equal(readProjectEnv(alpha), "# keep me\nFACTORY_CHECK=true\nSPEC_REVIEW=self\n", "the main checkout's file took the value, every other line as it was");
		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], worktree).stdout, "self\n", "the worktree reads the main checkout's value");

		const fromSubfolder = harness.run(["settings", "LANDING", "squash", "--here"], subfolder);

		assert.equal(fromSubfolder.status, 0, fromSubfolder.stderr || fromSubfolder.stdout);
		assert.equal(readProjectEnv(alpha), "# keep me\nFACTORY_CHECK=true\nSPEC_REVIEW=self\nFACTORY_LANDING=squash\n", "a subfolder writes the same file");
		assert.equal(harness.run(["settings", "LANDING", "--here"], subfolder).stdout, "squash\n", "a subfolder reads the same value");
	});
});

void test("--here with a value that is not allowed, with any other key, or outside a project changes nothing and is refused with the reason", () => {
	onMac((harness) => {
		const profile = "SPEC_REVIEW=ask\nMAX_RUNS=4\n";

		harness.setProfile(profile);
		const alpha = makeProject(harness, "alpha", "FACTORY_CHECK=true\n");
		const before = readProjectEnv(alpha);

		const badValue = harness.run(["settings", "SPEC_REVIEW", "banana", "--here"], alpha);

		assert.notEqual(badValue.status, 0, "a value that is not allowed is refused");
		assert.match(badValue.stdout + badValue.stderr, /ask, self/, "the refusal names what SPEC_REVIEW takes");
		assert.equal(readProjectEnv(alpha), before, "the project's file is unchanged");

		const otherKey = harness.run(["settings", "MAX_RUNS", "9", "--here"], alpha);

		assert.notEqual(otherKey.status, 0, "a setting no project chooses is refused --here");
		assert.match(otherKey.stdout + otherKey.stderr, /SPEC_REVIEW/, "the refusal names the settings a project may choose");
		assert.match(otherKey.stdout + otherKey.stderr, /LANDING/, "the refusal names both of them");
		assert.equal(readProjectEnv(alpha), before, "the project's file is still unchanged");
		assert.equal(harness.readProfile(), profile, "this Mac's Profile is unchanged too");

		const outside = harness.run(["settings", "SPEC_REVIEW", "self", "--here"], harness.dir);

		assert.notEqual(outside.status, 0, "outside a project --here is refused");
		assert.match(outside.stdout + outside.stderr, /not in a project/, "the refusal says there is no project here");
		assert.equal(existsSync(join(harness.dir, ".archon")), false, "no settings file was made outside a project");

		const outsideRead = harness.run(["settings", "SPEC_REVIEW", "--here"], harness.dir);

		assert.notEqual(outsideRead.status, 0, "reading --here outside a project is refused too");
		assert.match(outsideRead.stdout + outsideRead.stderr, /not in a project/, "the reading refusal says the same");
	});
});

void test("--here in a folder that holds Beads and no git repo, as bd leaves the home folder, is refused and makes no settings file", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=ask\n");
		mkdirSync(join(harness.home, ".beads"), { recursive: true });

		const result = harness.run(["settings", "SPEC_REVIEW", "self", "--here"], harness.home);

		assert.notEqual(result.status, 0, "the home folder is no project");
		assert.match(result.stdout + result.stderr, /not in a project/, "the refusal says there is no project here");
		assert.equal(existsSync(join(harness.home, ".archon")), false, "nothing is written beside Archon's own files");
	});
});

void test("factory settings names under each of the two project settings every project whose own value differs from this Mac's, in text and in --json", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=ask\nLANDING=pull-request\n");
		const differs = makeProject(harness, "differs-proj", "SPEC_REVIEW=self\nFACTORY_LANDING=squash\n");
		const same = makeProject(harness, "same-proj", "SPEC_REVIEW=ask\nFACTORY_LANDING=pull-request\n");
		const none = makeProject(harness, "none-proj", "FACTORY_CHECK=true\n");

		writeFileSync(join(harness.home, ".config", "factory", "projects"), `${differs}\n${same}\n${none}\n`);

		const listed = harness.run(["settings"]);

		assert.equal(listed.status, 0, listed.stderr || listed.stdout);
		const specBlock = blockFor(listed.stdout, "SPEC_REVIEW");
		const landingBlock = blockFor(listed.stdout, "LANDING");

		assert.match(specBlock, /differs-proj/, "the Spec block names the project that differs");
		assert.match(specBlock, /self/, "the Spec block gives its value");
		assert.doesNotMatch(specBlock, /same-proj/, "a project naming this Mac's value is not named");
		assert.doesNotMatch(specBlock, /none-proj/, "a project naming no value is not named");
		assert.match(landingBlock, /differs-proj/, "the landing block names the same project");
		assert.match(landingBlock, /squash/, "the landing block gives its value");
		assert.doesNotMatch(landingBlock, /same-proj/, "the landing block leaves the same-valued project out");

		const asJson = harness.run(["settings", "--json"]);

		assert.equal(asJson.status, 0, asJson.stderr || asJson.stdout);
		const parsed: unknown = JSON.parse(asJson.stdout);
		assert.ok(isRecordList(parsed), "the JSON form is a list of settings");
		const byKey = new Map(parsed.map((entry) => [entry["key"], entry]));

		assert.deepEqual(byKey.get("SPEC_REVIEW")?.["projects"], [{ project: "differs-proj", value: "self" }], "the data names the differing project and its Spec value");
		assert.deepEqual(byKey.get("LANDING")?.["projects"], [{ project: "differs-proj", value: "squash" }], "the data names its landing value too");
		assert.deepEqual(byKey.get("MAX_RUNS")?.["projects"], [], "a setting no project chooses names no projects");
	});
});

void test("a mistyped project Spec value keeps the project's last read value, warns on --here's error output, and leaves its file unchanged", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=ask\nFACTORY_CHECK=true\n");

		const read = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(read.status, 0, read.stderr || read.stdout);
		assert.equal(read.stdout, "ask\n", "the project's own value reads first");
		assert.equal(read.stderr, "", "a right value warns about nothing");

		setProjectEnv(alpha, "SPEC_REVIEW=akk\nFACTORY_CHECK=true\n");

		const mistyped = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(mistyped.status, 0, mistyped.stderr || mistyped.stdout);
		assert.equal(mistyped.stdout, "ask\n", "the last good project value is in force, not this Mac's");
		assert.match(mistyped.stderr, /alpha/, "the warning names the project");
		assert.match(mistyped.stderr, /akk/, "the warning names what the file holds");
		assert.match(mistyped.stderr, /ask, self/, "the warning names what is allowed");
		assert.match(mistyped.stderr, /'ask' is in use/, "the warning names the value in use");
		assert.equal(readProjectEnv(alpha), "SPEC_REVIEW=akk\nFACTORY_CHECK=true\n", "the project's file is unchanged");
	});
});

void test("a project read with no choice of its own follows this Mac's present value when its line is later mistyped", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "FACTORY_CHECK=true\n");

		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "self\n", "with no choice of its own the project follows this Mac");

		harness.setProfile("SPEC_REVIEW=ask\n");
		setProjectEnv(alpha, "SPEC_REVIEW=akk\nFACTORY_CHECK=true\n");

		const mistyped = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(mistyped.status, 0, mistyped.stderr || mistyped.stdout);
		assert.equal(mistyped.stdout, "ask\n", "this Mac's present value is in force, because the project had none of its own");
		assert.match(mistyped.stderr, /akk/, "the warning names what the file holds");
		assert.match(mistyped.stderr, /this Mac's value 'ask' is in use/, "the warning names this Mac's value in use");
	});
});

void test("a mistyped project Spec value that was never read uses the default, and the warning says so", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=akk\nFACTORY_CHECK=true\n");

		const mistyped = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(mistyped.status, 0, mistyped.stderr || mistyped.stdout);
		assert.equal(mistyped.stdout, "ask\n", "the default is in force when nothing was ever noted, not this Mac's self");
		assert.match(mistyped.stderr, /alpha/, "the warning names the project");
		assert.match(mistyped.stderr, /akk/, "the warning names what the file holds");
		assert.match(mistyped.stderr, /no good value was ever noted/, "the warning says no good value was noted");
		assert.match(mistyped.stderr, /default 'ask'/, "the warning names the default in use");
	});
});

void test("taking a project's choice away with --default --here follows this Mac at once, with no return of the old value when mistyped straight after", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=ask\nFACTORY_CHECK=true\n");

		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "ask\n", "the project's own value reads first");

		const gone = harness.run(["settings", "SPEC_REVIEW", "--default", "--here"], alpha);

		assert.equal(gone.status, 0, gone.stderr || gone.stdout);
		assert.match(gone.stdout, /from ask to self/, "it prints the old and new value in force");
		assert.equal(readProjectEnv(alpha), "FACTORY_CHECK=true\n", "only the project's own line is gone");

		setProjectEnv(alpha, "SPEC_REVIEW=akk\nFACTORY_CHECK=true\n");

		const mistyped = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(mistyped.stdout, "self\n", "the old project value does not return when a later line is mistyped");
	});
});

void test("deleting a project's own line follows this Mac at once, with no warning and no return of the old value", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=ask\nFACTORY_CHECK=true\n");

		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "ask\n", "the project's own value reads first");

		setProjectEnv(alpha, "FACTORY_CHECK=true\n");

		const after = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(after.stdout, "self\n", "this Mac's value is in force at once");
		assert.equal(after.stderr, "", "a missing line is no mistake");

		setProjectEnv(alpha, "SPEC_REVIEW=\nFACTORY_CHECK=true\n");

		const empty = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(empty.stdout, "self\n", "an empty line is no choice of its own");
		assert.equal(empty.stderr, "", "an empty value warns about nothing");

		setProjectEnv(alpha, "SPEC_REVIEW=akk\nFACTORY_CHECK=true\n");

		const mistyped = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(mistyped.stdout, "self\n", "the old project value does not return when a later line is mistyped");
	});
});

void test("a mistyped value in one project changes nothing for another, and factory settings names the mistyped project with its warning in text and --json", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=ask\n");
		const beta = makeProject(harness, "beta", "SPEC_REVIEW=self\n");

		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "ask\n", "alpha's own value reads first");

		setProjectEnv(alpha, "SPEC_REVIEW=akk\n");
		writeFileSync(join(harness.home, ".config", "factory", "projects"), `${alpha}\n${beta}\n`);

		const betaRead = harness.run(["settings", "SPEC_REVIEW", "--here"], beta);

		assert.equal(betaRead.stdout, "self\n", "beta's own value is unchanged by alpha's mistake");
		assert.equal(betaRead.stderr, "", "beta warns about nothing");
		assert.equal(readProjectEnv(beta), "SPEC_REVIEW=self\n", "beta's file is as it was");

		const listed = harness.run(["settings"]);

		assert.equal(listed.status, 0, listed.stderr || listed.stdout);
		const block = blockFor(listed.stdout, "SPEC_REVIEW");

		assert.match(block, /Warning:/, "the setting carries a warning");
		assert.match(block, /alpha/, "the warning in the list names the mistyped project");
		assert.match(block, /akk/, "the warning in the list names what alpha's file holds");
		assert.match(block, /'ask' is in use/, "the warning in the list names the value in use for alpha");

		const asJson = harness.run(["settings", "--json"]);

		assert.equal(asJson.status, 0, asJson.stderr || asJson.stdout);
		const parsed: unknown = JSON.parse(asJson.stdout);
		assert.ok(isRecordList(parsed), "the JSON form is a list of settings");
		const byKey = new Map(parsed.map((entry) => [entry["key"], entry]));

		assert.equal(byKey.get("SPEC_REVIEW")?.["warning"], null, "this Mac's own value is right, so the setting's warning is none");
		const projectWarnings = byKey.get("SPEC_REVIEW")?.["project_warnings"];

		assert.ok(isRecordList(projectWarnings), "the data carries each project's warning apart");
		assert.equal(projectWarnings.length, 1, "only alpha's warning stands there");
		assert.equal(projectWarnings[0]?.["project"], "alpha", "the data names the mistyped project");
		assert.match(String(projectWarnings[0]?.["warning"] ?? ""), /akk/, "the data names what alpha's file holds");
		assert.match(String(projectWarnings[0]?.["warning"] ?? ""), /'ask' is in use/, "the data names the value in use for alpha");
		assert.deepEqual(byKey.get("SPEC_REVIEW")?.["projects"], [{ project: "alpha", value: "ask" }], "the data names alpha's kept value as differing from this Mac's");
	});
});

void test("two mistyped projects and this Mac keep each warning apart in text and --json, and --here warns for the value it prints", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=slef\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=self\n");
		const beta = makeProject(harness, "beta", "SPEC_REVIEW=ask\n");
		const gamma = makeProject(harness, "gamma", "FACTORY_CHECK=true\n");

		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "self\n", "alpha's own value reads first");
		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], beta).stdout, "ask\n", "beta's own value reads first");

		setProjectEnv(alpha, "SPEC_REVIEW=akk\n");
		setProjectEnv(beta, "SPEC_REVIEW=sefl\n");
		writeFileSync(join(harness.home, ".config", "factory", "projects"), `${alpha}\n${beta}\n${gamma}\n`);

		const listed = harness.run(["settings"]);

		assert.equal(listed.status, 0, listed.stderr || listed.stdout);
		const block = blockFor(listed.stdout, "SPEC_REVIEW");

		assert.match(block, /Warning:[^\n]*slef/, "this Mac's own warning stands on its own line");
		assert.match(block, /Warning:[^\n]*alpha[^\n]*akk[^\n]*'self' is in use meanwhile\n/, "alpha's warning ends its own line, naming alpha's value in use");
		assert.match(block, /Warning:[^\n]*beta[^\n]*sefl[^\n]*'ask' is in use meanwhile\n/, "beta's warning ends its own line, naming beta's value in use");

		const asJson = harness.run(["settings", "--json"]);

		assert.equal(asJson.status, 0, asJson.stderr || asJson.stdout);
		const parsed: unknown = JSON.parse(asJson.stdout);
		assert.ok(isRecordList(parsed), "the JSON form is a list of settings");
		const byKey = new Map(parsed.map((entry) => [entry["key"], entry]));

		assert.match(String(byKey.get("SPEC_REVIEW")?.["warning"] ?? ""), /slef/, "the setting's warning is this Mac's own");
		const projectWarnings = byKey.get("SPEC_REVIEW")?.["project_warnings"];

		assert.ok(isRecordList(projectWarnings), "the data carries each project's warning apart");
		assert.deepEqual(projectWarnings.map((one) => one["project"]), ["alpha", "beta"], "the data names each mistyped project in listed order");
		assert.match(String(projectWarnings[0]?.["warning"] ?? ""), /akk/, "alpha's warning names what its file holds");
		assert.match(String(projectWarnings[0]?.["warning"] ?? ""), /'self' is in use/, "alpha's data names its value in use");
		assert.match(String(projectWarnings[1]?.["warning"] ?? ""), /sefl/, "beta's warning names what its file holds");
		assert.match(String(projectWarnings[1]?.["warning"] ?? ""), /'ask' is in use/, "beta's data names its value in use");

		const alphaRead = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(alphaRead.stdout, "self\n", "alpha's kept value prints");
		assert.match(alphaRead.stderr, /alpha/, "alpha's --here warning names alpha");
		assert.doesNotMatch(alphaRead.stderr, /slef/, "this Mac's warning does not stand beside alpha's own value");

		const gammaRead = harness.run(["settings", "SPEC_REVIEW", "--here"], gamma);

		assert.equal(gammaRead.stdout, "ask\n", "gamma follows this Mac, whose mistyped value gives the default");
		assert.match(gammaRead.stderr, /slef/, "this Mac's warning stands where gamma follows this Mac");
	});
});

void test("a project's choice changed through factory settings is the one kept when its line is later mistyped", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=self\n");

		const changed = harness.run(["settings", "SPEC_REVIEW", "ask", "--here"], alpha);

		assert.equal(changed.status, 0, changed.stderr || changed.stdout);
		assert.match(changed.stdout, /from self to ask/, "it prints the old and new value in force");

		setProjectEnv(alpha, "SPEC_REVIEW=akk\n");

		const mistyped = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(mistyped.stdout, "ask\n", "the changed value, which differs from this Mac's, is kept");
	});
});

void test("a mistyped project landing keeps the project's last read landing and names its FACTORY_LANDING line", () => {
	onMac((harness) => {
		harness.setProfile("LANDING=pull-request\n");
		const alpha = makeProject(harness, "alpha", "FACTORY_LANDING=squash\n");

		assert.equal(harness.run(["settings", "LANDING", "--here"], alpha).stdout, "squash\n", "the project's own landing reads first");

		setProjectEnv(alpha, "FACTORY_LANDING=squashh\n");

		const mistyped = harness.run(["settings", "LANDING", "--here"], alpha);

		assert.equal(mistyped.status, 0, mistyped.stderr || mistyped.stdout);
		assert.equal(mistyped.stdout, "squash\n", "the last good project landing is in force");
		assert.match(mistyped.stderr, /alpha/, "the warning names the project");
		assert.match(mistyped.stderr, /FACTORY_LANDING='squashh'/, "the warning names what the file holds");
		assert.match(mistyped.stderr, /'squash' is in use/, "the warning names the value in use");
	});
});

void test("a project settings file that cannot be read keeps the project's last noted value", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=ask\n");

		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "ask\n", "the project's own value reads first");

		rmSync(join(alpha, ".archon", ".env"));
		mkdirSync(join(alpha, ".archon", ".env"));

		const unreadable = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(unreadable.status, 0, unreadable.stderr || unreadable.stdout);
		assert.equal(unreadable.stdout, "ask\n", "the last noted project value is in force");
		assert.match(unreadable.stderr, /alpha/, "the warning names the project");
		assert.match(unreadable.stderr, /could not be read/, "the warning names the trouble");
		assert.match(unreadable.stderr, /'ask' is in use/, "the warning names the value in use");
	});
});

void test("a double-quoted project value followed by a comment holding quote marks reads as its own value", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", 'SPEC_REVIEW="ask" # was "self"\n');

		const read = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(read.status, 0, read.stderr || read.stdout);
		assert.equal(read.stdout, "ask\n", "the quoted value ends at its own closing quote mark");
		assert.equal(read.stderr, "", "a right value warns about nothing");
	});
});

void test("a single-quoted project value followed by a comment holding quote marks reads as its own value", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW='ask' # was 'self'\n");

		const read = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(read.status, 0, read.stderr || read.stdout);
		assert.equal(read.stdout, "ask\n", "the quoted value ends at its own closing quote mark");
		assert.equal(read.stderr, "", "a right value warns about nothing");
	});
});

void test("a quoted project value holding a # or escaped quote marks reads as it did before, and one followed by a comment holding quote marks reads as a shell reads it", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=self\n");
		const alpha = makeProject(harness, "alpha", "SPEC_REVIEW=ask\n");

		assert.equal(harness.run(["settings", "SPEC_REVIEW", "--here"], alpha).stdout, "ask\n", "the project's own value reads first");

		setProjectEnv(alpha, 'SPEC_REVIEW="ak#k"\n');

		const held = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(held.stdout, "ask\n", "the noted value is in force");
		assert.match(held.stderr, /SPEC_REVIEW='ak#k'/, "the # inside the quoted value is part of what the file holds");

		setProjectEnv(alpha, 'SPEC_REVIEW="a\\"sk"\n');

		const escaped = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(escaped.stdout, "ask\n", "the noted value is still in force");
		assert.match(escaped.stderr, /SPEC_REVIEW='a\\"sk'/, "the escaped quote mark inside the value is part of what the file holds, as before");

		setProjectEnv(alpha, 'SPEC_REVIEW="a \\" # b"\n');

		const heldHash = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(heldHash.stdout, "ask\n", "the noted value is still in force");
		assert.match(heldHash.stderr, /SPEC_REVIEW='a \\" # b', which is not allowed/, "an escaped quote mark before a blank and a # inside the quotes is part of the value, as before");

		setProjectEnv(alpha, 'SPEC_REVIEW="a \\" # b" # was "self"\n');

		const heldHashComment = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(heldHashComment.stdout, "ask\n", "the noted value is still in force");
		assert.match(heldHashComment.stderr, /SPEC_REVIEW='a \\" # b', which is not allowed/, "with a real comment after it, the value still ends at its own closing quote mark");

		setProjectEnv(alpha, "SPEC_REVIEW='a\\' # was 'self'\n");

		const singleBackslash = harness.run(["settings", "SPEC_REVIEW", "--here"], alpha);

		assert.equal(singleBackslash.stdout, "ask\n", "the noted value is still in force");
		assert.match(singleBackslash.stderr, /SPEC_REVIEW='a\\', which is not allowed/, "inside single quote marks a backslash is an ordinary character, as a shell reads it, so the value ends at the quote mark after it");
	});
});

void test("factory settings SPEC_REVIEW auto is refused naming ask and self, and the setting's shown text says a change counts at once", () => {
	onMac((harness) => {
		harness.setProfile("SPEC_REVIEW=ask\n");
		refused(harness, ["settings", "SPEC_REVIEW", "auto"], /ask, self/, "auto is not a value SPEC_REVIEW takes");

		const shown = harness.run(["settings", "SPEC_REVIEW"]);

		assert.equal(shown.status, 0, shown.stderr || shown.stdout);
		const block = blockFor(shown.stdout, "SPEC_REVIEW");

		assert.match(block, /counts at once/, "the shown text says a change counts at once");
		assert.match(block, /Takes effect: at once/, "the block says when a change takes effect");
		assert.doesNotMatch(block, /\bauto\b/, "nothing in the block mentions the value that went");
	});
});

void test("no program under bin/, project-manager/ or scripts/ sources the Profile but the settings module", () => {
	const sourcing = String.raw`(^|[[:space:]])\.[[:space:]]+["']?(\$profile|\$HOME/\.config/factory/profile|.*\.config/factory/profile)|(^[[:space:]]*source[[:space:]]+.*profile)`;

	const result = spawnSync("git", ["grep", "-n", "-E", sourcing, "--", "bin", "project-manager", "scripts", ":(exclude)bin/factory_core/settings.py"], {
		cwd: root,
		encoding: "utf8",
	});

	assert.equal(result.status, 1, `nothing sources the Profile but the settings module (status ${result.status}):\n${result.stdout}${result.stderr}`);
});

void test("a last line ending in a backslash refuses a change, an appended setting and a floor change, naming that line", () => {
	onMac((harness) => {
		const backslash = String.fromCharCode(92);
		const profile = `MAX_RUNS=5\nGIT_NAME=Ann${backslash}\n`;

		harness.setProfile(profile);

		for (const args of [["settings", "MAX_RUNS", "6"], ["settings", "BOARD_PORT", "4000"], ["floor", "P2"]]) {
			const result = harness.run(args);

			assertRefusedByHand(harness, result, profile, 2, args.join(" "));
		}
	});
});
