/**
 * gm-catchup (fac-as77.125.4): the explicit catch-up take. Kept GM news waits in
 * gm.kept, beside the GM's Notice file, for nothing but this command: when the
 * person asks to be caught up, the GM runs it, it prints the kept store's dated
 * lines and leaves the store empty for the next interval. The seam is the
 * command itself, run with a scratch HOME whose notices folder holds a gm.kept
 * written the way bin/tell-pm --kept writes it. Nothing here looks inside the
 * command except through the files it leaves, the way the claim a take leaves
 * mid-run is the file a writer's next line lands beside.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const gmCatchup = join(root, "bin", "gm-catchup");

type KeptStore = {
	home: string;
	notices: string;
	kept: string;
	/** Runs the take command as the GM would, against this scratch home. */
	run: () => { status: number | null; stdout: string; stderr: string };
};

/** A scratch home whose notices folder is where the take reads its store from. */
function makeKeptStore(): KeptStore {
	const home = join(scratchDir("factory-gm-catchup-"), "home");
	const notices = join(home, ".local", "share", "factory", "notices");
	mkdirSync(notices, { recursive: true });

	return {
		home,
		notices,
		kept: join(notices, "gm.kept"),
		run: () => {
			const result = spawnSync(gmCatchup, [], { env: { ...process.env, HOME: home }, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
	};
}

/** The store after a take: the file itself gone, or standing empty. */
const storeText = (store: KeptStore): string => (existsSync(store.kept) ? readFileSync(store.kept, "utf8") : "");

type HeldTake = {
	child: ChildProcess;
	exited: Promise<number | null>;
	/** The claim file the take renamed the store to, named for its process id. */
	claim: string;
};

/**
 * Starts a take against the store, printing into a pipe nobody is reading
 * yet. The caller attaches a reader to `child.stdout` when it is ready for
 * the take to finish, or kills the take while it is still held.
 */
function startHeldTake(store: KeptStore, command: string = gmCatchup, args: Array<string> = [], extraEnv: NodeJS.ProcessEnv = {}): HeldTake {
	const child = spawn(command, args, { env: { ...process.env, HOME: store.home, ...extraEnv } });
	child.stdout.setEncoding("utf8");

	const exited = new Promise<number | null>((resolve) => {
		child.on("exit", (code) => resolve(code));
	});

	assert.ok(child.pid !== undefined, "the first take is running");

	return { child, exited, claim: join(store.notices, `gm.kept.${child.pid}`) };
}

/** Waits until a running take has claimed the store by rename. */
async function waitForClaim(claim: string): Promise<void> {
	let claimed = false;

	for (let waited = 0; waited < 15_000 && !claimed; waited += 1) {
		claimed = existsSync(claim);

		if (!claimed) {
			await new Promise((resolve) => {
				setTimeout(resolve, 1);
			});
		}
	}

	assert.ok(claimed, "the first take claimed the store by rename while it runs");
}

/**
 * A process id between the bounds that no live process holds, for a leftover
 * claim whose take has died, as the scenario under test supposes. A fixed id
 * could name an unrelated live process on the Mac running the test, so the
 * test must not borrow a live id by accident.
 */
function deadPidBetween(low: number, high: number): number {
	for (let pid = low; pid <= high; pid += 1) {
		try {
			process.kill(pid, 0);
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "ESRCH") {
				return pid;
			}
		}
	}

	assert.fail(`no dead process id between ${low} and ${high}`);
}

void test("a catch-up take prints the kept store's dated lines in order and leaves the store empty", () => {
	const store = makeKeptStore();

	const lines = [
		"2026-12-22 09:00 New question waiting on the person in calc (fac-10, decision): Should the total round up?",
		"2026-12-22 09:05 Project calc is stuck on the board export in radio-silence.",
		"2026-12-22 09:10 Work reached main in calc: fac-9 landed on main (squashed onto main and pushed it).",
	];

	writeFileSync(store.kept, `${lines.join("\n")}\n`);

	const take = store.run();

	assert.equal(take.status, 0, `the take succeeds: ${take.stderr}`);
	assert.equal(take.stdout, `${lines.join("\n")}\n`, "the take prints every kept line in the order it was kept");
	assert.equal(storeText(store), "", "the store is empty after the take");

	const again = store.run();

	assert.equal(again.status, 0, `taking again succeeds: ${again.stderr}`);
	assert.equal(again.stdout, "", "taking again prints nothing");
});

void test("lines kept while a take runs remain in the store for the next take", async () => {
	const store = makeKeptStore();
	// Enough kept lines that the take is still printing its claim when the keeper
	// writes: the claim the take renamed the store to is what the poll waits for,
	// and a line appended after that rename lands in a fresh store by construction.
	const keptLines = Array.from({ length: 300_000 }, (_, index) => `2026-12-22 09:00 kept line ${index}`);
	writeFileSync(store.kept, `${keptLines.join("\n")}\n`);
	const lateLine = "2026-12-22 09:30 Kept while the catch-up take was running.";

	const { child, exited, claim } = startHeldTake(store);
	let stdout = "";
	child.stdout.on("data", (chunk: string) => {
		stdout += chunk;
	});

	await waitForClaim(claim);

	appendFileSync(store.kept, `${lateLine}\n`);

	assert.equal(await exited, 0, "the take succeeds");
	assert.ok(stdout.includes(keptLines[0]), "the take printed the lines it claimed");
	assert.ok(stdout.includes(keptLines.at(-1)), "the take printed the last line it claimed");
	assert.ok(!stdout.includes(lateLine), "the line kept while the take ran was not part of that take");
	assert.equal(storeText(store), `${lateLine}\n`, "the line kept while the take ran waits in the fresh store");

	const next = store.run();

	assert.equal(next.status, 0, `the next take succeeds: ${next.stderr}`);
	assert.equal(next.stdout, `${lateLine}\n`, "the next take prints the line kept while the first ran");
	assert.equal(storeText(store), "", "the store is empty after the next take");
});

void test("a claim an interrupted take left is printed before the store's own lines", () => {
	const store = makeKeptStore();
	const claimedLine = "2026-12-22 08:59 Kept before the interrupted take claimed the store.";
	const waitingLine = "2026-12-22 09:00 Kept after it, in the fresh store.";
	const claim = join(store.notices, "gm.kept.424242");
	writeFileSync(claim, `${claimedLine}\n`);
	writeFileSync(store.kept, `${waitingLine}\n`);

	const take = store.run();

	assert.equal(take.status, 0, `the take succeeds: ${take.stderr}`);
	assert.equal(take.stdout, `${claimedLine}\n${waitingLine}\n`, "the claim an interrupted take left comes first, then the store's own lines");
	assert.equal(existsSync(claim), false, "the leftover claim is gone once its lines are taken");
	assert.equal(storeText(store), "", "the store is empty after the take");
});

void test("two leftover claims print oldest first, not in process-id order", () => {
	const store = makeKeptStore();
	// The older claim's process id sorts after the newer claim's by name
	// (a four-digit id starting with 9 against a five-digit id starting with
	// 1), so name order and age order disagree: the take must print by age.
	const olderPid = deadPidBetween(9000, 9999);
	const newerPid = deadPidBetween(10_000, 19_999);
	const olderLine = "2026-12-22 08:50 Kept first, in the older leftover claim.";
	const newerLine = "2026-12-22 08:55 Kept second, in the newer leftover claim.";
	const waitingLine = "2026-12-22 09:00 Kept after both, in the store itself.";
	const olderClaim = join(store.notices, `gm.kept.${olderPid}`);
	const newerClaim = join(store.notices, `gm.kept.${newerPid}`);
	writeFileSync(olderClaim, `${olderLine}\n`);
	writeFileSync(newerClaim, `${newerLine}\n`);
	writeFileSync(store.kept, `${waitingLine}\n`);
	utimesSync(olderClaim, new Date(1_700_000_000_000), new Date(1_700_000_000_000));
	utimesSync(newerClaim, new Date(1_700_000_600_000), new Date(1_700_000_600_000));

	const take = store.run();

	assert.equal(take.status, 0, `the take succeeds: ${take.stderr}`);
	assert.equal(take.stdout, `${olderLine}\n${newerLine}\n${waitingLine}\n`, "leftover claims print by age, oldest first, before the store's own lines");
	assert.equal(existsSync(olderClaim), false, "the older leftover claim is gone once its lines are taken");
	assert.equal(existsSync(newerClaim), false, "the newer leftover claim is gone once its lines are taken");
	assert.equal(storeText(store), "", "the store is empty after the take");
});

void test("a live take's claim is left to that take and is not printed by a second take", async () => {
	const store = makeKeptStore();
	// Enough kept lines that the first take cannot finish printing into a
	// pipe nobody is reading yet, so it stays running, holding its claim,
	// while the second take runs.
	const keptLines = Array.from({ length: 300_000 }, (_, index) => `2026-12-22 09:00 kept line ${index}`);
	writeFileSync(store.kept, `${keptLines.join("\n")}\n`);

	const { child, exited, claim: liveClaim } = startHeldTake(store);

	try {
		await waitForClaim(liveClaim);

		const second = store.run();

		assert.equal(second.status, 0, `the second take succeeds: ${second.stderr}`);
		assert.equal(second.stdout, "", "the second take prints none of the lines the live take holds");
		assert.ok(existsSync(liveClaim), "the live take's claim still stands for the take holding it");

		let stdout = "";
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
		});

		assert.equal(await exited, 0, "the first take succeeds once its lines are read");
		assert.equal(stdout, `${keptLines.join("\n")}\n`, "the first take prints every line it claimed, exactly once");
		assert.equal(existsSync(liveClaim), false, "the live take's claim is gone once its lines are taken");
		assert.equal(storeText(store), "", "the store is empty after both takes");
	} finally {
		if (child.exitCode === null && child.signalCode === null) {
			child.kill();
		}
	}
});

void test("a live take started through a flagged shell is not printed by a second take", async () => {
	const store = makeKeptStore();
	// The take runs through a shell with a flag before the script, as a
	// person's wrapper might start it: its process is the shell running the
	// take, not the script word's neighbour in the shell's command line.
	const keptLines = Array.from({ length: 300_000 }, (_, index) => `2026-12-22 09:00 kept line ${index}`);
	writeFileSync(store.kept, `${keptLines.join("\n")}\n`);

	const { child, exited, claim: liveClaim } = startHeldTake(store, "/bin/sh", ["-e", gmCatchup]);

	try {
		await waitForClaim(liveClaim);

		const second = store.run();

		assert.equal(second.status, 0, `the second take succeeds: ${second.stderr}`);
		assert.equal(second.stdout, "", "the second take prints none of the lines the live take holds");
		assert.ok(existsSync(liveClaim), "the live take's claim still stands for the take holding it");

		let stdout = "";
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
		});

		assert.equal(await exited, 0, "the first take succeeds once its lines are read");
		assert.equal(stdout, `${keptLines.join("\n")}\n`, "the first take prints every line it claimed, exactly once");
		assert.equal(existsSync(liveClaim), false, "the live take's claim is gone once its lines are taken");
		assert.equal(storeText(store), "", "the store is empty after both takes");
	} finally {
		if (child.exitCode === null && child.signalCode === null) {
			child.kill();
		}
	}
});

void test("a take killed while running leaves its lines for the next take", async () => {
	const store = makeKeptStore();
	const keptLines = Array.from({ length: 300_000 }, (_, index) => `2026-12-22 09:00 kept line ${index}`);
	writeFileSync(store.kept, `${keptLines.join("\n")}\n`);

	const { child, exited, claim: liveClaim } = startHeldTake(store);

	try {
		await waitForClaim(liveClaim);

		child.kill("SIGKILL");
		await exited;

		assert.ok(existsSync(liveClaim), "the killed take left its claim behind");

		const next = store.run();

		assert.equal(next.status, 0, `the next take succeeds: ${next.stderr}`);
		assert.equal(next.stdout, `${keptLines.join("\n")}\n`, "the next take prints every line the killed take left claimed, exactly once");
		assert.equal(existsSync(liveClaim), false, "the claim is gone once its lines are taken");
		assert.equal(storeText(store), "", "the store is empty after the next take");
	} finally {
		if (child.exitCode === null && child.signalCode === null) {
			child.kill();
		}
	}
});

void test("several takes at once against a leftover lock file print every line exactly once", async () => {
	// A lock file left unlocked beside the store is no take's to steal: six
	// takes launched together must still print each kept line exactly once
	// between them. A second holder slipping in while the first prints
	// would print the same lines again, so the round repeats with a fresh
	// store to give the race its chances.
	for (let round = 0; round < 5; round += 1) {
		const store = makeKeptStore();
		const keptLines = Array.from({ length: 20_000 }, (_, index) => `2026-12-22 09:00 kept line ${index}`);
		writeFileSync(join(store.notices, "gm.kept.lock"), "left unlocked by a take that died\n");
		writeFileSync(store.kept, `${keptLines.join("\n")}\n`);

		const takes = Array.from({ length: 6 }, () => {
			const child = spawn(gmCatchup, [], { env: { ...process.env, HOME: store.home } });
			child.stdout.setEncoding("utf8");
			let stdout = "";
			child.stdout.on("data", (chunk: string) => {
				stdout += chunk;
			});

			const exited = new Promise<number | null>((resolve) => {
				child.on("exit", (code) => resolve(code));
			});

			return { exited, stdout: () => stdout };
		});

		const statuses = await Promise.all(takes.map((take) => take.exited));

		assert.deepEqual(statuses, [0, 0, 0, 0, 0, 0], `every take succeeds in round ${round}`);
		assert.equal(takes.map((take) => take.stdout()).join(""), `${keptLines.join("\n")}\n`, `the six takes print every kept line exactly once in round ${round}`);
		assert.equal(storeText(store), "", "the store is empty after the takes");
		assert.ok(existsSync(join(store.notices, "gm.kept.lock")), "the lock file stays beside the store, unlocked, for the next take");
	}
});

void test("a leftover lock file beside the store does not strand the kept lines", () => {
	const store = makeKeptStore();
	// The lock file is persistent and never unlinked, and nothing is read
	// from it: a file left behind, unlocked, by a take that died strands no
	// lines, whatever it says. There is no owner process id and no start
	// time to go stale, because the kernel lock it carries is free the moment
	// its holder is gone.
	const lock = join(store.notices, "gm.kept.lock");
	writeFileSync(lock, "999999\nTue Jan  1 00:00:00 2001\n");
	const waitingLine = "2026-12-22 09:00 Kept in the store behind a lock file a dead take left unlocked.";
	writeFileSync(store.kept, `${waitingLine}\n`);

	const take = store.run();

	assert.equal(take.status, 0, `the take succeeds: ${take.stderr}`);
	assert.equal(take.stdout, `${waitingLine}\n`, "the next take prints the store's lines past a leftover lock file");
	assert.ok(existsSync(lock), "the persistent lock file stays beside the store once the take finishes");
	assert.equal(storeText(store), "", "the store is empty after the take");

	const again = store.run();

	assert.equal(again.status, 0, `the next take succeeds: ${again.stderr}`);
	assert.equal(again.stdout, "", "the lock the first take held is free, so the next take runs and prints nothing");
});

void test("a live take started under another locale is not printed by a second take", async () => {
	const store = makeKeptStore();
	// The first take runs under a German locale and the second under the C
	// locale. No process is identified and no start time is read, so the
	// locale cannot make the second take judge the live take's lock stale
	// and print the lines it is already printing: the kernel lock is held
	// either way.
	const keptLines = Array.from({ length: 300_000 }, (_, index) => `2026-12-22 09:00 kept line ${index}`);
	writeFileSync(store.kept, `${keptLines.join("\n")}\n`);

	const { child, exited, claim: liveClaim } = startHeldTake(store, gmCatchup, [], { LC_ALL: "de_DE.UTF-8" });

	try {
		await waitForClaim(liveClaim);

		const second = spawnSync(gmCatchup, [], { env: { ...process.env, HOME: store.home, LC_ALL: "C" }, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });

		assert.equal(second.status, 0, `the second take succeeds: ${second.stderr}`);
		assert.equal(second.stdout, "", "the second take prints none of the lines the live take started under another locale holds");
		assert.ok(existsSync(liveClaim), "the live take's claim still stands for the take holding it");

		let stdout = "";
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
		});

		assert.equal(await exited, 0, "the first take succeeds once its lines are read");
		assert.equal(stdout, `${keptLines.join("\n")}\n`, "the first take prints every line it claimed, exactly once");
		assert.equal(existsSync(liveClaim), false, "the live take's claim is gone once its lines are taken");
		assert.ok(existsSync(join(store.notices, "gm.kept.lock")), "the persistent lock file stays beside the store, unlocked, once the live take finishes");
		assert.equal(storeText(store), "", "the store is empty after both takes");
	} finally {
		if (child.exitCode === null && child.signalCode === null) {
			child.kill();
		}
	}
});

void test("a claim named for a live process that is not a take is printed by the next take", () => {
	const store = makeKeptStore();
	// A dead take's process id can be reused by an unrelated live process.
	// Only a live take holds the lock; a claim whose take has died is a
	// leftover even when a live process now holds its process id.
	const sleeper = spawn("sleep", ["30"]);

	try {
		assert.ok(sleeper.pid !== undefined, "the unrelated live process is running");
		const reusedLine = "2026-12-22 08:50 Kept in a claim whose take has died and whose process id a sleeper now holds.";
		const waitingLine = "2026-12-22 09:00 Kept after it, in the store itself.";
		const claim = join(store.notices, `gm.kept.${sleeper.pid}`);
		writeFileSync(claim, `${reusedLine}\n`);
		writeFileSync(store.kept, `${waitingLine}\n`);

		const take = store.run();

		assert.equal(take.status, 0, `the take succeeds: ${take.stderr}`);
		assert.equal(take.stdout, `${reusedLine}\n${waitingLine}\n`, "the leftover claim prints before the store's own lines even though an unrelated process holds its process id");
		assert.equal(existsSync(claim), false, "the leftover claim is gone once its lines are taken");
		assert.equal(storeText(store), "", "the store is empty after the take");
	} finally {
		if (sleeper.exitCode === null && sleeper.signalCode === null) {
			sleeper.kill();
		}
	}
});

void test("an unreadable leftover claim stands for the next take while later claims and the store still print", () => {
	const store = makeKeptStore();
	// The unreadable claim is the oldest leftover, so it comes first: later
	// claims and the store must still print behind it, the way the Notices
	// drain leaves an unreadable claim standing and carries on.
	const poisonPid = deadPidBetween(20_000, 29_999);
	const laterPid = deadPidBetween(30_000, 39_999);
	const unreadableLine = "2026-12-22 08:50 Kept first, in a claim no take can read.";
	const laterLine = "2026-12-22 08:55 Kept second, in a later leftover claim.";
	const waitingLine = "2026-12-22 09:00 Kept after both, in the store itself.";
	const unreadableClaim = join(store.notices, `gm.kept.${poisonPid}`);
	const laterClaim = join(store.notices, `gm.kept.${laterPid}`);
	writeFileSync(unreadableClaim, `${unreadableLine}\n`);
	chmodSync(unreadableClaim, 0o000);
	writeFileSync(laterClaim, `${laterLine}\n`);
	writeFileSync(store.kept, `${waitingLine}\n`);
	utimesSync(unreadableClaim, new Date(1_700_000_000_000), new Date(1_700_000_000_000));
	utimesSync(laterClaim, new Date(1_700_000_600_000), new Date(1_700_000_600_000));

	const take = store.run();

	assert.equal(take.status, 0, `the take succeeds: ${take.stderr}`);
	assert.equal(take.stdout, `${laterLine}\n${waitingLine}\n`, "later claims and the store still print behind an unreadable claim");
	assert.ok(existsSync(unreadableClaim), "the unreadable claim stands for the next take instead of losing its lines");
	assert.equal(existsSync(laterClaim), false, "the later claim is gone once its lines are taken");
	assert.equal(storeText(store), "", "the store is empty after the take");

	chmodSync(unreadableClaim, 0o644);

	const next = store.run();

	assert.equal(next.status, 0, `the next take succeeds: ${next.stderr}`);
	assert.equal(next.stdout, `${unreadableLine}\n`, "the next take prints the lines the unreadable claim kept");
	assert.equal(existsSync(unreadableClaim), false, "the claim is gone once its lines are taken");
});

void test("a claim named for this take's own process id that cannot be read stands, and the store waits behind it", async () => {
	const store = makeKeptStore();
	// The claim is named for the take itself, as when this take has reused the
	// process id of a take that died leaving the claim behind. The take's
	// process id is known before it starts: a shell waits for the go file and
	// then execs the take, and exec keeps the waiting shell's process id, so
	// the claim can be named for the take exactly, with no guessing at the
	// next process id the Mac will hand out.
	const goFile = join(store.home, "go");

	const takeProcess = spawn("/bin/sh", ["-c", 'until [ -e "$1" ]; do sleep 0.01; done; exec "$2"', "sh", goFile, gmCatchup], {
		env: { ...process.env, HOME: store.home },
	});

	let stdout = "";
	takeProcess.stdout.setEncoding("utf8");
	takeProcess.stdout.on("data", (chunk: string) => {
		stdout += chunk;
	});

	const exited = new Promise<number | null>((resolve) => {
		takeProcess.on("exit", (code) => resolve(code));
	});

	try {
		assert.ok(takeProcess.pid !== undefined, "the waiting shell is running");
		const unreadableLine = "2026-12-22 08:50 Kept first, in a claim named for this take itself that no take can read.";
		const laterLine = "2026-12-22 08:55 Kept second, in a later leftover claim.";
		const waitingLine = "2026-12-22 09:00 Kept after both, in the store itself.";
		const ownClaim = join(store.notices, `gm.kept.${takeProcess.pid}`);
		const laterClaim = join(store.notices, `gm.kept.${deadPidBetween(40_000, 49_999)}`);
		writeFileSync(ownClaim, `${unreadableLine}\n`);
		chmodSync(ownClaim, 0o000);
		writeFileSync(laterClaim, `${laterLine}\n`);
		writeFileSync(store.kept, `${waitingLine}\n`);
		utimesSync(ownClaim, new Date(1_700_000_000_000), new Date(1_700_000_000_000));
		utimesSync(laterClaim, new Date(1_700_000_600_000), new Date(1_700_000_600_000));
		writeFileSync(goFile, "");

		assert.equal(await exited, 0, "the take succeeds");
		assert.equal(stdout, "", "the take prints nothing while the claim named for it cannot be read");
		assert.ok(existsSync(ownClaim), "the unreadable claim named for this take stands for the next take instead of being overwritten");
		assert.ok(existsSync(laterClaim), "the later claim stands behind it for the next take instead of being renamed onto it");
		assert.equal(storeText(store), `${waitingLine}\n`, "the store is untouched for the next take rather than renamed onto the unreadable claim");

		chmodSync(ownClaim, 0o644);

		const next = store.run();

		assert.equal(next.status, 0, `the next take succeeds: ${next.stderr}`);
		assert.equal(next.stdout, `${unreadableLine}\n${laterLine}\n${waitingLine}\n`, "the next take prints the lines the unreadable claim kept, then the later claim's lines, then the store's own lines");
		assert.equal(existsSync(ownClaim), false, "the claim is gone once its lines are taken");
		assert.equal(existsSync(laterClaim), false, "the later claim is gone once its lines are taken");
		assert.equal(storeText(store), "", "the store is empty after the next take");
	} finally {
		if (takeProcess.exitCode === null && takeProcess.signalCode === null) {
			takeProcess.kill();
		}
	}
});

void test("a claim named for a live programme that is not a take but names gm-catchup second is printed by the next take", () => {
	const store = makeKeptStore();
	// Only a live take holds the kernel lock; a claim whose take has died
	// is a leftover even when a live programme now holds its process id
	// and its command happens to name gm-catchup, as a viewer's command
	// names the file it is viewing. Here a Python programme stays alive
	// running a scratch file named gm-catchup, so gm-catchup is the second
	// word of its command exactly as it would be for a viewer, and the
	// claim named for its process id is a leftover for the next take.
	const viewerFile = join(store.home, "gm-catchup");
	writeFileSync(viewerFile, "import time\n\ntime.sleep(30)\n");
	const viewer = spawn("python3", [viewerFile]);

	try {
		assert.ok(viewer.pid !== undefined, "the live non-take programme is running");

		const reusedLine = "2026-12-22 08:50 Kept in a claim whose take has died and whose process id a live programme that is no take now holds.";
		const waitingLine = "2026-12-22 09:00 Kept after it, in the store itself.";
		const claim = join(store.notices, `gm.kept.${viewer.pid}`);
		writeFileSync(claim, `${reusedLine}\n`);
		writeFileSync(store.kept, `${waitingLine}\n`);

		const take = store.run();

		assert.equal(take.status, 0, `the take succeeds: ${take.stderr}`);
		assert.equal(take.stdout, `${reusedLine}\n${waitingLine}\n`, "the leftover claim prints before the store's own lines even though a live programme that is no take names gm-catchup second");
		assert.equal(existsSync(claim), false, "the leftover claim is gone once its lines are taken");
		assert.equal(storeText(store), "", "the store is empty after the take");
	} finally {
		if (viewer.exitCode === null && viewer.signalCode === null) {
			viewer.kill();
		}
	}
});
