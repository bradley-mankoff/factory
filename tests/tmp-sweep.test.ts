/**
 * bin/tmp-sweep deletes the scratch agents leave in /tmp (fac-as77.76.1). The seam is the
 * command: each test makes a scratch folder standing in for /tmp, names it through the
 * environment variable the helper reads only for tests, runs the helper with a temporary
 * HOME, and reads back which folders remain and what the log says. Nothing looks inside the
 * helper. Running processes, symbolic links, git worktrees and file ages are real, made in
 * the scratch folder; only the swept folder itself is a stand-in. The install tests at the
 * end read back the login job scripts/install.sh writes to run the helper.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { chmodSync, existsSync, lstatSync, lutimesSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { logOf, makeMac } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const sweepCommand = join(import.meta.dirname, "..", "bin", "tmp-sweep");

const day = 86_400;

/** A swept folder and a HOME, both fresh. */
const makeSweep = () => {
	const root = realpathSync(scratchDir("factory-tmp-sweep-"));
	const swept = join(root, "tmp");
	const home = join(root, "home");
	mkdirSync(swept);
	mkdirSync(home);

	return {
		swept,
		home,
		/** Run the helper once, as the login job would. */
		run: () => spawnSync(sweepCommand, [], { encoding: "utf8", env: { ...process.env, HOME: home, FACTORY_TMP_SWEEP_DIR: swept } }),
		/** The helper's log, empty when it wrote none. */
		log: (): string => {
			const path = join(home, "Library", "Logs", "factory", "tmp-sweep.log");

			return existsSync(path) ? readFileSync(path, "utf8") : "";
		},
	};
};

/** Set a path's modified time to `days` days ago. */
const age = (path: string, days: number): void => {
	const then = Date.now() / 1000 - days * day;
	utimesSync(path, then, then);
};

/** A scratch folder holding one file, the whole folder untouched for `days` days. */
const scratch = (swept: string, name: string, days: number): string => {
	const folder = join(swept, name);
	mkdirSync(folder);
	const file = join(folder, "file.txt");
	writeFileSync(file, "scratch\n");
	age(file, days);
	age(folder, days);

	return folder;
};

void test("a folder untouched for three days is removed and the removal is logged with its size", () => {
	const sweep = makeSweep();
	const old = scratch(sweep.swept, "old-task", 3);

	const result = sweep.run();
	assert.equal(result.status, 0, result.stderr);

	assert.equal(existsSync(old), false, "the old folder is gone");
	const lines = sweep.log().trim().split("\n");
	assert.equal(lines.length, 1, "one line for the one removal");
	assert.match(lines[0], new RegExp(`removed ${old} \\d+ bytes$`));
});

void test("a folder with one recent file deep inside is kept, though everything else in it is old", () => {
	const sweep = makeSweep();
	const folder = scratch(sweep.swept, "busy-task", 3);
	const deep = join(folder, "a", "b", "c");
	mkdirSync(deep, { recursive: true });
	const recent = join(deep, "now.txt");
	writeFileSync(recent, "written an hour ago\n");
	age(recent, 1 / 24);

	for (const each of [deep, join(folder, "a", "b"), join(folder, "a"), folder]) {age(each, 3);}

	const result = sweep.run();
	assert.equal(result.status, 0, result.stderr);

	assert.equal(existsSync(recent), true, "the folder and its recent file stand");
	assert.equal(sweep.log(), "", "nothing is logged when nothing is removed");
});

/** A process the test starts and stops: `sleep` runs for a minute at most, so a test that dies leaves nothing for long. */
const holders: Array<ChildProcess> = [];

test.after(() => {
	for (const holder of holders) {holder.kill();}
});

/** Wait until a started process has really begun, so the helper's look at open files sees it. */
const started = async (child: ChildProcess): Promise<void> => {
	await new Promise<void>((resolve, reject) => {
		child.once("spawn", resolve);
		child.once("error", reject);
	});
	// `spawn` fires before the shell has run its redirection and exec, which is what opens the file.
	await delay(500);
};

void test("a folder whose file a running process holds open is kept", async () => {
	const sweep = makeSweep();
	const folder = scratch(sweep.swept, "open-task", 3);
	const held = join(folder, "file.txt");
	// The shell opens the file for reading and keeps it open while sleep runs.
	const holder = spawn("/bin/sh", ["-c", 'exec 3< "$1"; sleep 60', "sh", held], { stdio: "ignore" });
	holders.push(holder);
	await started(holder);

	const result = sweep.run();
	holder.kill();
	assert.equal(result.status, 0, result.stderr);

	assert.equal(existsSync(folder), true, "the folder a process has open stands");
});

void test("a folder that is a running process's working folder is kept", async () => {
	const sweep = makeSweep();
	const folder = scratch(sweep.swept, "cwd-task", 3);
	const holder = spawn("/bin/sleep", ["60"], { cwd: folder, stdio: "ignore" });
	holders.push(holder);
	await started(holder);

	const result = sweep.run();
	holder.kill();
	assert.equal(result.status, 0, result.stderr);

	assert.equal(existsSync(folder), true, "the folder a process works in stands");
});

void test("an old folder whose name starts with a system prefix is kept", () => {
	const sweep = makeSweep();
	const names = ["com.apple.launchd.abc", "herdr-501", "archon-run", "tmux-501"];
	const folders = names.map((name) => scratch(sweep.swept, name, 3));

	const result = sweep.run();
	assert.equal(result.status, 0, result.stderr);

	for (const folder of folders) {assert.equal(existsSync(folder), true, `${folder} stands`);}
});

void test("a symbolic link is kept, though the link is old, and what it names is untouched", () => {
	const sweep = makeSweep();
	// The target sits beside the swept folder, so only the link is up for sweeping.
	const target = scratch(join(sweep.swept, ".."), "elsewhere", 3);
	const link = join(sweep.swept, "old-link");
	symlinkSync(target, link);
	const then = Date.now() / 1000 - 3 * day;
	lutimesSync(link, then, then);

	const result = sweep.run();
	assert.equal(result.status, 0, result.stderr);

	assert.equal(lstatSync(link).isSymbolicLink(), true, "the link stands");
	assert.equal(existsSync(join(target, "file.txt")), true, "the folder it names is untouched");
});

/** A repo in the swept folder's sibling, outside the sweep, and the git run in it. */
const git = (cwd: string, ...args: Array<string>): string => {
	const result = spawnSync("git", ["-c", "user.name=Factory", "-c", "user.email=factory@example.invalid", ...args], { cwd, encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);

	return result.stdout;
};

void test("an old linked worktree that another repo still lists is kept, and removed once the repo forgets it", () => {
	const sweep = makeSweep();
	const repo = join(sweep.swept, "..", "repo");
	mkdirSync(repo);
	git(repo, "init", "-q");
	writeFileSync(join(repo, "file"), "one\n");
	git(repo, "add", "file");
	git(repo, "commit", "-q", "-m", "one");
	const folder = join(sweep.swept, "worktree-task");
	git(repo, "worktree", "add", "-q", "-b", "side", folder);

	for (const each of [join(folder, "file"), join(folder, ".git"), folder]) {age(each, 3);}

	const kept = sweep.run();
	assert.equal(kept.status, 0, kept.stderr);
	assert.equal(existsSync(folder), true, "the worktree the repo lists stands");

	// The repo forgets the worktree: its administrative folder goes, so the .git file names nothing.
	git(repo, "worktree", "remove", "--force", folder);
	mkdirSync(folder);
	writeFileSync(join(folder, ".git"), `gitdir: ${join(repo, ".git", "worktrees", "worktree-task")}\n`);
	age(join(folder, ".git"), 3);
	age(folder, 3);

	const removed = sweep.run();
	assert.equal(removed.status, 0, removed.stderr);
	assert.equal(existsSync(folder), false, "a leftover whose repo no longer lists it is removed");
});

void test("a file that vanishes while the sweep walks a folder never stops the sweep from removing and logging another", async () => {
	const sweep = makeSweep();
	const live = join(sweep.swept, "aaa-live");
	mkdirSync(live);
	// Many old files, so the walk spends long between listing the folder and reading each name.

	for (let i = 0; i < 3000; i++) {
		const file = join(live, `stable${i}`);
		writeFileSync(file, "x");
		age(file, 3);
	}

	age(live, 3);
	// Another process, as an agent clearing its own scratch would be, makes and deletes files in the same folder without pause.

	const churn = spawn(
		process.execPath,
		["-e", 'const fs = require("fs"); for (let i = 0; ; i++) { const f = process.argv[1] + "/churn" + (i % 100); fs.writeFileSync(f, "x"); fs.unlinkSync(f); }', live],
		{ cwd: sweep.home, stdio: "ignore" },
	);

	holders.push(churn);
	await started(churn);
	const old = scratch(sweep.swept, "zzz-old", 3);

	try {
		// Each run of the helper walks the busy folder; several runs make a missing guard likely to show.
		for (let attempt = 0; attempt < 5; attempt++) {
			const result = sweep.run();
			assert.equal(result.status, 0, result.stderr);
		}

		assert.equal(existsSync(old), false, "the old folder after the busy one is gone");
		assert.match(sweep.log(), new RegExp(`removed ${old} \\d+ bytes`), "and its removal is logged");
	} finally {
		churn.kill();
		await delay(200);
	}
});

void test("a folder holding a subfolder the sweep cannot read does not stop the sweep from removing another", () => {
	const sweep = makeSweep();
	const locked = scratch(sweep.swept, "aaa-locked", 3);
	const inner = join(locked, "closed");
	mkdirSync(inner);
	writeFileSync(join(inner, "file.txt"), "hidden\n");
	// Listable but not searchable: the names show and their stats cannot be read.
	chmodSync(inner, 0o400);
	const old = scratch(sweep.swept, "zzz-old", 3);

	try {
		const result = sweep.run();
		assert.equal(result.status, 0, result.stderr);

		assert.equal(existsSync(old), false, "the old folder after the locked one is gone");
		assert.match(sweep.log(), new RegExp(`removed ${old} \\d+ bytes`));
	} finally {
		if (existsSync(inner)) {chmodSync(inner, 0o700);}
	}
});

/** The tmp-sweep login job as install leaves it, read the way launchd reads it. */
const jobPath = (mac: Mac): string => join(mac.home, "Library", "LaunchAgents", "factory.tmp-sweep.plist");

/** One value of the job, as plutil prints it for launchd's own reading of the plist. */
const jobValue = (mac: Mac, key: string): string =>
	execFileSync("plutil", ["-extract", key, "raw", "-o", "-", jobPath(mac)], { encoding: "utf8" }).trim();

/** The bootstrap and bootout calls for this job: what tells a second install from the first. */
const bootCalls = (mac: Mac): Array<string> =>
	logOf(mac.logs.launchctl)
		.split("\n")
		.filter((line) => (line.startsWith("bootstrap ") || line.startsWith("bootout ")) && line.includes("factory.tmp-sweep"));

void test("install writes the tmp-sweep login job on a neutral Profile, running at load and every six hours", () => {
	// No Profile, so the shipped example's neutral choices stand: no add-on ticked, which is
	// why this job is on every Mac and no add-on's to tick.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(jobValue(mac, "Label"), "factory.tmp-sweep");
		assert.equal(jobValue(mac, "RunAtLoad"), "true", "the sweep runs at login");
		assert.equal(jobValue(mac, "StartInterval"), "21600", "and every six hours after");
		assert.equal(jobValue(mac, "ProgramArguments.0"), join(mac.home, ".local", "share", "factory", "bin", "tmp-sweep"));
		assert.equal(jobValue(mac, "ProgramArguments"), "1", "the job passes the helper no arguments");
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.tmp-sweep\.plist/, "install loads the job now");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second install with the same text does not reload the tmp-sweep job", () => {
	const mac = makeMac();

	try {
		assert.equal(mac.install().status, 0);
		const before = { job: readFileSync(jobPath(mac), "utf8"), bootCalls: bootCalls(mac) };

		const again = mac.install();
		assert.equal(again.status, 0, again.stderr || again.stdout);

		assert.equal(readFileSync(jobPath(mac), "utf8"), before.job, "the job file is the one already there");
		assert.deepEqual(bootCalls(mac), before.bootCalls, "the job is left as it is, not booted out or started again");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
