/**
 * The archon command install leaves on a Mac (fac-lw9). A Mac whose earlier Factory put a
 * link at ~/.local/bin/archon must keep the file that link pointed at, so install writes its
 * wrapper inside its own root and links that into ~/.local/bin, as it does pm. The seam is
 * installation: scripts/install.sh runs on a temporary Mac, and the test reads back the
 * files it left. The wrapper is also the Project Manager's run command, so a test runs it
 * as a Project Manager's shell does and reads the arguments Archon was handed (fac-02k).
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, repoRoot, squashProfile, stub } from "./fixtures/install-mac.ts";
import { stripManagerLaunchEnv } from "./fixtures/manager-launch-env.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** Where the wrapper sits on a Mac's PATH, the path FactoryClaw calls. */
const onPath = (mac: Mac): string => join(mac.home, ".local", "bin", "archon");

/** Where install keeps the wrapper itself, under the Factory's one root. */
const installedWrapper = (mac: Mac): string => join(mac.home, ".local", "share", "factory", "commands", "archon");

/**
 * The folder a start runs in on a test Mac: a scratch project of its own, holding a
 * Beads folder, beside the Mac's home. A start made in a folder with no Beads is no
 * project and its holder asks bd nothing (fac-as77.168.2), so a test that expects bd
 * to be asked for a waiting start's levels stands its wrapper in this folder rather
 * than in whichever folder the test runner was started from.
 */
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
	const env: NodeJS.ProcessEnv = { ...mac.env };
	stripManagerLaunchEnv(env);
	// Starts are spaced on a real Mac; a test that is about the spacing names its own.
	Object.assign(env, { FACTORY_RUN_SPACING_SECONDS: "0" }, overrides);

	return spawnSync(installedWrapper(mac), args, { cwd: wrapperProject(mac), encoding: "utf8", env });
};

/**
 * How many Runs the stub Archon has been asked to start: the calls that begin
 * `workflow run`, which the cap's own `workflow runs` reads are not.
 */
const callsTo = (mac: Mac, verb: string): Array<string> => logOf(mac.logs.archon).split("\n").filter((line) => line.includes(`args=${verb} `));

const startedRuns = (mac: Mac): number => callsTo(mac, "workflow run").length;

/** How many Runs the stub Archon has been asked to resume: the calls that begin `workflow resume`. */
const resumedRuns = (mac: Mac): number => callsTo(mac, "workflow resume").length;

/** Wait until the test's condition holds, then fail with what never happened rather than hang. */
const waitFor = async (holds: () => boolean, what: string, triesLimit = 1000): Promise<void> => {
	for (let tries = 0; tries < triesLimit; tries++) {
		if (holds()) {return;}

		await new Promise<void>((resolve) => {
			setTimeout(resolve, 10);
		});
	}

	throw new Error(`never ${what}`);
};

/**
 * The raw arguments the installed wrapper handed Archon, run as a Project Manager's shell
 * runs it: the wrapper's own lines, then the ones this test sets. Archon is the temporary
 * Mac's stand-in, which writes down every call it gets, so a test reads back exactly what
 * Archon was handed — a holder's own --detach at the end of a start it leaves, or a
 * registration and dry run handed straight through.
 */
const wrapperArgs = async (mac: Mac, args: Array<string>, overrides: NodeJS.ProcessEnv = {}): Promise<string> => {
	const runsBefore = startedRuns(mac);
	const result = runWrapper(mac, args, overrides);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	// A start's holder calls Archon after the wrapper has returned, so the start is the
	// last `workflow run` the stub was handed once one lands beyond the count before.
	await waitFor(() => startedRuns(mac) > runsBefore, "Archon was handed a workflow run");
	const last = callsTo(mac, "workflow run").at(-1) ?? "";

	return last.slice(last.indexOf("args=") + "args=".length);
};

/** How many times the installed wrapper has called Archon on this Mac, read from Archon's log. */
const archonCalls = (mac: Mac): number => logOf(mac.logs.archon).split("\n").filter((line) => line !== "").length;

/**
 * A stand-in `bd` on this Mac's PATH, answering `bd show <id> --json` with the parent of
 * each Bead in one small tree (fac-root labelled `project-root`, as a root Bead is, and
 * answered to `bd list --label project-root` too): fac-epic and fac-other both under
 * fac-root, fac-epic.1 and
 * fac-epic.1.1 under the Epic, fac-other.1 under the other Epic, and fac-mid.1 (P2) under
 * fac-mid, an Epic of P2. `BD_FAILS=1` makes it unable to answer, as a broken bd is.
 * `BD_STATE_DIR` names a folder counting the shows of each Bead, so a test makes bd
 * fail the first show of each Bead in `BD_FAIL_FIRST_FOR` (separated by spaces), or
 * answer late for the first (or `BD_SLOW_ON_CALL`th) show of each Bead in `BD_SLOW_FOR`
 * (separated by spaces), and answer well after. It sits first on the PATH the wrapper runs with, so the
 * real bd never answers for a test Mac.
 */
const bdOnPath = (mac: Mac): string => {
	const dir = join(mac.home, "test-bin");
	stub(join(dir, "bd"), `[ "$1" != -C ] || shift 2
[ -n "\${BD_LOG-}" ] && printf '%s\\n' "$*" >> "$BD_LOG"
[ "$BD_FAILS" = 1 ] && { echo "bd: cannot answer" >&2; exit 1; }
if [ "$1" = show ] && [ -n "\${BD_STATE_DIR-}" ]; then
  mkdir -p "$BD_STATE_DIR"
  bd_count_file="$BD_STATE_DIR/$2.count"
  bd_count=0
  [ -f "$bd_count_file" ] && bd_count=$(cat "$bd_count_file")
  bd_count=$((bd_count + 1))
  printf '%s' "$bd_count" > "$bd_count_file"
  case " \${BD_FAIL_FIRST_FOR-} " in *" $2 "*)
    [ "$bd_count" -eq 1 ] && { echo "bd: cannot answer yet" >&2; exit 1; } ;;
  esac
  case " \${BD_SLOW_FOR-} " in *" $2 "*)
    [ "$bd_count" -eq "\${BD_SLOW_ON_CALL:-1}" ] && sleep "\${BD_SLOW_SECONDS:-2}" ;;
  esac
fi
[ "$2" = "fac-epic.1.1" ] && [ -z "\${BD_SLOW_FOR-}" ] && [ -n "\${BD_SLOW_SECONDS-}" ] && sleep "$BD_SLOW_SECONDS"
[ "$1" = list ] && { printf '[{"id":"fac-root","priority":1,"issue_type":"epic","labels":["project-root"]}]\\n'; exit 0; }
[ "$1" = show ] || exit 1
case "$2" in
fac-root) printf '[{"id":"fac-root","priority":1,"issue_type":"epic","labels":["project-root"]}]\\n' ;;
fac-epic) printf '[{"id":"fac-epic","parent":"fac-root","priority":1,"issue_type":"epic"}]\\n' ;;
fac-epic.1) printf '[{"id":"fac-epic.1","parent":"fac-epic","priority":2,"issue_type":"task"}]\\n' ;;
fac-epic.1.1) printf '[{"id":"fac-epic.1.1","parent":"fac-epic.1","priority":0,"issue_type":"task"}]\\n' ;;
fac-other) printf '[{"id":"fac-other","parent":"fac-root","priority":3,"issue_type":"epic"}]\\n' ;;
fac-other.1) printf '[{"id":"fac-other.1","parent":"fac-other","priority":2,"issue_type":"task"}]\\n' ;;
fac-mid) printf '[{"id":"fac-mid","parent":"fac-root","priority":2,"issue_type":"epic"}]\\n' ;;
fac-mid.1) printf '[{"id":"fac-mid.1","parent":"fac-mid","priority":2,"issue_type":"task"}]\\n' ;;
*) printf '{"error":"no issues found matching the provided IDs"}\n'; exit 1 ;;
esac`);

	return `${dir}:${mac.env.PATH ?? ""}`;
};

/** An EM's shell for these tests: its Epic named, its branch named, and the stand-in bd first on PATH. */
const emEnv = (mac: Mac, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
	FACTORY_EM_EPIC: "fac-epic",
	FACTORY_PM_BRANCH: "fac-epic-build-the-epic",
	PATH: bdOnPath(mac),
	...extra,
});

/**
 * The queue folder a test Mac's waiting starts share: the folder the wrapper's cap names
 * through FACTORY_RUN_QUEUE_DIR, beside the Mac's other logs, so a test frees a slot or
 * kills a holder by the files it rewrites or removes, never by sleeping.
 */
const queueDirOf = (mac: Mac): string => join(dirname(mac.home), "run-queue");

/** The environment a start runs in on a test Mac: the stand-in bd first on PATH and
 * the Mac's own queue folder, with the test's own stub settings laid over them. */
const queueEnv = (mac: Mac, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
	PATH: bdOnPath(mac),
	FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
	FACTORY_RUN_SPACING_SECONDS: "0",
	...extra,
});

/** The folder a stand-in bd counts one Bead's shows in, beside a test Mac's home. */
const bdStateDirOf = (mac: Mac): string => join(dirname(mac.home), "bd-state");

/** How many times a stand-in bd was asked to show one Bead, read from its log's lines. */
const bdShowsOf = (bdLog: string, bead: string): number =>
	existsSync(bdLog)
		? readFileSync(bdLog, "utf8").split("\n").filter((line) => line === `show ${bead} --json`).length
		: 0;

/**
 * Fill a one-slot Mac's slot and queue one start for `waitingBead` behind it, for the
 * tests of how a later start sorts against it. Returns the environment they ran in.
 */
const holdTheSlotWithAStartWaiting = async (
	mac: Mac,
	waitingBead = "fac-epic.1",
	retrySeconds = "0.2",
): Promise<NodeJS.ProcessEnv> => {
	const env = queueEnv(mac, {
		FACTORY_RUN_POLL_SECONDS: "0.05",
		FACTORY_RUN_PRIORITY_RETRY_SECONDS: retrySeconds,
		ARCHON_STUB_SLOW_SECONDS: "8",
	});

	runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
	await untilStarted(mac, "args=workflow run factory-build");

	const known = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", `pm-repo · ${waitingBead}`], env);
	assert.match(known.stderr, /place 1 of 1 in the queue/, "the earlier start waits alone");

	return env;
};

/** A reader of the log of the start queued last, as it stands when the reader is called. */
const lastQueuedLog = (mac: Mac): (() => string) => {
	const name = queueLogs(mac).at(-1) ?? "";

	return () => readFileSync(join(queueDirOf(mac), name), "utf8");
};

/** A test Mac installed with the squash Profile and the given extra lines, with
 * the install's success asserted. */
const installedMac = (profileExtra = ""): Mac => {
	const mac = makeMac({ profile: squashProfile, profileExtra });
	const result = mac.install();

	assert.equal(result.status, 0, result.stderr || result.stdout);

	return mac;
};

/**
 * Poll until the files in a folder satisfy the test's condition, then fail rather than hang:
 * a detached holder's output and the Archon call it runs go to its queue log, never to the
 * call that returned it, so a test freeing a slot watches the log its holder writes.
 */
const untilInFolder = async (folder: string, seen: string): Promise<string> => {
	let textSayingSeen = "";

	await waitFor(
		() => {
			for (const name of readdirSync(folder)) {
				if (!name.endsWith(".log")) {continue;}

				const text = readFileSync(join(folder, name), "utf8");

				if (text.includes(seen)) {
					textSayingSeen = text;

					return true;
				}
			}

			return false;
		},
		`saw ${JSON.stringify(seen)} in ${folder}`,
	);

	return textSayingSeen;
};

/** A queue entry's JSON, whose pid field the test reads to stop its holder. */
function isQueueEntry(value: unknown): value is { pid: number } {
	return typeof value === "object" && value !== null && !Array.isArray(value) && "pid" in value && Number.isInteger(value.pid);
}

/** The processes responsible for a Mac's queue entries: its detached holders. */
const queuePids = (mac: Mac): Array<number> => {
	try {
		return readdirSync(queueDirOf(mac))
			.filter((name) => /^\d{8}-\d+$/.test(name))
			.sort()
			.map((name) => {
				try {
					const parsed: unknown = JSON.parse(readFileSync(join(queueDirOf(mac), name), "utf8"));

					return isQueueEntry(parsed) ? parsed.pid : 0;
				} catch {
					return 0;
				}
			})
			.filter((pid) => pid > 0);
	} catch {
		return [];
	}
};

/** How many queue entries stand in a Mac's queue folder, read from the entry files. */
const entryCount = (mac: Mac): number => {
	try {
		return readdirSync(queueDirOf(mac)).filter((name) => /^\d{8}-\d+$/.test(name)).length;
	} catch {
		return 0;
	}
};

/** The queued starts' logs still standing in a queue folder, named for the order each asked. */
const queueLogs = (mac: Mac): Array<string> => {
	try {
		return readdirSync(queueDirOf(mac)).filter((name) => name.endsWith(".log")).sort();
	} catch {
		return [];
	}
};

/** Whether one process still runs. */
const alive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);

		return true;
	} catch {
		return false;
	}
};

/**
 * Kill holders and the Archon calls they started, children first so none is orphaned,
 * so none of them writes the Mac's files again.
 */
const killHolders = (pids: Array<number>): void => {
	for (const pid of pids) {
		try {
			execFileSync("/usr/bin/pkill", ["-KILL", "-P", String(pid)], { stdio: "ignore" });
		} catch {
			// no children to stop
		}

		try {
			process.kill(pid, "SIGKILL");
		} catch (error) {
			// Already gone (ESRCH) is the only death of a holder this owes nothing for.
			if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) {
				throw error;
			}
		}
	}
};

/** The live holders standing in a Mac's queue at this moment, in the order their entries stand. */
const standingHolders = (mac: Mac): Array<number> => queuePids(mac).filter(alive);

/**
 * Kill the holder standing at `position` among a Mac's live holders at this moment (a
 * negative position counts from the last), through killHolders. A test freeing a slot
 * waits with waitFor for the holders it needs standing, kills the one by its position,
 * then waits with waitFor or untilStarted for what the kill frees: three straight lines,
 * so what was killed and what was waited for stays readable in the test itself. SIGKILL
 * is what frees a slot at once, leaving its Run building uncounted; stopping a Run
 * itself is `archon workflow cancel`'s work.
 */
const killStandingHolder = (mac: Mac, position: number): void => {
	const pid = standingHolders(mac).at(position);

	if (pid !== undefined) {
		killHolders([pid]);
	}
};

/**
 * Stop a Mac's detached holders and wait until none of them touches its files again, so
 * the cleanup removing the Mac races nothing: a holder still polling recreates the queue
 * folder the removal just took, leaving a directory not empty. A start the stub Archon is
 * holding back is a child the holder started, never a holder itself, so it is stopped by
 * its place in the process table too, or the cleanup would wait on a process holding files.
 */
const stopHolders = async (mac: Mac): Promise<void> => {
	// A holder ignores SIGTERM once Archon accepted its Run, so cleanup stops the holders
	// standing in the queue outright by their pids, then waits until none stands alive.
	// A holder that appears only after this reading is stopped by removeMac's own loop.
	killHolders(queuePids(mac));
	await waitFor(() => !queuePids(mac).some(alive), "stopped the holders", 500);
};

/** Stop a test Mac's detached holders, then remove it, so none recreates a folder
 * the removal just took. */
const clearMac = async (mac: Mac): Promise<void> => {
	await stopHolders(mac);
	removeMac(mac);
};

/**
 * The same cleanup for a sync test: kill each holder standing in the queue, its
 * children too, then remove the Mac. A detached holder outlives the wrapper call, so
 * removing the folder under it races the files it still writes.
 */
const removeMac = (mac: Mac): void => {
	const killed = new Set<number>();

	for (let tries = 0; tries < 100; tries++) {
		const pids = queuePids(mac).filter((pid) => !killed.has(pid) && alive(pid));

		if (pids.length === 0) {break;}

		for (const pid of pids) {
			killed.add(pid);
		}

		killHolders(pids);

		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
	}

	// A child killed a moment ago may still be writing a log while the removal walks the
	// folder, so a directory can gain an entry between its listing and its rmdir: retry
	// until the writers are gone instead of failing on that race.
	for (let tries = 0; ; tries++) {
		try {
			rmSync(dirname(mac.home), { recursive: true, force: true });

			return;
		} catch (error) {
			const raced = error instanceof Error && "code" in error && error.code === "ENOTEMPTY";

			if (tries >= 100 || !raced) {throw error;}

			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
		}
	}
};

/** Poll until Archon has been asked to start or resume the Run the test waits for. */
const untilStarted = async (mac: Mac, seen: string): Promise<void> => {
	await waitFor(() => logOf(mac.logs.archon).includes(seen), `Archon was asked for ${JSON.stringify(seen)}`);
};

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
	// The link goes in only where the Profile names the commands add-on (fac-amz.5).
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

void test("the wrapper adds --base from FACTORY_PM_BRANCH alone, with no old workspace key named", async () => {
	// An EM's shell exports FACTORY_PM_BRANCH with its Epic's branch, and Archon would cut
	// the Run from the project's default branch instead, landing it there; the Epic branch
	// is the right base (fac-02k, fac-as77.1.6).
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			await wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-1 · fac-1"], {
				FACTORY_PM_BRANCH: "fac-1-build-the-epic",
			}),
			"workflow run factory-build --base fac-1-build-the-epic em-repo-fac-1 · fac-1 --detach",
			"the Run's base is the branch FACTORY_PM_BRANCH names",
		);
	} finally {
		removeMac(mac);
	}
});

void test("the wrapper leaves an adopting Run alone when FACTORY_PM_BRANCH is set, because Archon refuses --base with --adopt", async () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			await wrapperArgs(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-build-1 · fac-1"], {
				FACTORY_PM_BRANCH: "pm/build-1",
			}),
			"workflow run factory-build --adopt withheld-1 pm-build-1 · fac-1 --detach",
			"the adopting Run keeps the command its caller gave",
		);
	} finally {
		removeMac(mac);
	}
});

void test("a --base the caller passed is kept, not doubled, when FACTORY_PM_BRANCH is set", async () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			await wrapperArgs(mac, ["workflow", "run", "factory-research", "--base", "release", "--detach", "pm-build-1 · why"], {
				FACTORY_PM_BRANCH: "pm/build-1",
			}),
			"workflow run factory-research --base release pm-build-1 · why --detach",
			"a base the caller chose is not replaced",
		);
	} finally {
		removeMac(mac);
	}
});

void test("a shell with no FACTORY_PM_BRANCH gets the wrapper's command unchanged", async () => {
	// FactoryClaw and the Human's own shells call the same archon; only an EM's shell names
	// FACTORY_PM_BRANCH, so only its Runs take the branch default.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			await wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-build-1 · fac-1"]),
			"workflow run factory-build pm-build-1 · fac-1 --detach",
			"the command passes through as it was given",
		);
	} finally {
		removeMac(mac);
	}
});

void test("in an EM's shell the wrapper starts a Run for a Bead two levels under its Epic", async () => {
	// fac-epic.1.1 sits under fac-epic.1 under fac-epic, so the wrapper asks bd up the parent
	// chain and lets the Run start, with its Epic branch as --base as before (fac-as77.9.1).
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			await wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-epic.1.1"], emEnv(mac)),
			"workflow run factory-build --base fac-epic-build-the-epic em-repo-fac-epic · fac-epic.1.1 --detach",
			"the Run for the Epic's own Bead starts, on the Epic branch",
		);
	} finally {
		removeMac(mac);
	}
});

void test("in an EM's shell the wrapper starts a Run for the Epic itself", async () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			await wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-epic"], emEnv(mac)),
			"workflow run factory-build --base fac-epic-build-the-epic em-repo-fac-epic · fac-epic --detach",
			"the Run for the Epic itself starts",
		);
	} finally {
		removeMac(mac);
	}
});

void test("in an EM's shell the wrapper refuses a Run for a Bead outside its Epic before calling Archon", () => {
	// fac-other.1 sits under fac-other, not under fac-epic: the wrapper refuses before Archon
	// starts anything, naming the Bead, the Epic and that the Project Manager plans other work.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const refused = refusedRun(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-other.1"], emEnv(mac));
		assert.match(refused.stderr, /fac-other\.1/, "the refusal names the Bead");
		assert.match(refused.stderr, /fac-epic/, "the refusal names the Epic");
		assert.match(refused.stderr, /its Epic Owner plans other work/, "the refusal says who plans other work");
	} finally {
		removeMac(mac);
	}
});

void test("in an EM's shell the wrapper refuses an adopting Run for a Bead outside its Epic", () => {
	// An adopting Run names its Bead the same way, so the same refusal reaches it (fac-as77.9.1).
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const refused = refusedRun(
			mac,
			["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "em-repo-fac-epic · fac-other.1"],
			emEnv(mac),
		);

		assert.match(refused.stderr, /fac-other\.1/, "the refusal names the Bead");
	} finally {
		removeMac(mac);
	}
});

void test("in an EM's shell the wrapper starts a research Run, whose message ends in a question", async () => {
	// A factory-research message ends in its question, not a Bead id, so it passes as today
	// even though the question names a Bead of another Epic (fac-as77.9.1).
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			await wrapperArgs(
				mac,
				["workflow", "run", "factory-research", "--detach", "em-repo-fac-epic · why does fac-other.1 fail?"],
				emEnv(mac),
			),
			"workflow run factory-research --base fac-epic-build-the-epic em-repo-fac-epic · why does fac-other.1 fail? --detach",
			"the research Run starts",
		);
	} finally {
		removeMac(mac);
	}
});

void test("outside an EM's shell the wrapper refuses nothing, even for another Epic's Bead when bd cannot answer", async () => {
	// No FACTORY_EM_EPIC, so nothing changes: bd is not asked at all, which BD_FAILS proves,
	// because a bd that could not answer would have refused an EM's Run.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			await wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-other.1"], {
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

void test("in an EM's shell the wrapper refuses rather than guess when bd cannot answer", () => {
	// The message names a Bead, but bd cannot say where it sits: refusing, saying bd could
	// not answer, replaces a guess one way or the other (fac-as77.9.1).
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const refused = refusedRun(
			mac,
			["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-epic.1"],
			emEnv(mac, { BD_FAILS: "1" }),
		);

		assert.match(refused.stderr, /bd could not answer/, "the refusal says bd could not answer");
		assert.match(refused.stderr, /fac-epic\.1/, "the refusal names the Bead");
		assert.match(refused.stderr, /fac-epic/, "the refusal names the Epic");
	} finally {
		removeMac(mac);
	}
});

void test("a Run start beyond the Profile's MAX_RUNS returns at once queued, and starts by itself when a slot frees", async () => {
	// MAX_RUNS=1 on this Mac, and one Run already holds the slot under its holder: the
	// call returns at once saying it is queued, its place and who holds the slot, Archon
	// is not asked to start it yet, and its detached holder starts it by itself once the
	// holding Run ends — no Manager's bash tool blocks on the wait (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		const holding = runWrapper(mac, ["workflow", "run", "factory-research", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(holding.status, 0, "the holding start returns at once, well");
		assert.match(holding.stderr, /started factory-research Run for Bead fac-epic\.1 as Run 11111111-1111-1111-1111-111111111111, holding a Run slot/, "the first start says it started holding a slot, naming its Run");
		await untilStarted(mac, "args=workflow run factory-research");

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(queued.status, 0, "the queued call returns at once, well");
		assert.match(queued.stderr, /queued for a free Run slot/, "the returned line says the start is queued");
		assert.match(queued.stderr, /place 1 of 1 in the queue/, "the returned line names its place in the queue");
		assert.match(queued.stderr, /factory-research Run for Bead fac-epic\.1/, "the returned line names the Run holding the slot");
		assert.match(queued.stderr, /its log is at /, "the returned line names the holder's log");
		assert.equal(startedRuns(mac), 1, "Archon was not asked to start the waiting Run");

		// The holding Run's holder is killed: SIGKILL cannot be caught, so the operating
		// system frees the slot at once (its Run keeps building uncounted in the stub).
		// Queue entries stand in asking order, so the first holder pid is the running one.
		assert.ok(queuePids(mac).length > 0, "the holding start left a holder");

		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		await waitFor(() => startedRuns(mac) >= 2, "started the waiting Run");

		assert.equal(startedRuns(mac), 2, "the waiting start reached Archon once the slot freed");
	} finally {
		await clearMac(mac);
	}
});

void test("a P0 start overtakes an earlier P2 one in the queue", async () => {
	// MAX_RUNS=1 with the slot held by a running holder: the P2 start asks first and is
	// queued, then the P0 start asks. When the slot frees the P0 start goes first, though
	// it asked second, and the P2 start goes only when the next slot frees (fac-as77.105.1).
	// bd takes half a second each over the P0 start's Epic and root Bead, as on a busy Mac: its
	// call returns once its project is answered too, so the line names its real place (fac-as77.168.2).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		const holding = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.match(holding.stderr, /started factory-build Run for Bead fac-epic\.1/, "the holding start started");
		await untilStarted(mac, "args=workflow run factory-build");
		assert.equal(startedRuns(mac), 1, "the holding Run is building");

		const low = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(low.status, 0, "the P2 start returns queued");
		assert.match(low.stderr, /place 1 of 1 in the queue/, "the P2 start leads the queue alone at first");

		const high = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], {
			...env,
			BD_STATE_DIR: bdStateDirOf(mac),
			BD_SLOW_FOR: "fac-epic fac-root",
			BD_SLOW_SECONDS: "0.5",
		});

		assert.equal(high.status, 0, "the P0 start returns queued");
		assert.match(high.stderr, /place 1 of 2 in the queue/, "the P0 start stands ahead of the earlier P2 start");

		// Freeing the holding Run lets the P0 start in, and only the P0 start.
		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1.1");
		assert.equal(startedRuns(mac), 2, "only the P0 start has started");

		const lowSaid = await untilInFolder(queueDirOf(mac), "held by factory-build Run for Bead fac-epic.1.1");
		assert.match(lowSaid, /place 1 of 1/, "the P2 start leads the queue again, waiting on the slot the P0 Run took");

		// The running holder is the P0 start's: kill it, and the P2 start takes the slot.
		// Queue entries stand in asking order, and the P0 holder asked second among the
		// two standing, so it is the last of them once both stand.
		// SIGKILL frees the slot at once, leaving that Run building uncounted: this
		// test frees a slot, not stops a Run, which `archon workflow cancel` does.
		await waitFor(() => standingHolders(mac).length >= 2, "the running holder and the waiting holder stand in the queue");
		killStandingHolder(mac, -1);
		await waitFor(() => startedRuns(mac) >= 3, "started the P2 start second");

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1 --detach");
		assert.equal(startedRuns(mac), 3, "the P2 start started second");
	} finally {
		await clearMac(mac);
	}
});

void test("an adopting start queues behind a running one and starts by itself when its holder ends", async () => {
	// MAX_RUNS=1 already held by a running holder: an adopting start (fac-as77.105.1) is
	// queued behind it, its call returning at once, and starts by itself through the
	// same --adopt call when the holding holder ends.
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(queued.status, 0, "the adopting call returns queued");
		assert.match(queued.stderr, /queued for a free Run slot/, "the returned line says the adopting start is queued");
		assert.match(queued.stderr, /held by factory-build Run for Bead fac-epic\.1/, "the returned line names the Run holding the slot");
		assert.equal(startedRuns(mac), 1, "Archon was not asked to start the adopting Run yet");

		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		await untilStarted(mac, "args=workflow run factory-build --adopt withheld-1");
		assert.equal(startedRuns(mac), 2, "the adopting start is the one that started");
	} finally {
		await clearMac(mac);
	}
});

void test("a fifth start is queued while four holders run, so no two starts take one slot", async () => {
	// The squash Profile names no MAX_RUNS, so four Runs may build: four starts under
	// the cap each take a slot under their holders, and a fifth is queued behind them;
	// it does not also start into a taken slot (fac-as77.105.1).
	const mac = installedMac();

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		for (let slot = 0; slot < 4; slot++) {
			const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
			assert.equal(started.status, 0, "a start under the cap returns at once, well");
			assert.match(started.stderr, /started factory-build Run for Bead fac-epic\.1 as Run 11111111-1111-1111-1111-111111111111, holding a Run slot/, "each start under the cap says it started, naming its Run");
		}

		await untilStarted(mac, "args=workflow run factory-build");

		await waitFor(() => startedRuns(mac) >= 4, "started four Runs at once");

		assert.equal(startedRuns(mac), 4, "four holders run at once");

		const fifth = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], env);
		assert.equal(fifth.status, 0, "the fifth start returns queued");
		assert.match(fifth.stderr, /queued for a free Run slot/, "the fifth start is queued while four holders run");
		assert.match(fifth.stderr, /place 1 of 1 in the queue/, "the fifth start names its place");
		assert.match(fifth.stderr, /4 Runs may build at once/, "the queued line names the default cap of four");
		assert.equal(startedRuns(mac), 4, "the fifth start did not take a held slot");
	} finally {
		await clearMac(mac);
	}
});

void test("a resume beyond the cap is queued and starts by itself when a slot frees", async () => {
	// MAX_RUNS=1 held by a running holder: `archon workflow resume <id>` does not reach
	// Archon, says it is queued naming the Run resumed and the Run holding the slot, and
	// its detached holder resumes the Run by itself once the slot frees (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const queued = runWrapper(mac, ["workflow", "resume", "77777777-9999"], {
			...env,
			ARCHON_STUB_GET_JSON: JSON.stringify({ id: "77777777-9999", user_message: "pm-repo · fac-epic.1" }),
		});

		assert.equal(queued.status, 0, "the queued resume returns at once, well");
		assert.match(queued.stderr, /queued for a free Run slot/, "the returned line says the resume is queued");
		assert.match(queued.stderr, /resume of Run 77777777/, "the returned line names the Run being resumed");
		assert.match(queued.stderr, /held by factory-build Run for Bead fac-epic\.1/, "the returned line names the Run holding the slot");
		assert.equal(resumedRuns(mac), 0, "Archon was not asked to resume a Run yet");

		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		await untilStarted(mac, "args=workflow resume 77777777-9999");
		assert.equal(resumedRuns(mac), 1, "the resumed Run reached Archon once the slot freed");
	} finally {
		await clearMac(mac);
	}
});

void test("a start under the cap never asks bd for its Bead's priority", async () => {
	// Under MAX_RUNS with nobody waiting, the start goes straight to Archon: priorities are
	// read only when a start must wait, so bd is never asked, and the start is the command
	// it was given (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const bdLog = join(dirname(mac.home), "bd.log");

		const args = await wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			BD_LOG: bdLog,
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build pm-repo · fac-epic.1 --detach", "the start under the cap goes straight to Archon");
		assert.equal(existsSync(bdLog), false, "bd was never asked for the start's priority");
	} finally {
		await clearMac(mac);
	}
});

void test("a Profile naming no usable MAX_RUNS says so and caps at four", async () => {
	// MAX_RUNS=banana names no number a start could use: the wrapper says so on stderr
	// and holds the default four, so a fifth start is queued at the cap of four.
	const mac = installedMac("MAX_RUNS=banana\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		for (let slot = 0; slot < 4; slot++) {
			runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		}

		await untilStarted(mac, "args=workflow run factory-build");

		await waitFor(() => startedRuns(mac) >= 4, "started four Runs under the default cap");

		assert.equal(startedRuns(mac), 4, "four holders run at once under the default cap");

		const waited = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(waited.status, 0, "the fifth start returns queued");
		assert.match(waited.stderr, /MAX_RUNS='banana'/, "the warning names the unusable value");
		assert.equal(startedRuns(mac), 4, "Archon was not asked to start the fifth Run");
	} finally {
		await clearMac(mac);
	}
});


void test("a mistyped MAX_RUNS keeps the last good cap, so a third start queues at two", async () => {
	// MAX_RUNS=2 is read by the first start and noted; mistyping it as banana
	// then keeps the cap at the last good two, not the default four, and the
	// start says what the file holds and the value in use.
	const mac = installedMac("MAX_RUNS=2\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");
		await waitFor(() => startedRuns(mac) >= 1, "the first Run to start under the noted cap");

		writeFileSync(mac.profile, readFileSync(mac.profile, "utf8").replace("MAX_RUNS=2\n", "MAX_RUNS=banana\n"));
		const second = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);

		assert.match(second.stderr, /MAX_RUNS='banana'/, "the warning names the mistyped value");
		assert.match(second.stderr, /last good value '2'/, "the warning names the last good cap in use");
		await waitFor(() => startedRuns(mac) >= 2, "the second Run to start under the last good cap");

		const third = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(third.status, 0, "the third start returns queued");
		assert.equal(startedRuns(mac), 2, "Archon was not asked to start the third Run past the last good cap");
		assert.equal(readFileSync(mac.profile, "utf8").includes("MAX_RUNS=banana\n"), true, "the starts leave the mistyped Profile as it was");
	} finally {
		await clearMac(mac);
	}
});

void test("a Profile naming MAX_RUNS=+ or ++4 warns and caps at four, as FULL_CHECKS does", async () => {
	// Only one optional plus names a number a shell script could use, the rule bin/full-check
	// reads FULL_CHECKS by: "+" names no digits and "++4" names two pluses, so both warn and
	// get the default four rather than silently counting.
	for (const value of ["+", "++4"]) {
		const mac = installedMac(`MAX_RUNS=${value}\n`);

		try {
			const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
				PATH: bdOnPath(mac),
				FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			});

			assert.ok(started.stderr.includes(`MAX_RUNS='${value}'`), `the warning names MAX_RUNS=${value}`);
			assert.match(started.stderr, /started factory-build Run for Bead fac-epic\.1/, "the start takes a slot under the default cap");
		} finally {
			await clearMac(mac);
		}
	}
});

void test("a start under the cap goes straight to Archon through its holder and never waits", async () => {
	// Three slots free of four on a Mac naming no MAX_RUNS: the fourth start is the
	// command it was given, handed to Archon by its holder with no waiting line, as
	// every start was before the cap (fac-as77.105.1).
	const mac = installedMac();

	try {
		const args = await wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build pm-repo · fac-epic.1 --detach", "the command passes through as it was given");
	} finally {
		await clearMac(mac);
	}
});


void test("a factory-register start never waits, even at the cap", async () => {
	// Registration runs no model and takes moments beside a held checkout, and the start
	// that runs it already refuses at once instead of waiting (bin/archon-register): on a
	// Mac at its cap it still goes straight to Archon (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		// Hold the one slot with a real holder whose Archon call sleeps.
		const env = queueEnv(mac, { ARCHON_STUB_SLOW_SECONDS: "8" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const args = await wrapperArgs(mac, ["workflow", "run", "factory-register", "--no-wait", "register"], {
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-register --no-wait register", "the registration start passes through as it was given");
	} finally {
		await clearMac(mac);
	}
});

void test("a dry run never waits, even at the cap", async () => {
	// A dry run starts nothing and contacts no model, so the cap does not hold it: it
	// reaches Archon as it was given (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		// Hold the one slot with a real holder whose Archon call sleeps.
		const env = queueEnv(mac, { ARCHON_STUB_SLOW_SECONDS: "8" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const args = await wrapperArgs(mac, ["workflow", "run", "factory-build", "--dry-run", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build --dry-run --detach pm-repo · fac-epic.1", "the dry run passes through as it was given");
	} finally {
		await clearMac(mac);
	}
});

void test("a SIGKILLed holder frees its slot, leaving its Run building uncounted, and a killed holder does not block those behind it", async () => {
	// MAX_RUNS=1 with one holder running and two starts queued: SIGKILL cannot be
	// caught, so the operating system frees the slot at once while the Run keeps
	// building uncounted (`archon workflow cancel` is the way to stop a Run), and the
	// queue head starts. Killing that new holder frees its slot too, so the adopting
	// start behind it starts in its turn: a dead holder blocks nobody (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");
		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], env);
		runWrapper(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(startedRuns(mac), 1, "only the holding Run has started");

		// Kill the running holder; the OS frees its slot and the head waiter takes it.
		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1.1");
		assert.equal(startedRuns(mac), 2, "the head waiter started once the holding holder was killed");

		// Kill that new holder too; the adopting start behind it starts in its turn.
		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		await untilStarted(mac, "args=workflow run factory-build --adopt withheld-1");
		assert.equal(startedRuns(mac), 3, "the adopting start started once the killed holder's slot freed");
	} finally {
		await clearMac(mac);
	}
});

void test("a queued start Archon refuses leaves a Notice naming the error and the kept log", async () => {
	// MAX_RUNS=1 held by a running start: a second start is queued and its call returns;
	// when the slot frees Archon refuses it, so no caller is left to hear it: the holder
	// leaves a Notice through bin/tell-pm to the pane that queued it, naming Archon's
	// refusal and the kept log (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", FACTORY_PM_AGENT: "pm-repo" });

		const holding = runWrapper(mac, ["workflow", "run", "factory-research", "--detach", "pm-repo · fac-epic.1"], { ...env, ARCHON_STUB_SLOW_SECONDS: "8" });

		assert.match(holding.stderr, /started factory-research Run for Bead fac-epic\.1/, "the holding start took the slot");
		await untilStarted(mac, "args=workflow run factory-research");

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], { ...env, ARCHON_STUB_REFUSES: "workflow run factory-build" });

		assert.equal(queued.status, 0, "the queued call returns at once, well");
		assert.match(queued.stderr, /queued for a free Run slot/, "the start waited for the slot");

		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		const notices = join(mac.home, ".local", "share", "factory", "notices", "pm-repo.md");
		const refusal = /Archon never started factory-build Run for Bead fac-epic\.1 after it was queued/;
		await waitFor(
			() => refusal.test(existsSync(notices) ? readFileSync(notices, "utf8") : ""),
			"left a Notice naming the refusal",
		);

		const notice = readFileSync(notices, "utf8");

		assert.ok(refusal.test(notice), "a Notice was left for the pane that queued the start");
		assert.match(notice, /stub Archon refuses this call/, "the Notice names Archon's refusal");
		assert.doesNotMatch(notice, /queued for a free Run slot/, "the Notice quotes Archon, not the holder's own queue line");
		assert.match(notice, /\.log/, "the Notice names the kept log");

		assert.ok(queueLogs(mac).length > 0, "the refused start's log is kept");
		const kept = readFileSync(join(queueDirOf(mac), queueLogs(mac)[0]), "utf8");
		assert.match(kept, /refuses this call/, "the kept log holds Archon's refusal");
	} finally {
		await clearMac(mac);
	}
});

void test("a refused adopting start exits nonzero with Archon's refusal and keeps its log", async () => {
	// An --adopt Archon refuses (an unknown Run, say) is a refusal of the start itself:
	// the call exits nonzero saying what Archon said, so the caller hears it, and no
	// Notice is left; the log stays (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const refused = runWrapper(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			FACTORY_PM_AGENT: "pm-repo",
			ARCHON_STUB_REFUSES: "--adopt",
		});

		assert.notEqual(refused.status, 0, "the refused adopting start exits nonzero");
		assert.match(refused.stderr, /Archon never started factory-build Run for Bead fac-epic\.1/, "the refusal names the start");
		assert.match(refused.stderr, /stub Archon refuses this call/, "the refusal quotes Archon");
		assert.match(refused.stderr, /Its log is at /, "the refusal names the log");
		assert.equal(existsSync(join(mac.home, ".local", "share", "factory", "notices", "pm-repo.md")), false, "no Notice repeats a refusal the caller was told");
		assert.ok(queueLogs(mac).length > 0, "the refused start's log is kept");
	} finally {
		await clearMac(mac);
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

void test("a start whose Archon call ends before the first poll says started, not queued", () => {
	// The poll interval is long beside the stub's life, so acceptance is read after the
	// call has already ended: the starter still reports what Archon's output said, never
	// a 'queued' line for a call that is over (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "2",
		});

		assert.equal(started.status, 0, "the start returns well");
		assert.match(started.stderr, /started factory-build Run for Bead fac-epic\.1 as Run 11111111-1111-1111-1111-111111111111, holding a Run slot/, "the starter says started, naming its Run");
		assert.doesNotMatch(started.stderr, /queued/, "a call that ended is never reported as queued");
	} finally {
		removeMac(mac);
	}
});

void test("a start that lands leaves no log behind in the queue folder", async () => {
	// A start under the cap goes to its holder, whose log is removed once Archon
	// accepted the call, while the Run still waits, so the queue folder holds no
	// growing pile of one log per start (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		});

		assert.equal(started.status, 0, "the starting call returns at once, well");
		assert.doesNotMatch(started.stderr, /its log is at /, "the started line names no log, which the holder removes once Archon accepted the call");

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1");
		assert.equal(startedRuns(mac), 1, "the start reached Archon");
		assert.ok(queuePids(mac).some(alive), "the holder still waits on the Run");

		await waitFor(() => queueLogs(mac).length === 0, "removed the holder's log once Archon accepted the start");

		assert.deepEqual(queueLogs(mac), [], "no holder log is left behind once the start is accepted");
	} finally {
		await clearMac(mac);
	}
});

void test("a holder's mark does not reach the Run it starts", async () => {
	// Every start's holder calls Archon with its own mark taken out of the environment,
	// and the stub Archon records the FACTORY_RUN_HOLDER it was handed: it is absent, so
	// a Run started through the cap carries no holder mark into its own later wrapper
	// calls (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const args = await wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build pm-repo · fac-epic.1 --detach", "the start under the cap goes to Archon through its holder");
		assert.match(logOf(mac.logs.archon), /HOLDER=<absent>/, "the Run Archon was handed carries no holder mark");

		// Behind the cap the queued holder runs the same call: it too hands Archon no mark.
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");
		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(queued.status, 0, "the start beyond the cap returns queued");

		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		await waitFor(() => startedRuns(mac) >= 2, "started the queued Run");

		const marks = logOf(mac.logs.archon).split("\n").filter((line) => line.startsWith("HOLDER="));
		assert.ok(marks.length > 0, "Archon recorded the holder mark it was handed");
		assert.deepEqual([...new Set(marks)], ["HOLDER=<absent>"], "no Archon call carries a holder's queue entry as its mark");
	} finally {
		await clearMac(mac);
	}
});

void test("while the Factory is paused or an upkeep holds the queue, a start waits though a slot is free", async () => {
	const mac = installedMac();
	const factory = join(mac.home, ".local", "share", "factory");
	const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05" });

	try {
		for (const [what, file, text] of [["paused", "paused", "a test\n"], ["held", "run-queue.held", JSON.stringify({ pid: process.pid, why: "an install" })]] as const) {
			const before = startedRuns(mac);
			writeFileSync(join(factory, file), text);
			assert.match(runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env).stderr, /queued/, what);
			assert.equal(startedRuns(mac), before, what);
			rmSync(join(factory, file));
			await waitFor(() => startedRuns(mac) > before, `started once it was no longer ${what}`);
		}

		writeFileSync(join(factory, "run-queue.held"), JSON.stringify({ pid: 2 ** 30, why: "an install that died" }));
		assert.match(runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env).stderr, /started/, "a hold whose process is gone holds nothing");
	} finally {
		await clearMac(mac);
	}
});

void test("two starts are spaced, so the Mac does not begin several builds in one moment", async () => {
	const mac = installedMac();
	const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", FACTORY_RUN_SPACING_SECONDS: "2" });
	const start = (bead: string): string => runWrapper(mac, ["workflow", "run", "factory-build", "--detach", `pm-repo · ${bead}`], env).stderr;

	try {
		assert.match(start("fac-epic.1"), /started/);
		const first = Date.now();
		assert.match(start("fac-mid.1"), /queued/);
		await waitFor(() => startedRuns(mac) === 2, "started the second");
		assert.ok(Date.now() - first >= 1500, "after the spacing");
	} finally {
		await clearMac(mac);
	}
});

void test("a Run paused at a Human gate holds no slot, and its resume takes a slot like any start", async () => {
	// MAX_RUNS=1: a start's holder takes the slot and the Run pauses at once at a Human
	// gate, which the holder's wait reports, so no holder is left holding the slot. The next start therefore takes the free slot at once rather than queueing,
	// and resuming the paused Run queues behind it like any start (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05" });

		const paused = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			...env,
			ARCHON_STUB_GATE_PAUSES: "1",
		});

		assert.equal(paused.status, 0, "the gated start returns at once, well");
		assert.match(paused.stderr, /started factory-build Run for Bead fac-epic\.1/, "the gated start went to its holder");

		await untilStarted(mac, "args=workflow run factory-build");

		await waitFor(() => !queuePids(mac).some(alive), "stopped the paused Run's holder");

		assert.deepEqual(queuePids(mac).filter(alive), [], "the paused Run's holder ended with its call, holding no slot");

		const next = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			...env,
			ARCHON_STUB_SLOW_SECONDS: "8",
		});

		assert.match(next.stderr, /started factory-build Run for Bead fac-epic\.1 as Run 11111111-1111-1111-1111-111111111111, holding a Run slot/, "the next start takes the freed slot at once");

		const resume = runWrapper(mac, ["workflow", "resume", "77777777-9999"], {
			...env,
			ARCHON_STUB_GET_JSON: JSON.stringify({ id: "77777777-9999", user_message: "pm-repo · fac-epic.1" }),
		});

		assert.match(resume.stderr, /queued for a free Run slot/, "the resume takes a slot like any start and queues behind the holder");
		assert.equal(resumedRuns(mac), 0, "Archon was not asked to resume the paused Run yet");
	} finally {
		await clearMac(mac);
	}
});

void test("approving a Human gate at the cap goes straight to Archon and takes no slot", async () => {
	// factory answer resumes a gate with `archon workflow approve <run> --detach`. A gate
	// answer uses no machine of its own, and the landing that follows holds a full-check
	// slot: the answer is never queued behind the Run cap, even with every slot held
	// (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const holding = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		});

		assert.match(holding.stderr, /started factory-build Run for Bead fac-epic\.1/, "the holding start took the one slot");
		await untilStarted(mac, "args=workflow run factory-build");

		const answered = runWrapper(mac, ["workflow", "approve", "77777777-9999", "--detach"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		});

		assert.equal(answered.status, 0, "the gate answer returns well");
		assert.doesNotMatch(answered.stderr, /queued for a free Run slot/, "the answer is never queued behind the cap");
		assert.match(logOf(mac.logs.archon), /args=workflow approve 77777777-9999/, "Archon was asked to approve at once");
		assert.equal(queuePids(mac).length, 1, "the answer leaves no holder of its own");
	} finally {
		await clearMac(mac);
	}
});

void test("a Run Archon accepted and then failed sends no refusal Notice and keeps no log", async () => {
	// The holder starts the Run under Archon's detached owner and waits on it for the
	// Run's whole life, so a call that fails after Archon accepted it is that Run
	// failing, which bin/finish already reports: the holder sends nothing and drops its
	// log (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_FAIL_AFTER_SECONDS: "2",
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			FACTORY_PM_AGENT: "pm-repo",
		});

		assert.equal(started.status, 0, "the starting call returns at once, well");

		const notices = join(mac.home, ".local", "share", "factory", "notices", "pm-repo.md");

		await waitFor(() => !queuePids(mac).some(alive), "stopped the Run's holder");

		await new Promise<void>((resolve) => { setTimeout(resolve, 300); });
		const notice = existsSync(notices) ? readFileSync(notices, "utf8") : "";
		assert.doesNotMatch(notice, /no Run finished starting/, "no refusal Notice repeats the ending bin/finish reports");
		assert.deepEqual(queueLogs(mac), [], "a Run that started and later failed leaves no holder log");
	} finally {
		await clearMac(mac);
	}
});

void test("a starter killed mid-lookup loses no start and blocks nobody behind it", async () => {
	// The holder does every slow lookup itself, writing its own entry with its own pid
	// first, so killing the starting call while bd is slow leaves no pid-0 entry jamming
	// the queue: the detached holder finishes its lookup and queues in its turn, a later
	// start queues behind it instead of waiting forever, and each starts when a slot
	// frees (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const victimEnv = { ...mac.env, ...env, BD_SLOW_SECONDS: "5" };
		stripManagerLaunchEnv(victimEnv);
		const victim = spawn(installedWrapper(mac), ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], { cwd: wrapperProject(mac), env: victimEnv });

		// The victim's holder stands in the queue (its own pid on its entry) while its
		// slow bd lookup runs; kill the starter in that window.
		await waitFor(() => entryCount(mac) === 2, "the victim's holder stands in the queue");

		assert.equal(entryCount(mac), 2, "the victim's holder stands in the queue before its starter is killed");
		assert.ok(queuePids(mac).every((pid) => pid > 0), "every queue entry names a live holder's pid, none a starter's placeholder");

		try { victim.kill("SIGKILL"); } catch { /* already gone */ }

		const next = runWrapper(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(next.status, 0, "the next start returns at once, not jammed behind the killed starter");
		assert.match(next.stderr, /queued for a free Run slot/, "the next start queues behind the standing holders");

		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1.1");

		assert.ok(startedRuns(mac) >= 2, "the killed starter's Run still started, by itself, when the slot freed");

		// The first standing holder is the victim start's, now running. The start behind
		// it may already have started, if it took the freed slot while the victim's slow
		// lookup still ran unread; otherwise it starts once that holder is killed. Wait
		// for either state, kill the first standing holder, then wait for that start
		// below — in the first case the kill only ends a holder whose Run Archon has
		// already been handed, so no start is lost either way.
		await waitFor(
			() => startedRuns(mac) >= 3 || standingHolders(mac).length >= 2,
			"the start behind the victim's started, or both holders stand for it to follow",
		);
		killStandingHolder(mac, 0);

		await untilStarted(mac, "args=workflow run factory-build --adopt withheld-1");
		assert.ok(startedRuns(mac) >= 3, "the start behind the killed starter's started in its turn");
	} finally {
		await clearMac(mac);
	}
});

void test("a Run started through the wrapper is cancellable: its detached owner takes the cancel, and its holder lets the slot go", async () => {
	// The holder starts the Run under Archon's detached owner, never as a foreground
	// call `archon workflow cancel` refuses, and waits on it: the cancel reaches Archon
	// itself, and the holder frees the slot when the Run is gone (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const cancelFile = join(dirname(mac.home), "cancelled");
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_CANCEL_FILE: cancelFile });

		const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(started.status, 0, "the start returns at once, well");
		await untilStarted(mac, "args=workflow run factory-build");
		assert.match(callsTo(mac, "workflow run")[0] ?? "", /--detach$/, "the holder hands Archon a detached start, whose owner cancel can stop");

		const cancel = runWrapper(mac, ["workflow", "cancel", "11111111-1111-1111-1111-111111111111"], env);
		assert.equal(cancel.status, 0, "the cancel returns well");
		assert.match(logOf(mac.logs.archon), /args=workflow cancel 11111111-1111-1111-1111-111111111111/, "Archon took the cancel itself, not a queue");

		await waitFor(() => !queuePids(mac).some(alive), "let go of the slot once the Run was cancelled");

		const next = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.match(next.stderr, /holding a Run slot/, "the next start takes the freed slot at once");
	} finally {
		await clearMac(mac);
	}
});

void test("a holder told to stop after acceptance ignores the signal, keeping its Run building and its slot", async () => {
	// A logout or restart sends SIGTERM, and sometimes SIGINT or SIGHUP, to every
	// process. The Run belongs to Archon's detached owner, and a cancelled Run cannot
	// be resumed while one whose process died with the Mac can, so the holder ignores
	// those signals once Archon accepted the Run: it cancels nothing and keeps its slot
	// until the Run itself ends. `archon workflow cancel` is the way to stop a Run
	// (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const statusFile = join(dirname(mac.home), "running");
		writeFileSync(statusFile, "");
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_STATUS_FILE: statusFile });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], env);
		assert.match(queued.stderr, /queued for a free Run slot/, "the second start waits for the slot");

		const holderPid = queuePids(mac)[0] ?? 0;
		assert.ok(holderPid > 0 && alive(holderPid), "the Run's holder stands in the queue");

		for (const signalName of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
			try { process.kill(holderPid, signalName); } catch { /* already gone */ }
		}

		// The Run is still listed running, so the holder must still hold its slot: give
		// the signals time to land, then check it is still standing.
		await new Promise<void>((resolve) => { setTimeout(resolve, 500); });
		assert.ok(alive(holderPid), "the holder ignored the stop signals");
		assert.equal(callsTo(mac, "workflow cancel").length, 0, "the holder cancelled nothing");
		assert.equal(startedRuns(mac), 1, "the queued start stays queued while the Run is still listed running");

		rmSync(statusFile, { force: true });

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1.1");
	} finally {
		await clearMac(mac);
	}
});

void test("a queued start tells the pane its Run id once its holder starts it", async () => {
	// The call that queued a start returns with no Run id; when its holder finally
	// starts it, it leaves the pane a line naming the Run, so the Manager can record
	// the Run without re-issuing the start (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8", FACTORY_PM_AGENT: "pm-repo" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.match(queued.stderr, /queued for a free Run slot/, "the second start is queued");
		assert.doesNotMatch(queued.stderr, /as Run /, "a queued call knows no Run id yet");

		await waitFor(() => standingHolders(mac).length >= 2, "the holding holder and a waiting holder stand in the queue");
		killStandingHolder(mac, 0);

		const notices = join(mac.home, ".local", "share", "factory", "notices", "pm-repo.md");
		const line = /now Run 11111111-1111-1111-1111-111111111111, holding a Run slot/;
		await waitFor(
			() => line.test(existsSync(notices) ? readFileSync(notices, "utf8") : ""),
			"told the pane which Run its queued start became",
		);

		const notice = readFileSync(notices, "utf8");

		assert.match(notice, line, "the pane was told which Run its queued start became");
	} finally {
		await clearMac(mac);
	}
});

void test("a newcomer with unread priorities does not sort ahead of a known waiter", async () => {
	// A P3 start waits behind a running holder. A newcomer whose bd lookup is slow would
	// sort ahead of it on its placeholder P2/P2 and start first; until its priorities are
	// read it waits behind the known waiter, so the P3 start keeps place 1 while the
	// lookup runs and is pushed to place 2 only after it (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, { FACTORY_RUN_POLL_SECONDS: "0.05", ARCHON_STUB_SLOW_SECONDS: "8" });

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const known = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-other"], env);
		assert.match(known.stderr, /place 1 of 1 in the queue/, "the P3 start waits alone");
		const knownLog = queueLogs(mac).at(-1) ?? "";
		const knownText = (): string => readFileSync(join(queueDirOf(mac), knownLog), "utf8");

		const newcomerEnv = { ...mac.env, ...env, BD_SLOW_SECONDS: "2" };
		stripManagerLaunchEnv(newcomerEnv);
		spawn(installedWrapper(mac), ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], { cwd: wrapperProject(mac), env: newcomerEnv });

		await waitFor(() => entryCount(mac) === 3, "the newcomer's holder stands in the queue");

		assert.equal(entryCount(mac), 3, "the newcomer's holder stands in the queue");
		assert.doesNotMatch(knownText(), /place 2 of 2/, "the known waiter is not pushed behind the newcomer before its priorities are read");

		await waitFor(() => /place 2 of 2/.test(knownText()), "the P0 newcomer sorted ahead once its priority was read");
	} finally {
		await clearMac(mac);
	}
});

void test("a waiting start whose Bead bd cannot answer at first takes its real priority when bd answers on a later ask", async () => {
	// The slot is held and a P2 start asked before this one. bd fails this start's Bead
	// (fac-epic.1.1, P0) on its first show, so the start is first queued as P2 behind
	// the earlier P2 start; when its holder asks again and bd answers P0, the start
	// moves ahead of it by itself, with nobody starting it again (fac-as77.139.3).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = await holdTheSlotWithAStartWaiting(mac);

		const retrying = runWrapper(
			mac,
			["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"],
			{
				...env,
				BD_STATE_DIR: bdStateDirOf(mac),
				BD_FAIL_FIRST_FOR: "fac-epic.1.1",
				FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "2",
			},
		);

		assert.match(retrying.stderr, /place 2 of 2 in the queue/, "the start bd could not answer for is first queued as P2, behind the earlier P2 start");
		const retryText = lastQueuedLog(mac);

		await waitFor(() => /place 1 of 2/.test(retryText()), "the start moved ahead of the earlier P2 start when bd answered P0");
		assert.equal(startedRuns(mac), 1, "nobody started the waiting start again");
	} finally {
		await clearMac(mac);
	}
});

void test("a waiting start whose levels are all known asks bd again no sooner than five minutes later", async () => {
	// One round walks this start's Bead, its parent (fac-epic.1), its Epic (fac-epic) and
	// the root above it (fac-root, whose priority is its project's), each record once.
	// With no variable shortening the time between readings set, no second round follows
	// within three retry spacings, though the retry spacing here is shortened: readings
	// whose levels are all known wait the five minutes the default names (fac-as77.168.2).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		await holdTheSlotWithAStartWaiting(mac);
		const bdLog = join(dirname(mac.home), "bd-asks.log");

		runWrapper(
			mac,
			["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"],
			queueEnv(mac, {
				FACTORY_RUN_POLL_SECONDS: "0.05",
				FACTORY_RUN_PRIORITY_RETRY_SECONDS: "0.2",
				BD_LOG: bdLog,
				BD_STATE_DIR: bdStateDirOf(mac),
			}),
		);

		await waitFor(() => bdShowsOf(bdLog, "fac-root") >= 1, "bd answered every level of the start");
		// Three retry spacings: a holder reading again on the retry spacing would have asked by now.
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 600);
		});

		assert.deepEqual(
			["fac-epic.1.1", "fac-epic.1", "fac-epic", "fac-root"].map((bead) => bdShowsOf(bdLog, bead)),
			[1, 1, 1, 1],
		);
		assert.match(readFileSync(join(repoRoot, "bin", "run-slots"), "utf8"), /DEFAULT_PRIORITY_REREAD_SECONDS = 300\.0/, "the default time between readings of a start whose levels are all known is five minutes");
	} finally {
		await clearMac(mac);
	}
});

void test("a waiting start whose Epic bd cannot answer at first takes its real priority when bd answers on a later ask", async () => {
	// The Bead's own answer arrives at once (fac-epic.1, P2); only its Epic's
	// (fac-epic, P1) is missing at first, so the start is queued behind an earlier
	// P2-under-a-P2-Epic start (fac-mid.1). When the holder asks again and bd answers
	// the Epic, the start moves ahead of it by itself (fac-as77.139.3).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = await holdTheSlotWithAStartWaiting(mac, "fac-mid.1");

		const retrying = runWrapper(
			mac,
			["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"],
			{
				...env,
				BD_STATE_DIR: bdStateDirOf(mac),
				BD_FAIL_FIRST_FOR: "fac-epic",
				FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "2",
			},
		);

		assert.match(retrying.stderr, /place 2 of 2 in the queue/, "the start whose Epic bd could not answer for is first queued behind the earlier P2 start");
		const retryText = lastQueuedLog(mac);

		await waitFor(() => /place 1 of 2/.test(retryText()), "the start moved ahead when bd answered its Epic");
		assert.equal(startedRuns(mac), 1, "nobody started the waiting start again");
	} finally {
		await clearMac(mac);
	}
});

void test("a waiting resume whose Bead Archon cannot name at first takes its real priority when Archon answers on a later ask", async () => {
	// A resumed Run names no Bead, so its holder reads the Bead from Archon's record
	// of the Run (fac-epic.1.1, P0). Archon fails that first lookup, so the resume is
	// first queued as P2 behind an earlier P2 start; when the holder asks again and
	// Archon answers, the resume moves ahead of it by itself (fac-as77.139.3).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = await holdTheSlotWithAStartWaiting(mac);

		const retrying = runWrapper(
			mac,
			["workflow", "resume", "77777777-9999", "--detach"],
			{
				...env,
				FACTORY_PM_AGENT: "pm-repo",
				FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "2",
				ARCHON_STUB_GET_FAIL_FIRST: join(dirname(mac.home), "archon-get-failed"),
				ARCHON_STUB_GET_JSON: JSON.stringify({ id: "77777777-9999", user_message: "pm-repo · fac-epic.1.1" }),
			},
		);

		assert.match(retrying.stderr, /place 2 of 2 in the queue/, "the resume Archon could not name a Bead for is first queued as P2, behind the earlier P2 start");
		const retryText = lastQueuedLog(mac);

		await waitFor(() => /place 1 of 2/.test(retryText()), "the resume moved ahead of the earlier P2 start when Archon named its Bead");
		assert.equal(resumedRuns(mac), 0, "nobody resumed the waiting Run again");
	} finally {
		await clearMac(mac);
	}
});

void test("a waiting start whose Bead bd answers too late at first takes its real priority when bd answers in time on a later ask", async () => {
	// bd sleeps two seconds over this start's Bead (fac-epic.1.1, P0) on its first
	// show, past the half-second one ask is given here, so that ask fails and the
	// start is queued as P2 behind an earlier P2 start. On the later ask bd answers
	// in time, and the start moves ahead of it by itself (fac-as77.139.3).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = await holdTheSlotWithAStartWaiting(mac);

		const retrying = runWrapper(
			mac,
			["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"],
			{
				...env,
				BD_STATE_DIR: bdStateDirOf(mac),
				BD_SLOW_FOR: "fac-epic.1.1",
				BD_SLOW_ON_CALL: "1",
				BD_SLOW_SECONDS: "2",
				FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "0.5",
			},
		);

		assert.match(retrying.stderr, /place 2 of 2 in the queue/, "the start bd answered too late for is first queued as P2, behind the earlier P2 start");
		const retryText = lastQueuedLog(mac);

		await waitFor(() => /place 1 of 2/.test(retryText()), "the start moved ahead when bd answered in time");
		assert.equal(startedRuns(mac), 1, "nobody started the waiting start again");
	} finally {
		await clearMac(mac);
	}
});

void test("a waiting start whose Bead bd never answers for keeps a P2 place and starts when its turn comes", async () => {
	// bd cannot answer for this start at all (BD_FAILS=1 in its holder's environment
	// only). It keeps the P2 place its first failed round gave it — behind an earlier
	// P2 start under a P1 Epic, ahead of nobody new — and when the starts ahead of it
	// have run, it still starts by itself (fac-as77.139.3).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = await holdTheSlotWithAStartWaiting(mac);

		const unanswered = runWrapper(
			mac,
			["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"],
			{ ...env, BD_FAILS: "1", FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "2" },
		);

		assert.match(unanswered.stderr, /place 2 of 2 in the queue/, "the start bd never answers for keeps a P2 place behind the earlier P2 start");

		killStandingHolder(mac, 0);
		await waitFor(() => startedRuns(mac) >= 2, "the earlier P2 start took the freed slot");

		killStandingHolder(mac, 0);
		await waitFor(() => startedRuns(mac) >= 3, "the start bd never answers for started when its turn came");
	} finally {
		await clearMac(mac);
	}
});

void test("the head of the queue takes a freed slot while its holder's later ask is still running", async () => {
	// The waiting start's first ask fails fast, so its call returns its queued line.
	// Its holder's next ask then runs long — bd sleeps five seconds over the second
	// show — and the slot frees during that ask. The start is the queue's head, so it
	// takes the slot at once, long before the sleeping ask ends (fac-as77.139.3).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, {
			FACTORY_RUN_POLL_SECONDS: "0.05",
			FACTORY_RUN_PRIORITY_RETRY_SECONDS: "0.2",
			ARCHON_STUB_SLOW_SECONDS: "8",
		});

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const bdLog = join(dirname(mac.home), "bd-slow-retry.log");

		const waiting = runWrapper(
			mac,
			["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"],
			{
				...env,
				BD_LOG: bdLog,
				BD_STATE_DIR: bdStateDirOf(mac),
				BD_FAIL_FIRST_FOR: "fac-epic.1.1",
				BD_SLOW_FOR: "fac-epic.1.1",
				BD_SLOW_ON_CALL: "2",
				BD_SLOW_SECONDS: "5",
				FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "10",
			},
		);

		assert.match(waiting.stderr, /queued for a free Run slot: .* is place 1 of 1 in the queue/, "the call returned its queued line after the first failed ask");

		await waitFor(() => bdShowsOf(bdLog, "fac-epic.1.1") >= 2, "the holder's later ask is running");
		const freedAt = Date.now();
		killStandingHolder(mac, 0);
		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1.1");
		assert.ok(Date.now() - freedAt < 2500, "the head took the freed slot while the ask was still running, not when it ended");
	} finally {
		await clearMac(mac);
	}
});

void test("a waiting start returns queued while its first ask is still running and takes a freed slot during that ask", async () => {
	// bd sleeps five seconds over this start's Bead on its first show, and one ask is
	// given ten seconds, so the ask is still running when the caller returns: the
	// shortened priority wait (FACTORY_RUN_PRIORITY_WAIT_SECONDS, fifteen seconds as
	// shipped) gives the start its sorted P2 place and the call returns its queued
	// line at that moment, not when the ask ends. Freed while that ask is still
	// running, the head takes the slot at once (fac-as77.139.3).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = queueEnv(mac, {
			FACTORY_RUN_POLL_SECONDS: "0.05",
			FACTORY_RUN_PRIORITY_RETRY_SECONDS: "0.2",
			ARCHON_STUB_SLOW_SECONDS: "8",
		});

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const waitingStartedAt = Date.now();

		const waiting = runWrapper(
			mac,
			["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"],
			{
				...env,
				BD_STATE_DIR: bdStateDirOf(mac),
				BD_SLOW_FOR: "fac-epic.1.1",
				BD_SLOW_ON_CALL: "1",
				BD_SLOW_SECONDS: "5",
				FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "10",
				FACTORY_RUN_PRIORITY_WAIT_SECONDS: "0.5",
			},
		);

		assert.match(waiting.stderr, /place 1 of 1 in the queue/, "the call returned its queued line while the first ask was still running");
		assert.ok(Date.now() - waitingStartedAt < 2500, "the call returned before the five-second ask ended, at the shortened priority wait");

		const freedAt = Date.now();
		killStandingHolder(mac, 0);
		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1.1");
		assert.ok(Date.now() - freedAt < 2500, "the head took the freed slot while the ask was still running, not when it ended");
	} finally {
		await clearMac(mac);
	}
});

void test("a waiting start whose project is unanswered counts as P2 until its Epic ask lands, then sorts ahead", async () => {
	// An earlier P2-under-a-P2-Epic start waits (fac-mid.1, in the P1 project under fac-root).
	// This start's Bead (fac-epic.1.1, P0) answers at once while its Epic (fac-epic) sleeps five
	// seconds on its first show, under a ten-second ask. The priority wait, shortened to half a
	// second, passes first and gives the start its sorted place: its project is still unanswered and
	// counts as P2, behind the P1 project, so the call returns queued behind — until the Epic and
	// root answers land and the holder moves it ahead by itself (fac-as77.139.3, fac-as77.168.2).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = await holdTheSlotWithAStartWaiting(mac, "fac-mid.1");

		const waitingStartedAt = Date.now();

		const waiting = runWrapper(
			mac,
			["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"],
			{
				...env,
				BD_STATE_DIR: bdStateDirOf(mac),
				BD_SLOW_FOR: "fac-epic",
				BD_SLOW_ON_CALL: "1",
				BD_SLOW_SECONDS: "5",
				FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "10",
				FACTORY_RUN_PRIORITY_WAIT_SECONDS: "0.5",
			},
		);

		assert.match(waiting.stderr, /place 2 of 2 in the queue/, "the P0 start is first queued behind the P1 project's start, its own project counting as P2");
		assert.match(waiting.stderr, /Its project counts as P2 until it is answered for/, "the queued line says the unanswered project counts as P2");
		assert.ok(Date.now() - waitingStartedAt < 2500, "the call returned before the five-second Epic ask ended");
		assert.equal(startedRuns(mac), 1, "nobody started the waiting start again");

		const waitingText = lastQueuedLog(mac);
		await waitFor(() => /place 1 of 2/.test(waitingText()), "the P0 start sorted ahead once its Epic and root were answered", 1500);
	} finally {
		await clearMac(mac);
	}
});

void test("a resume whose Bead bd cannot show does not take its session Epic's level", async () => {
	// A resumed start's first round: Archon names its Bead (fac-other.1, P2) but bd
	// cannot show that Bead. The Epic its shell names (fac-epic, P1, by FACTORY_EM_EPIC)
	// never stands in for a resume's own Epic, so its Epic and piece count as P2 unanswered
	// and it waits behind an earlier P2-under-a-P2-Epic start (fac-mid.1) at the same levels.
	// On the next round bd shows the Bead but cannot show its parent (fac-other): its Epic
	// still counts as unanswered P2, and it still waits behind that start (fac-as77.168.2).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const env = await holdTheSlotWithAStartWaiting(mac, "fac-mid.1", "2");

		const bdLog = join(dirname(mac.home), "bd-epic-stands.log");

		const resumed = runWrapper(
			mac,
			["workflow", "resume", "77777777-9999", "--detach"],
			{
				...env,
				FACTORY_PM_AGENT: "pm-repo",
				FACTORY_EM_EPIC: "fac-epic",
				BD_LOG: bdLog,
				BD_STATE_DIR: bdStateDirOf(mac),
				BD_FAIL_FIRST_FOR: "fac-other.1 fac-other",
				FACTORY_RUN_PRIORITY_TIMEOUT_SECONDS: "2",
				ARCHON_STUB_GET_JSON: JSON.stringify({ id: "77777777-9999", user_message: "pm-repo · fac-other.1" }),
			},
		);

		assert.match(resumed.stderr, /place 2 of 2 in the queue/, "the resume waits behind the earlier start counting its Epic as P2, though its shell names a P1 Epic");
		const resumedText = lastQueuedLog(mac);

		await waitFor(
			() => bdShowsOf(bdLog, "fac-other.1") >= 2 && bdShowsOf(bdLog, "fac-other") >= 1,
			"bd showed the Bead and failed its parent on the later ask",
		);

		// Inside the two-second wait before the next round: the later round's writes
		// have landed, and no third round has had the chance to answer the Epic again.
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 800);
		});
		assert.doesNotMatch(resumedText(), /place 1 of 2/, "the resume still waits behind the earlier start while bd cannot show its parent");
		assert.doesNotMatch(resumedText(), /its Epic is P1/, "the resume took no Epic level from its shell");
		assert.equal(resumedRuns(mac), 0, "nobody resumed the waiting Run again");
	} finally {
		await clearMac(mac);
	}
});

void test("a resume asked with --json is accepted from Archon's own line, never read as refused", async () => {
	// Archon's --json resume prints no "Resuming workflow:" line, so a holder judging it
	// by that line would call it refused and leave a false Notice. The holder asks for
	// Archon's acceptance in the form it can read whatever the caller passed, so a
	// --json resume starts and says started (fac-as77.105.1).
	const mac = installedMac("MAX_RUNS=1\n");

	try {
		const started = runWrapper(mac, ["workflow", "resume", "77777777-9999", "--json"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			FACTORY_PM_AGENT: "pm-repo",
			ARCHON_STUB_GET_JSON: JSON.stringify({ id: "77777777-9999", user_message: "pm-repo · fac-epic.1" }),
		});

		assert.equal(started.status, 0, "the --json resume returns well");
		assert.match(started.stderr, /started resume of Run 77777777 as Run 77777777-9999, holding a Run slot/, "the resume is reported started, naming its Run");
		assert.doesNotMatch(started.stderr, /never started|refused/, "nothing calls the --json resume refused");
		assert.match(logOf(mac.logs.archon), /args=workflow resume 77777777-9999 --detach/, "the holder asked Archon in the form it can read, without the caller's --json");
	} finally {
		await clearMac(mac);
	}
});


/** A stand-in archon for bin/run-slots: a start answers with the transcript line Archon accepts a Run by, and a lookup answers that the Run completed. */
const runSlotsStubArchon = (mac: Mac): string => {
	const stubArchon = join(mac.home, "stub-archon");
	stub(
		stubArchon,
		[
			"import sys",
			"args = sys.argv[1:]",
			"if args[:2] == ['workflow', 'run']:",
			"    print('Transcript: /stub/11111111-1111-1111-1111-111111111111.jsonl')",
			"elif args[:2] == ['workflow', 'get']:",
			"    print('{\"status\": \"completed\"}')",
		].join("\n"),
		"/usr/bin/env python3",
	);

	return stubArchon;
};

/** The environment bin/run-slots is started in for these tests: the temporary Mac's, its queue in the scratch folder, and no Manager launch marks. */
const runSlotsEnv = (mac: Mac, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
	const env: NodeJS.ProcessEnv = { ...mac.env, FACTORY_RUN_QUEUE_DIR: queueDirOf(mac), FACTORY_RUN_POLL_SECONDS: "0.05", ...extra };
	stripManagerLaunchEnv(env);

	return env;
};

void test("a stand-in archon started through bin/run-slots starts under taskpolicy -c utility", async () => {
	// The seam is bin/run-slots itself, with stand-ins at both edges: taskpolicy records
	// the arguments it was handed and then runs them, as the real one does after setting
	// the clamp, and archon answers a start with its transcript line. The holder stays
	// at the priority it was started with; only the Archon start is clamped, and Archon's
	// detached owner and the nodes under it inherit the clamp (fac-as77.139.16).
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
		const started = spawnSync(join(repoRoot, "bin", "run-slots"), ["--", stubArchon, "workflow", "run", "factory-build", "pm-repo · fac-epic.1"], { encoding: "utf8", env: runSlotsEnv(mac, { FACTORY_TASKPOLICY: taskpolicy, TASKPOLICY_RECORD: recordPath }) });

		assert.equal(started.status, 0, started.stderr || started.stdout);
		assert.match(started.stderr, /started factory-build Run for Bead fac-epic\.1 as Run 11111111-1111-1111-1111-111111111111/, "the stand-in's accepted start is reported started");
		assert.deepEqual(
			readFileSync(recordPath, "utf8").split("\n").filter(Boolean),
			[`-c utility ${stubArchon} workflow run factory-build pm-repo · fac-epic.1 --detach`],
			"the Archon start was handed to taskpolicy under -c utility, once",
		);
	} finally {
		await clearMac(mac);
	}
});

void test("a Run started through bin/run-slots still starts where taskpolicy cannot be started", async () => {
	// An executable whose interpreter does not exist: starting it fails the way a missing
	// taskpolicy does, and the Run starts plain (fac-as77.139.16).
	const mac = makeMac({ profile: squashProfile });
	const stubArchon = runSlotsStubArchon(mac);
	const unstartable = join(dirname(mac.home), "taskpolicy");
	stub(unstartable, "exit 0", "/nonexistent/factory-taskpolicy-interpreter");

	try {
		const started = spawnSync(join(repoRoot, "bin", "run-slots"), ["--", stubArchon, "workflow", "run", "factory-build", "pm-repo · fac-epic.1"], { encoding: "utf8", env: runSlotsEnv(mac, { FACTORY_TASKPOLICY: unstartable }) });

		assert.equal(started.status, 0, started.stderr || started.stdout);
		assert.match(started.stderr, /started factory-build Run for Bead fac-epic\.1 as Run 11111111-1111-1111-1111-111111111111/, "the Run started plain where taskpolicy could not be started");
	} finally {
		await clearMac(mac);
	}
});
