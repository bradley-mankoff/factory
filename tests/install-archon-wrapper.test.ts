/**
 * The archon command install leaves on a Mac (fac-lw9). A Mac whose earlier Factory put a
 * link at ~/.local/bin/archon must keep the file that link pointed at, so install writes its
 * wrapper inside its own root and links that into ~/.local/bin, as it does pm. The seam is
 * installation: scripts/install.sh runs on a temporary Mac, and the test reads back the
 * files it left. The wrapper is also the Project Manager's run command, so a test runs it
 * as a Project Manager's shell does and reads the arguments Archon was handed (fac-02k).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
	const result = runWrapper(mac, args, overrides);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	// The cap reads Archon's Runs list while a start runs and before it starts, so the
	// start is the last `workflow run` the stub was handed, not the last call it got.
	const starts = logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow run "));
	const last = starts.at(-1) ?? "";

	return last.slice(last.indexOf("args=") + "args=".length);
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

type ListedRun = { id: string; status: string; workflow_name: string; user_message: string };

/**
 * One Run the stub Archon lists as in flight, named the way `archon workflow runs --json`
 * names it: its id, its status and the workflow it runs, which is what a waiting start
 * prints about the Runs holding the slots (fac-as77.105.1).
 */
const inFlight = (id: string, status: string, workflow: string): ListedRun => ({ id, status, workflow_name: workflow, user_message: `pane · ${id}` });

/**
 * The JSON one `workflow runs` call answers with the Runs given, filed where the stub
 * Archon reads it, so a test rewrites the file to free a slot while a start waits.
 */
const runsFile = (mac: Mac, name: string, runs: Array<ListedRun>): string => {
	const path = join(dirname(mac.home), name);

	writeFileSync(path, `${JSON.stringify({ runs })}\n`);

	return path;
};

/**
 * How many Runs the stub Archon has been asked to start: the calls that begin
 * `workflow run`, which the cap's own `workflow runs` reads are not.
 */
const startedRuns = (mac: Mac): number => logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow run ")).length;

/** How many Runs the stub Archon has been asked to resume: the calls that begin `workflow resume`. */
const resumedRuns = (mac: Mac): number => logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow resume ")).length;

/**
 * Poll until the files in a folder satisfy the test's condition, then fail rather than hang:
 * a detached waiter's output and the Archon call it starts go to its queue log, never to the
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

/** The processes responsible for a Mac's queue entries: its detached waiters. */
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
 * Stop a Mac's detached waiters and wait until none of them touches its files again, so
 * the cleanup removing the Mac races nothing: a waiter still polling recreates the queue
 * folder the removal just took, leaving a directory not empty. A start the stub Archon is
 * holding back is a child the waiter started, never a waiter itself, so it is stopped by
 * its place in the process table too, or the cleanup would wait on a process holding files.
 */

const stopWaiters = async (mac: Mac): Promise<void> => {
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
		if (queuePids(mac).filter(alive).length === 0) {return;}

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

/** Wait until the stub holds one `workflow run` back: its slow call is in Archon's log. */
const untilHeldStart = async (mac: Mac): Promise<void> => {
	for (let tries = 0; tries < 1000; tries++) {
		const held = logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow run ")).length;

		if (held > 0) {return;}

		await new Promise<void>((resolve) => {
			setTimeout(resolve, 10);
		});
	}

	throw new Error(`the stub Archon never took a start to hold back; it was asked: ${logOf(mac.logs.archon)}`);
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
			"workflow run factory-build --base fac-1-build-the-epic --detach em-repo-fac-1 · fac-1",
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
			"workflow run factory-build --detach pm-build-1 · fac-1",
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
			"workflow run factory-build --adopt withheld-1 --detach pm-build-1 · fac-1",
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
			"workflow run factory-research --base release --detach pm-build-1 · why",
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
			"workflow run factory-build --detach pm-build-1 · fac-1",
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
			"workflow run factory-build --base fac-epic-build-the-epic --detach em-repo-fac-epic · fac-epic.1.1",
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
			"workflow run factory-build --base fac-epic-build-the-epic --detach em-repo-fac-epic · fac-epic",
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
			"workflow run factory-research --base fac-epic-build-the-epic --detach em-repo-fac-epic · why does fac-other.1 fail?",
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
			"workflow run factory-build --detach pm-repo · fac-other.1",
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
	// MAX_RUNS=1 on this Mac, and one research Run already holds the slot: the call returns
	// at once saying it is queued, its place and for whom, Archon is not asked to start it
	// yet, and a detached waiter starts it by itself once the stub Archon lists the slot
	// free — no Manager's bash tool blocks on the wait (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const running = runsFile(mac, "running.json", [inFlight("11111111-aaaa", "running", "factory-research")]);
		const callsBefore = startedRuns(mac);

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: running,
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		});

		assert.equal(queued.status, 0, "the queued call returns at once, well");
		assert.match(queued.stderr, /queued for a free Run slot/, "the returned line says the start is queued");
		assert.match(queued.stderr, /place 1 of 1 in the queue/, "the returned line names its place in the queue");
		assert.match(queued.stderr, /11111111.*factory-research/, "the returned line names the Run holding the slot");
		assert.equal(startedRuns(mac), callsBefore, "Archon was not asked to start the waiting Run");

		runsFile(mac, "running.json", []);
		await untilStarted(mac, "args=workflow run factory-build --detach pm-repo · fac-epic.1");
		assert.equal(startedRuns(mac), callsBefore + 1, "the waiting start reached Archon once the slot freed");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a P0 start overtakes an earlier P2 one in the queue", async () => {
	// MAX_RUNS=1 with the slot held: the P2 start asks first and is queued, then the P0
	// start asks. When the slot frees the P0 start goes first, though it asked second, and
	// the P2 start goes only when the next slot frees (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", [inFlight("11111111-aaaa", "running", "factory-build")]);

		const env = {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		};

		const low = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(low.status, 0, "the P2 start returns queued");
		assert.match(low.stderr, /place 1 of 1 in the queue/, "the P2 start leads the queue alone at first");
		const high = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], env);
		assert.equal(high.status, 0, "the P0 start returns queued");
		assert.match(high.stderr, /place 1 of 2 in the queue/, "the P0 start stands ahead of the earlier P2 start");

		runsFile(mac, "running.json", []);
		await untilStarted(mac, "args=workflow run factory-build --detach pm-repo · fac-epic.1.1");
		assert.equal(startedRuns(mac), 1, "only the P0 start has started");

		runsFile(mac, "running.json", [inFlight("22222222-bbbb", "running", "factory-build")]);
		const lowSaid = await untilInFolder(queueDirOf(mac), "held by 22222222");
		assert.match(lowSaid, /place 1 of 1/, "the P2 start leads the queue again, waiting on the slot the P0 Run took");

		runsFile(mac, "running.json", []);
		await untilStarted(mac, "args=workflow run factory-build --detach pm-repo · fac-epic.1\n");
		assert.equal(startedRuns(mac), 2, "the P2 start started second");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a paused epic-review Run counts toward the cap, and an adopting start waits with it", async () => {
	// The slot is held by a paused factory-epic-review Run, which counts the same way a
	// running build does: an adopting start (fac-as77.105.1) is queued behind it, its call
	// returning at once, and starts by itself when the paused Run is no longer listed.
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", []);
		const paused = runsFile(mac, "paused.json", [inFlight("33333333-cccc", "paused", "factory-epic-review")]);

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			ARCHON_STUB_PAUSED_FILE: paused,
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		});

		assert.equal(queued.status, 0, "the adopting call returns queued");
		assert.match(queued.stderr, /queued for a free Run slot/, "the returned line says the adopting start is queued");
		assert.match(queued.stderr, /33333333.*factory-epic-review.*paused/, "the returned line names the paused review holding the slot");

		runsFile(mac, "paused.json", []);
		await untilStarted(mac, "args=workflow run factory-build --adopt withheld-1");
		assert.equal(startedRuns(mac), 1, "the adopting start is the one that started");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second waiter waits while a just-started Run sits pending, so no two waiters take one slot", async () => {
	// MAX_RUNS=1 and a Run already sits pending — as a detached Archon start sits while
	// Archon cuts its worktree, before it turns running. A start asked now is queued
	// behind that pending Run and does not also start into its slot: it starts only once
	// the pending Run leaves the list (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", []);
		const pending = runsFile(mac, "pending.json", [inFlight("55555555-eeee", "pending", "factory-build")]);

		const env = {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			ARCHON_STUB_PENDING_FILE: pending,
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		};

		const second = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(second.status, 0, "the second start returns queued");
		assert.match(second.stderr, /queued for a free Run slot/, "the second start is queued behind the pending Run");
		assert.match(second.stderr, /55555555.*pending/, "the returned line names the pending Run holding the slot");
		assert.equal(startedRuns(mac), 0, "the second start did not take the pending Run's slot");

		runsFile(mac, "pending.json", []);
		await untilStarted(mac, "args=workflow run factory-build --detach pm-repo · fac-epic.1");
		assert.equal(startedRuns(mac), 1, "the second start starts once the pending Run leaves the list");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a resume beyond the cap is queued and starts by itself when a slot frees", async () => {
	// MAX_RUNS=1 with another Run building: `archon workflow resume <id>` does not reach
	// Archon, says it is queued naming the Run resumed and the Run holding the slot, and
	// its detached waiter resumes the Run by itself once the slot frees (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", [inFlight("66666666-ffff", "running", "factory-build")]);

		const queued = runWrapper(mac, ["workflow", "resume", "77777777-9999"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			ARCHON_STUB_GET_JSON: JSON.stringify({ id: "77777777-9999", user_message: "pm-repo · fac-epic.1" }),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		});

		assert.equal(queued.status, 0, "the queued resume returns at once, well");
		assert.match(queued.stderr, /queued for a free Run slot/, "the returned line says the resume is queued");
		assert.match(queued.stderr, /resume of Run 77777777/, "the returned line names the Run being resumed");
		assert.match(queued.stderr, /66666666.*factory-build/, "the returned line names the Run holding the slot");
		assert.equal(resumedRuns(mac), 0, "Archon was not asked to resume a Run yet");

		runsFile(mac, "running.json", []);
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

		runsFile(mac, "running.json", []);

		const args = wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			BD_FAILS: "1",
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build --detach pm-repo · fac-epic.1", "the start under the cap goes straight to Archon");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Profile's MAX_RUNS is four when a Mac names none, and a fifth start is queued", async () => {
	// The squash Profile names no MAX_RUNS, so four Runs may build: four in flight pass a
	// start straight through, and the fifth is queued at the cap (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", [
			inFlight("11111111-aaaa", "running", "factory-build"),
			inFlight("22222222-bbbb", "running", "factory-build"),
			inFlight("33333333-cccc", "running", "factory-research"),
			inFlight("44444444-dddd", "running", "factory-epic-review"),
		]);

		const through = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		});

		assert.equal(through.status, 0, "the fifth start returns queued");
		assert.match(through.stderr, /4 Runs may build at once/, "the queued line names the default cap of four");
		assert.equal(startedRuns(mac), 0, "Archon was not asked to start the fifth Run");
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

		runsFile(mac, "running.json", [
			inFlight("11111111-aaaa", "running", "factory-build"),
			inFlight("22222222-bbbb", "running", "factory-build"),
			inFlight("33333333-cccc", "running", "factory-build"),
			inFlight("44444444-dddd", "running", "factory-build"),
		]);

		const waited = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		});

		assert.equal(waited.status, 0, "the fifth start returns queued");
		assert.match(waited.stderr, /MAX_RUNS='banana'/, "the warning names the unusable value");
		assert.equal(startedRuns(mac), 0, "Archon was not asked to start the fifth Run");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a start under the cap goes straight to Archon and never waits", () => {
	// Three Runs in flight on a Mac naming no MAX_RUNS: the fourth start is the command
	// it was given, with no waiting line, as every start was before the cap (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", [
			inFlight("11111111-aaaa", "running", "factory-build"),
			inFlight("22222222-bbbb", "running", "factory-research"),
			inFlight("33333333-cccc", "paused", "factory-epic-review"),
		]);

		const args = wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			ARCHON_STUB_PAUSED_FILE: runsFile(mac, "paused.json", [inFlight("33333333-cccc", "paused", "factory-epic-review")]),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build --detach pm-repo · fac-epic.1", "the command passes through as it was given");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a factory-register start never waits, even at the cap", () => {
	// Registration runs no model and takes moments beside a held checkout, and the start
	// that runs it already refuses at once instead of waiting (bin/archon-register): on a
	// Mac at its cap it still goes straight to Archon (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", [inFlight("11111111-aaaa", "running", "factory-build")]);

		const args = wrapperArgs(mac, ["workflow", "run", "factory-register", "--no-wait", "register"], {
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-register --no-wait register", "the registration start passes through as it was given");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a dry run never waits, even at the cap", () => {
	// A dry run starts nothing and contacts no model, so the cap does not hold it: it
	// reaches Archon as it was given (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", [inFlight("11111111-aaaa", "running", "factory-build")]);

		const args = wrapperArgs(mac, ["workflow", "run", "factory-build", "--dry-run", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build --dry-run --detach pm-repo · fac-epic.1", "the dry run passes through as it was given");
	} finally {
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

void test("a second waiter waits behind a queued start the stub has taken but not yet listed, so no two waiters take one slot", async () => {
	// MAX_RUNS=1 with one Run holding the slot: two starts queue behind it. When the slot
	// frees the lead waiter's Archon call is taken and held by the stub, which has not
	// listed the new Run yet. While that call is still running the waiting waiter must not
	// start into the same slot: it starts only once the stub lists the lead Run pending
	// and that Run in turn leaves the list (fac-as77.105.1). Both starts are queued against
	// dddd4444, which is the holder the queued lines name.
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", [inFlight("dddd4444-0000", "running", "factory-build")]);

		const env = {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			ARCHON_STUB_PENDING_FILE: runsFile(mac, "pending.json", []),
			ARCHON_STUB_SLOW_SECONDS: "8",
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		};

		const first = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], env);
		assert.equal(first.status, 0, "the first start returns queued");
		assert.match(first.stderr, /dddd4444.*factory-build/, "the first queued line names the Run holding the slot");

		const second = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1.1"], env);
		assert.equal(second.status, 0, "the second start returns queued");
		assert.equal(startedRuns(mac), 0, "Archon was not asked to start either start yet");

		// fac-epic.1.1 (P0) leads the queue ahead of the earlier P2 start, so it is
		// the one taken first when the slot frees.
		runsFile(mac, "running.json", []);
		await untilHeldStart(mac);
		assert.equal(startedRuns(mac), 1, "the P0 start has been taken by Archon");
		assert.match(logOf(mac.logs.archon), /args=workflow run factory-build --detach pm-repo · fac-epic\.1\.1/, "the P0 start is the one Archon took");

		// While the stub holds the lead start's call, before it lists any new Run, the
		// waiting start must still be waiting: no second start has been taken. Give the
		// second waiter several polls to wrongly start, so a hold given up early shows.
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 400);
		});
		const duringHold = logOf(mac.logs.archon).split("\n").filter((line) => line.includes("args=workflow run ")).length;
		assert.equal(duringHold, 1, "the waiting start does not start while the lead start is still only in Archon's hands");

		// The stub now lists the lead start's Run as pending; the other waiter still waits.
		runsFile(mac, "pending.json", [inFlight("eeee5555-1111", "pending", "factory-build")]);
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 300);
		});
		assert.equal(startedRuns(mac), 1, "the waiting start waits while the just-started Run sits pending");
		await untilInFolder(queueDirOf(mac), "eeee5555 (factory-build, pending)");

		// Once that Run leaves the list and the lead waiter's held call ends on the
		// stub's own clock, the other start is taken.
		runsFile(mac, "pending.json", []);
		await untilStarted(mac, "args=workflow run factory-build --detach pm-repo · fac-epic.1\n");
		assert.equal(startedRuns(mac), 2, "the waiting start starts once the lead start leaves the list");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a queued start Archon refuses leaves a Notice naming the error and the kept log, and keeps that log", async () => {
	// MAX_RUNS=1 with the slot held: the start queues and returns saying where its log
	// is. When the slot frees the waiter's Archon call is refused, so no Run exists and
	// no Run Notice will ever come: the waiter leaves a Notice through bin/tell-pm to the
	// pane that asked, naming Archon's refusal and the log, and that log stays (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", [inFlight("11111111-aaaa", "running", "factory-build")]);

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			ARCHON_STUB_RUN_FAILS: "1",
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
			FACTORY_PM_AGENT: "pm-repo",
		});

		assert.equal(queued.status, 0, "the queued call returns at once, well");
		assert.match(queued.stderr, /its log is at /, "the queued line names the waiter's log");

		runsFile(mac, "running.json", []);

		const notices = join(mac.home, ".local", "share", "factory", "notices", "pm-repo.md");

		for (let tries = 0; tries < 1000 && !existsSync(notices); tries++) {
			await new Promise<void>((resolve) => {
				setTimeout(resolve, 10);
			});
		}

		assert.ok(existsSync(notices), "a Notice was left for the pane that asked");
		const notice = readFileSync(notices, "utf8");
		assert.match(notice, /refused by Archon/, "the Notice says Archon refused the queued start");
		assert.match(notice, /\.log/, "the Notice names the kept log");

		assert.ok(queueLogs(mac).length > 0, "the refused start's log is kept");
		const kept = readFileSync(join(queueDirOf(mac), queueLogs(mac)[0]), "utf8");
		assert.match(kept, /refuses this start/, "the kept log holds Archon's refusal");
		assert.equal(startedRuns(mac), 1, "Archon was asked once, and refused it");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a queued start that lands leaves no log behind in the queue folder", async () => {
	// MAX_RUNS=1 with the slot held: the start queues, then starts when the slot frees
	// and Archon lists its Run. Its waiter's log is removed once the start lands, so the
	// queue folder holds no growing pile of one log per start (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", [inFlight("11111111-aaaa", "running", "factory-build")]);

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		});

		assert.equal(queued.status, 0, "the queued call returns at once, well");
		assert.match(queued.stderr, /its log is at /, "the queued line names the waiter's log");

		runsFile(mac, "running.json", []);
		await untilStarted(mac, "args=workflow run factory-build --detach pm-repo · fac-epic.1");
		assert.equal(startedRuns(mac), 1, "the queued start reached Archon");

		for (let tries = 0; tries < 1000 && queueLogs(mac).length > 0; tries++) {
			await new Promise<void>((resolve) => {
				setTimeout(resolve, 10);
			});
		}

		assert.deepEqual(queueLogs(mac), [], "no waiter log is left behind once the start lands");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a queued start's waiter mark does not reach the Run it starts", async () => {
	// Under the cap the call goes straight through, and the stub Archon records the
	// FACTORY_RUN_WAITER it was handed: it is absent, so a Run started through the cap
	// carries no waiter mark into its own later wrapper calls (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", []);

		const args = wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
		});

		assert.equal(args, "workflow run factory-build --detach pm-repo · fac-epic.1", "the start under the cap goes straight to Archon");
		assert.match(logOf(mac.logs.archon), /WAITER=<absent>/, "the Run Archon was handed carries no waiter mark");

		// Behind the cap the detached waiter runs the same call: it too hands Archon no mark.
		runsFile(mac, "running.json", [inFlight("11111111-aaaa", "running", "factory-build")]);

		const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", "pm-repo · fac-epic.1"], {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		});

		assert.equal(queued.status, 0, "the start beyond the cap returns queued");

		runsFile(mac, "running.json", []);
		await untilStarted(mac, "args=workflow run factory-build --detach pm-repo · fac-epic.1");

		assert.match(logOf(mac.logs.archon), /WAITER=<absent>/, "a queued start hands Archon no waiter mark either");
		assert.doesNotMatch(logOf(mac.logs.archon), /WAITER=\d{8}-/, "no Archon call carries a waiter's queue entry as its mark");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a resume of a paused Run goes straight through behind queued starts, since it takes no new slot", async () => {
	// MAX_RUNS=1 already held by the paused Run itself, with two fresh starts queued
	// behind it: resuming that paused Run counts nothing against itself and is not held
	// behind the queue, so Archon is asked to resume it at once (fac-as77.105.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "MAX_RUNS=1\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		runsFile(mac, "running.json", []);
		const paused = runsFile(mac, "paused.json", [inFlight("77777777-9999", "paused", "factory-build")]);

		const env = {
			PATH: bdOnPath(mac),
			ARCHON_STUB_RUNS_FILE: join(dirname(mac.home), "running.json"),
			ARCHON_STUB_PAUSED_FILE: paused,
			FACTORY_RUN_QUEUE_DIR: queueDirOf(mac),
			FACTORY_RUN_POLL_SECONDS: "0.05",
		};

		for (const bead of ["fac-epic.1", "fac-epic.1.1"]) {
			const queued = runWrapper(mac, ["workflow", "run", "factory-build", "--detach", `pm-repo · ${bead}`], env);
			assert.equal(queued.status, 0, `the start for ${bead} returns queued`);
			assert.match(queued.stderr, /queued for a free Run slot/, "the start is queued behind the paused Run");
		}

		assert.equal(startedRuns(mac), 0, "no fresh start has reached Archon");
		assert.equal(queuePids(mac).length, 2, "two detached waiters hold the queue");

		const resumed = runWrapper(mac, ["workflow", "resume", "77777777-9999"], env);
		assert.equal(resumed.status, 0, "resuming the paused Run returns well");
		assert.doesNotMatch(resumed.stderr, /queued for a free Run slot/, "the resume is not queued behind the waiting starts");
		assert.equal(resumedRuns(mac), 1, "Archon was asked to resume the paused Run at once");
	} finally {
		await stopWaiters(mac);
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
