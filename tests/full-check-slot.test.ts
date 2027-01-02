/**
 * bin/full-check is the one helper every full check on this Mac goes through (fac-as77.44.2):
 * it holds a machine-wide slot while a project's full check runs, so at most the number of
 * full checks the Mac's Profile names run at the same moment across every project, and two
 * when the Profile names no number. A check that finds no free slot waits, says it is waiting
 * and for whom, and has the time it waited recorded apart from the time it ran. A slot whose
 * check was killed is freed, so nothing waits forever. Scoped checks never come here: the
 * builds' checks node runs a check_command directly, which tests/check-command.test.ts proves.
 *
 * The seam is the helper itself, run as a Workflow node runs it: in a temporary HOME holding
 * the Profile under test, with the check a stub shell command that writes its starts and ends
 * to a log, never the real suite. A stub that must hold its slot waits on a release file this
 * test creates when it has seen what it came to see, so no test proves waiting by sleeping or
 * by the wall clock. Each test's scratch folder is removed when the file ends.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fullCheckEvents } from "./fixtures/full-check-events.ts";
import { scratchDir } from "./fixtures/scratch.ts";
import { sleepingMac } from "./fixtures/sleeping-mac.ts";

const root = join(import.meta.dirname, "..");
const helper = join(root, "bin", "full-check");

type Mac = {
	dir: string;
	home: string;
	artifacts: string;
	remove: () => void;
};

/** One temporary Mac: a HOME whose Profile is the text given, or no Profile line at all when null. */
const makeMac = (profile: string | null): Mac => {
	const dir = scratchDir("factory-full-check-slot-");
	const home = join(dir, "home");
	const artifacts = join(dir, "artifacts");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(artifacts, { recursive: true });

	if (profile !== null) {
		writeFileSync(join(home, ".config", "factory", "profile"), profile);
	}

	return { dir, home, artifacts, remove: () => rmSync(dir, { recursive: true, force: true }) };
};

type Outcome = { status: number | null; stdout: string; stderr: string };

type RunningFullCheck = {
	done: Promise<Outcome>;
	/** Everything the helper has printed to its stderr so far, so a test can release a holder once a waiter has said it is waiting. */
	stderrSoFar: () => string;
	/** Stop the helper with SIGTERM, the way a Run being ended stops its check. */
	stop: () => void;
};

/** Run bin/full-check with a label and a stub check command, the way a shell node runs it;
 * `through` is a program and its arguments that start the helper, when a test needs one. */
const runFullCheck = (mac: Mac, label: string, command: string, env: Record<string, string> = {}, cwd: string = mac.dir, through: Array<string> = []): RunningFullCheck => {
	let stderr = "";

	const childEnv: NodeJS.ProcessEnv = {
		...process.env,
		HOME: mac.home,
		ARTIFACTS_DIR: mac.artifacts,
	};

	// Nor does a check under test inherit a node a Run that started these tests happened
	// to name: each check names its own where it cares, and one that names none records
	// its node empty, as a caller env layered over this one still may (fac-as77.73.2).
	delete childEnv.FULL_CHECK_NODE;

	const [program, ...programArgs] = [...through, helper, label, command];

	const child = spawn(program, programArgs, {
		cwd,
		env: { ...childEnv, ...env },
	});

	let stdout = "";
	child.stdout.on("data", (chunk: Buffer) => {
		stdout += chunk.toString();
	});
	child.stderr.on("data", (chunk: Buffer) => {
		stderr += chunk.toString();
	});

	const done = new Promise<Outcome>((resolve, reject) => {
		child.on("error", reject);
		child.on("close", (status) => resolve({ status, stdout, stderr }));
	});

	return { done, stderrSoFar: () => stderr, stop: () => { child.kill("SIGTERM"); } };
};

/** The starts and ends a stub check wrote to its log, one per line. */
const events = (log: string): Array<string> => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);

/** A stub check that writes `start <word>` and `end <word>` to its log, one after the other. */
const instantCheck = (word: string, log: string): string =>
	`printf '%s\\n' 'start ${word}' >> '${log}'; printf '%s\\n' 'end ${word}' >> '${log}'`;

/**
 * A stub check that writes `start <word>`, then waits until <release> exists before writing
 * `end <word>`: it holds its slot until the test creates that file, however long the test
 * takes to look, and ends at once when the test does.
 */
const blockedCheck = (word: string, log: string, release: string): string =>
	`printf '%s\\n' 'start ${word}' >> '${log}'; while [ ! -f '${release}' ]; do sleep 0.05; done; printf '%s\\n' 'end ${word}' >> '${log}'`;

/** Wait until the condition holds, polling the stub checks' log the way a person watches a Run. */
const until = async (holds: () => boolean, what: string): Promise<void> => {
	for (let waited = 0; waited < 10_000; waited += 25) {
		if (holds()) {return;}

		await new Promise((resolve) => { setTimeout(resolve, 25); });
	}

	assert.fail(`timed out waiting for ${what}`);
};

void test("two full checks run at once and a third waits until one ends, then runs, on a Mac whose Profile names no number", async () => {
	const mac = makeMac("LANDING=pull-request\n");
	const log = join(mac.dir, "events.log");
	const releaseFirst = join(mac.dir, "release-first");
	const releaseSecond = join(mac.dir, "release-second");
	const running: Array<RunningFullCheck> = [];

	try {
		const first = runFullCheck(mac, "first check", blockedCheck("first", log, releaseFirst), { WORKFLOW_ID: "run-first" });
		const second = runFullCheck(mac, "second check", blockedCheck("second", log, releaseSecond), { WORKFLOW_ID: "run-second" });
		running.push(first, second);
		await until(() => events(log).includes("start first") && events(log).includes("start second"), "both checks to start");

		const third = runFullCheck(mac, "third check", instantCheck("third", log), { WORKFLOW_ID: "run-third" });
		running.push(third);
		await until(() => third.stderrSoFar().includes("waiting for a free slot"), "the third check to say it is waiting");
		assert.equal(events(log).includes("start third"), false, "the third check has not started while both slots are held");

		writeFileSync(releaseFirst, "");
		const thirdOutcome = await third.done;

		assert.equal(thirdOutcome.status, 0, thirdOutcome.stderr);
		const done = events(log);
		assert.ok(done.indexOf("end first") >= 0, "the first check ended into the log");
		assert.ok(done.indexOf("start third") > done.indexOf("end first"), "the third check started only after a held slot ended");
	} finally {
		writeFileSync(releaseFirst, "");
		writeFileSync(releaseSecond, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a waiting check prints that it is waiting and for whom", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");
	const log = join(mac.dir, "events.log");
	const releaseHolder = join(mac.dir, "release-holder");
	const running: Array<RunningFullCheck> = [];

	try {
		const holder = runFullCheck(mac, "holder check", blockedCheck("holder", log, releaseHolder), { WORKFLOW_ID: "run-holder" });
		running.push(holder);
		await until(() => events(log).includes("start holder"), "the holder to take the slot");

		const waiter = runFullCheck(mac, "waiting check", "printf ran", { WORKFLOW_ID: "run-waiter" });
		running.push(waiter);
		await until(() => waiter.stderrSoFar().includes("waiting for a free slot"), "the waiting check to say it is waiting");

		writeFileSync(releaseHolder, "");
		const waited = await waiter.done;
		await holder.done;

		assert.equal(waited.status, 0, waited.stderr);
		assert.match(waited.stderr, /waiting for a free slot: waiting check/, "the waiting line names the waiting check");
		assert.match(waited.stderr, /run-waiter/, "the waiting line names the waiting Run");
		assert.match(waited.stderr, /held by holder check/, "the waiting line names the check holding the slot");
		assert.match(waited.stderr, /run-holder/, "the waiting line names the Run holding the slot");
	} finally {
		writeFileSync(releaseHolder, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a waiting check records the time it waited apart from the time it ran", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");
	const log = join(mac.dir, "events.log");
	const releaseHolder = join(mac.dir, "release-holder");
	const running: Array<RunningFullCheck> = [];

	try {
		const holder = runFullCheck(mac, "holder check", blockedCheck("holder", log, releaseHolder), { WORKFLOW_ID: "run-holder" });
		running.push(holder);
		await until(() => events(log).includes("start holder"), "the holder to take the slot");

		const waiter = runFullCheck(mac, "waiting check", "printf ran", { WORKFLOW_ID: "run-waiter" });
		running.push(waiter);
		await until(() => waiter.stderrSoFar().includes("waiting for a free slot"), "the waiting check to say it is waiting");

		writeFileSync(releaseHolder, "");
		const waited = await waiter.done;
		await holder.done;

		assert.equal(waited.status, 0, waited.stderr);
		const summary = /waiting check.*waited ([\d.]+)s, ran [\d.]+s/.exec(waited.stderr);

		assert.ok(summary, `the helper records the waited and run times apart: ${waited.stderr}`);
		assert.ok(Number(summary[1]) > 0, `the waiting check waited for the held slot: waited ${summary[1]}s`);
		const timings = readFileSync(join(mac.artifacts, "full-check-timings"), "utf8");
		assert.match(timings, /waiting check.*waited [\d.]+s, ran [\d.]+s/, "the Run's artifacts record the waited and run times apart");
	} finally {
		writeFileSync(releaseHolder, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a Profile read as a shell file can name its full checks through another of its lines", async () => {
	const mac = makeMac("ONE=1\nFULL_CHECKS=$ONE\n");
	const log = join(mac.dir, "events.log");
	const releaseHolder = join(mac.dir, "release-holder");
	const running: Array<RunningFullCheck> = [];

	try {
		const holder = runFullCheck(mac, "holder check", blockedCheck("holder", log, releaseHolder), { WORKFLOW_ID: "run-holder" });
		running.push(holder);
		await until(() => events(log).includes("start holder"), "the holder to take the slot");

		const waiter = runFullCheck(mac, "waiting check", "printf ran", { WORKFLOW_ID: "run-waiter" });
		running.push(waiter);
		await until(() => waiter.stderrSoFar().includes("waiting for a free slot"), "the waiting check to wait behind the one slot the Profile named");
	} finally {
		writeFileSync(releaseHolder, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a Profile naming FULL_CHECKS=1_0 says so instead of reading it as ten", async () => {
	const mac = makeMac("FULL_CHECKS=1_0\n");

	try {
		const checked = await runFullCheck(mac, "some check", "printf checked").done;
		assert.equal(checked.status, 0, checked.stderr);
		assert.match(checked.stderr, /FULL_CHECKS='1_0'/, "the warning names the unusable value");
		assert.match(checked.stderr, /whole number of at least 1/, "the warning says what is allowed");
		assert.match(checked.stderr, /no good value was ever noted/, "the warning says no good value was noted");
		assert.match(checked.stderr, /2 full checks run at once/, "the warning says the two the check uses instead");
		assert.equal(readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8"), "FULL_CHECKS=1_0\n", "the check leaves the mistyped Profile as it was");
	} finally {
		mac.remove();
	}
});

void test("a Profile that ends the shell before FULL_CHECKS can be taken says so instead of silently using two", async () => {
	const mac = makeMac("FULL_CHECKS=1\nexit 0\n");

	try {
		const checked = await runFullCheck(mac, "some check", "printf checked").done;
		assert.equal(checked.status, 0, checked.stderr);
		assert.match(checked.stdout + checked.stderr, /checked/, "the check still ran");
		assert.match(checked.stderr, /could not be read as a shell file/, "the warning says the Profile could not be read");
		assert.match(checked.stderr, /2 full checks run at once/, "the warning says the two the check uses instead");
	} finally {
		mac.remove();
	}
});

void test("a Profile naming an unusable FULL_CHECKS says so instead of silently using two", async () => {
	const mac = makeMac("FULL_CHECKS=banana\n");

	try {
		const checked = await runFullCheck(mac, "some check", "printf checked").done;
		assert.equal(checked.status, 0, checked.stderr);
		assert.match(checked.stdout + checked.stderr, /checked/, "the check still ran");
		assert.match(checked.stderr, /FULL_CHECKS='banana'/, "the warning names the unusable value");
		assert.match(checked.stderr, /whole number of at least 1/, "the warning says what is allowed");
		assert.match(checked.stderr, /no good value was ever noted/, "the warning says no good value was noted");
		assert.match(checked.stderr, /2 full checks run at once/, "the warning says the two the check uses instead");
		assert.equal(readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8"), "FULL_CHECKS=banana\n", "the check leaves the mistyped Profile as it was");
	} finally {
		mac.remove();
	}
});

void test("a mistyped FULL_CHECKS keeps the last good limit, so one check holds the only slot", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");
	const log = join(mac.dir, "events.log");
	const releaseHolder = join(mac.dir, "release-holder");
	const running: Array<RunningFullCheck> = [];

	try {
		const first = runFullCheck(mac, "first check", "printf first");
		const firstOutcome = await first.done;

		assert.equal(firstOutcome.status, 0, firstOutcome.stderr);

		// The good limit has been read and noted; mistyping it now must not
		// widen the Mac to the default two.
		writeFileSync(join(mac.home, ".config", "factory", "profile"), "FULL_CHECKS=banana\n");
		const holder = runFullCheck(mac, "holder check", blockedCheck("holder", log, releaseHolder), { WORKFLOW_ID: "run-holder" });
		running.push(holder);
		await until(() => events(log).includes("start holder"), "the holder to take the slot");
		assert.match(holder.stderrSoFar(), /FULL_CHECKS='banana'/, "the holder's warning names the mistyped value");
		assert.match(holder.stderrSoFar(), /last good value '1'/, "the holder's warning names the last good value in use");

		const waiter = runFullCheck(mac, "waiting check", "printf ran", { WORKFLOW_ID: "run-waiter" });
		running.push(waiter);
		await until(() => waiter.stderrSoFar().includes("waiting for a free slot"), "the waiting check to wait behind the one last good slot");
		assert.equal(readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8"), "FULL_CHECKS=banana\n", "the checks leave the mistyped Profile as it was");
	} finally {
		writeFileSync(releaseHolder, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a raised limit counts at once for a check that waits", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");
	const log = join(mac.dir, "events.log");
	const release = join(mac.dir, "release-holder");
	const holder = runFullCheck(mac, "holder check", blockedCheck("holder", log, release), { WORKFLOW_ID: "run-holder" });

	try {
		await until(() => events(log).includes("start holder"), "the holder to take the only slot");
		const waiter = runFullCheck(mac, "waiting check", "printf ran", { WORKFLOW_ID: "run-waiter" });
		await until(() => waiter.stderrSoFar().includes("waiting for a free slot"), "the other check to wait");
		writeFileSync(join(mac.home, ".config", "factory", "profile"), "FULL_CHECKS=2\n");
		assert.equal((await waiter.done).status, 0, "it runs while the holder still holds its slot");
		assert.equal(events(log).includes("end holder"), false);
	} finally {
		writeFileSync(release, "");
		await holder.done;
		mac.remove();
	}
});

void test("a slot held by a check that was killed is freed, so a later check runs instead of waiting forever", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");

	try {
		const pidFile = join(mac.dir, "check.pid");
		const release = join(mac.dir, "release-doomed");
		const doomed = runFullCheck(mac, "doomed check", `printf '%s' $$ > '${pidFile}'; while [ ! -f '${release}' ]; do sleep 0.05; done`, { WORKFLOW_ID: "run-doomed" });
		await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "", "the doomed check to name its pid");

		process.kill(Number(readFileSync(pidFile, "utf8").trim()), "SIGKILL");

		const killed = await Promise.race([
			doomed.done,
			new Promise<Outcome>((_resolve, reject) => { setTimeout(() => reject(new Error("the helper did not end when its check was killed")), 5000); }),
		]);

		assert.notEqual(killed.status, 0, "the killed check's helper ends as a failure");

		const later = await Promise.race([
			runFullCheck(mac, "later check", "printf later", { WORKFLOW_ID: "run-later" }).done,
			new Promise<Outcome>((_resolve, reject) => { setTimeout(() => reject(new Error("a later check waited forever on the killed check's slot")), 5000); }),
		]);

		assert.equal(later.status, 0, "a later check runs on the freed slot");
		assert.match(later.stdout, /later/, "the later check's own output is its output");
	} finally {
		mac.remove();
	}
});

void test("a Profile naming three full checks lets three run at once", async () => {
	const mac = makeMac("FULL_CHECKS=3\n");
	const log = join(mac.dir, "events.log");
	const release = join(mac.dir, "release-all");
	const running: Array<RunningFullCheck> = [];

	try {
		for (const word of ["one", "two", "three"]) {
			running.push(runFullCheck(mac, `${word} check`, blockedCheck(word, log, release), { WORKFLOW_ID: `run-${word}` }));
		}

		await until(() => ["start one", "start two", "start three"].every((event) => events(log).includes(event)), "all three checks to start");
		assert.equal(events(log).some((event) => event.startsWith("end ")), false, "no check had ended while all three were starting");
		writeFileSync(release, "");
		await Promise.all(running.map((check) => check.done));
	} finally {
		writeFileSync(release, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a full check's output reaches its caller and its exit status passes through unchanged", async () => {
	const mac = makeMac(null);

	try {
		const failed = await runFullCheck(mac, "failing check", String.raw`printf 'the check says no\n' >&2; exit 7`).done;
		assert.equal(failed.status, 7, "the helper exits with the check's own status, so a node that reads it fails as the check failed");
		assert.match(failed.stdout, /the check says no/, "the check's error output reaches the caller merged with its output");
	} finally {
		mac.remove();
	}
});

/** A stand-in check that fails early, on both streams, and then prints fifty more lines: the failing line stands long before the last forty. */
const failingCheck = `printf 'FAILURE the early failing test\\n'; printf 'FAILURE a stderr line\\n' >&2; i=1; while [ $i -le 50 ]; do printf 'output line %s\\n' "$i"; i=$((i+1)); done; exit 1`;

void test("a full check saves its whole output in the Run's artifacts and shows only its last forty lines, naming the saved file", async () => {
	const mac = makeMac(null);

	try {
		const failed = await runFullCheck(mac, "checks", failingCheck).done;
		assert.notEqual(failed.status, 0, "the failed check fails as before");

		const saved = readFileSync(join(mac.artifacts, "checks-output"), "utf8");
		assert.match(saved, /FAILURE the early failing test/, "the saved file holds the failure the check printed first");
		assert.match(saved, /FAILURE a stderr line/, "the saved file holds the check's error output too");
		assert.match(saved, /output line 50\n/, "the saved file holds the last line the check printed");

		const shown = failed.stdout.split("\n").filter(Boolean);
		assert.equal(shown.length, 42, "the caller is shown the last forty lines, the line saying how the failed check ended, and one line naming the saved file");
		assert.doesNotMatch(failed.stdout, /early failing test/, "the failure printed first is not among the forty lines shown");
		assert.match(failed.stdout, /output line 50/, "the last line the check printed is shown");
		assert.equal(shown.at(-1), `full-check: the whole output is saved at ${join(mac.artifacts, "checks-output")}`, "the last line shown names the saved file");
	} finally {
		mac.remove();
	}
});

/** A git repository under the temporary Mac, with one committed file, whose tree is the tree a check there passes. */
const gitRepo = (mac: Mac): string => {
	const repo = join(mac.dir, "repo");
	mkdirSync(repo, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", ["-C", repo, "config", "user.email", "run@example.com"]);
	execFileSync("git", ["-C", repo, "config", "user.name", "A Run"]);
	writeFileSync(join(repo, "one.txt"), "one\n");
	execFileSync("git", ["-C", repo, "add", "one.txt"]);
	execFileSync("git", ["-C", repo, "commit", "-qm", "one"]);

	return repo;
};

/** The git tree of a repository's HEAD, read back through git. */
const headTree = (repo: string): string => execFileSync("git", ["-C", repo, "rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();

void test("a passed full check records the tree and command it passed in the Run's artifacts", async () => {
	const mac = makeMac(null);

	try {
		const repo = gitRepo(mac);
		const command = "printf checked";
		const passed = await runFullCheck(mac, "recheck", command, {}, repo).done;
		assert.equal(passed.status, 0, passed.stderr);

		const record = readFileSync(join(mac.artifacts, "full-check-passed"), "utf8");
		assert.equal(record, `${headTree(repo)}\n${command}\n`, "the record names the tree the check passed and the command it ran");
	} finally {
		mac.remove();
	}
});

void test("a passed full check in a dirty worktree records nothing in the Run's artifacts", async () => {
	const mac = makeMac(null);

	try {
		const repo = gitRepo(mac);
		// An untracked file the check depends on: the check passes on the working folder
		// as it stands, but HEAD's tree does not contain helper.sh, so naming that tree
		// would let a landing skip checking a squash that lacks it (fac-as77.44.3).
		writeFileSync(join(repo, "helper.sh"), "printf helper\n");
		const passed = await runFullCheck(mac, "recheck", "test -f helper.sh", {}, repo).done;
		assert.equal(passed.status, 0, passed.stderr);

		assert.equal(existsSync(join(mac.artifacts, "full-check-passed")), false, "a check that passed only with uncommitted work standing leaves no pass naming HEAD's tree");
	} finally {
		mac.remove();
	}
});

void test("a failed full check records nothing in the Run's artifacts", async () => {
	const mac = makeMac(null);

	try {
		const repo = gitRepo(mac);
		const failed = await runFullCheck(mac, "recheck", "printf nope >&2; exit 3", {}, repo).done;
		assert.notEqual(failed.status, 0, "the failed check fails as before");
		assert.equal(existsSync(join(mac.artifacts, "full-check-passed")), false, "a check that did not pass leaves no pass for a landing to trust");
	} finally {
		mac.remove();
	}
});

/** An ISO 8601 time in UTC, the form every full-check event time takes. */
const isoUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

void test("a full check that finds no free slot writes a waiting JSON line at once, naming its node, label, Run, project and the time the wait began", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");
	const log = join(mac.dir, "events.log");
	const releaseHolder = join(mac.dir, "release-holder");
	const holderArtifacts = join(mac.dir, "holder-artifacts");
	mkdirSync(holderArtifacts, { recursive: true });
	const running: Array<RunningFullCheck> = [];

	try {
		const repo = gitRepo(mac);
		const holder = runFullCheck(mac, "holder check", blockedCheck("holder", log, releaseHolder), { WORKFLOW_ID: "run-holder", ARTIFACTS_DIR: holderArtifacts });
		running.push(holder);
		await until(() => events(log).includes("start holder"), "the holder to take the slot");

		const waiter = runFullCheck(mac, "recheck", instantCheck("waiter", log), { WORKFLOW_ID: "run-waiter", FULL_CHECK_NODE: "recheck" }, repo);
		running.push(waiter);
		await until(() => fullCheckEvents(mac.artifacts).some((event) => event.event === "waiting"), "the waiting check to write its waiting line while it waits");

		assert.equal(events(log).includes("start waiter"), false, "the waiting check has not run while its waiting line stands");
		const lines = fullCheckEvents(mac.artifacts);
		assert.equal(lines.length, 1, "only the waiting line stands while the wait lasts");
		const [waiting] = lines;
		assert.equal(waiting.event, "waiting");
		assert.equal(waiting.node, "recheck", "the waiting line names the node the caller named");
		assert.equal(waiting.label, "recheck", "the waiting line names the check's label");
		assert.equal(waiting.run, "run-waiter", "the waiting line names the Run");
		assert.equal(waiting.project, "repo", "the waiting line names the project the check runs in");
		assert.match(String(waiting.wait_began), isoUtc, "the waiting line names the time the wait began, in UTC");
	} finally {
		writeFileSync(releaseHolder, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a full check that waited writes an ended JSON line naming its node, label, both wait times, the check end, the seconds waited and run, and that it passed", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");
	const log = join(mac.dir, "events.log");
	const releaseHolder = join(mac.dir, "release-holder");
	const holderArtifacts = join(mac.dir, "holder-artifacts");
	mkdirSync(holderArtifacts, { recursive: true });
	const running: Array<RunningFullCheck> = [];

	try {
		const repo = gitRepo(mac);
		const holder = runFullCheck(mac, "holder check", blockedCheck("holder", log, releaseHolder), { WORKFLOW_ID: "run-holder", ARTIFACTS_DIR: holderArtifacts });
		running.push(holder);
		await until(() => events(log).includes("start holder"), "the holder to take the slot");

		const waiter = runFullCheck(mac, "recheck", instantCheck("waiter", log), { WORKFLOW_ID: "run-waiter", FULL_CHECK_NODE: "recheck" }, repo);
		running.push(waiter);
		await until(() => fullCheckEvents(mac.artifacts).some((event) => event.event === "waiting"), "the waiting check to write its waiting line");

		writeFileSync(releaseHolder, "");
		const waited = await waiter.done;
		await holder.done;
		assert.equal(waited.status, 0, waited.stderr);

		const lines = fullCheckEvents(mac.artifacts);
		assert.equal(lines.length, 2, "the waiting line and the ended line stand together");
		const [waiting, ended] = lines;
		assert.equal(ended.event, "ended");
		assert.equal(ended.node, "recheck", "the ended line names the node");
		assert.equal(ended.label, "recheck", "the ended line names the label");
		assert.equal(ended.run, "run-waiter", "the ended line names the Run");
		assert.equal(ended.project, "repo", "the ended line names the project");
		assert.equal(ended.wait_began, waiting.wait_began, "the ended line carries the time the wait began from the waiting line");
		assert.match(String(ended.wait_ended), isoUtc, "the ended line names the time the wait ended");
		assert.ok(String(ended.wait_ended) >= String(ended.wait_began), "the wait ended no earlier than it began");
		assert.match(String(ended.check_ended), isoUtc, "the ended line names the time the check ended");
		assert.ok(String(ended.check_ended) >= String(ended.wait_ended), "the check ended no earlier than the wait ended");
		assert.ok(ended.seconds_waited !== undefined && ended.seconds_waited > 0, "the ended line names the seconds waited, counting the wait behind the held slot");
		assert.ok(ended.seconds_run !== undefined && ended.seconds_run >= 0, "the ended line names the seconds run, the check's own time apart from the wait");
		assert.equal(ended.result, "passed", "the ended line says the check passed");
	} finally {
		writeFileSync(releaseHolder, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a failed full check writes an ended JSON line saying it failed", async () => {
	const mac = makeMac(null);

	try {
		const failed = await runFullCheck(mac, "checks", "printf nope >&2; exit 3", { WORKFLOW_ID: "run-failed", FULL_CHECK_NODE: "checks" }).done;
		assert.equal(failed.status, 3, "the failed check fails as before");

		const [ended] = fullCheckEvents(mac.artifacts);
		assert.equal(ended.event, "ended");
		assert.equal(ended.node, "checks");
		assert.equal(ended.result, "failed", "the ended line says the check failed");
	} finally {
		mac.remove();
	}
});

void test("a full check that found a slot at once writes no waiting line, only an ended line with no wait", async () => {
	const mac = makeMac(null);

	try {
		const passed = await runFullCheck(mac, "recheck", "printf ran", { WORKFLOW_ID: "run-free", FULL_CHECK_NODE: "recheck" }).done;
		assert.equal(passed.status, 0, passed.stderr);

		const lines = fullCheckEvents(mac.artifacts);
		assert.equal(lines.some((event) => event.event === "waiting"), false, "no waiting line stands for a check that never waited");
		assert.equal(lines.length, 1, "only the ended line stands");
		assert.equal(lines[0].wait_began, null, "the ended line records no wait began");
		assert.equal(lines[0].wait_ended, null, "the ended line records no wait ended");
		assert.equal(lines[0].seconds_waited, 0, "the ended line records none waited");
		assert.equal(lines[0].result, "passed");
	} finally {
		mac.remove();
	}
});

void test("a full check with no node known records its node empty", async () => {
	const mac = makeMac(null);

	try {
		const passed = await runFullCheck(mac, "some check", "printf ran", { WORKFLOW_ID: "run-nonode", FULL_CHECK_NODE: "" }).done;
		assert.equal(passed.status, 0, passed.stderr);

		const [ended] = fullCheckEvents(mac.artifacts);
		assert.equal(ended.node, "", "no node was named, so the ended line records it empty rather than guessing");
		assert.equal(ended.label, "some check", "the label still stands");
	} finally {
		mac.remove();
	}
});

void test("a full check outside any Run writes no events file, even while it waits", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");
	const log = join(mac.dir, "events.log");
	const releaseHolder = join(mac.dir, "release-holder");
	const holderArtifacts = join(mac.dir, "holder-artifacts");
	mkdirSync(holderArtifacts, { recursive: true });
	const running: Array<RunningFullCheck> = [];

	try {
		const holder = runFullCheck(mac, "holder check", blockedCheck("holder", log, releaseHolder), { WORKFLOW_ID: "run-holder", ARTIFACTS_DIR: holderArtifacts });
		running.push(holder);
		await until(() => events(log).includes("start holder"), "the holder to take the slot");

		const waiter = runFullCheck(mac, "recheck", "printf ran", { WORKFLOW_ID: "", ARTIFACTS_DIR: "", FULL_CHECK_NODE: "recheck" });
		running.push(waiter);
		await until(() => waiter.stderrSoFar().includes("waiting for a free slot"), "the check outside a Run to say it is waiting");

		writeFileSync(releaseHolder, "");
		const waited = await waiter.done;
		await holder.done;
		assert.equal(waited.status, 0, waited.stderr);
		assert.equal(existsSync(join(mac.artifacts, "full-check-events")), false, "outside a Run no waiting or ended line is written anywhere");
	} finally {
		writeFileSync(releaseHolder, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a full check stopped with SIGTERM while it waits for a held slot writes an ended line marked stopped, saves its output, and its last line says it was stopped, not that it failed", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");
	const log = join(mac.dir, "events.log");
	const releaseHolder = join(mac.dir, "release-holder");
	const holderArtifacts = join(mac.dir, "holder-artifacts");
	mkdirSync(holderArtifacts, { recursive: true });
	const running: Array<RunningFullCheck> = [];

	try {
		const holder = runFullCheck(mac, "holder check", blockedCheck("holder", log, releaseHolder), { WORKFLOW_ID: "run-holder", ARTIFACTS_DIR: holderArtifacts });
		running.push(holder);
		await until(() => events(log).includes("start holder"), "the holder to take the slot");

		const waiter = runFullCheck(mac, "checks", String.raw`printf 'the waiting check ran\n'`, { WORKFLOW_ID: "run-waiter", FULL_CHECK_NODE: "checks" });
		running.push(waiter);
		await until(() => fullCheckEvents(mac.artifacts).some((event) => event.event === "waiting"), "the waiting check to write its waiting line");

		waiter.stop();
		const stopped = await waiter.done;

		assert.notEqual(stopped.status, 0, "a stopped check does not pass");
		const lines = fullCheckEvents(mac.artifacts);
		assert.equal(lines.length, 2, "the waiting line and the ended line stand together");
		const [waiting, ended] = lines;
		assert.equal(ended.event, "ended");
		assert.equal(ended.node, "checks", "the ended line names the node");
		assert.equal(ended.label, "checks", "the ended line names the label");
		assert.equal(ended.run, "run-waiter", "the ended line names the Run");
		assert.equal(ended.wait_began, waiting.wait_began, "the ended line carries the time the wait began from the waiting line");
		assert.match(String(ended.wait_ended), isoUtc, "the ended line names the time the wait ended");
		assert.match(String(ended.check_ended), isoUtc, "the ended line names the time the check ended");
		assert.equal(ended.result, "stopped", "the ended line says the check was stopped, not that it failed");

		assert.equal(existsSync(join(mac.artifacts, "checks-output")), true, "the step's output file exists");
		const shown = (stopped.stdout + stopped.stderr).split("\n").filter(Boolean);
		assert.match(shown.at(-1) ?? "", /stopped/, "the last output line says the check was stopped");
		assert.doesNotMatch(shown.at(-1) ?? "", /failed/, "the last output line does not say the check failed");
	} finally {
		writeFileSync(releaseHolder, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a full check stopped with SIGTERM while the check command runs writes an ended line marked stopped, saves the output it has, and its last line says it was stopped, not that it failed", async () => {
	const mac = makeMac(null);
	const log = join(mac.dir, "events.log");
	const release = join(mac.dir, "release-stopped");
	const running: Array<RunningFullCheck> = [];

	try {
		const stoppedCheck = `printf 'partial output before the stop\\n'; printf '%s\\n' 'start stopped' >> '${log}'; while [ ! -f '${release}' ]; do sleep 0.05; done`;
		const runningCheck = runFullCheck(mac, "checks", stoppedCheck, { WORKFLOW_ID: "run-stopped", FULL_CHECK_NODE: "checks" });
		running.push(runningCheck);
		await until(() => events(log).includes("start stopped"), "the check to start running");

		runningCheck.stop();
		const stopped = await runningCheck.done;

		assert.notEqual(stopped.status, 0, "a stopped check does not pass");
		const lines = fullCheckEvents(mac.artifacts);
		assert.equal(lines.length, 1, "only the ended line stands");
		const [ended] = lines;
		assert.equal(ended.event, "ended");
		assert.equal(ended.node, "checks", "the ended line names the node");
		assert.equal(ended.label, "checks", "the ended line names the label");
		assert.equal(ended.run, "run-stopped", "the ended line names the Run");
		assert.equal(ended.wait_began, null, "the ended line records no wait began");
		assert.match(String(ended.check_ended), isoUtc, "the ended line names the time the check ended");
		assert.equal(ended.result, "stopped", "the ended line says the check was stopped, not that it failed");

		const saved = readFileSync(join(mac.artifacts, "checks-output"), "utf8");
		assert.match(saved, /partial output before the stop/, "the saved file holds what the check printed before it was stopped");
		const shown = (stopped.stdout + stopped.stderr).split("\n").filter(Boolean);
		assert.match(shown.at(-1) ?? "", /stopped/, "the last output line says the check was stopped");
		assert.doesNotMatch(shown.at(-1) ?? "", /failed/, "the last output line does not say the check failed");
	} finally {
		writeFileSync(release, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a full check stopped while the check runs exits 128 plus the signal, even when the check traps the signal and exits 1", async () => {
	const mac = makeMac(null);
	const started = join(mac.dir, "started");
	const running: Array<RunningFullCheck> = [];

	try {
		// A check that traps the signal and decides to exit 1 on its own: the helper was still
		// stopped, so its status must not be the check's 1, which a caller reads as a failed check.
		// Its loop is bounded so a helper that never gets the signal ends the test instead of hanging it.
		const trappingCheck = `trap 'exit 1' TERM; touch '${started}'; i=0; while [ $i -lt 100 ]; do sleep 0.05; i=$((i+1)); done`;
		const runningCheck = runFullCheck(mac, "checks", trappingCheck, { WORKFLOW_ID: "run-trapped", FULL_CHECK_NODE: "checks" });
		running.push(runningCheck);
		await until(() => existsSync(started), "the check to start running");

		runningCheck.stop();
		const stopped = await runningCheck.done;

		assert.equal(stopped.status, 143, "a stopped helper exits 128 plus SIGTERM, whatever its check exited with");
		const [ended] = fullCheckEvents(mac.artifacts);
		assert.equal(ended.result, "stopped", "the ended line says the check was stopped");
		const shown = (stopped.stdout + stopped.stderr).split("\n").filter(Boolean);
		assert.match(shown.at(-1) ?? "", /stopped/, "the last output line says the check was stopped");
		assert.doesNotMatch(shown.at(-1) ?? "", /failed/, "the last output line does not say the check failed");
	} finally {
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a check command killed by a signal ends its saved output with a line naming the signal, the same line is printed, and the line naming the saved file is still last", async () => {
	const mac = makeMac(null);
	const pidFile = join(mac.dir, "check.pid");
	const release = join(mac.dir, "release-killed-check");
	const running: Array<RunningFullCheck> = [];

	try {
		const killedCheck = `printf 'ok 1\\nrunning test 2 ...'; printf '%s' $$ > '${pidFile}'; while [ ! -f '${release}' ]; do sleep 0.05; done`;
		const runningCheck = runFullCheck(mac, "checks", killedCheck, { WORKFLOW_ID: "run-killed-check" });
		running.push(runningCheck);
		await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "", "the check command to name its pid");

		// Only the check command is killed, never the helper: the fault this names is a check
		// killed by something else while its helper lived on, its saved output breaking off.
		process.kill(Number(readFileSync(pidFile, "utf8").trim()), "SIGTERM");

		const killed = await Promise.race([
			runningCheck.done,
			new Promise<Outcome>((_resolve, reject) => { setTimeout(() => reject(new Error("the helper did not end when its check command was killed")), 5000); }),
		]);

		assert.equal(killed.status, 143, "a check killed by SIGTERM reads to a caller as 128 plus the signal");
		const ending = "full-check: the check command was killed by SIGTERM (status 143)";
		const savedLines = readFileSync(join(mac.artifacts, "checks-output"), "utf8").split("\n").filter(Boolean);
		assert.equal(savedLines.at(-2), "running test 2 ...", "the partial line the check printed before it was killed stands as it was");
		assert.equal(savedLines.at(-1), ending, "the saved output's last line is the whole ending line, naming the signal and the status above 128 it stands for, on its own line even though the check stopped mid-line");
		assert.ok(killed.stdout.split("\n").includes(ending), "the same ending line is printed to the caller");
		assert.equal(killed.stdout.split("\n").filter(Boolean).at(-1), `full-check: the whole output is saved at ${join(mac.artifacts, "checks-output")}`, "the last line printed still names the saved file");
	} finally {
		writeFileSync(release, "");
		await Promise.allSettled(running.map((check) => check.done));
		mac.remove();
	}
});

void test("a check exiting 1 has its exit status as the last line of its saved output, printed the same way", async () => {
	const mac = makeMac(null);

	try {
		const failed = await runFullCheck(mac, "checks", String.raw`printf 'a failing check\n'; exit 1`).done;
		assert.equal(failed.status, 1, "the helper exits with the check's own status");

		const savedLines = readFileSync(join(mac.artifacts, "checks-output"), "utf8").split("\n").filter(Boolean);
		assert.match(savedLines.at(-1) ?? "", /exited with status 1/, "the saved output ends with the check's exit status");
		assert.ok(failed.stdout.split("\n").includes(savedLines.at(-1) ?? ""), "the same ending line is printed to the caller");
		assert.equal(failed.stdout.split("\n").filter(Boolean).at(-1), `full-check: the whole output is saved at ${join(mac.artifacts, "checks-output")}`, "the last line printed still names the saved file");
	} finally {
		mac.remove();
	}
});

void test("a check exiting above 128 has the number and the signal it usually stands for in its saved output's last line", async () => {
	const mac = makeMac(null);

	try {
		const failed = await runFullCheck(mac, "checks", "exit 143").done;
		assert.equal(failed.status, 143, "the helper exits with the check's own status");

		const savedLines = readFileSync(join(mac.artifacts, "checks-output"), "utf8").split("\n").filter(Boolean);
		assert.match(savedLines.at(-1) ?? "", /143/, "the last line names the status above 128");
		assert.match(savedLines.at(-1) ?? "", /SIGTERM/, "the last line names the signal 143 usually stands for");
	} finally {
		mac.remove();
	}
});

void test("a passing check gains no ending line in its saved output", async () => {
	const mac = makeMac(null);

	try {
		const passed = await runFullCheck(mac, "checks", String.raw`printf 'a passing check\n'`).done;
		assert.equal(passed.status, 0, passed.stderr);
		assert.equal(readFileSync(join(mac.artifacts, "checks-output"), "utf8"), "a passing check\n", "the saved output is exactly what the check printed");
		assert.doesNotMatch(passed.stdout, /exited with status/, "no ending line is printed for a passing check");
	} finally {
		mac.remove();
	}
});

/** bin/full-check-record, the one helper holding a passed full check's record: its name in an artifacts folder, its format, and the match a landing asks it for (fac-as77.44.5). */
const recordHelper = join(root, "bin", "full-check-record");

/** Run bin/full-check-record the way its callers in bin/land, bin/factory, bin/full-check and the epic review Workflow do. */
const recordCall = (args: Array<string>) => spawnSync(recordHelper, args, { encoding: "utf8" });

/** A stub check that writes `ran` to its log, does `first` on its first run and `later` on every other. */
const twoRunCheck = (log: string, first: string, later: string): string =>
	`echo ran >> '${log}'; if [ $(wc -l < '${log}') -eq 1 ]; then ${first}; else ${later}; fi`;

const sleptLine = "full-check: the Mac slept 472 seconds during the check, which failed, so it is run again";

void test("a full check that failed while the Mac slept is run again, ends as passed, and its saved output says why", async () => {
	const mac = makeMac(null);
	const clock = sleepingMac(mac.dir);
	const log = join(mac.dir, "runs.log");

	try {
		const checked = await runFullCheck(mac, "checks", twoRunCheck(log, `${clock.sleeps(472)}; printf 'too slow'; exit 1`, "seq 50"), clock.env).done;

		assert.equal(checked.status, 0, checked.stderr);
		assert.equal(events(log).length, 2);
		assert.ok(readFileSync(join(mac.artifacts, "checks-output"), "utf8").startsWith(`too slow\n${sleptLine}\n1\n`), "the line stands on its own between the two runs");
		assert.ok(checked.stdout.startsWith(`${sleptLine}\n11\n`), "the line stands above the second run's last forty lines, however long it was");
		assert.equal(fullCheckEvents(mac.artifacts).at(-1)?.result, "passed");
	} finally {
		mac.remove();
	}
});

void test("a full check that failed without the Mac sleeping runs once, and so does one that passed though it slept", async () => {
	const mac = makeMac(null);
	const clock = sleepingMac(mac.dir);
	const log = join(mac.dir, "runs.log");

	try {
		const failed = await runFullCheck(mac, "checks", `echo ran >> '${log}'; ${clock.sleeps(0.5)}; exit 1`, clock.env).done;
		assert.equal(failed.status, 1, "under a second is no sleep");
		assert.equal(events(log).length, 1);

		const passed = await runFullCheck(mac, "checks", `echo ran >> '${log}'; ${clock.sleeps(472)}`, clock.env).done;
		assert.equal(passed.status, 0, passed.stderr);
		assert.equal(events(log).length, 2);
	} finally {
		mac.remove();
	}
});

void test("a full check that fails again without sleep ends as failed, and keeps its slot between the two runs", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");
	const clock = sleepingMac(mac.dir);
	const log = join(mac.dir, "runs.log");
	const release = join(mac.dir, "release");

	try {
		const checking = runFullCheck(mac, "checks", twoRunCheck(log, `${clock.sleeps(472)}; exit 1`, `while [ ! -f '${release}' ]; do sleep 0.05; done; exit 3`), clock.env);
		await until(() => events(log).length === 2, "the second run");
		const waiter = runFullCheck(mac, "waiting check", "true");
		await until(() => waiter.stderrSoFar().includes("waiting for a free slot"), "the other check to wait");
		writeFileSync(release, "");

		assert.equal((await checking.done).status, 3);
		assert.equal(events(log).length, 2);
		await waiter.done;
	} finally {
		writeFileSync(release, "");
		mac.remove();
	}
});

void test("a full check stopped by a signal after a sleep is not run again", async () => {
	const mac = makeMac(null);
	const clock = sleepingMac(mac.dir);
	const log = join(mac.dir, "runs.log");

	try {
		const killed = await runFullCheck(mac, "checks", `echo ran >> '${log}'; ${clock.sleeps(472)}; kill -TERM $$`, clock.env).done;
		assert.equal(killed.status, 143);
		assert.equal(events(log).length, 1, "the check's own end by a signal");

		const stopping = runFullCheck(mac, "checks", `trap 'exit 1' TERM; ${clock.sleeps(472)}; echo ran >> '${log}'; while :; do sleep 0.05; done`, clock.env);
		await until(() => events(log).length === 2, "the check to start");
		stopping.stop();
		assert.equal((await stopping.done).status, 143);
		assert.equal(events(log).length, 2, "the helper stopped with its Run");
	} finally {
		mac.remove();
	}
});

void test("the pass-record helper names the record in an artifacts folder", () => {
	const mac = makeMac(null);

	try {
		const named = recordCall(["path", mac.artifacts]);
		assert.equal(named.status, 0, named.stderr);
		assert.equal(named.stdout, `${join(mac.artifacts, "full-check-passed")}\n`, "the path is the record's own name in the folder it was given");
	} finally {
		mac.remove();
	}
});

void test("the pass-record helper writes the tree first and the command after it", () => {
	const mac = makeMac(null);

	try {
		const written = recordCall(["write", mac.artifacts, "tree-abc", "printf checked"]);
		assert.equal(written.status, 0, written.stderr);
		assert.equal(readFileSync(join(mac.artifacts, "full-check-passed"), "utf8"), "tree-abc\nprintf checked\n", "the record holds the tree on its first line and the command after it");
	} finally {
		mac.remove();
	}
});

void test("the pass-record helper matches the tree and command it recorded", () => {
	const mac = makeMac(null);

	try {
		assert.equal(recordCall(["write", mac.artifacts, "tree-abc", "printf checked"]).status, 0);
		const matched = recordCall(["matches", mac.artifacts, "tree-abc", "printf checked"]);
		assert.equal(matched.status, 0, "the recorded tree and command match");
	} finally {
		mac.remove();
	}
});

void test("the pass-record helper does not match a different command", () => {
	const mac = makeMac(null);

	try {
		assert.equal(recordCall(["write", mac.artifacts, "tree-abc", "printf checked"]).status, 0);
		const matched = recordCall(["matches", mac.artifacts, "tree-abc", "printf other"]);
		assert.notEqual(matched.status, 0, "a different command is not the pass that was recorded");
	} finally {
		mac.remove();
	}
});

void test("the pass-record helper does not match a different tree", () => {
	const mac = makeMac(null);

	try {
		assert.equal(recordCall(["write", mac.artifacts, "tree-abc", "printf checked"]).status, 0);
		const matched = recordCall(["matches", mac.artifacts, "tree-other", "printf checked"]);
		assert.notEqual(matched.status, 0, "a different tree is not the pass that was recorded");
	} finally {
		mac.remove();
	}
});

void test("the pass-record helper does not match where no record stands", () => {
	const mac = makeMac(null);

	try {
		const matched = recordCall(["matches", mac.artifacts, "tree-abc", "printf checked"]);
		assert.notEqual(matched.status, 0, "no record is no pass a landing may trust");
	} finally {
		mac.remove();
	}
});

void test("the pass-record helper places a named record in an artifacts folder under the record's name", () => {
	const mac = makeMac(null);

	try {
		const source = join(mac.dir, "named-record");
		const landingArtifacts = join(mac.dir, "landing-artifacts");
		mkdirSync(landingArtifacts, { recursive: true });
		writeFileSync(source, "tree-abc\nprintf checked\n");

		const placed = recordCall(["place", source, landingArtifacts]);
		assert.equal(placed.status, 0, placed.stderr);
		assert.equal(readFileSync(join(landingArtifacts, "full-check-passed"), "utf8"), "tree-abc\nprintf checked\n", "the placed record stands where a landing looks for it, word for word");
		assert.equal(recordCall(["matches", landingArtifacts, "tree-abc", "printf checked"]).status, 0, "and it matches there");
	} finally {
		mac.remove();
	}
});

void test("the one shipped Profile names two full checks, the default a Mac with no number gets", () => {
	const shipped = readFileSync(join(root, "config", "profile"), "utf8");
	assert.match(shipped, /^FULL_CHECKS=2$/m, "the shipped Profile names FULL_CHECKS=2");
	assert.match(shipped, /full checks/i, "a comment says what the number governs");
});

void test("the glossary defines a full check as the project's FACTORY_CHECK", () => {
	const glossary = readFileSync(join(root, "GLOSSARY.md"), "utf8");
	assert.match(glossary, /^- \*\*Full check\*\*:.*FACTORY_CHECK/m, "a full check is the project's FACTORY_CHECK");
});

/** A stand-in taskpolicy at the seam: it records the arguments it was handed, then runs them, exactly as the real one does after setting the clamp. */
const taskpolicyStandIn = (mac: Mac): string => {
	const standIn = join(mac.dir, "taskpolicy");
	writeFileSync(standIn, "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$TASKPOLICY_RECORD\"\n[ \"$1\" = \"-c\" ] && shift 2\nexec \"$@\"\n");
	chmodSync(standIn, 0o755);

	return standIn;
};

void test("a full check run through bin/full-check starts under taskpolicy -c utility", async () => {
	const mac = makeMac(null);
	const record = join(mac.dir, "taskpolicy.log");

	try {
		const checked = await runFullCheck(mac, "clamped check", "printf checked", { FACTORY_TASKPOLICY: taskpolicyStandIn(mac), TASKPOLICY_RECORD: record }).done;

		assert.equal(checked.status, 0, checked.stderr);
		assert.match(checked.stdout, /checked/, "the check ran under the clamp");
		assert.deepEqual(
			readFileSync(record, "utf8").split("\n").filter(Boolean),
			["-c utility /bin/sh -c printf checked"],
			"the check was handed to taskpolicy under -c utility, once",
		);
	} finally {
		mac.remove();
	}
});

void test("a full check run through bin/full-check still runs where taskpolicy cannot be started", async () => {
	const mac = makeMac(null);
	// An executable whose interpreter does not exist: starting it fails the way a missing taskpolicy does, and the check runs plain (fac-as77.139.16).
	const unstartable = join(mac.dir, "taskpolicy");
	writeFileSync(unstartable, "#!/nonexistent/factory-taskpolicy-interpreter\nexit 0\n");
	chmodSync(unstartable, 0o755);

	try {
		const checked = await runFullCheck(mac, "plain check", "printf checked", { FACTORY_TASKPOLICY: unstartable }).done;

		assert.equal(checked.status, 0, checked.stderr);
		assert.match(checked.stdout, /checked/, "the check ran plain where taskpolicy could not be started");
	} finally {
		mac.remove();
	}
});

void test("no nice call is left in bin/run-slots, bin/full-check or scripts/check", () => {
	for (const file of ["bin/run-slots", "bin/full-check", "scripts/check"]) {
		assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /\bnice\b/, `${file} calls no nice`);
	}
});
