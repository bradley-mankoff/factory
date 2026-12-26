/**
 * scripts/check runs the Factory's linter, so a lint break fails the Run that made it instead
 * of reaching a final review (fac-as77.44.4). A Run's worktree has no node_modules by default,
 * and the linter's config imports the pinned packages in package.json, so the check prepares
 * them through the shared-install helper (bin/shared-deps, fac-as77.129.1): the first check
 * in a project builds the shared install once per lockfile and links node_modules to it, a
 * later checkout with the same lockfile installs nothing, and a lockfile edited in the
 * checkout rekeys through the helper instead of reusing the old pins (fac-as77.129.2). The
 * seam is scripts/check itself, run the way a Run's recheck runs it: in a scratch git
 * checkout holding the real scripts/check, the real helper, the real .gitignore and a
 * package.json/package-lock.json pair, with a stub `npm` first on PATH that plays an install
 * by putting a stub oxlint in node_modules/.bin, recording the folder it ran in and what it
 * was asked for. The stub oxlint's own exit code is the lint verdict under test, so no test
 * here needs the network or the real lint packages.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

type ScratchCheck = {
	parentFolder: string;
	repo: string;
	stubBin: string;
	npmLog: string;
	lintLog: string;
	lintEnvLog: string;
	remove: () => void;
};

type Outcome = {
	status: number | null;
	stdout: string;
	stderr: string;
};

/** Runs git in a folder, failing with git's own words when git refuses. */
const git = (folder: string, ...args: Array<string>): string =>
	execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" });

/** Commits what is staged in a folder under the test identity. */
const commitStaged = (folder: string, message: string): void => {
	git(folder, "-c", "user.name=Factory Test", "-c", "user.email=factory-test@example.invalid", "commit", "-q", "-m", message);
};

/** An executable file holding `body`, so a stub script needs no second write-and-chmod pair at each site. */
const writeExecutable = (file: string, body: string): void => {
	writeFileSync(file, body);
	chmodSync(file, 0o755);
};

const packageJson = `{\n  "name": "scratch-project",\n  "private": true,\n  "dependencies": {\n    "stub-package": "1.0.0"\n  }\n}\n`;

/** The root lockfile pinning stub-package, at the version the literal names. */
const lockfile = (version: string): string =>
	`{\n  "name": "scratch-project",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "dependencies": {\n        "stub-package": "${version}"\n      }\n    },\n    "node_modules/stub-package": {\n      "version": "${version}"\n    }\n  }\n}\n`;

/**
 * One scratch checkout: the real scripts/check, bin/shared-deps and bin/full-check, the real .gitignore, and
 * a package.json/package-lock.json pair pinning stub-package at 1.0.0, with a stub npm first
 * on PATH and logs for where each install ran, what it was asked for, and what the stub
 * oxlint was asked to do. In a git repository (`inGit`, the default) the files are committed
 * under the test identity and the checkout has no node_modules, as a Run's fresh worktree has
 * none; outside one the same files stand as a plain folder. The stub npm's install puts the
 * stub oxlint, exiting with `lintExit`, where npm ci would put the real one.
 */
const makeScratch = (lintExit: number, inGit = true, repoName = "repo"): ScratchCheck => {
	const parentFolder = realpathSync(scratchDir("factory-lint-check-"));
	const repo = join(parentFolder, repoName);
	const stubBin = join(parentFolder, "bin");
	const npmLog = join(parentFolder, "npm.log");
	const lintLog = join(parentFolder, "lint.log");
	const lintEnvLog = join(parentFolder, "lint-env.log");
	const lintStub = join(parentFolder, "oxlint-stub");
	mkdirSync(join(repo, "scripts"), { recursive: true });
	mkdirSync(join(repo, "bin"), { recursive: true });
	mkdirSync(stubBin, { recursive: true });
	writeFileSync(join(repo, "scripts", "check"), readFileSync(join(root, "scripts", "check"), "utf8"));
	chmodSync(join(repo, "scripts", "check"), 0o755);
	writeFileSync(join(repo, "bin", "shared-deps"), readFileSync(join(root, "bin", "shared-deps"), "utf8"));
	chmodSync(join(repo, "bin", "shared-deps"), 0o755);
	writeFileSync(join(repo, "bin", "full-check"), readFileSync(join(root, "bin", "full-check"), "utf8"));
	chmodSync(join(repo, "bin", "full-check"), 0o755);
	cpSync(join(root, "bin", "factory_core"), join(repo, "bin", "factory_core"), { recursive: true, filter: (path) => !path.endsWith("__pycache__") });
	writeFileSync(join(repo, ".gitignore"), readFileSync(join(root, ".gitignore"), "utf8"));
	writeFileSync(join(repo, "package.json"), packageJson);
	writeFileSync(join(repo, "package-lock.json"), lockfile("1.0.0"));

	const lintBody = `#!/bin/sh\nprintf '%s\\n' "$*" >> '${lintLog}'\nprintf 'ownpath=<%s>\\n' "\${FACTORY_FULL_CHECK_OWN_PATH-}" >> '${lintEnvLog}'\nprintf 'the linter ran\\n'\nexit ${lintExit}\n`;

	writeExecutable(lintStub, lintBody);

	writeExecutable(
		join(stubBin, "npm"),
		`#!/bin/sh\nprintf '%s %s\\n' "$PWD" "$*" >> '${npmLog}'\nmkdir -p node_modules/.bin\ncp '${lintStub}' node_modules/.bin/oxlint\nchmod +x node_modules/.bin/oxlint\n`,
	);

	if (inGit) {
		git(parentFolder, "init", "-q", repo);
		git(repo, "add", ".");
		commitStaged(repo, "one");
	}

	return {
		parentFolder,
		repo,
		stubBin,
		npmLog,
		lintLog,
		lintEnvLog,
		remove: () => rmSync(parentFolder, { recursive: true, force: true }),
	};
};

/** The environment a check of the scratch repository starts in: the stub npm first on PATH,
 * and none of the full-check variables the suite's own check may carry. */
const scratchEnv = (scratch: ScratchCheck): NodeJS.ProcessEnv => {
	const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${scratch.stubBin}:${process.env.PATH ?? ""}` };

	delete env.FACTORY_FULL_CHECK_HELD;
	delete env.FACTORY_FULL_CHECK_BY_HAND;
	delete env.FACTORY_FULL_CHECK_OWN_PATH;

	return env;
};

const runCheckIn = (checkout: string, env: NodeJS.ProcessEnv): Outcome => {
	const result = spawnSync("sh", [join(checkout, "scripts", "check")], {
		cwd: checkout,
		encoding: "utf8",
		env,
	});

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

/** scripts/check run in a checkout of the scratch repository with the
 * FACTORY_FULL_CHECK_HELD mark bin/full-check sets on a check it runs, so the nested
 * check never waits for or takes one of this Mac's real full-check slots
 * (fac-as77.139.15). */
const runCheck = (scratch: ScratchCheck, checkout: string = scratch.repo): Outcome =>
	runCheckIn(checkout, { ...scratchEnv(scratch), FACTORY_FULL_CHECK_HELD: "1" });

/** scripts/check started by hand in the scratch repository, taking its slot under the
 * scratch HOME `home`, as a person starting the check takes one under their own. */
const runCheckByHand = (scratch: ScratchCheck, home: string): Outcome => runCheckIn(scratch.repo, { ...scratchEnv(scratch), HOME: home });

/** What a stub recorded in its log, or an empty string when it never ran. */
const logged = (log: string): string => (existsSync(log) ? readFileSync(log, "utf8") : "");

/** The installs the stub npm recorded, one line ("<folder it ran in> <args>") per call. */
const npmCalls = (scratch: ScratchCheck): Array<string> => logged(scratch.npmLog).split("\n").filter(Boolean);

/** Empties both stub logs, so a later run is judged only on what it records itself. */
const clearLogs = (scratch: ScratchCheck): void => {
	writeFileSync(scratch.npmLog, "");
	writeFileSync(scratch.lintLog, "");
};

/** The git common directory every worktree of the scratch repository shares, absolute. */
const gitCommonDir = (repo: string): string => {
	const common = git(repo, "rev-parse", "--git-common-dir").trim();

	return common.startsWith("/") ? common : join(repo, common);
};

/** The folder a checkout's node_modules link points at, read from the link itself. */
const linkedInstall = (checkout: string): string => readlinkSync(join(checkout, "node_modules"));

/** The shared-deps store under the git common directory every worktree of a checkout's repository shares. */
const sharedStore = (checkout: string): string => join(gitCommonDir(checkout), "shared-deps");

void test("scripts/check fails when the linter reports an error-level finding through the shared link", () => {
	const scratch = makeScratch(1);

	try {
		const outcome = runCheck(scratch);
		assert.notEqual(outcome.status, 0, "the check fails on a lint error instead of passing the Run");
		assert.doesNotMatch(outcome.stdout, /check passed/, "a check the linter failed never claims it passed");
		assert.equal(logged(scratch.lintLog).trim(), ".", "the linter reached through the shared link ran and its exit code is the verdict");
		assert.ok(lstatSync(join(scratch.repo, "node_modules")).isSymbolicLink(), "the linter ran through a link to the shared install, not a private copy");
	} finally {
		scratch.remove();
	}
});

void test("scripts/check passes on a clean lint in a fresh checkout, running the linter through the shared link with a clean git status", () => {
	const scratch = makeScratch(0);

	try {
		assert.equal(existsSync(join(scratch.repo, "node_modules")), false, "the fresh checkout starts with no dependency folder");

		const outcome = runCheck(scratch);
		assert.equal(outcome.status, 0, `a clean tree passes: ${outcome.stderr}`);
		assert.match(outcome.stdout, /check passed/, "the check reports its pass");
		assert.equal(logged(scratch.lintLog).trim(), ".", "the linter then lints the tree");

		const calls = npmCalls(scratch);
		assert.equal(calls.length, 1, "the check's first install runs exactly once");
		const store = sharedStore(scratch.repo);
		assert.ok(
			calls[0].startsWith(`${store}/`),
			"that install ran through the helper in the shared store under the git common directory, never privately in the checkout",
		);

		const nodeModulesLink = join(scratch.repo, "node_modules");
		assert.ok(lstatSync(nodeModulesLink).isSymbolicLink(), "the checkout's node_modules is a link to the shared install, so the worktree gained no dependency tree of its own");
		const sharedInstall = linkedInstall(scratch.repo);
		assert.ok(sharedInstall.startsWith(`${store}/`), "the link points at the shared install under the git common directory every worktree shares");
		assert.ok(existsSync(join(sharedInstall, ".bin", "oxlint")), "the shared install holds the installed linter the check ran");

		assert.equal(git(scratch.repo, "status", "--porcelain"), "", "git status stays clean in a checkout using the link");
	} finally {
		scratch.remove();
	}
});

void test("a second checkout of the same repository installs nothing and lints through the same shared install", () => {
	const scratch = makeScratch(0);

	try {
		assert.equal(runCheck(scratch).status, 0, "the first checkout's check passes");
		const firstInstall = linkedInstall(scratch.repo);
		clearLogs(scratch);

		const otherCheckout = join(scratch.parentFolder, "other-worktree");
		git(scratch.repo, "worktree", "add", "-q", "--detach", otherCheckout);

		const outcome = runCheck(scratch, otherCheckout);
		assert.equal(outcome.status, 0, `the second checkout's check passes: ${outcome.stderr}`);
		assert.match(outcome.stdout, /check passed/, "the second checkout reports its pass");
		assert.equal(logged(scratch.npmLog), "", "the second checkout recorded no install at all: the shared install was built once for the lockfile");
		assert.equal(logged(scratch.lintLog).trim(), ".", "the second checkout's linter ran through the link");
		assert.ok(lstatSync(join(otherCheckout, "node_modules")).isSymbolicLink(), "the second checkout's node_modules is a link, not a private copy");
		assert.equal(linkedInstall(otherCheckout), firstInstall, "both checkouts link to the same shared install");
		assert.equal(git(otherCheckout, "status", "--porcelain"), "", "git status stays clean in the second checkout using the link");
	} finally {
		scratch.remove();
	}
});

void test("scripts/check installs nothing on a later run in the same checkout", () => {
	const scratch = makeScratch(0);

	try {
		assert.equal(runCheck(scratch).status, 0, "the first run passes");
		const firstInstall = linkedInstall(scratch.repo);
		clearLogs(scratch);

		const outcome = runCheck(scratch);
		assert.equal(outcome.status, 0, `the later run passes: ${outcome.stderr}`);
		assert.equal(logged(scratch.npmLog), "", "npm never runs once the shared install stands for this lockfile");
		assert.equal(logged(scratch.lintLog).trim(), ".", "the installed linter lints the tree through the link");
		assert.equal(linkedInstall(scratch.repo), firstInstall, "the later run still links to the same shared install");
	} finally {
		scratch.remove();
	}
});

void test("a lockfile change in the checkout rekeys through the helper instead of reusing the old pins, and never installs over the link", () => {
	const scratch = makeScratch(0);

	try {
		assert.equal(runCheck(scratch).status, 0, "the first run passes on the original pins");
		const firstInstall = linkedInstall(scratch.repo);
		clearLogs(scratch);

		writeFileSync(join(scratch.repo, "package-lock.json"), lockfile("2.0.0"));

		const outcome = runCheck(scratch);
		assert.equal(outcome.status, 0, `the run on the changed lockfile passes: ${outcome.stderr}`);
		assert.equal(logged(scratch.lintLog).trim(), ".", "the linter ran on the rekeyed install");

		const calls = npmCalls(scratch);
		assert.equal(calls.length, 1, "the changed lockfile built exactly one new install");
		assert.ok(
			calls[0].startsWith(`${sharedStore(scratch.repo)}/`),
			"that install ran through the helper in the shared store, never as a private install over the standing link",
		);

		const secondInstall = linkedInstall(scratch.repo);
		assert.notEqual(secondInstall, firstInstall, "the checkout now links to the changed lockfile's shared install instead of reusing the old pins");
		assert.ok(existsSync(join(firstInstall, ".bin", "oxlint")), "the previous shared install's contents stay intact: no installer ran over the link that pointed at it");
		assert.ok(existsSync(join(secondInstall, ".bin", "oxlint")), "the new shared install holds the linter the check ran");
	} finally {
		scratch.remove();
	}
});

void test("scripts/check started by hand from a checkout whose path holds an apostrophe and a space runs its check", () => {
	// The hand start hands its own path to bin/full-check, which runs it through a
	// shell: a checkout at a path the shell would misparse (`it's a checkout`) must
	// still run, and the variable carrying the path must not reach the check's own
	// commands — the linter, the first of them, records it empty (fac-as77.139.15).
	const scratch = makeScratch(0, true, "it's a checkout");

	try {
		const home = join(scratch.parentFolder, "home");
		const outcome = runCheckByHand(scratch, home);

		assert.equal(outcome.status, 0, `the check runs by its apostrophe path: ${outcome.stdout}${outcome.stderr}`);
		assert.match(outcome.stdout, /check passed/, "the check ran to its end");
		assert.equal(logged(scratch.lintLog).trim(), ".", "the linter ran");
		assert.equal(logged(scratch.lintEnvLog), "ownpath=<>\n", "the variable carrying the check's own path did not reach the check's commands");
		assert.ok(existsSync(join(home, ".local", "share", "factory", "check-slots")), "the hand start took its slot through bin/full-check under the scratch HOME");
	} finally {
		scratch.remove();
	}
});

void test("where the helper steps aside outside a git repository, scripts/check keeps today's private install", () => {
	const scratch = makeScratch(0, false);

	try {
		const outcome = runCheck(scratch);
		assert.equal(outcome.status, 0, `a clean tree passes outside a git repository: ${outcome.stderr}`);
		assert.match(outcome.stdout, /check passed/, "the check reports its pass");
		assert.equal(logged(scratch.lintLog).trim(), ".", "the privately installed linter lints the tree");

		const calls = npmCalls(scratch);
		assert.equal(calls.length, 1, "the private install ran once where sharing does not fit");
		assert.ok(calls[0].startsWith(`${scratch.repo} ci`), "that private install ran in the checkout itself, the helper having built and linked nothing");

		const nodeModules = join(scratch.repo, "node_modules");
		assert.ok(lstatSync(nodeModules).isDirectory(), "node_modules is the checkout's own folder, no link left where no shared install can stand");
	} finally {
		scratch.remove();
	}
});
