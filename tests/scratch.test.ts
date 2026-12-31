/**
 * The suite's scratch folders, removed when a test file ends, pass or fail (fac-hotw), and
 * everything a killed check leaves behind (fac-as77.53): a day of Runs left over a hundred
 * thousand factory-* folders in $TMPDIR because tests made folders and removed them only on
 * the happy path, or not at all, and a check killed mid-run skipped even that. Every folder
 * now sits under one parent per check, `factory-check-<pid>-<rand>` in $TMPDIR, which the
 * check removes when it ends and the next check sweeps when it starts once the owning
 * process and its process group are gone. The seams are the shared scratch helper in
 * tests/fixtures/scratch.ts and scripts/check, each run here in a child process against
 * its own $TMPDIR, so this test reads back what the child's cleanup, killing and next start left.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess, SpawnSyncReturns } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { cloneFolder } from "./fixtures/copy-template.ts";
import { unpackedCopy } from "./fixtures/install-mac.ts";
import { scratchDir, trackScratch } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

/** A holder folder made directly in the folder above this run's topmost check parent:
 * the folder a sweep that steps out of every live check above $TMPDIR sweeps beside a
 * simulated outermost live check. A simulated tree rooted under this run's own check
 * parent would have a further live check above its outermost one — this run's — and the
 * sweep beside that one instead, so the folders beside the simulated outermost would
 * stand too. The holder is registered for the file-end removal like any scratch folder. */
const holderOutsideLiveChecks = (): string => {
	let folder = tmpdir();

	while (/^factory-check-\d+-/.test(basename(folder))) {
		folder = dirname(folder);
	}

	return trackScratch(mkdtempSync(join(folder, "factory-scratch-test-")));
};

/** What a child test file reported: its exit, the scratch folders it recorded making,
 * and any factory-* entry its tmpdir() still holds. */
type ChildRun = {
	result: SpawnSyncReturns<string>;
	made: Array<string>;
	left: Array<string>;
};

/** Run one child test file against its own $TMPDIR and read back what it left. The child
 * must not inherit this file's NODE_TEST_CONTEXT: with it, the child reports to a harness
 * that is not there and exits 0 having run nothing. A timeout only bounds a regression:
 * a leaked session holds the child's stdio open, so the child never exits and this spawn
 * reports the timeout instead of an exit status. */
/** The options one child test run takes, its timeout present only where a caller names one. */
type ChildRunOptions = { encoding: "utf8"; env: NodeJS.ProcessEnv; timeout?: number };

function runChild(source: string, timeout?: number): ChildRun {
	const holder = scratchDir("factory-scratch-test-");
	const childTmp = join(holder, "tmp");
	const marker = join(holder, "made.txt");
	mkdirSync(childTmp, { recursive: true });

	const childFile = join(holder, "child.test.ts");
	writeFileSync(childFile, source);

	const env = { ...process.env, TMPDIR: childTmp, SCRATCH_MARKER: marker };
	delete env.NODE_TEST_CONTEXT;

	const runOptions: ChildRunOptions = { encoding: "utf8", env };

	if (timeout !== undefined) {
		runOptions.timeout = timeout;
	}

	const result = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", childFile], runOptions);

	// Reaching this line with the marker missing would mean the child never ran, not that
	// the helper cleaned up.
	assert.ok(existsSync(marker), "the child recorded the folders it made");
	const made = readFileSync(marker, "utf8").split("\n").filter(Boolean);
	const left = readdirSync(childTmp).filter((name) => name.startsWith("factory-"));

	return { result, made, left };
}

/** Seed in `folder` a folder with no permissions holding a file and, inside it, a folder
 * with no permissions holding a file — as a test that takes a folder's permissions away and is
 * killed or fails before giving them back leaves it (fac-as77.225.3) — and return the outer
 * locked folder's path. When `linkTarget` is named, a link to it stands inside the locked
 * folder, made before its permissions are taken away: the folder is readable only once the
 * removal walk has given access again, so that walk meets the link there and must not follow
 * it — a link in the readable folder around it would already be gone with the first rm. */
const seedLockedFolder = (folder: string, linkTarget?: string): string => {
	const locked = join(folder, "locked");
	mkdirSync(join(locked, "inner"), { recursive: true });
	writeFileSync(join(locked, "file"), "left locked\n");
	writeFileSync(join(locked, "inner", "file"), "left locked deeper\n");

	if (linkTarget !== undefined) {symlinkSync(linkTarget, join(locked, "escape"));}

	chmodSync(join(locked, "inner"), 0o000);
	chmodSync(locked, 0o000);

	return locked;
};

/** Give a seeded locked folder its owner's permissions back, so a failed check's leftovers can
 * be removed by hand: a no-op once the folder is already gone. Only the seeded folders
 * themselves are chmodded, never a link inside the outer one. */
const releaseLockedFolder = (locked: string): void => {
	if (!existsSync(locked)) {return;}

	try {
		chmodSync(locked, 0o700);
	} catch {
		return;
	}

	try {
		chmodSync(join(locked, "inner"), 0o700);
	} catch {
		// No folder inside it, as the one seeded folder with nothing in it has none.
	}
};

void test("the scratch helper removes its folders when a test file ends, pass or fail", () => {
	const helper = join(root, "tests", "fixtures", "scratch.ts");

	const child = [
		'import assert from "node:assert/strict";',
		'import { appendFileSync, existsSync, writeFileSync } from "node:fs";',
		'import { test } from "node:test";',
		`import { scratchDir } from ${JSON.stringify(helper)};`,
		"void test(\"a passing test makes a scratch folder\", () => {",
		"\tconst dir = scratchDir(\"factory-scratch-child-\");",
		"\twriteFileSync(process.env.SCRATCH_MARKER, dir + \"\\n\");",
		"\tassert.ok(existsSync(dir));",
		"});",
		"void test(\"a failing test makes a scratch folder\", () => {",
		"\tconst dir = scratchDir(\"factory-scratch-child-\");",
		"\tappendFileSync(process.env.SCRATCH_MARKER, dir + \"\\n\");",
		"\tassert.ok(existsSync(dir));",
		"\tassert.equal(1, 2, \"deliberate failure: the folder must still be removed\");",
		"});",
		"",
	].join("\n");

	const { result, made, left } = runChild(child);

	// The child file failed, on purpose, in its second test.
	assert.notEqual(result.status, 0, `the child test file fails on purpose, got: ${result.stdout}${result.stderr}`);
	assert.equal(made.length, 2, "one folder from the passing test, one from the failing test");

	for (const dir of made) {
		assert.equal(existsSync(dir), false, `the scratch folder is removed: ${dir}`);
	}

	assert.deepEqual(left, [], "nothing factory-* is left under the child's tmpdir()");
});

void test("the scratch helper removes its folders when a test file ends, though a folder in one has no permissions", () => {
	// As a check's own parent at its end: a test that took a folder's permissions away and
	// failed before giving them back must not keep its scratch folder standing.
	const helper = join(root, "tests", "fixtures", "scratch.ts");

	const child = [
		`import { scratchDir } from ${JSON.stringify(helper)};`,
		'import assert from "node:assert/strict";',
		'import { appendFileSync, chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";',
		'import { join } from "node:path";',
		'import { test } from "node:test";',
		"const dir = scratchDir(\"factory-scratch-child-\");",
		String.raw`appendFileSync(process.env.SCRATCH_MARKER, dir + "\n");`,
		"const locked = join(dir, \"locked\");",
		"mkdirSync(locked);",
		String.raw`writeFileSync(join(locked, "file"), "left locked\n");`,
		"chmodSync(locked, 0o000);",
		"void test(\"a passing test leaves a locked folder in its scratch folder\", () => {",
		"\tassert.ok(existsSync(dir));",
		"});",
		"",
	].join("\n");

	const { made, left } = runChild(child);
	const dir = made[0] ?? "";

	try {
		assert.equal(made.length, 1, "one folder from the passing test");
		assert.equal(existsSync(dir), false, "the scratch folder holding a folder with no permissions is removed when the file ends");
		assert.deepEqual(left, [], "nothing factory-* is left under the child's tmpdir()");
	} finally {
		if (dir) {
			releaseLockedFolder(join(dir, "locked"));
			rmSync(dir, { recursive: true, force: true });
			rmSync(dirname(dir), { recursive: true, force: true });
		}
	}
});

/** What a check started from a Manager's pane inside a Run may inherit: none of it may reach a test. */
const paneAndRunEnv = {
	WORKFLOW_ID: "run-canary",
	FACTORY_RUN_PID: "1",
	ARCHON_NODE_EXECUTION: "{\"path\":\"work\"}",
	ARTIFACTS_DIR: "/tmp/run-artifacts",
	FACTORY_BASE_BRANCH: "canary-base",
	FACTORY_BASE_COMMIT: "canary-commit",
	FACTORY_MANAGER_PID: "1",
	FACTORY_MANAGER_STARTED_MODEL: "canary-model",
	FACTORY_MANAGER_STARTED_STAMP: "canary-stamp",
	FACTORY_PM_AGENT: "em-canary",
	FACTORY_EM_EPIC: "canary-epic",
	FACTORY_EO_EPIC: "canary-owner-epic",
	FACTORY_PM_BRANCH: "canary-branch",
	GIT_AUTHOR_NAME: "Hostile Author",
	GIT_AUTHOR_EMAIL: "hostile@example.invalid",
	GIT_COMMITTER_NAME: "Hostile Author",
	GIT_COMMITTER_EMAIL: "hostile@example.invalid",
	GIT_CONFIG_COUNT: "1",
	GIT_CONFIG_KEY_0: "core.excludesFile",
	GIT_CONFIG_VALUE_0: "/hostile/ignore",
};

void test("the scratch helper gives a test file no Manager or Run variable and no person's git settings, however the check that started it was started", () => {
	// The helper's half of fac-as77.158.4, for a bare `node --test` run. The child adds dev.txt and
	// commits with no local identity, because a variable's absence alone would not show that git
	// reads the helper's config rather than one that ignores the file or names nobody.
	const helper = join(root, "tests", "fixtures", "scratch.ts");
	const holder = scratchDir("factory-scratch-clean-");
	const childTmp = join(holder, "tmp");
	const marker = join(holder, "clean.json");
	const hostileHome = join(holder, "home");
	const hostileIgnore = join(holder, "ignore");
	const hostileGlobal = join(holder, "gitconfig");
	const hostileXdg = join(holder, "xdg");
	mkdirSync(childTmp, { recursive: true });
	mkdirSync(hostileHome, { recursive: true });
	mkdirSync(join(hostileXdg, "git"), { recursive: true });
	writeFileSync(hostileIgnore, "*.txt\n");
	writeFileSync(join(hostileXdg, "git", "ignore"), "*.txt\n");
	writeFileSync(hostileGlobal, `[core]\n\texcludesFile = ${hostileIgnore}\n`);

	const child = [
		`import { scratchDir } from ${JSON.stringify(helper)};`,
		'import { execFileSync } from "node:child_process";',
		'import { mkdirSync, writeFileSync } from "node:fs";',
		'import { join } from "node:path";',
		'import { test } from "node:test";',
		"void test(\"records the start the helper gave it\", () => {",
		`\tconst names = ${JSON.stringify(Object.keys(paneAndRunEnv))};`,
		"\tconst dir = scratchDir(\"factory-scratch-clean-child-\");",
		"\tconst repo = join(dir, \"repo\");",
		"\tmkdirSync(repo, { recursive: true });",
		"\tconst git = (...args: Array<string>) => execFileSync(\"git\", [\"-C\", repo, ...args], { encoding: \"utf8\" });",
		"\tgit(\"init\", \"-q\", \"-b\", \"main\");",
		"\twriteFileSync(join(repo, \"dev.txt\"), \"from develop\\n\");",
		"\tgit(\"add\", \"dev.txt\");",
		"\tgit(\"commit\", \"-qm\", \"first\");",
		"\tconst record = { present: names.filter((name) => name in process.env), system: process.env.GIT_CONFIG_SYSTEM ?? \"\", author: git(\"log\", \"-1\", \"--format=%an <%ae>\").trim() };",
		"\twriteFileSync(process.env.SCRATCH_MARKER, JSON.stringify(record));",
		"});",
		"",
	].join("\n");

	const childFile = join(holder, "clean.test.ts");
	writeFileSync(childFile, child);

	const env: NodeJS.ProcessEnv = {
		...process.env,
		...paneAndRunEnv,
		TMPDIR: childTmp,
		SCRATCH_MARKER: marker,
		HOME: hostileHome,
		XDG_CONFIG_HOME: hostileXdg,
		GIT_CONFIG_GLOBAL: hostileGlobal,
		GIT_CONFIG_SYSTEM: hostileGlobal,
		GIT_CONFIG_VALUE_0: hostileIgnore,
	};

	delete env.NODE_TEST_CONTEXT;

	const result = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", childFile], {
		encoding: "utf8",
		env,
	});

	assert.equal(result.status, 0, `the child runs on the clean start the helper gave it: ${result.stdout}${result.stderr}`);
	assert.deepEqual(
		JSON.parse(readFileSync(marker, "utf8")),
		{ present: [], system: "/dev/null", author: "Factory Test <factory-test@example.invalid>" },
		"no inherited variable reaches the test, git reads no system config, and the helper's identity signs the commit",
	);
});

void test("a pi session a notices test fails inside is stopped, so the test file exits and leaves no scratch folder", () => {
	// The failure that hung a Run for 11 hours (fac-hotw second pass): a pi session whose test
	// fails or times out before its bare stop leaked, and its open stdio pipes kept the test
	// file process alive after every test had reported, so scripts/check hung instead of
	// failing. This child starts a real session through the same fixture notices.test.ts
	// uses, fails before stopping it, and must still exit promptly with its folder gone.
	const fixture = join(root, "tests", "fixtures", "notices-pi.ts");
	const helper = join(root, "tests", "fixtures", "scratch.ts");

	const child = [
		// The pi fixture is imported first, so its file-end stop is registered before the
		// scratch helper's removal: sessions stop before their folders go.
		`import { startPi } from ${JSON.stringify(fixture)};`,
		`import { scratchDir } from ${JSON.stringify(helper)};`,
		'import assert from "node:assert/strict";',
		'import { appendFileSync, mkdirSync } from "node:fs";',
		'import { join } from "node:path";',
		'import { test } from "node:test";',
		"const dir = scratchDir(\"factory-notices-child-\");",
		String.raw`appendFileSync(process.env.SCRATCH_MARKER, dir + "\n");`,
		"const home = join(dir, \"home\");",
		"mkdirSync(home, { recursive: true });",
		"const machine = {",
		"	dir,",
		"	home,",
		"	agentDir: join(dir, \"pi-agent\"),",
		"	noticeFile: join(home, \".local\", \"share\", \"factory\", \"notices\", \"pm-calc.md\"),",
		"	log: join(dir, \"requests.jsonl\"),",
		"	deadWatchLog: join(dir, \"dead-watches.txt\"),",
		"	replyHold: join(dir, \"reply-hold\"),",
		"};",
		"void test(\"a session whose test fails before it stops it\", async (t) => {",
		"\tconst pi = startPi(machine, {}, t);",
		"\tawait pi.ready();",
		"\tassert.equal(1, 2, \"deliberate failure: the session must still be stopped\");",
		"});",
		"",
	].join("\n");

	const { result, made, left } = runChild(child, 120_000);

	assert.equal(result.error, undefined, `the child test file exits promptly instead of hanging on the leaked session: ${result.error}\n${result.stdout}${result.stderr}`);
	assert.notEqual(result.status, 0, `the child test file fails on purpose, got: ${result.stdout}${result.stderr}`);
	assert.match(
		`${result.stdout}${result.stderr}`,
		/deliberate failure: the session must still be stopped/,
		"the child failed inside its test, after the session was ready, not at its imports",
	);
	assert.equal(made.length, 1, "one folder from the failing test");
	assert.equal(existsSync(made[0]), false, `the scratch folder is removed: ${made[0]}`);
	assert.deepEqual(left, [], "nothing factory-* is left under the child's tmpdir()");
});

/** Run `source` as a test file of a bare run whose $TMPDIR is `tmpFolder`. The child must not
 * inherit this file's NODE_TEST_CONTEXT, for the reason runChild gives: with it the child
 * reports to a harness that is not there. */
const runTestFile = (tmpFolder: string, source: string, extraEnv: NodeJS.ProcessEnv = {}) => {
	const file = join(scratchDir("factory-scratch-test-"), "next.test.ts");
	writeFileSync(file, source);
	const env = { ...process.env, TMPDIR: tmpFolder, ...extraEnv };
	delete env.NODE_TEST_CONTEXT;

	return spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", file], {
		encoding: "utf8",
		env,
	});
};

/** Import the scratch helper in a child test file whose $TMPDIR is `tmpFolder`, as the next
 * test file of a bare run would, and hand back the child's result. */
const importScratchHelper = (tmpFolder: string) =>
	runTestFile(tmpFolder, [
		`import { scratchDir } from ${JSON.stringify(join(root, "tests", "fixtures", "scratch.ts"))};`,
		'import { existsSync, writeFileSync } from "node:fs";',
		'import { join } from "node:path";',
		'import { test } from "node:test";',
		"void test(\"the next test file makes a scratch folder\", () => {",
		"\tconst dir = scratchDir(\"factory-scratch-child-\");",
		"\tif (!existsSync(dir)) {throw new Error(\"no scratch folder under the swept tmpdir\");}",
		"\twriteFileSync(join(dir, \"made\"), \"made\\n\");",
		"});",
		"",
	].join("\n"));

/** Seed in `folder` the check parent of a process that is gone, holding the file a killed
 * check would leave, and return its path. */
const seedDeadParent = (folder: string): string => {
	// No process carries this pid.
	const deadParent = join(folder, "factory-check-999999-seeded0");
	mkdirSync(deadParent, { recursive: true });
	writeFileSync(join(deadParent, "leftover"), "left by a killed check\n");

	return deadParent;
};

/** The name of a check parent, as both makers name it: the owning pid, then the random part. */
const checkParentName = /^factory-check-\d+-[A-Za-z0-9]+$/;

/** Wait a little between polls, for a marker a child process writes. */
const waitBetweenPolls = (): Promise<void> => new Promise((resolve) => {setTimeout(resolve, 50);});

/** Wait until `holds` is true, failing with `failure` by the deadline, not by hanging the suite. */
async function waitUntil(failure: string, holds: () => boolean): Promise<void> {
	const deadline = Date.now() + 30_000;

	while (Date.now() < deadline) {
		if (holds()) {return;}

		await waitBetweenPolls();
	}

	assert.fail(failure);
}

/** Read a marker file a child process writes once it is running, waiting until it appears
 * with content. */
async function waitForMarker(path: string): Promise<string> {
	const read = (): string => (existsSync(path) ? readFileSync(path, "utf8").trim() : "");
	await waitUntil(`the child never wrote its marker: ${path}`, () => read() !== "");

	return read();
}

/** When a spawned child exits, and how: its exit code, or the signal that ended it. */
const waitForExit = (child: ChildProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null }> =>
	new Promise((resolve) => {
		child.once("close", (code, signal) => resolve({ code, signal }));
	});

/** When a spawned process itself exits, without waiting for its streams to close: a check
 * shell killed outright leaves a test holding the streams open, so `close` would not come
 * until that test ends too. Register this before the signal is sent. */
const waitForProcessExit = (child: ChildProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null }> =>
	new Promise((resolve) => {
		child.once("exit", (code, signal) => resolve({ code, signal }));
	});

/** Whether any process of the group `pgid` still runs, another person's included. */
const groupAlive = (pgid: number): boolean => {
	try {
		process.kill(-pgid, 0);

		return true;
	} catch (error) {
		return error instanceof Error && "code" in error && error.code === "EPERM";
	}
};

/** The non-empty lines a stand-in recorded in `path`, none while it has recorded nothing. */
const logLines = (path: string): Array<string> => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : []);

/** Wait until a stand-in has recorded at least `count` lines in `path`. */
const waitForLogLines = (path: string, count: number): Promise<void> =>
	waitUntil(`the stand-in never recorded ${count} calls in ${path}`, () => logLines(path).length >= count);

/** Signal a spawned child's whole process group, as Archon ending a Run signals the check:
 * the check shell and the test processes under it get the signal together. */
const signalGroup = (child: ChildProcess, signal: NodeJS.Signals): void => {
	assert.ok(child.pid, "the child has a process id to signal");

	try {
		process.kill(-child.pid, signal);
	} catch {
		child.kill(signal);
	}
};

/** What the hanging child writes in its marker: its scratch folder, its pid and that folder's parent. */
type RecordedChild = { dir: string; pid: number; parent: string };

/** Whether a parsed marker holds the three fields the child wrote, so the test reads them by that shape or fails naming it. */
const isRecordedChild = (value: unknown): value is RecordedChild =>
	typeof value === "object" && value !== null && "dir" in value && typeof value.dir === "string" && "pid" in value && typeof value.pid === "number" && "parent" in value && typeof value.parent === "string";

/** Start a test file that never ends, as a bare run would, with `lines` run before it reports
 * itself in `marker`. The runner leads a process group of its own, because this test's own group
 * outlives the child and would keep its check parent standing. */
const startHangingFile = (lines: Array<string> = []) => {
	const holder = holderOutsideLiveChecks();
	const childTmp = join(holder, "tmp");
	const marker = join(holder, "hanging.json");
	mkdirSync(childTmp, { recursive: true });

	const hangingFile = join(holder, "hanging.test.ts");
	writeFileSync(hangingFile, [
		`import { scratchDir } from ${JSON.stringify(join(root, "tests", "fixtures", "scratch.ts"))};`,
		'import { spawn } from "node:child_process";',
		'import { writeFileSync } from "node:fs";',
		'import { dirname } from "node:path";',
		'import { test } from "node:test";',
		"const dir = scratchDir(\"factory-scratch-child-\");",
		...lines,
		String.raw`writeFileSync(process.env.SCRATCH_MARKER, JSON.stringify({ dir, pid: process.pid, parent: dirname(dir) }) + "\n");`,
		"void test(\"a test that never ends, as a killed check leaves it\", async () => {",
		"\tawait new Promise((resolve) => setTimeout(resolve, 120_000));",
		"});",
		"",
	].join("\n"));

	const env = { ...process.env, TMPDIR: childTmp, SCRATCH_MARKER: marker };
	delete env.NODE_TEST_CONTEXT;

	const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "--test", hangingFile], {
		detached: true,
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});

	return { child, childTmp, marker };
};

/** Seed in `folder` the check parent an older branch makes, empty and with no record of its
 * group, for a running process that leads a group of its own. */
const seedOlderParent = (folder: string) => {
	const owner = spawn("/bin/sleep", ["60"], { detached: true, stdio: "ignore" });
	assert.ok(owner.pid, "the owner has a process id to name the parent for");
	const parent = join(folder, `factory-check-${owner.pid}-seeded0`);
	mkdirSync(parent, { recursive: true });

	return { owner, parent };
};

/** What a test file inside a killed check writes in its marker: its tmpdir, its scratch folders' parent, and any check parent inside that tmpdir. */
type InsideKilledCheck = { tmp: string; parent: string; checkFolders: Array<string> };

/** Whether a parsed marker holds the inside-killed-check fields. */
const isInsideKilledCheck = (value: unknown): value is InsideKilledCheck =>
	typeof value === "object" && value !== null && "tmp" in value && typeof value.tmp === "string" && "parent" in value && typeof value.parent === "string" && "checkFolders" in value && Array.isArray(value.checkFolders);

void test("a test file killed outright leaves its check parent, which the next test file sweeps at its start", { timeout: 120_000 }, async () => {
	// A check killed outright (SIGKILL, a cancel) never runs its file-end cleanup, so its
	// parent and every folder in it stay in $TMPDIR. The next test file to import the helper
	// sweeps parents whose owning process and its process group are gone — and only those, so
	// a check still running in parallel keeps its scratch.
	const { child, childTmp, marker } = startHangingFile();

	let recorded: RecordedChild | undefined;

	try {
		// The child writes this marker itself, as JSON holding its scratch folder, its pid
		// and its parent; the guard takes the value only when it holds those three fields.
		const parsed: unknown = JSON.parse(await waitForMarker(marker));

		if (!isRecordedChild(parsed)) {assert.fail("the child marker holds its scratch folder, its pid and its parent");}

		recorded = parsed;
		// The test runner spawns the test file as its own child, and that child — not the
		// runner this test spawned — owns the check parent and is the process a killed
		// check takes with it.
		assert.match(basename(recorded.parent), checkParentName, "the child's folders sit under one check parent named for its process");
		assert.ok(basename(recorded.parent).startsWith(`factory-check-${recorded.pid}-`), "the check parent is named for the process that made it");
		assert.ok(existsSync(recorded.dir), "the child's scratch folder exists while it runs");

		process.kill(recorded.pid, "SIGKILL");
		await waitForExit(child);
		assert.ok(existsSync(recorded.parent), "the killed child's check parent is still there: nothing ran to remove it");

		// The next test file against the same $TMPDIR imports the helper, which sweeps the
		// dead child's parent at its start, then makes and removes its own.
		const result = importScratchHelper(childTmp);

		assert.equal(result.status, 0, `the next test file passes: ${result.stdout}${result.stderr}`);
		assert.equal(existsSync(recorded.parent), false, "the next start swept the killed child's check parent");
		assert.deepEqual(readdirSync(childTmp), [], "nothing factory-* is left under the tmpdir after the sweep and the next file's own cleanup");
	} finally {
		if (child.exitCode === null && child.signalCode === null) {signalGroup(child, "SIGKILL");}

		if (recorded) {
			try {
				process.kill(recorded.pid, "SIGKILL");
			} catch {
				// Already gone, which is the state the sweep below requires.
			}
		}
	}
});

void test("a test file killed outright while a command it started runs on keeps its check parent until that command has ended, and the next test file then sweeps it", { timeout: 120_000 }, async () => {
	const { child, childTmp, marker } = startHangingFile(['spawn("/bin/sleep", ["60"], { stdio: "ignore" });']);
	const group = child.pid;
	assert.ok(group, "the runner has a process id, which is the id of the group the command runs in");

	try {
		const recorded: unknown = JSON.parse(await waitForMarker(marker));

		if (!isRecordedChild(recorded)) {assert.fail("the child marker holds its scratch folder, its pid and its parent");}

		// The runner ends with the test file it ran, so the command is all that is left of the group.
		process.kill(recorded.pid, "SIGKILL");
		await waitForExit(child);
		assert.ok(groupAlive(group), "the command runs on after the test file and its runner are gone");

		const kept = importScratchHelper(childTmp);

		assert.equal(kept.status, 0, `the next test file passes: ${kept.stdout}${kept.stderr}`);
		assert.ok(existsSync(recorded.parent), "the next start keeps the check parent while the command still runs");

		signalGroup(child, "SIGKILL");
		await waitUntil("the command the killed test file started never ended", () => !groupAlive(group));

		const swept = importScratchHelper(childTmp);

		assert.equal(swept.status, 0, `the next test file passes: ${swept.stdout}${swept.stderr}`);
		assert.deepEqual(readdirSync(childTmp), [], "the next start sweeps the check parent once the command has ended");
	} finally {
		signalGroup(child, "SIGKILL");
	}
});

void test("a check parent with nothing else in it, as an older branch makes, is kept while its process runs and swept when it does not, by the scratch helper", { timeout: 120_000 }, async () => {
	const childTmp = join(holderOutsideLiveChecks(), "tmp");
	const { owner, parent } = seedOlderParent(childTmp);

	try {
		const kept = importScratchHelper(childTmp);
		assert.equal(kept.status, 0, `the next test file passes: ${kept.stdout}${kept.stderr}`);
		assert.ok(existsSync(parent), "a parent whose process still runs is kept");

		owner.kill("SIGKILL");
		await waitForExit(owner);

		const swept = importScratchHelper(childTmp);
		assert.equal(swept.status, 0, `the next test file passes: ${swept.stdout}${swept.stderr}`);
		assert.equal(existsSync(parent), false, "a parent whose process has gone is swept");
	} finally {
		owner.kill("SIGKILL");
	}
});

/** Seed a direct factory folder in `folder`, one untouched for seven hours and one fresh, each holding the file a killed check would leave. */
const seedStaleAndFreshFolders = (folder: string) => {
	const stale = join(folder, "factory-install-stale0");
	const fresh = join(folder, "factory-install-fresh0");
	mkdirSync(stale, { recursive: true });
	mkdirSync(fresh, { recursive: true });
	writeFileSync(join(stale, "leftover"), "left by a killed check\n");
	writeFileSync(join(fresh, "leftover"), "still in use\n");
	const sevenHoursAgo = new Date(Date.now() - 7 * 3_600_000);
	utimesSync(stale, sevenHoursAgo, sevenHoursAgo);

	return { stale, fresh };
};

void test("the next test file sweeps a direct factory folder that has stood six hours, as a check from before check parents left it, and leaves a fresh one alone", () => {
	// Before every folder sat under a check parent, a killed check left its factory-*
	// folders directly in $TMPDIR, with no pid in the name for the sweep to judge them by.
	// Six hours untouched is the line: a folder a test is still writing to is minutes old,
	// whatever its top folder's stamp, and one stood that long is a leftover.
	const holder = holderOutsideLiveChecks();
	const childTmp = join(holder, "tmp");
	mkdirSync(childTmp, { recursive: true });
	const { stale, fresh } = seedStaleAndFreshFolders(childTmp);

	const result = importScratchHelper(childTmp);

	assert.equal(result.status, 0, `the next test file passes: ${result.stdout}${result.stderr}`);
	assert.equal(existsSync(stale), false, "the direct factory folder stood six hours is swept at the next start");
	assert.equal(readFileSync(join(fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct factory folder is left alone, with its contents");
	assert.deepEqual(readdirSync(childTmp).filter((name) => checkParentName.test(name)), [], "the next file's own check parent is removed when it ends");
});

void test("the next test file sweeps a dead check's folder and a folder that has stood six hours, each holding a folder with no permissions, as scripts/check does, and follows no link out of them", () => {
	// The bare run's own sweep, for a folder neither scripts/check nor this helper's file-end
	// pass removed: a dead check's parent, and a direct folder stood six hours. Each holds a
	// locked folder, so neither goes until the owner is given access again; a link inside the
	// locked folder in the dead parent points outside it, and the folder it names keeps its
	// permissions and file.
	const holder = holderOutsideLiveChecks();
	const childTmp = join(holder, "tmp");
	mkdirSync(childTmp, { recursive: true });
	const deadParent = seedDeadParent(childTmp);
	const victim = join(holder, "victim");
	mkdirSync(victim, { recursive: true });
	writeFileSync(join(victim, "file"), "still outside\n");
	chmodSync(victim, 0o500);
	const lockedInDead = seedLockedFolder(deadParent, victim);
	const { stale, fresh } = seedStaleAndFreshFolders(childTmp);
	const lockedInStale = seedLockedFolder(stale);
	const lockedInFresh = seedLockedFolder(fresh);
	// Seeding inside the stale folder refreshed its stamp: stand it seven hours back again.
	const sevenHoursAgo = new Date(Date.now() - 7 * 3_600_000);
	utimesSync(stale, sevenHoursAgo, sevenHoursAgo);

	try {
		const result = importScratchHelper(childTmp);

		assert.equal(result.status, 0, `the next test file passes: ${result.stdout}${result.stderr}`);
		assert.equal(existsSync(deadParent), false, "a dead check's folder holding a folder with no permissions is swept whole");
		assert.equal(existsSync(stale), false, "a folder stood six hours holding a folder with no permissions is swept whole");
		assert.ok(existsSync(lockedInFresh), "a fresh folder holding a folder with no permissions is left standing");
		assert.equal(statSync(lockedInFresh).mode & 0o777, 0o000, "a fresh folder's locked folder keeps its permissions: the sweep does not touch what it does not take");
		assert.equal(statSync(victim).mode & 0o777, 0o500, "the folder a link inside a swept folder names keeps its permissions: no link is followed out of the folder removed");
		assert.equal(readFileSync(join(victim, "file"), "utf8"), "still outside\n", "the folder a link inside a swept folder names keeps its file");
	} finally {
		releaseLockedFolder(lockedInDead);
		releaseLockedFolder(lockedInStale);
		releaseLockedFolder(lockedInFresh);

		if (existsSync(victim)) {chmodSync(victim, 0o755);}
	}
});

/** A small repo with the real scripts/check and the helpers it runs, and a linter that finds nothing. The
 * real one takes 2.5 seconds of processor time over the Factory's own tree, which the check this file
 * runs in has just linted, and none of the two dozen checks started here asks what it finds:
 * tests/lint-check.test.ts does. */
const checkedRepo = ((): string => {
	const repo = scratchDir("factory-checked-repo-");

	for (const path of ["scripts", "bin"]) {cloneFolder(join(root, path), join(repo, path));}

	mkdirSync(join(repo, "node_modules", ".bin"), { recursive: true });
	symlinkSync("/usr/bin/true", join(repo, "node_modules", ".bin", "oxlint"));
	mkdirSync(join(repo, "tests"));
	writeFileSync(join(repo, "tests", "one.test.ts"), "export const one = 1;\n");

	return repo;
})();

/** One stand-in for running scripts/check against a stand-in `node`: the check's every test goes
 * to the stand-in, which records the $TMPDIR it was given. The stand-in is the edge (the
 * JavaScript runtime), so the check shell around it is the real thing. Only the check's own
 * test invocation, the one carrying `--test`, is stood in for: every other call a check makes
 * through `node` — the shared install's `npm ci` (run by bin/shared-deps, which the check
 * calls before linting) preparing the linter a fresh checkout does not have, and the
 * linter itself, both of which start through a node shebang — passes through to the real node
 * this process runs on, or the stand-in would swallow the install and leave no linter to run. */
type CheckStandIn = {
	outerTmp: string;
	tmpdirRecord: string;
	argsRecord: string;
	stubBin: string;
};

const checkStandIn = (): CheckStandIn => {
	const holder = holderOutsideLiveChecks();
	const outerTmp = join(holder, "tmp");
	const stubBin = join(holder, "bin");
	mkdirSync(outerTmp, { recursive: true });
	mkdirSync(stubBin, { recursive: true });
	writeFileSync(
		join(stubBin, "node"),
		[
			"#!/bin/sh",
			"for arg in \"$@\"; do",
			"if [ \"$arg\" = \"--test\" ]; then",
			// The folder is made before the record is written, so a reader that waits on
			// the record can trust the folder is there: under load the two writes are not
			// one step, and the record alone once raced ahead of the folder.
			"mkdir -p \"$TMPDIR/factory-from-node\"",
			// A test of the check's own end-of-check removal seeds a locked folder in the
			// check's parent, as a test running under the check left one there.
			"if [ -n \"${CHECK_SEED_LOCKED-}\" ]; then mkdir -p \"$TMPDIR/factory-seeded-locked/locked\"; printf 'left locked\\n' > \"$TMPDIR/factory-seeded-locked/locked/file\"; chmod 000 \"$TMPDIR/factory-seeded-locked/locked\"; fi",
			String.raw`printf '%s\n' "$TMPDIR" > "$CHECK_TMP_RECORD"`,
			"[ -n \"${CHECK_ARGS_RECORD-}\" ] && printf '%s\\n' \"$*\" >> \"$CHECK_ARGS_RECORD\"",
			"[ -n \"${CHECK_ENV_RECORD-}\" ] && env > \"$CHECK_ENV_RECORD\"",
			// Git acts here, while the check still runs, because the check's git config is removed
			// when it ends. A step that fails leaves git's message in the record instead of an author.
			"[ -n \"${CHECK_GIT_RECORD-}\" ] && {",
			"\trepo=\"$TMPDIR/factory-check-git-repo\"",
			"\tgit init -q \"$repo\" && echo text > \"$repo/dev.txt\" && git -C \"$repo\" add dev.txt && git -C \"$repo\" commit -qm first && git -C \"$repo\" log -1 --format='%an <%ae>'",
			"} > \"$CHECK_GIT_RECORD\" 2>&1",
			// Loop mode is the killed-check trial: a test calling a stand-in once a second, the
			// stand-in it calls made in the check's own parent, with the folder named by
			// CHECK_BEHIND_DIR behind it on PATH. The stand-in records each call in the file
			// CHECK_STANDIN_LOG names, outside the parent, so a deletion shows as calls
			// stopping there and starting in the behind folder's own record instead.
			"if [ \"$CHECK_STUB_MODE\" = loop ]; then",
			"\tmkdir -p \"$TMPDIR/standins\"",
			"\tcat > \"$TMPDIR/standins/factory-pretend-cmd\" <<'PRETEND'",
			"#!/bin/sh",
			String.raw`printf 'standin\n' >> "$CHECK_STANDIN_LOG"`,
			"PRETEND",
			"\tchmod +x \"$TMPDIR/standins/factory-pretend-cmd\"",
			"\tPATH=\"$TMPDIR/standins:$CHECK_BEHIND_DIR:/usr/bin:/bin\"",
			"\twhile :; do factory-pretend-cmd; sleep 1; done",
			"fi",
			"if [ \"$CHECK_STUB_MODE\" = hang ]; then sleep 60; fi",
			"if [ -n \"${CHECK_STUB_LINES-}\" ]; then i=1; while [ $i -le \"$CHECK_STUB_LINES\" ]; do printf 'output line %s\\n' \"$i\"; i=$((i+1)); done; fi",
			"if [ \"${CHECK_STUB_EXIT:-0}\" != 0 ]; then printf 'FAILURE the early failing test\\n'; if [ -z \"${CHECK_STUB_LINES-}\" ]; then i=1; while [ $i -le 50 ]; do printf 'output line %s\\n' \"$i\"; i=$((i+1)); done; fi; fi",
			"exit \"${CHECK_STUB_EXIT:-0}\"",
			"fi",
			"done",
			"exec " + JSON.stringify(process.execPath) + " \"$@\"",
			"",
		].join("\n"),
		{ mode: 0o755 },
	);

	return { outerTmp, tmpdirRecord: join(holder, "check-tmp.txt"), argsRecord: join(holder, "check-args.txt"), stubBin };
};

/** The environment a test starts scripts/check in: the stand-in node first on PATH, the
 * stand-in's outer folder as $TMPDIR, and neither full-check mark, so the check starts
 * by hand until a caller sets the mark. `extraEnv` lays its own lines over the rest,
 * as a hand start's scratch HOME is laid over here. */
const standInEnv = (standIn: CheckStandIn, mode: "pass" | "hang" | "loop", extraEnv: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		PATH: `${standIn.stubBin}:${process.env.PATH}`,
		TMPDIR: standIn.outerTmp,
		CHECK_STUB_MODE: mode,
		CHECK_TMP_RECORD: standIn.tmpdirRecord,
		CHECK_ARGS_RECORD: standIn.argsRecord,
		...extraEnv,
	};

	delete env.FACTORY_FULL_CHECK_HELD;
	delete env.FACTORY_FULL_CHECK_BY_HAND;
	delete env.NODE_TEST_CONTEXT;

	return env;
};

/** Start scripts/check in its own process group, so a test can signal the check and its
 * test processes together, as Archon does, and collect its two streams as one. */
const startCheck = (env: NodeJS.ProcessEnv) => {
	const child = spawn("sh", [join(checkedRepo, "scripts", "check")], {
		detached: true,
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});

	let output = "";
	child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
	child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });

	return { child, output: (): string => output };
};

/** scripts/check as bin/full-check runs it, against the stand-in node: the run carries the
 * FACTORY_FULL_CHECK_HELD mark, so no nested check a test starts ever waits for or takes
 * one of this Mac's real full-check slots (fac-as77.139.15). `tmpdir` is the $TMPDIR the
 * check starts with, the stand-in's outer folder unless a test names a live check's folder
 * it runs inside, as the suite's own checks do for the nested check in
 * tests/lint-check.test.ts. */
const spawnCheck = (standIn: CheckStandIn, mode: "pass" | "hang", tmpdir: string = standIn.outerTmp) =>
	startCheck({ ...standInEnv(standIn, mode, { TMPDIR: tmpdir }), FACTORY_FULL_CHECK_HELD: "1" });

/** scripts/check started by hand against the stand-in node; `extraEnv` names the scratch
 * HOME it takes its slot under. */
const spawnHandCheck = (standIn: CheckStandIn, extraEnv: NodeJS.ProcessEnv) => startCheck(standInEnv(standIn, "pass", extraEnv));

void test("scripts/check removes the one parent scratch folder it gave the tests when the check ends", { timeout: 120_000 }, async () => {
	const standIn = checkStandIn();
	const { child, output } = spawnCheck(standIn, "pass");
	const { code, signal } = await waitForExit(child);
	assert.equal(signal, null, `the check ends itself, got: ${output()}`);
	assert.equal(code, 0, `the check passes with its stand-in node: ${output()}`);
	assert.match(output(), /check passed/, "the check ran to its end");

	const parent = (await waitForMarker(standIn.tmpdirRecord)).trim();
	assert.match(basename(parent), checkParentName, "the tests ran under one parent named for the check process");
	assert.equal(existsSync(join(parent, "factory-from-node")), false, "the parent the stand-in node wrote into is removed when the check ends");
	assert.equal(existsSync(parent), false, "the check's parent folder itself is gone");
});

void test("scripts/check gives its tests no Manager or Run variable and its own git config, however the check was started", { timeout: 120_000 }, async () => {
	// The check's half of fac-as77.158.4. The paths the check hands over cannot show what git does
	// with them: an empty config at the right path would still let the XDG ignore file refuse a
	// .txt file and leave a commit without an identity. So git also acts, against that ignore file
	// and a hostile global config, and the commit's author proves whose config it read.
	const standIn = checkStandIn();
	const holder = dirname(standIn.tmpdirRecord);
	const envRecord = join(holder, "check-env.txt");
	const gitRecord = join(holder, "check-git.txt");
	const hostileHome = join(holder, "hostile-home");
	const hostileXdg = join(holder, "hostile-xdg");
	const hostileIgnore = join(holder, "hostile-ignore");
	const hostileGlobal = join(holder, "hostile-gitconfig");
	mkdirSync(hostileHome, { recursive: true });
	mkdirSync(join(hostileXdg, "git"), { recursive: true });
	writeFileSync(hostileIgnore, "*.txt\n");
	writeFileSync(join(hostileXdg, "git", "ignore"), "*.txt\n");
	writeFileSync(hostileGlobal, `[user]\n\tuseConfigOnly = true\n[core]\n\texcludesFile = ${hostileIgnore}\n`);

	const { child, output } = startCheck({
		...standInEnv(standIn, "pass", {
			CHECK_ENV_RECORD: envRecord,
			CHECK_GIT_RECORD: gitRecord,
			HOME: hostileHome,
			XDG_CONFIG_HOME: hostileXdg,
			...paneAndRunEnv,
			GIT_CONFIG_GLOBAL: hostileGlobal,
			GIT_CONFIG_SYSTEM: "/hostile/gitconfig",
		}),
		FACTORY_FULL_CHECK_HELD: "1",
	});

	const { code, signal } = await waitForExit(child);
	assert.equal(signal, null, `the check ends itself, got: ${output()}`);
	assert.equal(code, 0, `the check passes with its stand-in node: ${output()}`);

	const parent = (await waitForMarker(standIn.tmpdirRecord)).trim();
	const recorded = readFileSync(envRecord, "utf8");

	for (const name of Object.keys(paneAndRunEnv)) {
		assert.doesNotMatch(recorded, new RegExp(`^${name}=`, "m"), `${name} does not reach the check's tests`);
	}

	assert.match(recorded, /^GIT_CONFIG_SYSTEM=\/dev\/null$/m, "git does not read the system config in the check's tests");
	const globalLine = /^GIT_CONFIG_GLOBAL=(.*)$/m.exec(recorded)?.[1] ?? "";
	assert.ok(globalLine.startsWith(`${parent}/`), `git's global config is the check's own file inside the check's parent, got: ${globalLine}`);

	const gitRecordText = readFileSync(gitRecord, "utf8");
	assert.equal(gitRecordText, "Factory Test <factory-test@example.invalid>\n", `git under the check's own config adds and commits a .txt file in a fresh repo and the check's identity signs it, got: ${gitRecordText}`);
});

void test("scripts/check removes its parent when the check is ended by a signal, as Archon ends a Run", { timeout: 120_000 }, async () => {
	const standIn = checkStandIn();
	const { child, output } = spawnCheck(standIn, "hang");

	try {
		const parent = (await waitForMarker(standIn.tmpdirRecord)).trim();
		assert.ok(existsSync(join(parent, "factory-from-node")), "the tests are running under the check's parent");

		signalGroup(child, "SIGTERM");
		const { code } = await waitForExit(child);
		assert.equal(code, 143, `the check reports the termination that ended it: ${output()}`);
		assert.equal(existsSync(parent), false, "the ended check's parent is removed, not left for the next check to find");
	} finally {
		if (child.exitCode === null && child.signalCode === null) {signalGroup(child, "SIGKILL");}
	}
});

void test("the next scripts/check sweeps a parent left by a check killed outright and leaves a running check's parent alone", { timeout: 120_000 }, async () => {
	const standIn = checkStandIn();
	// A parent from a check whose process is gone (no process carries this pid), and one
	// from a check still running (this test process): the sweep takes the first, keeps the second.
	const deadParent = join(standIn.outerTmp, "factory-check-999999-seeded0");
	const liveParent = join(standIn.outerTmp, `factory-check-${process.pid}-seeded0`);
	mkdirSync(deadParent, { recursive: true });
	mkdirSync(liveParent, { recursive: true });
	writeFileSync(join(deadParent, "leftover"), "left by a killed check\n");
	writeFileSync(join(liveParent, "leftover"), "still in use\n");

	const first = spawnCheck(standIn, "hang");
	let killedParent: string;

	try {
		killedParent = (await waitForMarker(standIn.tmpdirRecord)).trim();
		assert.ok(existsSync(join(killedParent, "factory-from-node")), "the first check is running under its parent");

		signalGroup(first.child, "SIGKILL");
		await waitForExit(first.child);
		assert.ok(existsSync(killedParent), "a check killed outright cannot remove its parent: it is the next check's to sweep");

		const second = spawnCheck(standIn, "pass");
		const { code } = await waitForExit(second.child);
		assert.equal(code, 0, `the next check passes: ${second.output()}`);
		assert.equal(existsSync(killedParent), false, "the next check swept the killed check's parent at its start");
		assert.equal(existsSync(deadParent), false, "a seeded parent of a gone process is swept too");
		assert.equal(readFileSync(join(liveParent, "leftover"), "utf8"), "still in use\n", "a running check's parent is left alone, with its contents");
	} finally {
		if (first.child.exitCode === null && first.child.signalCode === null) {signalGroup(first.child, "SIGKILL");}
	}
});

void test("a check whose shell is killed outright keeps its folder and its stand-ins while its test runs on beside a second check, and the next check sweeps it once that test has ended", { timeout: 120_000 }, async () => {
	// Reproduced 2026-12-27: a test calling a stand-in once a second reached the stand-in 5
	// times, its check was killed with kill -9 on the shell alone, a second check started,
	// and the next 7 calls reached the real program behind the stand-in. Here the program
	// behind the stand-in on PATH is a second, recording stand-in — never a real one — so
	// every call after the second check is judged by which record it lands in. The first
	// check runs in a process group of its own, as Archon starts a check, so killing its
	// shell alone leaves its test running in that group.
	const standIn = checkStandIn();
	const holderDir = dirname(standIn.tmpdirRecord);
	const behindDir = join(holderDir, "behind");
	const standinLog = join(holderDir, "standin.log");
	const behindLog = join(holderDir, "behind.log");
	mkdirSync(behindDir, { recursive: true });
	writeFileSync(join(behindDir, "factory-pretend-cmd"), ["#!/bin/sh", String.raw`printf 'behind\n' >> ` + JSON.stringify(behindLog), ""].join("\n"), { mode: 0o755 });

	const first = startCheck({ ...standInEnv(standIn, "loop", { CHECK_STANDIN_LOG: standinLog, CHECK_BEHIND_DIR: behindDir }), FACTORY_FULL_CHECK_HELD: "1" });
	const shellPid = first.child.pid;
	assert.ok(shellPid, "the first check has a process id to kill and to name its parent");

	try {
		const killedParent = await waitForMarker(standIn.tmpdirRecord);
		assert.match(basename(killedParent), checkParentName, "the first check's tests ran under one parent named for the check shell");
		assert.ok(basename(killedParent).startsWith(`factory-check-${shellPid}-`), "the parent is named for the check shell's process");
		await waitForLogLines(standinLog, 2);
		assert.ok(existsSync(join(killedParent, "standins", "factory-pretend-cmd")), "the stand-in the test calls stands in the check's parent");
		const callsAtKill = logLines(standinLog).length;

		// The shell alone is killed outright, as in the trial: its test runs on in its group.
		const shellExit = waitForProcessExit(first.child);
		process.kill(shellPid, "SIGKILL");
		await shellExit;
		assert.ok(existsSync(killedParent), "a check killed outright cannot remove its parent: it is the next check's to sweep");

		const second = spawnCheck(standIn, "pass");
		const secondExit = await waitForExit(second.child);

		assert.equal(secondExit.code, 0, `the second check passes beside the killed one: ${second.output()}`);
		assert.ok(existsSync(killedParent), "the second check kept the killed check's parent while its test still runs");
		assert.ok(existsSync(join(killedParent, "standins", "factory-pretend-cmd")), "the stand-in itself still stands after the second check");
		await waitForLogLines(standinLog, callsAtKill + 2);
		assert.deepEqual(logLines(behindLog), [], "no call after the second check reached the stand-in behind the first");

		// Once the last process of the killed check has ended, the next check's start takes it.
		signalGroup(first.child, "SIGKILL");
		await waitUntil("the killed check's process group never emptied", () => !groupAlive(shellPid));

		const third = spawnCheck(standIn, "pass");
		const thirdExit = await waitForExit(third.child);

		assert.equal(thirdExit.code, 0, `the third check passes: ${third.output()}`);
		assert.equal(existsSync(killedParent), false, "the next check swept the killed check's parent once its last process had ended");
	} finally {
		signalGroup(first.child, "SIGKILL");
	}
});

void test("a test file that starts after its check's shell was killed uses the check's folder and makes no check parent inside it", { timeout: 120_000 }, async () => {
	// A test file starting under a killed check's $TMPDIR would, judging the dead shell
	// alone, make a check parent of its own inside the killed check's folder. The folder
	// counts as live while any process of the killed check's group runs — here the hanging
	// test the stand-in node stands for — so the test file uses that folder as its own.
	const standIn = checkStandIn();
	const first = spawnCheck(standIn, "hang");
	const shellPid = first.child.pid;
	assert.ok(shellPid, "the first check has a process id to kill");

	try {
		const killedParent = await waitForMarker(standIn.tmpdirRecord);
		assert.ok(existsSync(join(killedParent, "factory-from-node")), "the first check is running under its parent");

		const shellExit = waitForProcessExit(first.child);
		process.kill(shellPid, "SIGKILL");
		await shellExit;
		assert.ok(existsSync(killedParent), "a check killed outright cannot remove its parent");

		const marker = join(scratchDir("factory-scratch-test-"), "inside-killed-check.json");

		const result = runTestFile(killedParent, [
			`import { scratchDir } from ${JSON.stringify(join(root, "tests", "fixtures", "scratch.ts"))};`,
			'import { readdirSync, writeFileSync } from "node:fs";',
			'import { tmpdir } from "node:os";',
			'import { dirname } from "node:path";',
			"const dir = scratchDir(\"factory-scratch-child-\");",
			String.raw`writeFileSync(process.env.SCRATCH_MARKER, JSON.stringify({ tmp: tmpdir(), parent: dirname(dir), checkFolders: readdirSync(tmpdir()).filter((name) => name.startsWith("factory-check-")) }) + "\n");`,
			"",
		].join("\n"), { SCRATCH_MARKER: marker });

		assert.equal(result.status, 0, `the test file inside the killed check passes: ${result.stdout}${result.stderr}`);

		const recorded: unknown = JSON.parse(readFileSync(marker, "utf8"));

		if (!isInsideKilledCheck(recorded)) {assert.fail("the inside-killed-check marker holds its tmpdir, its parent and its check folders");}

		assert.equal(recorded.tmp, killedParent, "the test file's tmpdir is the killed check's folder");
		assert.equal(recorded.parent, killedParent, "the test file's scratch folders sit directly in the killed check's folder");
		assert.deepEqual(recorded.checkFolders, [], "the test file made no factory-check- folder inside the killed check's folder");
		assert.ok(existsSync(killedParent), "the killed check's folder still stands after the test file ends");
	} finally {
		signalGroup(first.child, "SIGKILL");
	}
});

void test("a check parent with nothing else in it, as an older branch makes, is kept while its process runs and swept when it does not, by scripts/check", { timeout: 120_000 }, async () => {
	const standIn = checkStandIn();
	const { owner, parent } = seedOlderParent(standIn.outerTmp);

	try {
		const kept = spawnCheck(standIn, "pass");
		const keptExit = await waitForExit(kept.child);
		assert.equal(keptExit.code, 0, `the check passes: ${kept.output()}`);
		assert.ok(existsSync(parent), "a parent whose process still runs is kept");

		owner.kill("SIGKILL");
		await waitForExit(owner);

		const swept = spawnCheck(standIn, "pass");
		const sweptExit = await waitForExit(swept.child);
		assert.equal(sweptExit.code, 0, `the check passes: ${swept.output()}`);
		assert.equal(existsSync(parent), false, "a parent whose process has gone is swept");
	} finally {
		owner.kill("SIGKILL");
	}
});

void test("the next scripts/check sweeps a direct factory folder that has stood six hours and leaves a fresh one alone", { timeout: 120_000 }, async () => {
	// The same stale-direct rule at the check shell's own start sweep: a folder from before
	// check parents (or a helper killed outright) carries no pid, so six hours untouched
	// is the line between work in flight and a leftover.
	const standIn = checkStandIn();
	const { stale, fresh } = seedStaleAndFreshFolders(standIn.outerTmp);

	const { child, output } = spawnCheck(standIn, "pass");
	const { code } = await waitForExit(child);
	assert.equal(code, 0, `the check passes: ${output()}`);
	assert.equal(existsSync(stale), false, "the direct factory folder stood six hours is swept at the check's start");
	assert.equal(readFileSync(join(fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct factory folder is left alone, with its contents");
});

void test("the next scripts/check removes an ended check's folder holding a folder with no permissions, and follows no link out of it", { timeout: 120_000 }, async () => {
	// The start sweep at an ended check's folder: a folder a killed check's test left with no
	// permissions, and a file inside it, go whole once the owner is given access again. A link
	// inside the locked folder names a folder outside the ended one, which keeps its
	// permissions and file.
	const standIn = checkStandIn();
	const deadParent = join(standIn.outerTmp, "factory-check-999999-seeded0");
	mkdirSync(deadParent, { recursive: true });
	const victim = join(dirname(standIn.tmpdirRecord), "victim");
	mkdirSync(victim, { recursive: true });
	writeFileSync(join(victim, "file"), "still outside\n");
	chmodSync(victim, 0o500);
	const locked = seedLockedFolder(deadParent, victim);

	try {
		const { child, output } = spawnCheck(standIn, "pass");
		const { code } = await waitForExit(child);
		assert.equal(code, 0, `the check passes: ${output()}`);
		assert.equal(existsSync(deadParent), false, "an ended check's folder holding a folder with no permissions is removed whole");
		assert.equal(statSync(victim).mode & 0o777, 0o500, "the folder a link inside the removed folder names keeps its permissions: no link is followed out of the folder removed");
		assert.equal(readFileSync(join(victim, "file"), "utf8"), "still outside\n", "the folder a link inside the removed folder names keeps its file");
	} finally {
		releaseLockedFolder(locked);

		if (existsSync(victim)) {chmodSync(victim, 0o755);}
	}
});

void test("scripts/check leaves nothing of a folder with no permissions held in its own parent when it ends", { timeout: 120_000 }, async () => {
	// The check's own parent at its end, through the trap: the stand-in node seeds a locked
	// folder in the parent the check gave its tests, and the ending check takes the whole
	// parent, locked folder included, rather than leaving it for the next check to fail on.
	const standIn = checkStandIn();
	let parent = "";

	try {
		const { child, output } = startCheck({ ...standInEnv(standIn, "pass", { CHECK_SEED_LOCKED: "1" }), FACTORY_FULL_CHECK_HELD: "1" });
		const { code } = await waitForExit(child);
		assert.equal(code, 0, `the check passes: ${output()}`);

		parent = (await waitForMarker(standIn.tmpdirRecord)).trim();
		assert.equal(existsSync(join(parent, "factory-seeded-locked", "locked")), false, "the locked folder seeded in the check's own parent is gone when the check ends");
		assert.equal(existsSync(parent), false, "the check's own parent is gone when the check ends");
	} finally {
		if (parent) {
			releaseLockedFolder(join(parent, "factory-seeded-locked", "locked"));
			rmSync(parent, { recursive: true, force: true });
		}
	}
});

void test("the next scripts/check removes a folder that has stood six hours holding a folder with no permissions, and leaves a fresh one as it is", { timeout: 120_000 }, async () => {
	// The six-hour sweep at the check's start, for a direct folder an ended bare test run
	// left: stood six hours and holding a locked folder, it goes whole; the same folder
	// fresh, its locked folder included, stands untouched.
	const standIn = checkStandIn();
	const { stale, fresh } = seedStaleAndFreshFolders(standIn.outerTmp);
	const lockedInStale = seedLockedFolder(stale);
	const lockedInFresh = seedLockedFolder(fresh);
	const sevenHoursAgo = new Date(Date.now() - 7 * 3_600_000);
	utimesSync(stale, sevenHoursAgo, sevenHoursAgo);

	try {
		const { child, output } = spawnCheck(standIn, "pass");
		const { code } = await waitForExit(child);
		assert.equal(code, 0, `the check passes: ${output()}`);
		assert.equal(existsSync(stale), false, "a folder stood six hours holding a folder with no permissions is removed whole at the check's start");
		assert.ok(existsSync(lockedInFresh), "a fresh folder holding a folder with no permissions is left standing");
		assert.equal(statSync(lockedInFresh).mode & 0o777, 0o000, "a fresh folder's locked folder keeps its permissions: the sweep does not touch what it does not take");
	} finally {
		releaseLockedFolder(lockedInStale);
		releaseLockedFolder(lockedInFresh);
	}
});

void test("the next scripts/check leaves a running check's folder holding a folder with no permissions as it is, permissions included", { timeout: 120_000 }, async () => {
	// A running check's parent is another check's live scratch: the sweep never looks inside
	// it, so a locked folder there keeps the exact permissions it had, compared before and after.
	const standIn = checkStandIn();
	const liveParent = join(standIn.outerTmp, `factory-check-${process.pid}-seeded0`);
	mkdirSync(liveParent, { recursive: true });
	const locked = seedLockedFolder(liveParent);
	const before = statSync(locked).mode & 0o777;

	try {
		const { child, output } = spawnCheck(standIn, "pass");
		const { code } = await waitForExit(child);
		assert.equal(code, 0, `the check passes: ${output()}`);
		assert.ok(existsSync(locked), "a running check's locked folder still stands after the next check starts");
		assert.equal(statSync(locked).mode & 0o777, before, "a running check's locked folder has the same permissions after as before: the sweep did not touch it");
	} finally {
		releaseLockedFolder(locked);
	}
});

void test("a scripts/check started inside a live check leaves that check's stale-stamped folders standing and sweeps beside it", { timeout: 120_000 }, async () => {
	// The failure of 2026-12-23 (fac-as77.139.1): the suite's checks run under one live
	// check parent, and a test copying the checkout into it with `rsync -a` gives the
	// copy the checkout's own stamp, over six hours old in a long-standing worktree.
	// The nested check tests/lint-check.test.ts starts inherits that parent as its
	// $TMPDIR, and its start sweep took the copy for a leftover while another test was
	// still copying into it, so finished work failed to land. A check never sweeps
	// inside a live check's folder: it steps out beside it, and sweeps there.
	const standIn = checkStandIn();
	const liveParent = join(standIn.outerTmp, `factory-check-${process.pid}-live0`);
	mkdirSync(liveParent, { recursive: true });
	const inside = seedStaleAndFreshFolders(liveParent);
	const beside = seedStaleAndFreshFolders(standIn.outerTmp);
	const deadParent = seedDeadParent(standIn.outerTmp);

	const { child, output } = spawnCheck(standIn, "pass", liveParent);
	const { code } = await waitForExit(child);

	assert.equal(code, 0, `the check passes: ${output()}`);
	assert.equal(readFileSync(join(inside.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the live check stands, with its contents: the nested check never swept inside its parent");
	assert.equal(readFileSync(join(inside.fresh, "leftover"), "utf8"), "still in use\n", "a fresh folder inside the live check stands too");
	assert.equal(existsSync(beside.stale), false, "a stale direct folder beside the live check is still swept at the check's start");
	assert.equal(readFileSync(join(beside.fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct folder beside the live check is left alone");
	assert.equal(existsSync(deadParent), false, "a dead check's parent beside the live check is still swept at the check's start");
});

void test("a scripts/check started inside two live checks leaves folders inside the outermost one standing and sweeps beside it", { timeout: 120_000 }, async () => {
	// A nested check's own parent sits inside the outer live check's parent, so $TMPDIR is
	// two live checks deep: stepping out only over the inner parent would sweep inside the
	// outer one. The sweep steps out of every live check above $TMPDIR and sweeps beside the
	// outermost, leaving folders in the outer parent — beside the inner one — standing too.
	const standIn = checkStandIn();
	const outerLive = join(standIn.outerTmp, `factory-check-${process.pid}-outer0`);
	const innerLive = join(outerLive, `factory-check-${process.pid}-inner0`);
	mkdirSync(innerLive, { recursive: true });
	const inside = seedStaleAndFreshFolders(innerLive);
	const between = seedStaleAndFreshFolders(outerLive);
	const beside = seedStaleAndFreshFolders(standIn.outerTmp);
	const deadParent = seedDeadParent(standIn.outerTmp);

	const { child, output } = spawnCheck(standIn, "pass", innerLive);
	const { code } = await waitForExit(child);

	assert.equal(code, 0, `the check passes: ${output()}`);
	assert.equal(readFileSync(join(inside.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the inner live check stands: the check never swept inside it");
	assert.equal(readFileSync(join(between.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the outer live check, beside the inner one, stands too: the check stepped out of both");
	assert.equal(existsSync(beside.stale), false, "a stale direct folder beside the outermost live check is still swept at the check's start");
	assert.equal(readFileSync(join(beside.fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct folder beside the outermost live check is left alone");
	assert.equal(existsSync(deadParent), false, "a dead check's parent beside the outermost live check is still swept at the check's start");
});

void test("a scripts/check started inside a live check with an ordinary folder between two live checks leaves folders inside the outermost one standing", { timeout: 120_000 }, async () => {
	// Stepping out stops at no folder that carries no live pid: an ordinary folder (or a dead
	// check's folder) between two live checks does not end the walk, because the folder beside
	// the inner check is still inside the outer live check's scratch.
	const standIn = checkStandIn();
	const outerLive = join(standIn.outerTmp, `factory-check-${process.pid}-outer0`);
	const ordinary = join(outerLive, "ordinary");
	const innerLive = join(ordinary, `factory-check-${process.pid}-inner0`);
	mkdirSync(innerLive, { recursive: true });
	const inside = seedStaleAndFreshFolders(innerLive);
	const between = seedStaleAndFreshFolders(ordinary);
	const inOuter = seedStaleAndFreshFolders(outerLive);
	const beside = seedStaleAndFreshFolders(standIn.outerTmp);
	const deadParent = seedDeadParent(standIn.outerTmp);

	const { child, output } = spawnCheck(standIn, "pass", innerLive);
	const { code } = await waitForExit(child);

	assert.equal(code, 0, `the check passes: ${output()}`);
	assert.equal(readFileSync(join(inside.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the inner live check stands: the check never swept inside it");
	assert.equal(readFileSync(join(between.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder in the ordinary folder beside the inner check stands: the walk continued past it to the outer live check");
	assert.equal(readFileSync(join(inOuter.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the outer live check stands too");
	assert.equal(existsSync(beside.stale), false, "a stale direct folder beside the outermost live check is still swept at the check's start");
	assert.equal(readFileSync(join(beside.fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct folder beside the outermost live check is left alone");
	assert.equal(existsSync(deadParent), false, "a dead check's parent beside the outermost live check is still swept at the check's start");
});

void test("importing the scratch helper inside a live check leaves that check's stale-stamped folders standing and sweeps beside it", () => {
	// The same rule at the helper's import sweep, for a bare `node --test` run whose
	// $TMPDIR a live check exported: stepping out beside the live parent is what keeps
	// a sibling test file's in-flight copy standing however old its stamp looks.
	const holder = holderOutsideLiveChecks();
	const outerTmp = join(holder, "tmp");
	const liveParent = join(outerTmp, `factory-check-${process.pid}-live0`);
	mkdirSync(liveParent, { recursive: true });
	const inside = seedStaleAndFreshFolders(liveParent);
	const beside = seedStaleAndFreshFolders(outerTmp);
	const deadParent = seedDeadParent(outerTmp);

	const result = importScratchHelper(liveParent);

	assert.equal(result.status, 0, `the next test file passes: ${result.stdout}${result.stderr}`);
	assert.equal(readFileSync(join(inside.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the live check stands, with its contents: importing the helper never swept inside its parent");
	assert.equal(readFileSync(join(inside.fresh, "leftover"), "utf8"), "still in use\n", "a fresh folder inside the live check stands too");
	assert.equal(existsSync(beside.stale), false, "a stale direct folder beside the live check is still swept when the helper is imported");
	assert.equal(readFileSync(join(beside.fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct folder beside the live check is left alone");
	assert.equal(existsSync(deadParent), false, "a dead check's parent beside the live check is still swept when the helper is imported");
});

void test("importing the scratch helper inside two live checks leaves folders inside the outermost one standing and sweeps beside it", () => {
	// The same two-level walk at the helper's import sweep: $TMPDIR two live checks deep is
	// inside the outer check's scratch, so beside the inner parent is still inside a live
	// check and the sweep steps out of both, sweeping only beside the outermost.
	const holder = holderOutsideLiveChecks();
	const outerTmp = join(holder, "tmp");
	const outerLive = join(outerTmp, `factory-check-${process.pid}-outer0`);
	const innerLive = join(outerLive, `factory-check-${process.pid}-inner0`);
	mkdirSync(innerLive, { recursive: true });
	const inside = seedStaleAndFreshFolders(innerLive);
	const between = seedStaleAndFreshFolders(outerLive);
	const beside = seedStaleAndFreshFolders(outerTmp);
	const deadParent = seedDeadParent(outerTmp);

	const result = importScratchHelper(innerLive);

	assert.equal(result.status, 0, `the next test file passes: ${result.stdout}${result.stderr}`);
	assert.equal(readFileSync(join(inside.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the inner live check stands: importing the helper never swept inside it");
	assert.equal(readFileSync(join(between.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the outer live check, beside the inner one, stands too: the sweep stepped out of both");
	assert.equal(existsSync(beside.stale), false, "a stale direct folder beside the outermost live check is still swept when the helper is imported");
	assert.equal(readFileSync(join(beside.fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct folder beside the outermost live check is left alone");
	assert.equal(existsSync(deadParent), false, "a dead check's parent beside the outermost live check is still swept when the helper is imported");
});

void test("importing the scratch helper inside a live check with an ordinary folder between two live checks leaves folders inside the outermost one standing", () => {
	// An ordinary folder between two live checks does not end the walk up from $TMPDIR: the
	// folder beside the inner check is still inside the outer live check's scratch, so the
	// sweep steps out past the ordinary folder too.
	const holder = holderOutsideLiveChecks();
	const outerTmp = join(holder, "tmp");
	const outerLive = join(outerTmp, `factory-check-${process.pid}-outer0`);
	const ordinary = join(outerLive, "ordinary");
	const innerLive = join(ordinary, `factory-check-${process.pid}-inner0`);
	mkdirSync(innerLive, { recursive: true });
	const inside = seedStaleAndFreshFolders(innerLive);
	const between = seedStaleAndFreshFolders(ordinary);
	const inOuter = seedStaleAndFreshFolders(outerLive);
	const beside = seedStaleAndFreshFolders(outerTmp);
	const deadParent = seedDeadParent(outerTmp);

	const result = importScratchHelper(innerLive);

	assert.equal(result.status, 0, `the next test file passes: ${result.stdout}${result.stderr}`);
	assert.equal(readFileSync(join(inside.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the inner live check stands: importing the helper never swept inside it");
	assert.equal(readFileSync(join(between.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder in the ordinary folder beside the inner check stands: the walk continued past it to the outer live check");
	assert.equal(readFileSync(join(inOuter.stale, "leftover"), "utf8"), "left by a killed check\n", "a stale-stamped folder inside the outer live check stands too");
	assert.equal(existsSync(beside.stale), false, "a stale direct folder beside the outermost live check is still swept when the helper is imported");
	assert.equal(readFileSync(join(beside.fresh, "leftover"), "utf8"), "still in use\n", "a fresh direct folder beside the outermost live check is left alone");
	assert.equal(existsSync(deadParent), false, "a dead check's parent beside the outermost live check is still swept when the helper is imported");
});

void test("a copy of an old tree made for a test never looks stale, not even while it is being filled, so no sweep can take it for a leftover", () => {
	// `rsync -a` gives the copy folder the source tree's own stamp, which in a
	// long-standing worktree is over six hours old (fac-as77.139.1), and it puts that
	// stamp on the top folder at the start of the copy: restamping after rsync returns
	// would leave the copy looking like a leftover for the whole time it is being filled,
	// which is when the nested check deleted one. A stand-in rsync first on PATH runs the
	// real one and writes down the top folder's stamp before it returns — before any
	// restamp after the copy could run — so a stamp that only turns fresh afterwards
	// fails here. The copy itself must never carry the old tree's time, in a bare
	// `node --test` run beside another check exactly as in a run through scripts/check,
	// because the helper that makes it always copies that way.
	const source = scratchDir("factory-old-tree-");
	writeFileSync(join(source, "marker"), "old tree\n");
	const sevenHoursAgo = new Date(Date.now() - 7 * 3_600_000);
	utimesSync(source, sevenHoursAgo, sevenHoursAgo);

	const realRsync = spawnSync("which", ["rsync"], { encoding: "utf8" });
	assert.equal(realRsync.status, 0, `the real rsync is found: ${realRsync.stdout}${realRsync.stderr}`);
	const bin = scratchDir("factory-rsync-bin-");
	const duringStamp = join(bin, "during-stamp.txt");
	writeFileSync(
		join(bin, "rsync"),
		[
			"#!/bin/sh",
			`${JSON.stringify(realRsync.stdout.trim())} "$@"`,
			"status=$?",
			"dest=",
			"for arg in \"$@\"; do dest=$arg; done",
			`stat -f '%m' "$dest" > ${JSON.stringify(duringStamp)}`,
			"exit $status",
			"",
		].join("\n"),
		{ mode: 0o755 },
	);

	const originalPath = process.env.PATH;
	process.env.PATH = `${bin}:${originalPath ?? ""}`;

	let copy: string;

	try {
		copy = unpackedCopy(source);
	} finally {
		process.env.PATH = originalPath;
	}

	const duringMs = Number(readFileSync(duringStamp, "utf8").trim()) * 1000;
	assert.ok(Date.now() - duringMs < 60_000, "the copy's top folder stamp was already fresh while the copy was being filled, before the copy returned: no sweep in that window takes it for a six-hour leftover");
	assert.equal(readFileSync(join(copy, "marker"), "utf8"), "old tree\n", "the copy holds the old tree's files");
	assert.ok(Date.now() - statSync(copy).mtimeMs < 60_000, "the copy's own stamp is fresh, not its old source tree's: no sweep takes it for a six-hour leftover");
});

/** Wait until a spawned check's merged output says `seen`, failing by deadline rather than hanging. */
const waitForOutput = async (output: () => string, seen: string): Promise<void> => {
	const deadline = Date.now() + 30_000;

	while (Date.now() < deadline) {
		if (output().includes(seen)) {return;}

		await waitBetweenPolls();
	}

	assert.fail(`the check never said: ${seen}\n${output()}`);
};

/** One scratch HOME whose Profile names `FULL_CHECKS=1`, registered for the file-end removal. */
const oneSlotHome = (): string => {
	const holder = holderOutsideLiveChecks();
	const home = join(holder, "home");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "profile"), "FULL_CHECKS=1\n");

	return home;
};

/** The stand-in node's recorded `--test` invocations, one line of arguments per run. */
const testRuns = (standIn: CheckStandIn): Array<string> =>
	existsSync(standIn.argsRecord) ? readFileSync(standIn.argsRecord, "utf8").split("\n").filter(Boolean) : [];

void test("scripts/check started by hand with its one slot held says it is waiting, runs no test until the slot frees, then runs once", { timeout: 120_000 }, async () => {
	// A scratch HOME with one full-check slot, held by a blocked bin/full-check: the
	// hand-started check takes no test run while it waits behind that slot, says it is
	// waiting, and runs its tests exactly once when the slot frees (fac-as77.139.15).
	const standIn = checkStandIn();
	const home = oneSlotHome();
	const holderDir = dirname(home);
	const log = join(holderDir, "holder.log");
	const release = join(holderDir, "release-holder");

	const holderChild = spawn(join(checkedRepo, "bin", "full-check"), ["holder check", `printf '%s\\n' 'start holder' >> '${log}'; while [ ! -f '${release}' ]; do sleep 0.05; done`], {
		cwd: standIn.outerTmp,
		env: { ...process.env, HOME: home, ARTIFACTS_DIR: "", WORKFLOW_ID: "run-holder" },
		stdio: ["ignore", "pipe", "pipe"],
	});

	const holderDone = waitForExit(holderChild);
	let hand: ReturnType<typeof spawnHandCheck> | undefined;

	try {
		const deadline = Date.now() + 30_000;

		while (!existsSync(log) || !readFileSync(log, "utf8").includes("start holder")) {
			assert.ok(Date.now() < deadline, "the holder never took the slot");

			await waitBetweenPolls();
		}

		// Started only once the holder holds the slot: started together, the hand
		// check could as easily win the slot and never wait at all.
		hand = spawnHandCheck(standIn, { HOME: home, ARTIFACTS_DIR: "" });

		assert.ok(hand, "the hand-started check was spawned");
		await waitForOutput(hand.output, "waiting for a free slot");
		assert.deepEqual(testRuns(standIn), [], "no test ran while the hand-started check waited for its slot");
		assert.equal(existsSync(standIn.tmpdirRecord), false, "the stand-in node was never reached while the check waited");

		writeFileSync(release, "");
		const { code, signal } = await waitForExit(hand.child);

		assert.equal(signal, null, `the hand-started check ends itself, got: ${hand.output()}`);
		assert.equal(code, 0, `the hand-started check passes once its slot frees: ${hand.output()}`);
		assert.match(hand.output(), /check passed/, "the check ran to its end after waiting");
		assert.equal(testRuns(standIn).length, 1, "the tests ran exactly once, after the slot freed");
	} finally {
		writeFileSync(release, "");

		if (hand && hand.child.exitCode === null && hand.child.signalCode === null) {signalGroup(hand.child, "SIGKILL");}

		await holderDone;
	}
});

void test("scripts/check run through bin/full-check takes one slot only and finishes with FULL_CHECKS=1", { timeout: 120_000 }, async () => {
	// With one slot on the Mac, a check that took a second slot would wait for itself
	// forever: finishing at all is the proof it took the one slot bin/full-check
	// holds, the mark on its environment sending scripts/check straight on
	// (fac-as77.139.15).
	const standIn = checkStandIn();
	const home = oneSlotHome();

	const env = standInEnv(standIn, "pass", { HOME: home, ARTIFACTS_DIR: "" });

	const child = spawn(join(checkedRepo, "bin", "full-check"), ["checks", "'" + join(checkedRepo, "scripts", "check") + "'"], {
		cwd: checkedRepo,
		detached: true,
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});

	let output = "";
	child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
	child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });

	try {
		const { code, signal } = await waitForExit(child);

		assert.equal(signal, null, `the check ends itself, got: ${output}`);
		assert.equal(code, 0, `the check passes on the one slot: ${output}`);
		assert.match(output, /check passed/, "the check ran to its end");
		assert.equal(testRuns(standIn).length, 1, "the tests ran exactly once under the one slot");
	} finally {
		if (child.exitCode === null && child.signalCode === null) {signalGroup(child, "SIGKILL");}
	}
});

void test("scripts/check started by hand with ARTIFACTS_DIR set leaves that folder unchanged, shows a failing test more than forty lines from the end, and exits nonzero", { timeout: 120_000 }, async () => {
	// Hand-started inside a Run, the check writes nothing to that Run's artifacts —
	// no saved output or pass record its own steps could take for theirs — and shows
	// its whole output, the early failure included, instead of the last forty lines
	// a Run's step is shown (fac-as77.139.15).
	const standIn = checkStandIn();
	const home = oneSlotHome();
	const artifacts = join(dirname(home), "artifacts");
	mkdirSync(artifacts, { recursive: true });
	writeFileSync(join(artifacts, "sentinel.txt"), "keep\n");

	const hand = spawnHandCheck(standIn, { HOME: home, ARTIFACTS_DIR: artifacts, CHECK_STUB_EXIT: "1" });

	try {
		const { code } = await waitForExit(hand.child);
		const shown = hand.output().split("\n").filter(Boolean);
		const failureAt = shown.findIndex((line) => line.includes("FAILURE the early failing test"));

		assert.notEqual(code, 0, `the failing check exits nonzero: ${hand.output()}`);
		assert.ok(failureAt >= 0, `the early failing test is shown in the whole output: ${hand.output()}`);
		assert.ok(shown.length - 1 - failureAt > 40, `the failing test stands more than forty lines from the end: ${shown.length - 1 - failureAt} lines follow it`);
		assert.deepEqual(readdirSync(artifacts), ["sentinel.txt"], "the hand-started check left the artifacts folder unchanged");
		assert.equal(readFileSync(join(artifacts, "sentinel.txt"), "utf8"), "keep\n", "what stood in the artifacts folder still stands, untouched");
	} finally {
		if (hand.child.exitCode === null && hand.child.signalCode === null) {signalGroup(hand.child, "SIGKILL");}
	}
});

void test("scripts/check passes node --test a concurrency of half the cores, at least two", { timeout: 120_000 }, async () => {
	// One whole check must not fill the Mac: the stand-in node reads back the
	// --test-concurrency value scripts/check passes, half this Mac's cores rounded
	// down and at least two. A stand-in sysctl names ten cores, so the expected value
	// is five on any Mac (fac-as77.139.15).
	const standIn = checkStandIn();
	writeFileSync(join(standIn.stubBin, "sysctl"), "#!/bin/sh\necho 10\n", { mode: 0o755 });
	const { child, output } = spawnCheck(standIn, "pass");
	const { code } = await waitForExit(child);

	assert.equal(code, 0, `the check passes with its stand-in node: ${output()}`);
	assert.equal(testRuns(standIn).length, 1, "the stand-in node was handed the tests once");

	const concurrency = /--test-concurrency=(\d+)/.exec(testRuns(standIn)[0]);

	assert.ok(concurrency, `node --test was handed a --test-concurrency: ${testRuns(standIn)[0]}`);
	assert.equal(Number(concurrency[1]), 5, "the concurrency is half of the ten cores");
});

/** A stand-in taskpolicy: it records the arguments it was handed, then runs them, exactly as the real one does after setting the clamp. */
const taskpolicyStandIn = (standIn: CheckStandIn): string => {
	const standInPath = join(standIn.stubBin, "taskpolicy");
	writeFileSync(standInPath, ["#!/bin/sh", String.raw`printf '%s\n' "$*" >> "$TASKPOLICY_RECORD"`, "[ \"$1\" = \"-c\" ] && shift 2", "exec \"$@\"", ""].join("\n"), { mode: 0o755 });

	return standInPath;
};

void test("scripts/check started by hand starts under taskpolicy -c utility", { timeout: 120_000 }, async () => {
	// Started by hand, the check runs itself through bin/full-check beside it, and the
	// helper starts it under the utility clamp: the stand-in taskpolicy records the
	// arguments it was handed, then runs them (fac-as77.139.16).
	const standIn = checkStandIn();
	const home = oneSlotHome();
	const record = join(dirname(home), "taskpolicy.log");
	const hand = spawnHandCheck(standIn, { HOME: home, ARTIFACTS_DIR: "", FACTORY_TASKPOLICY: taskpolicyStandIn(standIn), TASKPOLICY_RECORD: record });

	try {
		const { code, signal } = await waitForExit(hand.child);

		assert.equal(signal, null, `the hand-started check ends itself, got: ${hand.output()}`);
		assert.equal(code, 0, `the hand-started check passes under the clamp: ${hand.output()}`);
		assert.match(hand.output(), /check passed/, "the check ran to its end");
		const lines = readFileSync(record, "utf8").split("\n").filter(Boolean);
		assert.equal(lines.length, 1, "taskpolicy was asked to start the check once");
		assert.match(lines[0], /^-c utility /, "the check started under -c utility");
	} finally {
		if (hand.child.exitCode === null && hand.child.signalCode === null) {signalGroup(hand.child, "SIGKILL");}
	}
});

void test("scripts/check started by hand still runs where taskpolicy cannot be started", { timeout: 120_000 }, async () => {
	// An executable whose interpreter does not exist: starting it fails the way a missing
	// taskpolicy does, and the check runs plain (fac-as77.139.16).
	const standIn = checkStandIn();
	const home = oneSlotHome();
	const unstartable = join(standIn.stubBin, "taskpolicy");
	writeFileSync(unstartable, "#!/nonexistent/factory-taskpolicy-interpreter\nexit 0\n", { mode: 0o755 });
	const hand = spawnHandCheck(standIn, { HOME: home, ARTIFACTS_DIR: "", FACTORY_TASKPOLICY: unstartable });

	try {
		const { code, signal } = await waitForExit(hand.child);

		assert.equal(signal, null, `the hand-started check ends itself, got: ${hand.output()}`);
		assert.equal(code, 0, `the hand-started check passes plain: ${hand.output()}`);
		assert.match(hand.output(), /check passed/, "the check ran to its end plain");
	} finally {
		if (hand.child.exitCode === null && hand.child.signalCode === null) {signalGroup(hand.child, "SIGKILL");}
	}
});

/** Run scripts/check by hand against the stand-in node, closing its stdout after the
 * first chunk arrives, as a reader that closes early (`| head -1`) does. Stderr is
 * collected whole, so what the helper prints there after stdout closed is still read.
 * The stand-in prints far more than a pipe holds, so the check is still writing when
 * the reader goes and its writes meet the closed pipe (fac-as77.139.15). */
const spawnHandClosingEarly = (standIn: CheckStandIn, extraEnv: NodeJS.ProcessEnv) => {
	const child = spawn("sh", [join(checkedRepo, "scripts", "check")], {
		detached: true,
		env: standInEnv(standIn, "pass", extraEnv),
		stdio: ["ignore", "pipe", "pipe"],
	});

	let stderr = "";
	let firstChunk = "";
	child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
	child.stdout.once("data", (chunk: Buffer) => {
		firstChunk = chunk.toString();
		child.stdout?.destroy();
	});

	return { child, stderr: (): string => stderr, firstChunk: (): string => firstChunk };
};

/** A check started by hand that ends at `status`, its reader gone after the first chunk:
 * it ends itself at that status, with no error for the closed pipe and its summary on stderr. */
const expectQuietEarlyClose = async (status: number): Promise<void> => {
	const standIn = checkStandIn();
	const hand = spawnHandClosingEarly(standIn, { HOME: oneSlotHome(), ARTIFACTS_DIR: "", CHECK_STUB_EXIT: String(status), CHECK_STUB_LINES: "8000" });

	try {
		const { code, signal } = await waitForExit(hand.child);

		assert.ok(hand.firstChunk().length > 0, "the reader saw output before it closed");
		assert.equal(signal, null, `the check ends itself, got: ${hand.stderr()}`);
		assert.equal(code, status, `the check's own status passes through: ${hand.stderr()}`);
		assert.doesNotMatch(hand.stderr(), /Traceback|BrokenPipeError|Exception ignored/, "no error for the closed stdout stands on stderr, not even at exit");
		assert.match(hand.stderr(), /full-check: .* waited .* ran /, "the waited-and-ran summary is still printed after stdout closed");
	} finally {
		if (hand.child.exitCode === null && hand.child.signalCode === null) {signalGroup(hand.child, "SIGKILL");}
	}
};

// `scripts/check | head -1`: the helper's own later lines meet a closed stdout, and so
// does Python's flush at exit (fac-as77.139.15).
void test("a failing scripts/check started by hand whose reader closes early shows no error for the closed pipe and exits with the check's status", { timeout: 120_000 }, () => expectQuietEarlyClose(1));

void test("a passing scripts/check started by hand whose reader closes early shows no error for the closed pipe and exits with the check's status", { timeout: 120_000 }, () => expectQuietEarlyClose(0));

/** Run scripts/check by hand with one of its standard streams already closed — the
 * `scripts/check >&-` start, where the shell closes the stream before the check and
 * the bin/full-check it execs inherit the closed descriptor — collecting whichever
 * stream stays open. The closed stream is closed by the shell that execs the check,
 * so the check itself starts with no stream there at all, not one a reader closed
 * once output was already flowing (fac-as77.139.15). */
const spawnHandWithClosedStream = (standIn: CheckStandIn, extraEnv: NodeJS.ProcessEnv, closedStream: "stdout" | "stderr") => {
	const child = spawn("sh", ["-c", closedStream === "stdout" ? 'exec "$1" >&-' : 'exec "$1" 2>&-', "sh", join(checkedRepo, "scripts", "check")], {
		detached: true,
		env: standInEnv(standIn, "pass", extraEnv),
		stdio: ["ignore", closedStream === "stdout" ? "ignore" : "pipe", closedStream === "stderr" ? "ignore" : "pipe"],
	});

	let text = "";
	const openStream = closedStream === "stdout" ? child.stderr : child.stdout;
	openStream?.on("data", (chunk: Buffer) => { text += chunk.toString(); });

	return { child, text: (): string => text };
};

/** Wait for a spawned check to end, failing inside thirty seconds rather than hanging
 * the suite when it does not: a check that never ends holds its full-check slot the
 * whole time, which is the fault these deadlines exist to catch (fac-as77.139.15). */
const waitForExitWithin = async (child: ChildProcess, what: string): Promise<{ code: number | null; signal: NodeJS.Signals | null }> => {
	let timer: NodeJS.Timeout | undefined;

	const deadline = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => reject(new Error(`${what} did not end within 30 seconds`)), 30_000);
	});

	try {
		return await Promise.race([waitForExit(child), deadline]);
	} finally {
		if (timer) {clearTimeout(timer);}
	}
};

/** A check started by hand with no stdout and more output than a pipe holds, ending at
 * `status`: it runs to its end at that status with its timings on stderr, and the one slot
 * it held is free for the next check. */
const expectClosedStdoutStartToEnd = async (status: number): Promise<void> => {
	const standIn = checkStandIn();
	const home = oneSlotHome();
	const hand = spawnHandWithClosedStream(standIn, { HOME: home, ARTIFACTS_DIR: "", CHECK_STUB_EXIT: String(status), CHECK_STUB_LINES: "20000" }, "stdout");

	try {
		const { code, signal } = await waitForExitWithin(hand.child, "the check started with its stdout closed");

		assert.equal(signal, null, `the check ends itself, got: ${hand.text()}`);
		assert.equal(code, status, `the check's own status passes through: ${hand.text()}`);
		assert.doesNotMatch(hand.text(), /Traceback|AttributeError|BrokenPipeError|Exception ignored/, "no error for the closed stdout stands on stderr");
		assert.match(hand.text(), /full-check: .* waited .* ran /, "the timings line is still printed on stderr");
	} finally {
		if (hand.child.exitCode === null && hand.child.signalCode === null) {signalGroup(hand.child, "SIGKILL");}
	}

	const after = spawnHandCheck(standIn, { HOME: home, ARTIFACTS_DIR: "" });

	try {
		const { code, signal } = await waitForExitWithin(after.child, "the check started after the closed-stdout check");

		assert.equal(signal, null, `the following check ends itself, got: ${after.output()}`);
		assert.equal(code, 0, `a check started afterwards runs on the freed slot: ${after.output()}`);
		assert.match(after.output(), /check passed/, "the following check ran to its end");
		assert.equal(testRuns(standIn).length, 2, "the following check's tests ran on the slot the closed-stdout check freed");
	} finally {
		if (after.child.exitCode === null && after.child.signalCode === null) {signalGroup(after.child, "SIGKILL");}
	}
};

// `scripts/check >&-`: unless the helper gives itself a stream, nobody drains the check's
// pipe and the check holds its slot (fac-as77.139.15).
void test("a passing scripts/check started by hand with its stdout already closed runs to its end, keeps its status, prints its timings on stderr and frees its slot", { timeout: 120_000 }, () => expectClosedStdoutStartToEnd(0));

void test("a failing scripts/check started by hand with its stdout already closed runs to its end, keeps its status, prints its timings on stderr and frees its slot", { timeout: 120_000 }, () => expectClosedStdoutStartToEnd(1));

void test("a short passing scripts/check started by hand with its stderr already closed runs to its end and keeps its status", { timeout: 120_000 }, async () => {
	// `scripts/check 2>&-`, short output: bin/full-check starts with no stderr at
	// all, and settling that stream at the start lets the check run to its end at
	// its own status instead of ending in the helper's error over the missing
	// stream (fac-as77.139.15).
	const standIn = checkStandIn();
	const hand = spawnHandWithClosedStream(standIn, { HOME: oneSlotHome(), ARTIFACTS_DIR: "", CHECK_STUB_EXIT: "0" }, "stderr");

	try {
		const { code, signal } = await waitForExitWithin(hand.child, "the passing check started with its stderr closed");

		assert.equal(signal, null, `the check ends itself, got: ${hand.text()}`);
		assert.equal(code, 0, `the passing check's own status passes through: ${hand.text()}`);
		assert.doesNotMatch(hand.text(), /Traceback|AttributeError/, "no error for the closed stderr stands on stdout");
		assert.match(hand.text(), /check passed/, "the check ran to its end");
	} finally {
		if (hand.child.exitCode === null && hand.child.signalCode === null) {signalGroup(hand.child, "SIGKILL");}
	}
});
