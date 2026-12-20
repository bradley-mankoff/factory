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
import { logOf, makeMac, squashProfile, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** Where the wrapper sits on a Mac's PATH, the path FactoryClaw calls. */
const onPath = (mac: Mac): string => join(mac.home, ".local", "bin", "archon");

/** Where install keeps the wrapper itself, under the Factory's one root. */
const installedWrapper = (mac: Mac): string => join(mac.home, ".local", "share", "factory", "commands", "archon");

/**
 * Run the installed wrapper as a shell runs it and read back the whole result, so a test
 * for a refused Run can see a non-zero status and what the wrapper said, not only the
 * arguments a started Run handed Archon.
 */
const runWrapper = (mac: Mac, args: Array<string>, overrides: NodeJS.ProcessEnv = {}) => {
	const env: NodeJS.ProcessEnv = { ...mac.env };
	delete env.WORKSPACE;
	delete env.FACTORY_PM_BRANCH;
	delete env.FACTORY_EM_EPIC;
	Object.assign(env, overrides);

	return spawnSync(installedWrapper(mac), args, { encoding: "utf8", env });
};

/**
 * The arguments the installed wrapper handed Archon, run as a Project Manager's shell runs
 * it: the wrapper's own lines, then the ones this test sets. Archon is the temporary Mac's
 * stand-in, which writes down every call it gets.
 */
const wrapperArgs = (mac: Mac, args: Array<string>, overrides: NodeJS.ProcessEnv = {}): string => {
	const runsBefore = logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow run ")).length;
	const result = runWrapper(mac, args, overrides);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	// A start's holder calls Archon after the wrapper has returned, so the start is the
	// last `workflow run` the stub was handed once one lands beyond the count before.
	const wait = new Int32Array(new SharedArrayBuffer(4));

	for (let tries = 0; tries < 500; tries++) {
		const starts = logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow run "));

		if (starts.length > runsBefore) {
			const last = starts.at(-1) ?? "";

			return last.slice(last.indexOf("args=") + "args=".length);
		}

		Atomics.wait(wait, 0, 0, 10);
	}

	throw new Error(`Archon was never handed a workflow run; it was asked: ${logOf(mac.logs.archon)}`);
};

/** How many times the installed wrapper has called Archon on this Mac, read from Archon's log. */
const archonCalls = (mac: Mac): number => logOf(mac.logs.archon).split("\n").filter((line) => line !== "").length;

/**
 * A stand-in `bd` on this Mac's PATH, answering `bd show <id> --json` with the parent of
 * each Bead in one small tree: fac-epic and fac-other both under fac-root, fac-epic.1 and
 * fac-epic.1.1 under the Epic, fac-other.1 under the other Epic. `BD_FAILS=1` makes it
 * unable to answer, as a broken bd is. It sits first on the PATH the wrapper runs with, so
 * the real bd never answers for a test Mac.
 */
const bdOnPath = (mac: Mac): string => {
	const dir = join(mac.home, "test-bin");
	stub(join(dir, "bd"), `[ "$BD_FAILS" = 1 ] && { echo "bd: cannot answer" >&2; exit 1; }
[ "$2" = "fac-epic.1.1" ] && [ -n "\${BD_SLOW_SECONDS-}" ] && sleep "$BD_SLOW_SECONDS"
[ "$1" = show ] || exit 1
case "$2" in
fac-root) printf '[{"id":"fac-root","priority":1,"issue_type":"epic"}]\\n' ;;
fac-epic) printf '[{"id":"fac-epic","parent":"fac-root","priority":1,"issue_type":"epic"}]\\n' ;;
fac-epic.1) printf '[{"id":"fac-epic.1","parent":"fac-epic","priority":2,"issue_type":"task"}]\\n' ;;
fac-epic.1.1) printf '[{"id":"fac-epic.1.1","parent":"fac-epic.1","priority":0,"issue_type":"task"}]\\n' ;;
fac-other) printf '[{"id":"fac-other","parent":"fac-root","priority":3,"issue_type":"epic"}]\\n' ;;
fac-other.1) printf '[{"id":"fac-other.1","parent":"fac-other","priority":2,"issue_type":"task"}]\\n' ;;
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
 * kills a waiter by the files it rewrites or removes, never by sleeping.
 */
const queueDirOf = (mac: Mac): string => join(dirname(mac.home), "run-queue");

/**
 * How many Runs the stub Archon has been asked to start: the calls that begin
 * `workflow run`, which the cap's own `workflow runs` reads are not.
 */
const startedRuns = (mac: Mac): number => logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow run ")).length;

/** How many Runs the stub Archon has been asked to resume: the calls that begin `workflow resume`. */
const resumedRuns = (mac: Mac): number => logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow resume ")).length;

/**
 * Poll until the files in a folder satisfy the test's condition, then fail rather than hang:
 * a detached holder's output and the Archon call it runs go to its queue log, never to the
 * call that returned it, so a test freeing a slot watches the log its waiter writes.
 */
const untilInFolder = async (folder: string, seen: string): Promise<string> => {
	for (let tries = 0; tries < 1000; tries++) {
		for (const name of readdirSync(folder)) {
			if (!name.endsWith(".log")) {continue;}

			const text = readFileSync(join(folder, name), "utf8");

			if (text.includes(seen)) {return text;}
		}

		await new Promise<void>((resolve) => {
			setTimeout(resolve, 10);
		});
	}

	throw new Error(`nothing in ${folder} ever said ${JSON.stringify(seen)}`);
};

/** A queue entry's JSON, whose pid field the test reads to stop its waiter. */
function isQueueEntry(value: unknown): value is { pid: number } {
	return typeof value === "object" && value !== null && !Array.isArray(value) && "pid" in value && Number.isInteger(value.pid);
}

/** The processes responsible for a Mac's queue entries: its detached holders. */
const queuePids = (mac: Mac): Array<number> => {
	try {
		return readdirSync(queueDirOf(mac))
			.filter((name) => /^\d{8}-\d+$/.test(name))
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
 * Stop a Mac's detached holders and wait until none of them touches its files again, so
 * the cleanup removing the Mac races nothing: a waiter still polling recreates the queue
 * folder the removal just took, leaving a directory not empty. A start the stub Archon is
 * holding back is a child the waiter started, never a waiter itself, so it is stopped by
 * its place in the process table too, or the cleanup would wait on a process holding files.
 */

const stopWaiters = async (mac: Mac): Promise<void> => {
	// A holder spawned but not yet written into its entry (its starter just returned)
	// is found by re-reading the queue until it stands, so cleanup cannot race it.
	for (let tries = 0; tries < 100; tries++) {
		const pids = queuePids(mac);

		if (pids.length === 0 || pids.every((pid) => !alive(pid))) {break;}

		await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
	}

	const queuePidsNow = queuePids(mac);

	for (const pid of queuePidsNow) {
		try {
			process.kill(pid, "SIGTERM");
		} catch {
			// already gone
		}
	}

	// A held Archon start is a child of its waiter; stop its process tree too.
	for (const pid of queuePidsNow) {
		try {
			execFileSync("/usr/bin/pkill", ["-TERM", "-P", String(pid)], { stdio: "ignore" });
		} catch {
			// no children to stop
		}
	}

	for (let tries = 0; tries < 500; tries++) {
		if (!queuePids(mac).some(alive)) {return;}

		await new Promise<void>((resolve) => {
			setTimeout(resolve, 10);
		});
	}

	for (const pid of [...queuePids(mac), ...queuePidsNow]) {
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// already gone
		}
	}

	for (const pid of queuePidsNow) {
		try {
			execFileSync("/usr/bin/pkill", ["-KILL", "-P", String(pid)], { stdio: "ignore" });
		} catch {
			// no children to stop
		}
	}
};

/** Poll until Archon has been asked to start or resume the Run the test waits for. */
const untilStarted = async (mac: Mac, seen: string): Promise<void> => {
	for (let tries = 0; tries < 1000; tries++) {
		if (logOf(mac.logs.archon).includes(seen)) {return;}

		await new Promise<void>((resolve) => {
			setTimeout(resolve, 10);
		});
	}

	throw new Error(`Archon was never asked for ${JSON.stringify(seen)}; it was asked: ${logOf(mac.logs.archon)}`);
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
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the wrapper adds --base from FACTORY_PM_BRANCH alone, with no old workspace key named", () => {
	// An EM's shell exports FACTORY_PM_BRANCH with its Epic's branch, and Archon would cut
	// the Run from the project's default branch instead, landing it there; the Epic branch
	// is the right base (fac-02k, fac-as77.1.6).
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-1 · fac-1"], {
				FACTORY_PM_BRANCH: "fac-1-build-the-epic",
			}),
			"workflow run factory-build --base fac-1-build-the-epic em-repo-fac-1 · fac-1",
			"the Run's base is the branch FACTORY_PM_BRANCH names",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("WORKSPACE=worktree alone adds no --base, because no branch is named", () => {
	// The Mac-wide workspace setting is gone (fac-as77.1.6): a shell that still carries the
	// old key, but no FACTORY_PM_BRANCH, gets its command unchanged.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-build-1 · fac-1"], {
				WORKSPACE: "worktree",
			}),
			"workflow run factory-build pm-build-1 · fac-1",
			"the command passes through as it was given, with no --base invented",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the wrapper leaves an adopting Run alone when FACTORY_PM_BRANCH is set, because Archon refuses --base with --adopt", () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-build-1 · fac-1"], {
				FACTORY_PM_BRANCH: "pm/build-1",
			}),
			"workflow run factory-build --adopt withheld-1 pm-build-1 · fac-1",
			"the adopting Run keeps the command its caller gave",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a --base the caller passed is kept, not doubled, when FACTORY_PM_BRANCH is set", () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-research", "--base", "release", "--detach", "pm-build-1 · why"], {
				FACTORY_PM_BRANCH: "pm/build-1",
			}),
			"workflow run factory-research --base release pm-build-1 · why",
			"a base the caller chose is not replaced",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a shell with no FACTORY_PM_BRANCH gets the wrapper's command unchanged", () => {
	// FactoryClaw and the Human's own shells call the same archon; only an EM's shell names
	// FACTORY_PM_BRANCH, so only its Runs take the branch default.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-build-1 · fac-1"]),
			"workflow run factory-build pm-build-1 · fac-1",
			"the command passes through as it was given",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("in an EM's shell the wrapper starts a Run for a Bead two levels under its Epic", () => {
	// fac-epic.1.1 sits under fac-epic.1 under fac-epic, so the wrapper asks bd up the parent
	// chain and lets the Run start, with its Epic branch as --base as before (fac-as77.9.1).
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-epic.1.1"], emEnv(mac)),
			"workflow run factory-build --base fac-epic-build-the-epic em-repo-fac-epic · fac-epic.1.1",
			"the Run for the Epic's own Bead starts, on the Epic branch",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("in an EM's shell the wrapper starts a Run for the Epic itself", () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-epic · fac-epic"], emEnv(mac)),
			"workflow run factory-build --base fac-epic-build-the-epic em-repo-fac-epic · fac-epic",
			"the Run for the Epic itself starts",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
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
		assert.match(refused.stderr, /Project Manager plans other work/, "the refusal says the Project Manager plans other work");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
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
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("in an EM's shell the wrapper starts a research Run, whose message ends in a question", () => {
	// A factory-research message ends in its question, not a Bead id, so it passes as today
	// even though the question names a Bead of another Epic (fac-as77.9.1).
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(
				mac,
				["workflow", "run", "factory-research", "--detach", "em-repo-fac-epic · why does fac-other.1 fail?"],
				emEnv(mac),
			),
			"workflow run factory-research --base fac-epic-build-the-epic em-repo-fac-epic · why does fac-other.1 fail?",
			"the research Run starts",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("outside an EM's shell the wrapper refuses nothing, even for another Epic's Bead when bd cannot answer", () => {
	// No FACTORY_EM_EPIC, so nothing changes: bd is not asked at all, which BD_FAILS proves,
	// because a bd that could not answer would have refused an EM's Run.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-other.1"], {
				PATH: bdOnPath(mac),
				BD_FAILS: "1",
			}),
			"workflow run factory-build pm-repo · fac-other.1",
			"the command passes through as it was given",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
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
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Run start beyond the Profile's MAX_RUNS returns at once queued, and starts by itself when a slot frees", async () => {
	// MAX_RUNS=1 on this Mac, and one Run already holds the slot under its holder: the
	// call returns at once saying it is queued, its place and who holds the slot, Archon
	// is not asked to start it yet, and its detached holder starts it by itself once the
	// holding Run ends — no Manager's bash tool blocks on the wait (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		const holding = runWrapper(mac, ["workflow", "run", "factory-research", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(holding.status, 0, "the holding start returns at once, well");
		assert.match(holding.stderr, /started factory-research Run for Bead fac-epic\.1, holding a Run slot/, "the first start says it started holding a slot");
		await untilStarted(mac, "args=workflow run factory-research");

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(queued.status, 0, "the queued call returns at once, well");
		assert.match(queued.stderr, /queued for a free Run slot/, "the returned line says the start is queued");
		assert.match(queued.stderr, /place 1 of 1 in the queue/, "the returned line names its place in the queue");
		assert.match(queued.stderr, /factory-research Run for Bead fac-epic\.1/, "the returned line names the Run holding the slot");
		assert.match(queued.stderr, /its log is at /, "the returned line names the holder's log");
		assert.equal(startedRuns(mac), 1, "Archon was not asked to start the waiting Run");

		// The holding Run ends; its holder dies with its Archon call, freeing the slot.
		// Queue entries stand in asking order, so the first holder pid is the running one.
		const holdingPid = queuePids(mac)[0];
		assert.ok(holdingPid, "the holding start left a holder");

		try { process.kill(holdingPid, "SIGTERM"); } catch { /* already gone */ }

		for (let tries = 0; tries < 1000 && startedRuns(mac) < 2; tries++) {
			await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
		}

		assert.equal(startedRuns(mac), 2, "the waiting start reached Archon once the slot freed");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a P0 start overtakes an earlier P2 one in the queue", async () => {
	// MAX_RUNS=1 with the slot held by a running holder: the P2 start asks first and is
	// queued, then the P0 start asks. When the slot frees the P0 start goes first, though
	// it asked second, and the P2 start goes only when the next slot frees (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		const holding = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.match(holding.stderr, /started factory-build Run for Bead fac-epic\.1/, "the holding start started");
		await untilStarted(mac, "args=workflow run factory-build");
		assert.equal(startedRuns(mac), 1, "the holding Run is building");

		const low = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(low.status, 0, "the P2 start returns queued");
		assert.match(low.stderr, /place 1 of 1 in the queue/, "the P2 start leads the queue alone at first");
		const high = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], env);
		assert.equal(high.status, 0, "the P0 start returns queued");
		assert.match(high.stderr, /place 1 of 2 in the queue/, "the P0 start stands ahead of the earlier P2 start");

		// Freeing the holding Run lets the P0 start in, and only the P0 start.
		try { process.kill(queuePids(mac)[0], "SIGTERM"); } catch { /* already gone */ }

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1.1");
		assert.equal(startedRuns(mac), 2, "only the P0 start has started");

		const lowSaid = await untilInFolder(queueDirOf(mac), "held by factory-build Run for Bead fac-epic.1.1");
		assert.match(lowSaid, /place 1 of 1/, "the P2 start leads the queue again, waiting on the slot the P0 Run took");

		// The running holder is the P0 start's: kill it, and the P2 start takes the slot.
		// Queue entries stand in asking order, but the P0 holder asked second, so its
		// pid is the larger of the two standing holders. SIGKILL frees the slot at
		// once, where a forwarded SIGTERM can leave the stub's sleep holding it.
		// A holder can still be standing up when first read, so kill until a third
		// start lands rather than trusting one reading.
		for (let tries = 0; tries < 100 && startedRuns(mac) < 3; tries++) {
			// Entries stand in asking order: the P0 holder is the last of them, the
			// waiting P2 holder the first. Kill the last, never the waiting one.
			const standingPids = queuePids(mac).filter(alive);
			const holderPid = standingPids.at(-1) ?? 0;

			if (holderPid > 0 && standingPids.length === 2) {
				try { execFileSync("/usr/bin/pkill", ["-KILL", "-P", String(holderPid)], { stdio: "ignore" }); } catch { /* no children */ }

				try { process.kill(holderPid, "SIGKILL"); } catch { /* already gone */ }
			}

			await new Promise<void>((resolve) => { setTimeout(resolve, 50); });
		}

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1\n");
		assert.equal(startedRuns(mac), 3, "the P2 start started second");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("an adopting start queues behind a running one and starts by itself when its holder ends", async () => {
	// MAX_RUNS=1 already held by a running holder: an adopting start (fac-as77.105.1) is
	// queued behind it, its call returning at once, and starts by itself through the
	// same --adopt call when the holding holder ends.
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(queued.status, 0, "the adopting call returns queued");
		assert.match(queued.stderr, /queued for a free Run slot/, "the returned line says the adopting start is queued");
		assert.match(queued.stderr, /held by factory-build Run for Bead fac-epic\.1/, "the returned line names the Run holding the slot");
		assert.equal(startedRuns(mac), 1, "Archon was not asked to start the adopting Run yet");

		try { process.kill(queuePids(mac)[0], "SIGTERM"); } catch { /* already gone */ }

		await untilStarted(mac, "args=workflow run factory-build --adopt withheld-1");
		assert.equal(startedRuns(mac), 2, "the adopting start is the one that started");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a fifth start is queued while four holders run, so no two starts take one slot", async () => {
	// The squash Profile names no MAX_RUNS, so four Runs may build: four starts under
	// the cap each take a slot under their holders, and a fifth is queued behind them;
	// it does not also start into a taken slot (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		for (let slot = 0; slot < 4; slot++) {
			const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
			assert.equal(started.status, 0, "a start under the cap returns at once, well");
			assert.match(started.stderr, /started factory-build Run for Bead fac-epic\.1, holding a Run slot/, "each start under the cap says it started");
		}

		await untilStarted(mac, "args=workflow run factory-build");

		for (let tries = 0; tries < 1000 && startedRuns(mac) < 4; tries++) {
			await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
		}

		assert.equal(startedRuns(mac), 4, "four holders run at once");

		const fifth = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], env);
		assert.equal(fifth.status, 0, "the fifth start returns queued");
		assert.match(fifth.stderr, /queued for a free Run slot/, "the fifth start is queued while four holders run");
		assert.match(fifth.stderr, /place 1 of 1 in the queue/, "the fifth start names its place");
		assert.equal(startedRuns(mac), 4, "the fifth start did not take a held slot");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a resume beyond the cap is queued and starts by itself when a slot frees", async () => {
	// MAX_RUNS=1 held by a running holder: `archon workflow resume <id>` does not reach
	// Archon, says it is queued naming the Run resumed and the Run holding the slot, and
	// its detached holder resumes the Run by itself once the slot frees (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			ARCHON_STUB_SLOW_SECONDS: "8",
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		};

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

		try { process.kill(queuePids(mac)[0], "SIGTERM"); } catch { /* already gone */ }

		await untilStarted(mac, "args=workflow resume 77777777-9999");
		assert.equal(resumedRuns(mac), 1, "the resumed Run reached Archon once the slot freed");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a start under the cap never asks bd for its Bead's priority", async () => {
	// Under MAX_RUNS with nobody waiting, the start goes straight to Archon: priorities are
	// read only when a start must wait, so a bd that cannot answer (BD_FAILS=1) changes
	// nothing and the start is the command it was given (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const args = wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			BD_FAILS: "1",
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build pm-repo · fac-epic.1", "the start under the cap goes straight to Archon");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Profile's MAX_RUNS is four when a Mac names none, and a fifth start is queued", async () => {
	// The squash Profile names no MAX_RUNS, so four Runs may build: four starts each
	// take a slot under their holders, and the fifth is queued at the cap (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		for (let slot = 0; slot < 4; slot++) {
			runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		}

		await untilStarted(mac, "args=workflow run factory-build");

		for (let tries = 0; tries < 1000 && startedRuns(mac) < 4; tries++) {
			await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
		}

		assert.equal(startedRuns(mac), 4, "four holders run at once under the default cap");

		const fifth = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(fifth.status, 0, "the fifth start returns queued");
		assert.match(fifth.stderr, /4 Runs may build at once/, "the queued line names the default cap of four");
		assert.equal(startedRuns(mac), 4, "Archon was not asked to start the fifth Run");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});


void test("a Profile naming no usable MAX_RUNS says so and caps at four", async () => {
	// MAX_RUNS=banana names no number a start could use: the wrapper says so on stderr
	// and holds the default four, so a fifth start is queued at the cap of four.
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=banana\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		for (let slot = 0; slot < 4; slot++) {
			runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		}

		await untilStarted(mac, "args=workflow run factory-build");

		for (let tries = 0; tries < 1000 && startedRuns(mac) < 4; tries++) {
			await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
		}

		assert.equal(startedRuns(mac), 4, "four holders run at once under the default cap");

		const waited = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(waited.status, 0, "the fifth start returns queued");
		assert.match(waited.stderr, /MAX_RUNS='banana'/, "the warning names the unusable value");
		assert.equal(startedRuns(mac), 4, "Archon was not asked to start the fifth Run");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});


void test("a start under the cap goes straight to Archon through its holder and never waits", async () => {
	// Three slots free of four on a Mac naming no MAX_RUNS: the fourth start is the
	// command it was given, handed to Archon by its holder with no waiting line, as
	// every start was before the cap (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const args = wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build pm-repo · fac-epic.1", "the command passes through as it was given");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});


void test("a factory-register start never waits, even at the cap", async () => {
	// Registration runs no model and takes moments beside a held checkout, and the start
	// that runs it already refuses at once instead of waiting (bin/archon-register): on a
	// Mac at its cap it still goes straight to Archon (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// Hold the one slot with a real holder whose Archon call sleeps.
		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const args = wrapperArgs(mac, ["workflow", "run", "factory-register", "--no-wait", "register"], {
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-register --no-wait register", "the registration start passes through as it was given");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a dry run never waits, even at the cap", async () => {
	// A dry run starts nothing and contacts no model, so the cap does not hold it: it
	// reaches Archon as it was given (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// Hold the one slot with a real holder whose Archon call sleeps.
		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const args = wrapperArgs(mac, ["workflow", "run", "factory-build", "--dry-run", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build --dry-run --detach pm-repo · fac-epic.1", "the dry run passes through as it was given");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the shipped Profile names MAX_RUNS=4, the cap a Mac with no number gets", () => {
	const shipped = readFileSync(join(import.meta.dirname, "..", "config", "profile"), "utf8");
	assert.match(shipped, /^MAX_RUNS=4$/m, "the shipped Profile names MAX_RUNS=4");
	assert.match(shipped, /How many Runs may build at the same moment/i, "a comment says what the number governs");
});

void test("the glossary defines a building slot by the Profile's MAX_RUNS", () => {
	const glossary = readFileSync(join(import.meta.dirname, "..", "GLOSSARY.md"), "utf8");
	assert.match(glossary, /^- \*\*Run slot\*\*:.*MAX_RUNS/m, "a run slot is one of the MAX_RUNS building Runs a Mac allows at once");
});

void test("a holder killed mid-Run frees its slot, and a killed waiter does not block those behind it", async () => {
	// MAX_RUNS=1 with one holder running and two starts queued: killing the running
	// holder frees the slot at once, so the queue head starts. Killing that new holder
	// frees its slot too, so the adopting start behind it starts in its turn: a dead
	// holder blocks nobody (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");
		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], env);
		runWrapper(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(startedRuns(mac), 1, "only the holding Run has started");

		// Kill the running holder; the OS frees its slot and the head waiter takes it.
		try { process.kill(queuePids(mac)[0], "SIGKILL"); } catch { /* already gone */ }

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1.1");
		assert.equal(startedRuns(mac), 2, "the head waiter started once its holder was killed");

		// Kill that new holder too; the adopting start behind it starts in its turn.
		try { process.kill(queuePids(mac)[0], "SIGKILL"); } catch { /* already gone */ }

		await untilStarted(mac, "args=workflow run factory-build --adopt withheld-1");
		assert.equal(startedRuns(mac), 3, "the adopting start started once the killed holder's slot freed");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a queued start Archon refuses leaves a Notice naming the error and the kept log", async () => {
	// MAX_RUNS=1 held by a running start: a second start is queued and its call returns;
	// when the slot frees Archon refuses it, so no caller is left to hear it: the holder
	// leaves a Notice through bin/tell-pm to the pane that queued it, naming Archon's
	// refusal and the kept log (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			FACTORY_PM_AGENT: "pm-repo",
		};

		const holding = runWrapper(mac, ["workflow", "run", "factory-research", "--detach", "pm-repo · fac-epic.1"], { ...env, ARCHON_STUB_SLOW_SECONDS: "8" });

		assert.match(holding.stderr, /started factory-research Run for Bead fac-epic\.1/, "the holding start took the slot");
		await untilStarted(mac, "args=workflow run factory-research");

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], { ...env, ARCHON_STUB_REFUSES: "workflow run factory-build" });

		assert.equal(queued.status, 0, "the queued call returns at once, well");
		assert.match(queued.stderr, /queued for a free Run slot/, "the start waited for the slot");

		try { process.kill(queuePids(mac)[0], "SIGTERM"); } catch { /* already gone */ }

		const notices = join(mac.home, ".local", "share", "factory", "notices", "pm-repo.md");
		const refusal = /Archon never started factory-build Run for Bead fac-epic\.1 after it was queued/;
		let notice = "";

		for (let tries = 0; tries < 1000 && !refusal.test(notice); tries++) {
			notice = existsSync(notices) ? readFileSync(notices, "utf8") : "";
			await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
		}

		assert.ok(refusal.test(notice), "a Notice was left for the pane that queued the start");
		assert.match(notice, /stub Archon refuses this call/, "the Notice names Archon's refusal");
		assert.match(notice, /\.log/, "the Notice names the kept log");

		assert.ok(queueLogs(mac).length > 0, "the refused start's log is kept");
		const kept = readFileSync(join(queueDirOf(mac), queueLogs(mac)[0]), "utf8");
		assert.match(kept, /refuses this call/, "the kept log holds Archon's refusal");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a refused adopting start exits nonzero with Archon's refusal and keeps its log", async () => {
	// An --adopt Archon refuses (an unknown Run, say) is a refusal of the start itself:
	// the call exits nonzero saying what Archon said, so the caller hears it, and no
	// Notice is left; the log stays (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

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
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a refused gate answer exits nonzero with Archon's refusal, so factory answer sees it", () => {
	// factory answer checks the approve call's exit status before it records the answer:
	// a gate Archon refuses (already answered, or a cancelled Run) must exit nonzero with
	// Archon's error, as it did before the cap, never a zero 'started' line
	// (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const refused = runWrapper(mac, ["workflow", "approve", "77777777-9999", "--detach"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_GET_JSON: JSON.stringify({ id: "77777777-9999", user_message: "pm-repo · fac-epic.1" }),
			ARCHON_STUB_REFUSES: "workflow approve",
		});

		assert.notEqual(refused.status, 0, "the refused gate answer exits nonzero");
		assert.match(refused.stderr, /Archon never started approve of Run 77777777/, "the refusal names the answer");
		assert.match(refused.stderr, /stub Archon refuses this call/, "the refusal quotes Archon");
		assert.doesNotMatch(refused.stderr, /Approved workflow/, "nothing says the gate was answered");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a start whose Archon call ends before the first poll says started, not queued", () => {
	// The poll interval is long beside the stub's life, so acceptance is read after the
	// call has already ended: the starter still reports what Archon's output said, never
	// a 'queued' line for a call that is over (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "2",
		});

		assert.equal(started.status, 0, "the start returns well");
		assert.match(started.stderr, /started factory-build Run for Bead fac-epic\.1, holding a Run slot/, "the starter says started");
		assert.doesNotMatch(started.stderr, /queued/, "a call that ended is never reported as queued");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a start that lands leaves no log behind in the queue folder", async () => {
	// A start under the cap goes to its holder, whose log is removed when the start's
	// Archon call ends well, so the queue folder holds no growing pile of one log per
	// start (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		});

		assert.equal(started.status, 0, "the starting call returns at once, well");
		assert.match(started.stderr, /its log is at /, "the returned line names the holder's log");

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1");
		assert.equal(startedRuns(mac), 1, "the start reached Archon");

		for (let tries = 0; tries < 1000 && queueLogs(mac).length > 0; tries++) {
			await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
		}

		assert.deepEqual(queueLogs(mac), [], "no holder log is left behind once the start's call ends well");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a holder's mark does not reach the Run it starts", async () => {
	// Every start's holder calls Archon with its own mark taken out of the environment,
	// and the stub Archon records the FACTORY_RUN_HOLDER it was handed: it is absent, so
	// a Run started through the cap carries no holder mark into its own later wrapper
	// calls (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const args = wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build pm-repo · fac-epic.1", "the start under the cap goes to Archon through its holder");
		assert.match(logOf(mac.logs.archon), /HOLDER=<absent>/, "the Run Archon was handed carries no holder mark");

		// Behind the cap the queued holder runs the same call: it too hands Archon no mark.
		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");
		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(queued.status, 0, "the start beyond the cap returns queued");

		try { process.kill(queuePids(mac)[0], "SIGTERM"); } catch { /* already gone */ }

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1\n");

		assert.match(logOf(mac.logs.archon), /HOLDER=<absent>/, "a queued start hands Archon no holder mark either");
		assert.doesNotMatch(logOf(mac.logs.archon), /HOLDER=\d{8}-/, "no Archon call carries a holder's queue entry as its mark");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Run paused at a Human gate holds no slot, and its resume takes a slot like any start", async () => {
	// MAX_RUNS=1: a start's holder takes the slot and its Archon call pauses at once,
	// as a foreground call does at a Human gate, so no holder is left holding the
	// slot. The next start therefore takes the free slot at once rather than queueing,
	// and resuming the paused Run queues behind it like any start (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		};

		const paused = runWrapper(mac, ["workflow", "run", "factory-build-gated", "--detach", "pm-repo · fac-epic.1"], {
			...env,
			ARCHON_STUB_GATE_PAUSES: "1",
		});

		assert.equal(paused.status, 0, "the gated start returns at once, well");
		assert.match(paused.stderr, /started factory-build-gated Run for Bead fac-epic\.1/, "the gated start went to its holder");

		await untilStarted(mac, "args=workflow run factory-build-gated");

		for (let tries = 0; tries < 1000 && queuePids(mac).some(alive); tries++) {
			await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
		}

		assert.deepEqual(queuePids(mac).filter(alive), [], "the paused Run's holder ended with its call, holding no slot");

		const next = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			...env,
			ARCHON_STUB_SLOW_SECONDS: "8",
		});

		assert.match(next.stderr, /started factory-build Run for Bead fac-epic\.1, holding a Run slot/, "the next start takes the freed slot at once");

		const resume = runWrapper(mac, ["workflow", "resume", "77777777-9999"], {
			...env,
			ARCHON_STUB_GET_JSON: JSON.stringify({ id: "77777777-9999", user_message: "pm-repo · fac-epic.1" }),
		});

		assert.match(resume.stderr, /queued for a free Run slot/, "the resume takes a slot like any start and queues behind the holder");
		assert.equal(resumedRuns(mac), 0, "Archon was not asked to resume the paused Run yet");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("approving a Human gate beyond the cap is queued and takes a slot like a resume", async () => {
	// factory answer resumes a gate with `archon workflow approve <run> --detach`, so that
	// call goes through the cap too: with MAX_RUNS=1 held, it returns at once queued and
	// its holder approves the gate by itself when the slot frees (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const queued = runWrapper(mac, ["workflow", "approve", "77777777-9999", "--detach"], {
			...env,
			ARCHON_STUB_GET_JSON: JSON.stringify({ id: "77777777-9999", user_message: "pm-repo · fac-epic.1" }),
		});

		assert.equal(queued.status, 0, "the queued approve returns at once, well");
		assert.match(queued.stderr, /queued for a free Run slot/, "the approve is queued at the cap");
		assert.match(queued.stderr, /held by factory-build Run for Bead fac-epic\.1/, "the queued line names the holder");
		assert.doesNotMatch(logOf(mac.logs.archon), /args=workflow approve /, "Archon was not asked to approve yet");

		try { process.kill(queuePids(mac)[0], "SIGTERM"); } catch { /* already gone */ }

		await untilStarted(mac, "args=workflow approve 77777777-9999");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Run Archon accepted and then failed sends no refusal Notice and keeps no log", async () => {
	// The holder runs the Archon call in the foreground for the Run's whole life, so a
	// call that fails after Archon accepted it is that Run failing, which bin/finish
	// already reports: the holder sends nothing and drops its log (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const started = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_FAIL_AFTER_SECONDS: "2",
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			FACTORY_PM_AGENT: "pm-repo",
		});

		assert.equal(started.status, 0, "the starting call returns at once, well");

		const notices = join(mac.home, ".local", "share", "factory", "notices", "pm-repo.md");

		for (let tries = 0; tries < 1000 && queuePids(mac).some(alive); tries++) {
			await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
		}

		await new Promise<void>((resolve) => { setTimeout(resolve, 300); });
		const notice = existsSync(notices) ? readFileSync(notices, "utf8") : "";
		assert.doesNotMatch(notice, /no Run finished starting/, "no refusal Notice repeats the ending bin/finish reports");
		assert.deepEqual(queueLogs(mac), [], "a Run that started and later failed leaves no holder log");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a starter killed mid-lookup loses no start and blocks nobody behind it", async () => {
	// The holder does every slow lookup itself, writing its own entry with its own pid
	// first, so killing the starting call while bd is slow leaves no pid-0 entry jamming
	// the queue: the detached holder finishes its lookup and queues in its turn, a later
	// start queues behind it instead of waiting forever, and each starts when a slot
	// frees (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const env = {
			PATH: bdOnPath(mac),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			ARCHON_STUB_SLOW_SECONDS: "8",
		};

		runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		await untilStarted(mac, "args=workflow run factory-build");

		const victimEnv = { ...mac.env, ...env, BD_SLOW_SECONDS: "5" };
		delete victimEnv.WORKSPACE;
		delete victimEnv.FACTORY_PM_BRANCH;
		delete victimEnv.FACTORY_EM_EPIC;
		const victim = spawn(installedWrapper(mac), ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], { env: victimEnv });

		// The victim's holder stands in the queue (its own pid on its entry) while its
		// slow bd lookup runs; kill the starter in that window.
		const entryCount = (): number => readdirSync(queueDirOf(mac)).filter((name) => /^\d{8}-\d+$/.test(name)).length;

		for (let tries = 0; tries < 1000 && entryCount() < 2; tries++) {
			await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
		}

		assert.equal(entryCount(), 2, "the victim's holder stands in the queue before its starter is killed");
		assert.ok(queuePids(mac).every((pid) => pid > 0), "every queue entry names a live holder's pid, none a starter's placeholder");

		try { victim.kill("SIGKILL"); } catch { /* already gone */ }

		const next = runWrapper(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(next.status, 0, "the next start returns at once, not jammed behind the killed starter");
		assert.match(next.stderr, /queued for a free Run slot/, "the next start queues behind the standing holders");

		try { process.kill(queuePids(mac)[0], "SIGTERM"); } catch { /* already gone */ }

		await untilStarted(mac, "args=workflow run factory-build pm-repo · fac-epic.1.1");

		assert.ok(startedRuns(mac) >= 2, "the killed starter's Run still started, by itself, when the slot freed");

		for (let tries = 0; tries < 100 && startedRuns(mac) < 3; tries++) {
			const standing = queuePids(mac).filter(alive);

			if (standing.length === 2) {
				try { execFileSync("/usr/bin/pkill", ["-KILL", "-P", String(standing[0])], { stdio: "ignore" }); } catch { /* no children */ }

				try { process.kill(standing[0], "SIGKILL"); } catch { /* already gone */ }
			}

			await new Promise<void>((resolve) => { setTimeout(resolve, 50); });
		}

		await untilStarted(mac, "args=workflow run factory-build --adopt withheld-1");
		assert.ok(startedRuns(mac) >= 3, "the start behind the killed starter's started in its turn");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
