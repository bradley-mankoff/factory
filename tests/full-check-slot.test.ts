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
 * to a log, never the real suite. Each test's scratch folder is removed when the file ends.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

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

/** Run bin/full-check with a label and a stub check command, the way a shell node runs it. */
const runFullCheck = (mac: Mac, label: string, command: string, env: Record<string, string> = {}, cwd: string = mac.dir): Promise<Outcome> =>
	new Promise((resolve, reject) => {
		const child = spawn(helper, [label, command], {
			cwd,
			env: { ...process.env, HOME: mac.home, ARTIFACTS_DIR: mac.artifacts, ...env },
		});

		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk: Buffer) => {
			stdout += chunk.toString();
		});
		child.stderr.on("data", (chunk: Buffer) => {
			stderr += chunk.toString();
		});
		child.on("error", reject);
		child.on("close", (status) => resolve({ status, stdout, stderr }));
	});

/** The starts and ends a stub check wrote to its log, one per line. */
const events = (log: string): Array<string> => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);

/** A stub check that writes `start <word>`, sleeps, then writes `end <word>`. */
const sleepingCheck = (word: string, seconds: number, log: string): string =>
	`printf '%s\\n' 'start ${word}' >> '${log}'; sleep ${seconds}; printf '%s\\n' 'end ${word}' >> '${log}'`;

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

	try {
		const log = join(mac.dir, "events.log");
		const first = runFullCheck(mac, "first check", sleepingCheck("first", 2, log), { WORKFLOW_ID: "run-first" });
		const second = runFullCheck(mac, "second check", sleepingCheck("second", 2, log), { WORKFLOW_ID: "run-second" });
		await until(() => events(log).includes("start first") && events(log).includes("start second"), "both checks to start");

		const third = runFullCheck(mac, "third check", sleepingCheck("third", 0, log), { WORKFLOW_ID: "run-third" });
		await new Promise((resolve) => { setTimeout(resolve, 600); });
		assert.equal(events(log).includes("start third"), false, "the third check has not started while both slots are held");

		// Read the log only once every check has ended, so each end the ordering below
		// compares against is a line the log really holds, never a missing indexOf.
		await Promise.all([first, second, third]);
		const done = events(log);
		const firstEnd = Math.min(done.indexOf("end first"), done.indexOf("end second"));
		assert.ok(done.indexOf("start third") > firstEnd, "the third check started only after a held slot ended");
	} finally {
		mac.remove();
	}
});

void test("a Profile naming one full check lets only one run at once, and a waiting check prints that it is waiting and for whom, with the waited time recorded apart from the run time", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");

	try {
		const started = join(mac.dir, "holder-started");
		const holder = runFullCheck(mac, "holder check", `touch '${started}'; sleep 2`, { WORKFLOW_ID: "run-holder" });
		await until(() => existsSync(started), "the holder to take the slot");

		const waited = await runFullCheck(mac, "waiting check", "sleep 0.1", { WORKFLOW_ID: "run-waiter" });
		await holder;

		assert.match(waited.stderr, /waiting/, "the waiting check says it is waiting");
		assert.match(waited.stderr, /waiting check/, "the waiting line names the waiting check");
		assert.match(waited.stderr, /run-waiter/, "the waiting line names the waiting Run");
		assert.match(waited.stderr, /holder check/, "the waiting line names the check holding the slot");
		assert.match(waited.stderr, /run-holder/, "the waiting line names the Run holding the slot");

		const summary = /waited ([\d.]+)s, ran ([\d.]+)s/.exec(waited.stderr);
		assert.ok(summary, `the helper records the waited and run times apart: ${waited.stderr}`);
		assert.ok(Number(summary[1]) >= 1, `the waiter waited about the holder's stay, not moments: waited ${summary[1]}s`);
		assert.ok(Number(summary[2]) < 1, `the waiter's own check ran briefly: ran ${summary[2]}s`);

		const timings = readFileSync(join(mac.artifacts, "full-check-timings"), "utf8");
		assert.match(timings, /waiting check.*waited [\d.]+s, ran [\d.]+s/, "the Run's artifacts record the waited and run times apart");
	} finally {
		mac.remove();
	}
});

void test("a slot held by a check that was killed is freed, so a later check runs instead of waiting forever", async () => {
	const mac = makeMac("FULL_CHECKS=1\n");

	try {
		const pidFile = join(mac.dir, "check.pid");
		const doomed = runFullCheck(mac, "doomed check", `printf '%s' $$ > '${pidFile}'; exec sleep 30`, { WORKFLOW_ID: "run-doomed" });
		await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "", "the doomed check to name its pid");

		process.kill(Number(readFileSync(pidFile, "utf8").trim()), "SIGKILL");

		const killed = await Promise.race([
			doomed,
			new Promise<Outcome>((_resolve, reject) => { setTimeout(() => reject(new Error("the helper did not end when its check was killed")), 5000); }),
		]);

		assert.notEqual(killed.status, 0, "the killed check's helper ends as a failure");

		const later = await Promise.race([
			runFullCheck(mac, "later check", "printf later", { WORKFLOW_ID: "run-later" }),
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

	try {
		const log = join(mac.dir, "events.log");
		const runs = ["one", "two", "three"].map((word) => runFullCheck(mac, `${word} check`, sleepingCheck(word, 1.5, log), { WORKFLOW_ID: `run-${word}` }));
		await until(() => ["start one", "start two", "start three"].every((event) => events(log).includes(event)), "all three checks to start");
		assert.equal(events(log).some((event) => event.startsWith("end ")), false, "no check had ended while all three were starting");
		await Promise.all(runs);
	} finally {
		mac.remove();
	}
});

void test("a full check's own output and exit status pass through the slot helper unchanged", async () => {
	const mac = makeMac(null);

	try {
		const failed = await runFullCheck(mac, "failing check", String.raw`printf 'the check says no\n' >&2; exit 7`);
		assert.equal(failed.status, 7, "the helper exits with the check's own status, so a node that reads it fails as the check failed");
		assert.match(failed.stderr, /the check says no/, "the check's output reaches the caller");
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
		const passed = await runFullCheck(mac, "recheck", command, {}, repo);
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
		const passed = await runFullCheck(mac, "recheck", "test -f helper.sh", {}, repo);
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
		const failed = await runFullCheck(mac, "recheck", "printf nope >&2; exit 3", {}, repo);
		assert.notEqual(failed.status, 0, "the failed check fails as before");
		assert.equal(existsSync(join(mac.artifacts, "full-check-passed")), false, "a check that did not pass leaves no pass for a landing to trust");
	} finally {
		mac.remove();
	}
});

void test("the one shipped Profile names two full checks, the default a Mac with no number gets", () => {
	const shipped = readFileSync(join(root, "config", "profile"), "utf8");
	assert.match(shipped, /^FULL_CHECKS=2$/m, "the shipped Profile names FULL_CHECKS=2");
	assert.match(shipped, /full checks/i, "a comment says what the number governs");
});
