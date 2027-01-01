/**
 * The archon command install leaves on a Mac (fac-lw9). A Mac whose earlier Factory put a
 * link at ~/.local/bin/archon must keep the file that link pointed at, so install writes its
 * wrapper inside its own root and links that into ~/.local/bin, as it does pm. The seam is
 * installation: scripts/install.sh runs on a temporary Mac, and the test reads back the
 * files it left. The wrapper is also the Project Manager's run command, so a test runs it
 * as a Project Manager's shell does and reads the arguments Archon was handed (fac-02k).
 * The login job that starts the Runs that wait is read back and run here too; what a look
 * chooses, and when, is in tests/run-slots.test.ts.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, preparedMac, repoRoot, squashProfile, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** Where the wrapper sits on a Mac's PATH, the path FactoryClaw calls. */
const onPath = (mac: Mac): string => join(mac.home, ".local", "bin", "archon");

/** Where install keeps the wrapper itself, under the Factory's one root. */
const installedWrapper = (mac: Mac): string => join(mac.home, ".local", "share", "factory", "commands", "archon");

/** The folder a start is asked for in: a scratch project beside the Mac's home, because Beads are read only in one. */
const wrapperProject = (mac: Mac): string => {
	const folder = join(dirname(mac.home), "wrapper-project");
	mkdirSync(join(folder, ".beads"), { recursive: true });

	return folder;
};

/**
 * Run the installed wrapper as a shell runs it and read back the whole result, so a test
 * for a refused Run can see a non-zero status and what the wrapper said, not only the
 * arguments a started Run handed Archon.
 */
const runWrapper = (mac: Mac, args: Array<string>, overrides: NodeJS.ProcessEnv = {}) => {
	// Starts are spaced on a real Mac; a test that is about the spacing names its own.
	const env: NodeJS.ProcessEnv = { ...mac.env, FACTORY_RUN_SPACING_SECONDS: "0", ...overrides };

	return spawnSync(installedWrapper(mac), args, { cwd: wrapperProject(mac), encoding: "utf8", env });
};

/**
 * How many Runs the stub Archon has been asked to start: the calls that begin
 * `workflow run`, which the cap's own `workflow runs` reads are not.
 */
const callsTo = (mac: Mac, verb: string): Array<string> => logOf(mac.logs.archon).split("\n").filter((line) => line.includes(`args=${verb} `));

const startedRuns = (mac: Mac): number => callsTo(mac, "workflow run").length;

/**
 * The raw arguments the installed wrapper handed Archon, run as a Project Manager's shell
 * runs it: the wrapper's own lines, then the ones this test sets. Archon is the temporary
 * Mac's stand-in, which writes down every call it gets, so a test reads back exactly what
 * Archon was handed.
 */
const wrapperArgs = (mac: Mac, args: Array<string>, overrides: NodeJS.ProcessEnv = {}): string => {
	const runsBefore = startedRuns(mac);
	const result = runWrapper(mac, args, overrides);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(startedRuns(mac), runsBefore + 1, "Archon was handed one workflow run");
	const last = callsTo(mac, "workflow run").at(-1) ?? "";

	return last.slice(last.indexOf("args=") + "args=".length);
};

/** How many times the installed wrapper has called Archon on this Mac, read from Archon's log. */
const archonCalls = (mac: Mac): number => logOf(mac.logs.archon).split("\n").filter((line) => line !== "").length;

/**
 * A stand-in `bd` on this Mac's PATH, answering `bd show <id> --json` with the parent of
 * each Bead in one small tree (fac-root labelled `project-root`, as a root Bead is, and
 * answered to `bd list` too): fac-epic and fac-other both under fac-root, fac-epic.1 and
 * fac-epic.1.1 under the Epic, and fac-other.1 under the other Epic. `BD_FAILS=1` makes it
 * unable to answer, as a broken bd is. It sits first on the PATH the wrapper runs with, so
 * the real bd never answers for a test Mac.
 */
const bdOnPath = (mac: Mac): string => {
	const dir = join(mac.home, "test-bin");
	stub(join(dir, "bd"), `[ "$1" != -C ] || shift 2
[ "$BD_FAILS" = 1 ] && { echo "bd: cannot answer" >&2; exit 1; }
[ "$1" = list ] && { printf '[{"id":"fac-root","priority":1,"issue_type":"epic","labels":["project-root"]}]\\n'; exit 0; }
[ "$1" = show ] || exit 1
case "$2" in
fac-root) printf '[{"id":"fac-root","priority":1,"issue_type":"epic","labels":["project-root"]}]\\n' ;;
fac-epic) printf '[{"id":"fac-epic","parent":"fac-root","priority":1,"issue_type":"epic"}]\\n' ;;
fac-epic.1) printf '[{"id":"fac-epic.1","parent":"fac-epic","priority":2,"issue_type":"task"}]\\n' ;;
fac-epic.1.1) printf '[{"id":"fac-epic.1.1","parent":"fac-epic.1","priority":0,"issue_type":"task"}]\\n' ;;
fac-other) printf '[{"id":"fac-other","parent":"fac-root","priority":3,"issue_type":"epic"}]\\n' ;;
fac-other.1) printf '[{"id":"fac-other.1","parent":"fac-other","priority":2,"issue_type":"task"}]\\n' ;;
*) printf '{"error":"no issues found matching the provided IDs"}\n'; exit 1 ;;
esac`);

	return `${dir}:${mac.env.PATH ?? ""}`;
};

/** An Epic Manager's shell for these tests: its Epic named, its branch named, and the stand-in bd first on PATH. */
const managerEnv = (mac: Mac, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
	FACTORY_EM_EPIC: "fac-epic",
	FACTORY_PM_BRANCH: "fac-epic-build-the-epic",
	PATH: bdOnPath(mac),
	...extra,
});

/**
 * A test Mac with the Factory installed and the given lines added to its Profile: a copy of one
 * install, because these tests ask what the installed wrapper does and not how it got there
 * (fac-as77.158.6). Install reads none of the lines, so they join the Profile after it.
 */
const installedMac = (profileExtra = ""): Mac => {
	const mac = preparedMac("wrapper", (template) => {
		const result = template.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		// Install's own copy of the source it installed from: half the files, and none the wrapper reads.
		rmSync(join(template.home, ".local", "share", "factory", "release"), { recursive: true });
	}, () => makeMac({ profile: squashProfile }));

	appendFileSync(mac.profile, profileExtra);

	return mac;
};

/** What Archon lists as going, for its stand-in to answer: this many Runs that build. */
const building = (count: number): NodeJS.ProcessEnv => ({
	ARCHON_STUB_RUNS_JSON: JSON.stringify({ runs: Array.from({ length: count }, (_, place) => ({ id: `run-${place}`, status: "running", workflow_name: "factory-research", user_message: "pm-other · other-1" })) }),
});

/** Asks through the installed command for a build of fac-epic.1 on a Mac where this many Runs build. */
const buildWhile = (mac: Mac, count: number, overrides: NodeJS.ProcessEnv = {}) =>
	runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], { PATH: bdOnPath(mac), ...building(count), ...overrides });

const removeMac = (mac: Mac): void => {rmSync(dirname(mac.home), { recursive: true, force: true });};

/** The login job that looks at the starts that wait, as launchd reads it. */
const lookJob = (mac: Mac, key: string): string =>
	execFileSync("plutil", ["-extract", key, "raw", "-o", "-", join(mac.home, "Library", "LaunchAgents", "factory.run-look.plist")], { encoding: "utf8" }).trim();

/**
 * Run the wrapper and hold it to a refusal: a non-zero exit, and Archon called no more
 * times than before the Run. The result comes back so the test can check what the
 * refusal said.
 */
const refusedRun = (mac: Mac, args: Array<string>, overrides: NodeJS.ProcessEnv = {}) => {
	const callsBefore = archonCalls(mac);
	const result = runWrapper(mac, args, overrides);
	assert.notEqual(result.status, 0, "the wrapper refuses the Run");
	assert.equal(archonCalls(mac), callsBefore, "Archon was not called");

	return result;
};

void test("install replaces a symlinked ~/.local/bin/archon rather than writing through it", () => {
	// The link goes in only where the Profile names the commands part (fac-amz.5).
	const mac = makeMac({ profile: squashProfile });

	try {
		// An earlier Factory on this Mac: its wrapper, reached from ~/.local/bin/archon by a
		// link, holding its own text so an overwrite through the link is unmistakable.
		const previous = join(mac.home, "earlier-factory", "bin", "archon");
		const previousWrapper = '#!/bin/sh\n# The earlier Factory on this Mac\nexec "$HOME/earlier-factory/bin/archon" "$@"\n';
		mkdirSync(dirname(previous), { recursive: true });
		mkdirSync(dirname(onPath(mac)), { recursive: true });
		writeFileSync(previous, previousWrapper);
		symlinkSync(previous, onPath(mac));

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(readFileSync(previous, "utf8"), previousWrapper, "the file the earlier Factory's link pointed at is unchanged");
		assert.ok(lstatSync(onPath(mac)).isSymbolicLink(), "~/.local/bin/archon is still a link");
		assert.equal(realpathSync(onPath(mac)), realpathSync(installedWrapper(mac)), "the link resolves to the Factory's own wrapper");
	} finally {
		removeMac(mac);
	}
});

void test("the wrapper adds --base from FACTORY_PM_BRANCH alone, with no old workspace key named", () => {
	// An Epic Manager's shell exports FACTORY_PM_BRANCH with its Epic's branch, and Archon would cut
	// the Run from the project's default branch instead, landing it there; the Epic branch
	// is the right base (fac-02k, fac-as77.1.6).
	const mac = installedMac();

	try {
		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-1 · fac-1"], {
				FACTORY_PM_BRANCH: "fac-1-build-the-epic",
			}),
			"workflow run factory-build --base fac-1-build-the-epic em-repo-fac-1 · fac-1 --detach",
			"the Run's base is the branch FACTORY_PM_BRANCH names",
		);
	} finally {
		removeMac(mac);
	}
});

void test("the wrapper leaves an adopting Run alone when FACTORY_PM_BRANCH is set, because Archon refuses --base with --adopt", () => {
	const mac = installedMac();

	try {
		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-build-1 · fac-1"], {
				FACTORY_PM_BRANCH: "pm/build-1",
			}),
			"workflow run factory-build --adopt withheld-1 pm-build-1 · fac-1 --detach",
			"the adopting Run keeps the command its caller gave",
		);
	} finally {
		removeMac(mac);
	}
});

void test("a --base the caller passed is kept, not doubled, when FACTORY_PM_BRANCH is set", () => {
	const mac = installedMac();

	try {
		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-research", "--base", "release", "--detach", "pm-build-1 · why"], {
				FACTORY_PM_BRANCH: "pm/build-1",
			}),
			"workflow run factory-research --base release pm-build-1 · why --detach",
			"a base the caller chose is not replaced",
		);
	} finally {
		removeMac(mac);
	}
});

void test("a shell with no FACTORY_PM_BRANCH gets the wrapper's command unchanged", () => {
	// FactoryClaw and the Human's own shells call the same archon; only an Epic Manager's shell names
	// FACTORY_PM_BRANCH, so only its Runs take the branch default.
	const mac = installedMac();

	try {
		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-build-1 · fac-1"]),
			"workflow run factory-build pm-build-1 · fac-1 --detach",
			"the command passes through as it was given",
		);
	} finally {
		removeMac(mac);
	}
});

void test("in an Epic Manager's shell the wrapper starts a Run for a Bead two levels under its Epic", () => {
	// fac-epic.1.1 sits under fac-epic.1 under fac-epic, so the wrapper asks bd up the parent
	// chain and lets the Run start, with its Epic branch as --base as before (fac-as77.9.1).
	const mac = installedMac();

	try {
		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-epic.1.1"], managerEnv(mac)),
			"workflow run factory-build --base fac-epic-build-the-epic em-repo-fac-epic · fac-epic.1.1 --detach",
			"the Run for the Epic's own Bead starts, on the Epic branch",
		);
	} finally {
		removeMac(mac);
	}
});

void test("in an Epic Manager's shell the wrapper starts a Run for the Epic itself", () => {
	const mac = installedMac();

	try {
		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-epic"], managerEnv(mac)),
			"workflow run factory-build --base fac-epic-build-the-epic em-repo-fac-epic · fac-epic --detach",
			"the Run for the Epic itself starts",
		);
	} finally {
		removeMac(mac);
	}
});

void test("in an Epic Manager's shell the wrapper refuses a Run for a Bead outside its Epic before calling Archon", () => {
	// fac-other.1 sits under fac-other, not under fac-epic: the wrapper refuses before Archon
	// starts anything, naming the Bead, the Epic and that its Epic Manager plans other work.
	const mac = installedMac();

	try {
		const refused = refusedRun(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-other.1"], managerEnv(mac));
		assert.match(refused.stderr, /fac-other\.1/, "the refusal names the Bead");
		assert.match(refused.stderr, /fac-epic/, "the refusal names the Epic");
		assert.match(refused.stderr, /its Epic Manager plans other work/, "the refusal says who plans other work");
	} finally {
		removeMac(mac);
	}
});

void test("in an Epic Manager's shell the wrapper refuses an adopting Run for a Bead outside its Epic", () => {
	// An adopting Run names its Bead the same way, so the same refusal reaches it (fac-as77.9.1).
	const mac = installedMac();

	try {
		const refused = refusedRun(
			mac,
			["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "em-repo-fac-epic · fac-other.1"],
			managerEnv(mac),
		);

		assert.match(refused.stderr, /fac-other\.1/, "the refusal names the Bead");
	} finally {
		removeMac(mac);
	}
});

void test("in an Epic Manager's shell the wrapper starts a research Run, whose message ends in a question", () => {
	// A factory-research message ends in its question, not a Bead id, so it passes as today
	// even though the question names a Bead of another Epic (fac-as77.9.1).
	const mac = installedMac();

	try {
		assert.equal(
			wrapperArgs(
				mac,
				["workflow", "run", "factory-research", "--detach", "em-repo-fac-epic · why does fac-other.1 fail?"],
				managerEnv(mac),
			),
			"workflow run factory-research --base fac-epic-build-the-epic em-repo-fac-epic · why does fac-other.1 fail? --detach",
			"the research Run starts",
		);
	} finally {
		removeMac(mac);
	}
});

void test("outside an Epic Manager's shell the wrapper refuses nothing, even for another Epic's Bead when bd cannot answer", () => {
	// No FACTORY_EM_EPIC, so nothing changes: bd is not asked at all, which BD_FAILS proves,
	// because a bd that could not answer would have refused an Epic Manager's Run.
	const mac = installedMac();

	try {
		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-other.1"], {
				PATH: bdOnPath(mac),
				BD_FAILS: "1",
			}),
			"workflow run factory-build pm-repo · fac-other.1 --detach",
			"the command passes through as it was given",
		);
	} finally {
		removeMac(mac);
	}
});

void test("in an Epic Manager's shell the wrapper refuses rather than guess when bd cannot answer", () => {
	// The message names a Bead, but bd cannot say where it sits: refusing, saying bd could
	// not answer, replaces a guess one way or the other (fac-as77.9.1).
	const mac = installedMac();

	try {
		const refused = refusedRun(
			mac,
			["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-epic.1"],
			managerEnv(mac, { BD_FAILS: "1" }),
		);

		assert.match(refused.stderr, /bd could not answer/, "the refusal says bd could not answer");
		assert.match(refused.stderr, /fac-epic\.1/, "the refusal names the Bead");
		assert.match(refused.stderr, /fac-epic/, "the refusal names the Epic");
	} finally {
		removeMac(mac);
	}
});

void test("after an install a login job makes a look every twenty seconds, and that look starts what waits", () => {
	// Without the job no start that waited would ever begin (fac-as77.172.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		assert.equal(lookJob(mac, "StartInterval"), "20");
		assert.equal(lookJob(mac, "RunAtLoad"), "true");
		assert.equal(lookJob(mac, "AbandonProcessGroup"), "true", "a Run is not ended with the look that started it");
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.run-look\.plist/, "install loads the job now");

		const queued = buildWhile(mac, 1);
		assert.equal(queued.status, 0, queued.stderr);
		assert.match(queued.stderr, /queued for a free Run slot: factory-build Run for Bead fac-epic\.1 is place 1 of 1 in the queue/);
		assert.equal(startedRuns(mac), 0, "Archon was not asked to start it");

		// The job's own command, in the bare environment launchd gives it.
		const [program, ...args] = [0, 1, 2].map((place) => lookJob(mac, `ProgramArguments.${place}`));
		const looked = spawnSync(program, args, { cwd: "/", encoding: "utf8", env: { HOME: mac.home, PATH: lookJob(mac, "EnvironmentVariables.PATH"), ARCHON_LOG: mac.logs.archon } });
		assert.equal(looked.status, 0, looked.stderr);
		assert.deepEqual(callsTo(mac, "workflow run").map((line) => line.slice(line.indexOf("args="))), ["args=workflow run factory-build pm-repo · fac-epic.1 --detach"]);
		const archonHome = /ARCHON_HOME=(\S*)/.exec(callsTo(mac, "workflow run")[0] ?? "")?.[1];
		assert.equal(archonHome, join(mac.home, "factory-local", ".archon"), "the Run starts in the Profile's Archon home");
	} finally {
		removeMac(mac);
	}
});

void test("a Profile naming no usable MAX_RUNS says so and caps at four", () => {
	// "+" names no digits and "++4" names two pluses, the rule bin/full-check reads FULL_CHECKS by.
	for (const value of ["banana", "+", "++4"]) {
		const mac = installedMac(`MAX_RUNS=${value}\n`);

		try {
			const fourth = buildWhile(mac, 3);
			assert.ok(fourth.stderr.includes(`MAX_RUNS='${value}'`), `the warning names the value: ${fourth.stderr}`);
			assert.match(fourth.stderr, /started factory-build Run for Bead fac-epic\.1/);
			assert.match(buildWhile(mac, 4).stderr, /4 Runs may build at once and 4 already do/);
			assert.equal(startedRuns(mac), 1);
		} finally {
			removeMac(mac);
		}
	}
});

void test("a mistyped MAX_RUNS keeps the last good cap", () => {
	const mac = installedMac("MAX_RUNS=2\n");

	try {
		assert.match(buildWhile(mac, 0).stderr, /started/, "the first start notes the cap of two");
		writeFileSync(mac.profile, readFileSync(mac.profile, "utf8").replace("MAX_RUNS=2\n", "MAX_RUNS=banana\n"));
		const second = buildWhile(mac, 1);
		assert.match(second.stderr, /MAX_RUNS='banana'/, "the warning names the mistyped value");
		assert.match(second.stderr, /last good value '2'/, "the warning names the last good cap in use");
		assert.match(buildWhile(mac, 2).stderr, /queued/);
		assert.equal(startedRuns(mac), 2);
		assert.ok(readFileSync(mac.profile, "utf8").includes("MAX_RUNS=banana\n"), "the starts leave the mistyped Profile as it was");
	} finally {
		removeMac(mac);
	}
});

void test("a registration, a dry run and a gate's answer never wait, even at the cap", () => {
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		for (const args of ["workflow run factory-register --no-wait register", "workflow run factory-build --dry-run --detach fac-epic.1", "workflow approve 77777777-9999 --detach"]) {
			const result = runWrapper(mac, args.split(" "), building(1));
			assert.equal(result.status, 0, result.stderr);
			assert.ok(logOf(mac.logs.archon).includes(`args=${args}\n`), `Archon was handed: ${args}`);
		}
	} finally {
		removeMac(mac);
	}
});

void test("a refused start exits nonzero with Archon's refusal, keeps its log and leaves no Notice", () => {
	const mac = installedMac();

	try {
		const refused = runWrapper(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-repo · fac-epic.1"], { ARCHON_STUB_REFUSES: "--adopt" });
		assert.notEqual(refused.status, 0, "the refused start exits nonzero");
		assert.match(refused.stderr, /Archon never started factory-build Run for Bead fac-epic\.1: .*stub Archon refuses this call/);
		assert.match(readFileSync(/Its log is at (\S+\.log)/.exec(refused.stderr)?.[1] ?? "", "utf8"), /refuses this call/, "the log it names is kept");
		assert.equal(existsSync(join(mac.home, ".local", "share", "factory", "notices", "pm-repo.md")), false, "no Notice repeats a refusal the caller was told");
	} finally {
		removeMac(mac);
	}
});

void test("a refused gate answer exits nonzero with Archon's refusal, so factory answer sees it", () => {
	// factory answer checks the approve call's exit status before it records the answer:
	// a gate Archon refuses (already answered, or a cancelled Run) must exit nonzero with
	// Archon's error, as it did before the cap, never a zero 'started' line
	// (fac-as77.105.1).
	const mac = installedMac();

	try {
		const refused = runWrapper(mac, ["workflow", "approve", "77777777-9999", "--detach"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_REFUSES: "workflow approve",
		});

		assert.notEqual(refused.status, 0, "the refused gate answer exits nonzero");
		assert.match(refused.stderr, /stub Archon refuses this call/, "Archon's refusal reaches the caller");
		assert.doesNotMatch(refused.stdout, /Approved workflow/, "nothing says the gate was answered");
	} finally {
		removeMac(mac);
	}
});

void test("a resume asked with --json is accepted from Archon's own line, never read as refused", () => {
	// Archon's --json resume prints no line that accepts it, so it is asked in the form that does (fac-as77.105.1).
	const mac = installedMac();

	try {
		const started = runWrapper(mac, ["workflow", "resume", "77777777-9999", "--json"]);
		assert.equal(started.status, 0, started.stderr);
		assert.match(started.stderr, /started resume of Run 77777777 as Run 77777777-9999, holding a Run slot/);
		assert.match(logOf(mac.logs.archon), /args=workflow resume 77777777-9999 --detach/);
	} finally {
		removeMac(mac);
	}
});

/** A stand-in archon for bin/run-slots alone: no Run builds, and a start answers with the transcript line Archon accepts a Run by. */
const runSlotsStubArchon = (mac: Mac): string => {
	const stubArchon = join(mac.home, "stub-archon");
	stub(stubArchon, `case "$2" in run) echo 'Transcript: /stub/11111111-1111-1111-1111-111111111111.jsonl' ;; runs) echo '{"runs": []}' ;; esac`);

	return stubArchon;
};

void test("a stand-in archon started through bin/run-slots starts under taskpolicy -c utility", () => {
	// The seam is bin/run-slots itself, with stand-ins at both edges: taskpolicy records
	// the arguments it was handed and then runs them, as the real one does after setting
	// the clamp, and archon answers a start with its transcript line. Only the
	// Archon start is clamped, and Archon's detached owner and the nodes under it inherit the clamp (fac-as77.139.16).
	const mac = makeMac({ profile: squashProfile });
	const recordPath = join(dirname(mac.home), "taskpolicy.log");
	const stubArchon = runSlotsStubArchon(mac);
	const taskpolicy = join(dirname(mac.home), "taskpolicy");
	stub(
		taskpolicy,
		[
			String.raw`printf '%s\n' "$*" >> "$TASKPOLICY_RECORD"`,
			"[ \"$1\" = \"-c\" ] && shift 2",
			"exec \"$@\"",
		].join("\n"),
	);

	try {
		const started = spawnSync(join(repoRoot, "bin", "run-slots"), ["--", stubArchon, "workflow", "run", "factory-build", "pm-repo · fac-epic.1"], { encoding: "utf8", env: { ...mac.env, FACTORY_TASKPOLICY: taskpolicy, TASKPOLICY_RECORD: recordPath } });

		assert.equal(started.status, 0, started.stderr || started.stdout);
		assert.match(started.stderr, /started factory-build Run for Bead fac-epic\.1 as Run 11111111-1111-1111-1111-111111111111/, "the stand-in's accepted start is reported started");
		assert.deepEqual(
			readFileSync(recordPath, "utf8").split("\n").filter(Boolean),
			[`-c utility ${stubArchon} workflow run factory-build pm-repo · fac-epic.1 --detach`],
			"the Archon start was handed to taskpolicy under -c utility, once",
		);
	} finally {
		removeMac(mac);
	}
});

void test("a Run started through bin/run-slots still starts where taskpolicy cannot be started", () => {
	// An executable whose interpreter does not exist: starting it fails the way a missing
	// taskpolicy does, and the Run starts plain (fac-as77.139.16).
	const mac = makeMac({ profile: squashProfile });
	const stubArchon = runSlotsStubArchon(mac);
	const unstartable = join(dirname(mac.home), "taskpolicy");
	stub(unstartable, "exit 0", "/nonexistent/factory-taskpolicy-interpreter");

	try {
		const started = spawnSync(join(repoRoot, "bin", "run-slots"), ["--", stubArchon, "workflow", "run", "factory-build", "pm-repo · fac-epic.1"], { encoding: "utf8", env: { ...mac.env, FACTORY_TASKPOLICY: unstartable } });

		assert.equal(started.status, 0, started.stderr || started.stdout);
		assert.match(started.stderr, /started factory-build Run for Bead fac-epic\.1 as Run 11111111-1111-1111-1111-111111111111/, "the Run started plain where taskpolicy could not be started");
	} finally {
		removeMac(mac);
	}
});
