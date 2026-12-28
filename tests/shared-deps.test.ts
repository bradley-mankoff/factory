/**
 * bin/shared-deps prepares one worktree's Node dependencies from a single shared install
 * per project and lockfile (fac-as77.129.1): the first worktree of a repository builds the
 * shared install once, every later worktree with the same lockfile links its node_modules
 * to that install and installs nothing, and where sharing does not fit the helper steps
 * aside with no link and no install, leaving today's private install to its caller. The
 * seam is the helper itself, run as a program in a scratch git repository with a stub npm
 * first on PATH that plays the install by putting a stub oxlint where a real install
 * would and recording what it was asked for, the same stand-in shape
 * tests/lint-check.test.ts uses for the Factory's own check. Tests assert externally
 * visible behaviour only: whether an install ran, what the worktree's node_modules holds
 * and points at, and whether git status stays clean. No test here needs the network or
 * the real dependency tree.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	symlinkSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const helper = join(root, "bin", "shared-deps");

/** Runs git in a folder, failing with git's own words when git refuses. */
const git = (folder: string, ...args: Array<string>): string =>
	execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" });

/** Commits what is staged in a folder under the test identity. */
const commitStaged = (folder: string, message: string): void => {
	git(folder, "-c", "user.name=Factory Test", "-c", "user.email=factory-test@example.invalid", "commit", "-q", "-m", message);
};

/** An executable file holding `body`, so a stub script needs no second write-and-chmod pair. */
const writeExecutable = (file: string, body: string): void => {
	writeFileSync(file, body);
	chmodSync(file, 0o755);
};

const packageJson = `{\n  "name": "scratch-project",\n  "private": true,\n  "dependencies": {\n    "stub-package": "1.0.0"\n  }\n}\n`;

/** The root lockfile pinning stub-package, at the version the literal names. */
const lockfile = (version: string): string =>
	`{\n  "name": "scratch-project",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "dependencies": {\n        "stub-package": "${version}"\n      }\n    },\n    "node_modules/stub-package": {\n      "version": "${version}"\n    }\n  }\n}\n`;

type Scratch = {
	dir: string;
	repo: string;
	stubBin: string;
	npmLog: string;
};

/**
 * One scratch git repository holding package.json and, when `pins` is named, a root
 * package-lock.json pinning stub-package at that version, committed so a linked worktree
 * carries the same files. A stub npm first on PATH records each call in npmLog and plays
 * an install by putting a stub oxlint in node_modules/.bin, where a real npm ci would put
 * the installed tool. `npmDelaySeconds` holds each stub install open, for a test that
 * races two prepares at one missing shared install.
 */
const makeScratch = (
	pins: string | null,
	npmDelaySeconds = 0,
	npmrc: string | null = null,
	npmCreatesNothing = false,
): Scratch => {
	const dir = realpathSync(scratchDir("factory-shared-deps-"));
	const repo = join(dir, "repo");
	const stubBin = join(dir, "stub-bin");
	const npmLog = join(dir, "npm.log");
	const lintStub = join(dir, "oxlint-stub");
	mkdirSync(repo, { recursive: true });
	mkdirSync(stubBin, { recursive: true });

	writeFileSync(join(repo, "package.json"), packageJson);

	if (pins !== null) {
		writeFileSync(join(repo, "package-lock.json"), lockfile(pins));
	}

	if (npmrc !== null) {
		writeFileSync(join(repo, ".npmrc"), npmrc);
	}

	writeFileSync(join(repo, "tracked.txt"), "tracked\n");

	writeExecutable(lintStub, "#!/bin/sh\nprintf 'the stub linter ran\\n'\nexit 0\n");

	const delay = npmDelaySeconds > 0 ? `sleep ${npmDelaySeconds}\n` : "";

	const createsNothing = npmCreatesNothing ? "exit 0\n" : "mkdir -p node_modules/.bin\n";

	const installsTool = npmCreatesNothing
		? ""
		: `cp '${lintStub}' node_modules/.bin/oxlint\nchmod +x node_modules/.bin/oxlint\nif [ -f .npmrc ]; then cp .npmrc node_modules/.npmrc-seen; fi\n`;

	writeExecutable(
		join(stubBin, "npm"),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> '${npmLog}'\n${delay}${createsNothing}${installsTool}`,
	);

	git(dir, "init", "-q", repo);
	git(repo, "add", ".");
	commitStaged(repo, "one");

	return { dir, repo, stubBin, npmLog };
};

type Outcome = {
	status: number | null;
	stdout: string;
	stderr: string;
};

/** bin/shared-deps run on a worktree, with the stub npm first on PATH. */
const prepare = (scratch: Scratch, worktree: string): Outcome => {
	const result = spawnSync(helper, [worktree], {
		encoding: "utf8",
		env: { ...process.env, PATH: `${scratch.stubBin}:${process.env.PATH ?? ""}` },
	});

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

/** bin/shared-deps started on a worktree without waiting, for a test that races two prepares. */
const prepareAsync = (scratch: Scratch, worktree: string): Promise<Outcome> =>
	new Promise((resolve, reject) => {
		const child = spawn(helper, [worktree], {
			env: { ...process.env, PATH: `${scratch.stubBin}:${process.env.PATH ?? ""}` },
		});

		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			stderr += chunk;
		});
		child.on("error", reject);
		child.on("close", (status) => resolve({ status, stdout, stderr }));
	});

/** How many installs the stub npm recorded, one log line per call it was asked to make. */
const installs = (scratch: Scratch): number =>
	existsSync(scratch.npmLog) ? readFileSync(scratch.npmLog, "utf8").split("\n").filter(Boolean).length : 0;

/** Whether anything stands at a path, the link itself included — existsSync follows a link and misses a broken one. */
const standsAt = (path: string): boolean => {
	try {
		lstatSync(path);

		return true;
	} catch {
		return false;
	}
};

/** The folder a worktree's node_modules link points at, read from the link itself. */
const linkedInstall = (worktree: string): string => readlinkSync(join(worktree, "node_modules"));

/** The git common directory every worktree of the scratch repository shares, absolute. */
const gitCommonDir = (repo: string): string => {
	const common = git(repo, "rev-parse", "--git-common-dir").trim();

	return common.startsWith("/") ? common : join(repo, common);
};

void test("a first prepare in a worktree with a root lockfile builds the shared install once and links node_modules to it, with a tool from the install runnable through the link", () => {
	const scratch = makeScratch("1.0.0");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the first prepare succeeds: ${outcome.stderr}`);
	assert.equal(installs(scratch), 1, "the shared install was built exactly once");

	const link = join(scratch.repo, "node_modules");
	assert.ok(lstatSync(link).isSymbolicLink(), "the worktree's node_modules is a link, not a private copy");
	const target = linkedInstall(scratch.repo);
	assert.ok(
		target.startsWith(`${gitCommonDir(scratch.repo)}/`),
		"the link points at the shared install under the git common directory every worktree shares",
	);
	assert.ok(existsSync(join(target, ".bin", "oxlint")), "the shared install holds the installed tool");

	const tool = spawnSync(join(link, ".bin", "oxlint"), ["."], { encoding: "utf8" });
	assert.equal(tool.status, 0, "a tool from the install runs through the link");
	assert.match(tool.stdout, /the stub linter ran/);
});

void test("a second worktree of the same repository with the same lockfile installs nothing and links to the same shared install", () => {
	const scratch = makeScratch("1.0.0");
	const other = join(scratch.dir, "other-worktree");

	assert.equal(prepare(scratch, scratch.repo).status, 0);
	git(scratch.repo, "worktree", "add", "-q", "--detach", other);

	const outcome = prepare(scratch, other);
	assert.equal(outcome.status, 0, `the second prepare succeeds: ${outcome.stderr}`);
	assert.equal(installs(scratch), 1, "the second worktree built nothing: the shared install was reused");
	assert.equal(
		linkedInstall(other),
		linkedInstall(scratch.repo),
		"both worktrees link to the same shared install",
	);
});

void test("a worktree whose lockfile differs gets a separate shared install for its pins and points at that one, leaving the first shared install intact", () => {
	const scratch = makeScratch("1.0.0");
	const other = join(scratch.dir, "other-worktree");

	assert.equal(prepare(scratch, scratch.repo).status, 0);
	const first = linkedInstall(scratch.repo);
	git(scratch.repo, "worktree", "add", "-q", "--detach", other);
	writeFileSync(join(other, "package-lock.json"), lockfile("2.0.0"));

	const outcome = prepare(scratch, other);
	assert.equal(outcome.status, 0, `the differing worktree's prepare succeeds: ${outcome.stderr}`);
	assert.equal(installs(scratch), 2, "the differing lockfile built its own shared install");

	const second = linkedInstall(other);
	assert.notEqual(second, first, "the differing lockfile points at a different shared install");
	assert.equal(linkedInstall(scratch.repo), first, "the first worktree still points at the first shared install");
	assert.ok(existsSync(join(first, ".bin", "oxlint")), "the first shared install's contents stay intact");
	assert.ok(existsSync(join(second, ".bin", "oxlint")), "the second shared install holds its own contents");
});

void test("a lockfile edited between prepares rekeys the worktree to a new shared install and removes the old link itself, never its target", () => {
	const scratch = makeScratch("1.0.0");

	assert.equal(prepare(scratch, scratch.repo).status, 0);
	const first = linkedInstall(scratch.repo);
	writeFileSync(join(scratch.repo, "package-lock.json"), lockfile("2.0.0"));

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the rekeying prepare succeeds: ${outcome.stderr}`);
	assert.equal(installs(scratch), 2, "the edited lockfile built a new shared install");

	const second = linkedInstall(scratch.repo);
	assert.notEqual(second, first, "the worktree now points at the new pins' shared install");
	assert.ok(
		existsSync(join(first, ".bin", "oxlint")),
		"the previous shared install's contents stay intact: rekeying removed the link itself, never its target",
	);
	assert.ok(existsSync(join(second, ".bin", "oxlint")), "the new shared install holds its contents");
});

void test("two prepares racing for one missing shared install install once in total", async () => {
	const scratch = makeScratch("1.0.0", 1);
	const other = join(scratch.dir, "other-worktree");

	git(scratch.repo, "worktree", "add", "-q", "--detach", other);

	const [first, second] = await Promise.all([
		prepareAsync(scratch, scratch.repo),
		prepareAsync(scratch, other),
	]);

	assert.equal(first.status, 0, `the first racing prepare succeeds: ${first.stderr}`);
	assert.equal(second.status, 0, `the second racing prepare succeeds: ${second.stderr}`);
	assert.equal(installs(scratch), 1, "the racing prepares built the missing shared install once in total");
	assert.equal(linkedInstall(other), linkedInstall(scratch.repo), "both prepares link to the one shared install");
});

void test("a worktree with no root lockfile gets no link and no install from the helper, and the helper still succeeds", () => {
	const scratch = makeScratch(null);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside and succeeds where sharing does not fit: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran without a root lockfile");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left for the caller to mistake for a private install");
});

void test("a folder with no git common directory gets no link and no install from the helper, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	const plain = join(scratch.dir, "plain-folder");
	mkdirSync(plain, { recursive: true });
	writeFileSync(join(plain, "package.json"), packageJson);
	writeFileSync(join(plain, "package-lock.json"), lockfile("1.0.0"));

	const outcome = prepare(scratch, plain);
	assert.equal(outcome.status, 0, `the helper steps aside outside a git repository: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran with no git common directory to hold the shared install");
	assert.equal(standsAt(join(plain, "node_modules")), false, "no link was left where no shared install can stand");
});

void test("the link never shows in git status, because the helper ensures the shared exclude covers it", () => {
	const scratch = makeScratch("1.0.0");

	assert.equal(prepare(scratch, scratch.repo).status, 0);
	assert.ok(lstatSync(join(scratch.repo, "node_modules")).isSymbolicLink(), "a link stands where git status looks");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "the shared exclude file the helper maintains keeps the link out of git status");
});

void test("removing a worktree leaves the shared install intact for its neighbours", () => {
	const scratch = makeScratch("1.0.0");
	const other = join(scratch.dir, "other-worktree");

	assert.equal(prepare(scratch, scratch.repo).status, 0);
	const shared = linkedInstall(scratch.repo);
	git(scratch.repo, "worktree", "add", "-q", "--detach", other);
	assert.equal(prepare(scratch, other).status, 0);
	assert.equal(linkedInstall(other), shared, "the neighbour reads the same shared install");

	git(scratch.repo, "worktree", "remove", other);
	assert.ok(
		existsSync(join(shared, ".bin", "oxlint")),
		"the shared install stays intact after its neighbour's worktree is removed: only the link went with it",
	);
	assert.ok(existsSync(join(scratch.repo, "node_modules", ".bin", "oxlint")), "the surviving worktree still runs its tools through the link");
});

void test("a shared exclude pre-seeded only with trailing-slash forms does not leave the link showing in git status", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(join(gitCommonDir(scratch.repo), "info", "exclude"), "node_modules/\n/node_modules/\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the prepare succeeds when the trailing-slash forms do not cover the link: ${outcome.stderr}`);
	assert.equal(installs(scratch), 1, "the shared install was built once");
	assert.ok(lstatSync(join(scratch.repo, "node_modules")).isSymbolicLink(), "a link stands where git status looks");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "the helper added a rule that matches a link, so the trailing-slash forms never let it show");
});

void test("a shared exclude pre-seeded with a later negation of node_modules does not leave the link showing in git status", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(join(gitCommonDir(scratch.repo), "info", "exclude"), "/node_modules\n!/node_modules\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the prepare succeeds when a later negation uncovered the link: ${outcome.stderr}`);
	assert.equal(installs(scratch), 1, "the shared install was built once");
	assert.ok(lstatSync(join(scratch.repo, "node_modules")).isSymbolicLink(), "a link stands where git status looks");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "the helper added an effective rule after the negation, so the link never shows");
});

void test("where the shared exclude file cannot cover the link, the helper steps aside with no link and no install rather than leaving the link standing", () => {
	const scratch = makeScratch("1.0.0");
	rmSync(join(gitCommonDir(scratch.repo), "info", "exclude"), { force: true });
	mkdirSync(join(gitCommonDir(scratch.repo), "info", "exclude"));

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside when the link cannot be kept out of git status: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran where the link could not be made invisible");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left standing for a private install to run over");
});

void test("a worktree whose root manifest names workspaces gets no link and no install from the helper, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package.json"),
		`{\n  "name": "scratch-project",\n  "private": true,\n  "workspaces": [\n    "packages/*"\n  ],\n  "dependencies": {\n    "stub-package": "1.0.0"\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a workspace root instead of failing it: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran for a workspace root, whose relative workspace links cannot survive sharing");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left for a workspace root, leaving today's private install to the caller");
});

void test("a root .npmrc stands in the folder the shared install is built in", () => {
	const scratch = makeScratch("1.0.0", 0, "registry=https://example.invalid/\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the prepare succeeds with a root .npmrc: ${outcome.stderr}`);
	assert.equal(installs(scratch), 1, "the shared install was built once");
	assert.equal(
		readFileSync(join(scratch.repo, "node_modules", ".npmrc-seen"), "utf8"),
		"registry=https://example.invalid/\n",
		"the stub npm saw the worktree's .npmrc in its build folder, so other root build context is not silently lost",
	);
});

void test("a root .npmrc edited between prepares rekeys the worktree to a new shared install", () => {
	const scratch = makeScratch("1.0.0", 0, "registry=https://one.example.invalid/\n");

	assert.equal(prepare(scratch, scratch.repo).status, 0);
	const first = linkedInstall(scratch.repo);
	writeFileSync(join(scratch.repo, ".npmrc"), "registry=https://two.example.invalid/\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the rekeying prepare succeeds: ${outcome.stderr}`);
	assert.equal(installs(scratch), 2, "the edited .npmrc built a new shared install: it is part of the key");
	assert.notEqual(linkedInstall(scratch.repo), first, "the worktree now points at the new .npmrc's shared install");
	assert.ok(existsSync(join(first, ".bin", "oxlint")), "the previous shared install's contents stay intact");
});

void test("a worktree whose manifest names a file: dependency gets no link and no install from the helper, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package.json"),
		`{\n  "name": "scratch-project",\n  "private": true,\n  "dependencies": {\n    "stub-package": "1.0.0",\n    "x-pkg": "file:vendor/x"\n  }\n}\n`,
	);
	writeFileSync(
		join(scratch.repo, "package-lock.json"),
		`{\n  "name": "scratch-project",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "dependencies": {\n        "stub-package": "1.0.0",\n        "x-pkg": "file:vendor/x"\n      }\n    },\n    "node_modules/stub-package": {\n      "version": "1.0.0"\n    },\n    "node_modules/x-pkg": {\n      "resolved": "vendor/x",\n      "link": true\n    },\n    "vendor/x": {\n      "name": "x-pkg",\n      "version": "1.0.0"\n    }\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a file: dependency instead of linking a broken shared install: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran for a file: dependency, whose relative link cannot survive the shared install");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left for a file: dependency, leaving today's private install to the caller");
});

void test("a worktree whose manifest names a portal: dependency gets no link and no install from the helper, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package.json"),
		`{\n  "name": "scratch-project",\n  "private": true,\n  "dependencies": {\n    "stub-package": "1.0.0",\n    "portal-pkg": "portal:../portal-pkg"\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a portal: dependency: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran for a portal: dependency");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left for a portal: dependency, leaving today's private install to the caller");
});

void test("a worktree whose manifest names a link: dependency gets no link and no install from the helper, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package.json"),
		`{\n  "name": "scratch-project",\n  "private": true,\n  "dependencies": {\n    "stub-package": "1.0.0",\n    "linked-pkg": "link:../linked-pkg"\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a link: dependency: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran for a link: dependency");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left for a link: dependency, leaving today's private install to the caller");
});

void test("a worktree whose lockfile carries a link entry gets no link and no install from the helper, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package-lock.json"),
		`{\n  "name": "scratch-project",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "dependencies": {\n        "stub-package": "1.0.0"\n      }\n    },\n    "node_modules/stub-package": {\n      "version": "1.0.0"\n    },\n    "node_modules/x-pkg": {\n      "resolved": "vendor/x",\n      "link": true\n    }\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a lockfile link entry: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran where the lockfile carries a link entry");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left where the lockfile carries a link entry, leaving today's private install to the caller");
});

void test("a shared exclude pre-seeded with a later broad negation steps aside under git's own verdict, with no link and no install", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(join(gitCommonDir(scratch.repo), "info", "exclude"), "/node_modules\n!*\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside when git does not ignore the link, rather than leaving it standing: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran where git would not keep the link out of git status");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left standing for a private install to run over");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "git status stays clean where the helper stepped aside");
});

void test("a tracked .gitignore negation that outranks the shared exclude steps aside under git's own verdict, with no link and no install", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(join(scratch.repo, ".gitignore"), "!/node_modules\n");
	git(scratch.repo, "add", ".gitignore");
	commitStaged(scratch.repo, "negate node_modules");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside when a tracked .gitignore outranks the shared exclude and git does not ignore the link: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran where git would not keep the link out of git status");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left standing for a private install to run over");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "git status stays clean where the helper stepped aside");
});

void test("a BOM-encoded manifest naming workspaces steps aside with no link and no install, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package.json"),
		`\ufeff{\n  "name": "scratch-project",\n  "private": true,\n  "workspaces": [\n    "packages/*"\n  ],\n  "dependencies": {\n    "stub-package": "1.0.0"\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a BOM-encoded workspace manifest instead of failing it: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran for a BOM-encoded workspace manifest");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left for a BOM-encoded workspace manifest, leaving today's private install to the caller");
});

void test("a BOM-encoded manifest and lockfile with no local dependency still build the shared install once and link to it", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(join(scratch.repo, "package.json"), `\ufeff${packageJson}`);
	writeFileSync(join(scratch.repo, "package-lock.json"), `\ufeff${lockfile("1.0.0")}`);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `a BOM-encoded ordinary project prepares successfully: ${outcome.stderr}`);
	assert.equal(installs(scratch), 1, "the shared install was built once for a BOM-encoded ordinary project, which npm ci accepts privately");
	assert.ok(lstatSync(join(scratch.repo, "node_modules")).isSymbolicLink(), "the BOM-encoded ordinary project's node_modules links to the shared install");
});

void test("a BOM-encoded manifest naming a file: dependency steps aside with no link and no install", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package.json"),
		`\ufeff{\n  "name": "scratch-project",\n  "private": true,\n  "dependencies": {\n    "stub-package": "1.0.0",\n    "x-pkg": "file:vendor/x"\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a BOM-encoded file: dependency: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran for a BOM-encoded file: dependency");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left for a BOM-encoded file: dependency");
});

void test("a manifest that cannot be read as JSON steps aside with no link and no install, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(join(scratch.repo, "package.json"), "{ this is not json\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside on an unreadable manifest rather than guessing or crashing: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran on an unreadable manifest");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left on an unreadable manifest, leaving today's private install to judge it");
});

void test("a worktree whose lockfile alone carries a file: spec gets no link and no install from the helper, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package-lock.json"),
		`{\n  "name": "scratch-project",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "dependencies": {\n        "stub-package": "1.0.0",\n        "x-pkg": "file:vendor/x"\n      }\n    },\n    "node_modules/stub-package": {\n      "version": "1.0.0"\n    },\n    "node_modules/x-pkg": {\n      "version": "1.0.0"\n    }\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a file: spec the lockfile alone carries: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran for a lockfile file: spec");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left for a lockfile file: spec");
});

void test("a shared exclude pre-seeded with a later node_modules negation steps aside under git's own verdict, with no link and no install", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(join(gitCommonDir(scratch.repo), "info", "exclude"), "/node_modules\n!node_modules*\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside when a later negation leaves the link unignored: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran where git would not keep the link out of git status");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left standing for a private install to run over");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "git status stays clean where the helper stepped aside");
});

void test("a lockfile that cannot be read as JSON steps aside with no link and no install, and the helper still succeeds", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(join(scratch.repo, "package-lock.json"), "{ this is not json\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside on an unreadable lockfile rather than guessing or crashing: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran on an unreadable lockfile");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left on an unreadable lockfile, leaving today's private install to judge it");
});

void test("the helper runs under the stock macOS Python when that interpreter stands", (t) => {
	const stockPython = "/usr/bin/python3";

	if (!existsSync(stockPython)) {return t.skip("no stock /usr/bin/python3 stands on this Mac");}

	const scratch = makeScratch("1.0.0");

	const result = spawnSync(stockPython, [helper, scratch.repo], {
		encoding: "utf8",
		env: { ...process.env, PATH: `${scratch.stubBin}:${process.env.PATH ?? ""}` },
	});

	assert.equal(result.status, 0, `the helper runs to a finish under the stock interpreter sibling helpers run under: ${result.stderr}`);
	assert.equal(installs(scratch), 1, "the stock interpreter built the shared install once");
	assert.ok(lstatSync(join(scratch.repo, "node_modules")).isSymbolicLink(), "the stock interpreter linked node_modules to it");
});

void test("with no worktree named, the helper prepares the folder it runs in", () => {
	const scratch = makeScratch("1.0.0");

	const result = spawnSync(helper, [], {
		cwd: scratch.repo,
		encoding: "utf8",
		env: { ...process.env, PATH: `${scratch.stubBin}:${process.env.PATH ?? ""}` },
	});

	assert.equal(result.status, 0, `preparing the current folder succeeds: ${result.stderr}`);
	assert.equal(installs(scratch), 1, "the current folder's shared install was built");
	assert.ok(lstatSync(join(scratch.repo, "node_modules")).isSymbolicLink(), "the current folder's node_modules links to it");
});

/** The JSON text of `leaf` wrapped in `depth` nested objects, each holding the next under "a". */
const deeplyNested = (leaf: string, depth = 3000): string => {
	let document = leaf;

	for (let level = 0; level < depth; level++) {
		document = `{"a": ${document}}`;
	}

	return document;
};

void test("stepping aside in a worktree with no root lockfile leaves a foreign node_modules link exactly as it found it", () => {
	const scratch = makeScratch(null);
	const outside = join(scratch.dir, "outside-install");
	mkdirSync(outside, { recursive: true });
	writeFileSync(join(outside, "keep.txt"), "keep\n");
	symlinkSync(outside, join(scratch.repo, "node_modules"));

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside and succeeds with no root lockfile: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran without a root lockfile");
	assert.equal(
		linkedInstall(scratch.repo),
		outside,
		"a link the helper does not own still points where it pointed: stepping aside removes only a link into the shared install",
	);
	assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "keep\n", "the folder the foreign link points at is untouched");
});

void test("stepping aside leaves a tracked node_modules link exactly as it found it, with no install and git left clean of it", () => {
	const scratch = makeScratch("1.0.0");
	const outside = join(scratch.dir, "tracked-outside");
	mkdirSync(outside, { recursive: true });
	writeFileSync(join(outside, "keep.txt"), "keep\n");
	symlinkSync(outside, join(scratch.repo, "node_modules"));
	git(scratch.repo, "add", "node_modules");
	commitStaged(scratch.repo, "track the link");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a tracked node_modules link instead of replacing it: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran where node_modules is tracked content the helper must not touch");
	assert.equal(linkedInstall(scratch.repo), outside, "the tracked link still points where it pointed");
	assert.doesNotMatch(git(scratch.repo, "status", "--porcelain"), /node_modules/, "the tracked link is neither deleted nor replaced, so git status stays clean of it");
});

void test("a deeply nested manifest steps aside with no link and no install instead of crashing the helper", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package.json"),
		`{\n  "name": "scratch-project",\n  "private": true,\n  "deep": ${deeplyNested('"file:vendor/x"')}\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside on a deeply nested manifest rather than dying with a traceback: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran on a deeply nested manifest naming a local dependency");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left on a deeply nested manifest");
});

void test("a deeply nested lockfile steps aside with no link and no install instead of crashing the helper", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(
		join(scratch.repo, "package-lock.json"),
		`{\n  "name": "scratch-project",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {\n      "deep": ${deeplyNested('{"link": true}')}\n    }\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside on a deeply nested lockfile rather than dying with a traceback: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran on a deeply nested lockfile carrying a link entry");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "no link was left on a deeply nested lockfile");
});

void test("stepping aside after the lockfile disappears removes the shared link the helper made and leaves the shared install intact", () => {
	const scratch = makeScratch("1.0.0");

	assert.equal(prepare(scratch, scratch.repo).status, 0);
	const first = linkedInstall(scratch.repo);
	rmSync(join(scratch.repo, "package-lock.json"));

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside once the lockfile is gone: ${outcome.stderr}`);
	assert.equal(installs(scratch), 1, "no further install ran after the lockfile disappeared");
	assert.equal(standsAt(join(scratch.repo, "node_modules")), false, "the managed link was removed, so no private installer can run over the shared install");
	assert.ok(existsSync(join(first, ".bin", "oxlint")), "the shared install the removed link pointed at stays intact for its neighbours");
});

void test("stepping aside for a workspace manifest leaves a tracked node_modules link exactly as it found it", () => {
	const scratch = makeScratch("1.0.0");
	const outside = join(scratch.dir, "tracked-workspace-outside");
	mkdirSync(outside, { recursive: true });
	writeFileSync(join(outside, "keep.txt"), "keep\n");
	symlinkSync(outside, join(scratch.repo, "node_modules"));
	git(scratch.repo, "add", "node_modules");
	commitStaged(scratch.repo, "track the link");
	writeFileSync(
		join(scratch.repo, "package.json"),
		`{\n  "name": "scratch-project",\n  "private": true,\n  "workspaces": [\n    "packages/*"\n  ],\n  "dependencies": {\n    "stub-package": "1.0.0"\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside for a workspace root: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran for a workspace root");
	assert.equal(linkedInstall(scratch.repo), outside, "the tracked link still points where it pointed");
	assert.doesNotMatch(git(scratch.repo, "status", "--porcelain"), /node_modules/, "the tracked link was not deleted, so git status shows no deletion of it");
});

void test("a standing private install under a dir-only last rule is left exactly as found when git would not ignore the link", () => {
	const scratch = makeScratch("1.0.0");
	writeFileSync(join(scratch.repo, ".gitignore"), "!/node_modules\nnode_modules/\n");
	git(scratch.repo, "add", ".gitignore");
	commitStaged(scratch.repo, "negate then dir-only ignore node_modules");
	const privateInstall = join(scratch.repo, "node_modules");
	mkdirSync(join(privateInstall, ".bin"), { recursive: true });
	writeExecutable(join(privateInstall, ".bin", "oxlint"), "#!/bin/sh\nprintf 'the private linter ran\\n'\nexit 0\n");
	writeFileSync(join(privateInstall, "keep.txt"), "keep\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the helper steps aside before destroying a standing private install git would not ignore as a link: ${outcome.stderr}`);
	assert.equal(installs(scratch), 0, "no install ran where git would not keep the link out of git status");
	assert.ok(lstatSync(privateInstall).isDirectory() && !lstatSync(privateInstall).isSymbolicLink(), "no link stands where the private install stood: the folder is the private install exactly as found");
	assert.equal(readFileSync(join(privateInstall, "keep.txt"), "utf8"), "keep\n", "the private install's contents are preserved untouched");
	assert.ok(existsSync(join(privateInstall, ".bin", "oxlint")), "the private install's tool still stands in it");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "git status stays clean: the directory-only rule covers the standing folder, and no link was left showing");
});

void test("a standing private install is replaced by the link where git ignores node_modules as a link", () => {
	const scratch = makeScratch("1.0.0");
	const privateInstall = join(scratch.repo, "node_modules");
	mkdirSync(privateInstall, { recursive: true });
	writeFileSync(join(privateInstall, "keep.txt"), "keep\n");

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `the prepare succeeds over a standing private install where the link is ignored: ${outcome.stderr}`);
	assert.equal(installs(scratch), 1, "the shared install was built once");
	assert.ok(lstatSync(privateInstall).isSymbolicLink(), "the standing private install was replaced by a link to the shared install once git's verdict for the link was in");
	assert.ok(existsSync(join(privateInstall, ".bin", "oxlint")), "a tool from the shared install runs through the link where the private install stood");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "the link never shows in git status");
});

void test("a lockfile naming no dependencies publishes an empty shared install when a successful install creates no node_modules", () => {
	const scratch = makeScratch("1.0.0", 0, null, true);
	writeFileSync(join(scratch.repo, "package.json"), `{\n  "name": "scratch-project",\n  "private": true\n}\n`);
	writeFileSync(
		join(scratch.repo, "package-lock.json"),
		`{\n  "name": "scratch-project",\n  "lockfileVersion": 3,\n  "packages": {\n    "": {}\n  }\n}\n`,
	);

	const outcome = prepare(scratch, scratch.repo);
	assert.equal(outcome.status, 0, `a successful install that creates no node_modules publishes an empty install instead of failing the caller: ${outcome.stderr}`);
	assert.equal(installs(scratch), 1, "the empty shared install was built exactly once");

	const link = join(scratch.repo, "node_modules");
	assert.ok(lstatSync(link).isSymbolicLink(), "the worktree's node_modules links to the empty shared install");
	const target = linkedInstall(scratch.repo);
	assert.ok(target.startsWith(`${gitCommonDir(scratch.repo)}/`), "the empty install stands in the shared store under the git common directory");
	assert.ok(existsSync(join(link, ".shared-deps-complete")), "the empty install was published as complete, so a later prepare reuses it instead of rebuilding");

	const second = prepare(scratch, scratch.repo);
	assert.equal(second.status, 0, `a second prepare of the empty install succeeds: ${second.stderr}`);
	assert.equal(installs(scratch), 1, "the published empty install was reused: nothing installed again");
	assert.equal(linkedInstall(scratch.repo), target, "the second prepare still links to the same empty shared install");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "the link to the empty install never shows in git status");
});

void test("two prepares racing on the same worktree both succeed, install once in total, and leave the correct link with clean git status", async () => {
	const scratch = makeScratch("1.0.0", 1);
	const privateInstall = join(scratch.repo, "node_modules");
	mkdirSync(privateInstall, { recursive: true });
	writeFileSync(join(privateInstall, "keep.txt"), "keep\n");

	for (let folder = 0; folder < 10; folder++) {
		mkdirSync(join(privateInstall, `pkg-${folder}`), { recursive: true });

		for (let file = 0; file < 20; file++) {
			writeFileSync(join(privateInstall, `pkg-${folder}`, `file-${file}.txt`), "private\n");
		}
	}

	const [first, second] = await Promise.all([
		prepareAsync(scratch, scratch.repo),
		prepareAsync(scratch, scratch.repo),
	]);

	assert.equal(first.status, 0, `the first same-worktree racing prepare succeeds: ${first.stderr}`);
	assert.equal(second.status, 0, `the second same-worktree racing prepare succeeds instead of dying on its rival's removal of the standing install: ${second.stderr}`);
	assert.equal(installs(scratch), 1, "the racing prepares built the missing shared install once in total");

	const link = join(scratch.repo, "node_modules");
	assert.ok(lstatSync(link).isSymbolicLink(), "the standing private install was replaced by one link both prepares agree on");
	assert.ok(existsSync(join(link, ".bin", "oxlint")), "a tool from the shared install runs through the link after the race");

	const status = git(scratch.repo, "status", "--porcelain");
	assert.doesNotMatch(status, /node_modules/, "git status stays clean after the same-worktree race: no link and no probe or fresh-link litter shows");
});

void test("a full check in a fresh worktree has the project's locked dependencies, and says how long they took", () => {
	const scratch = makeScratch("1.0.0");
	const fresh = join(scratch.dir, "fresh-worktree");
	git(scratch.repo, "worktree", "add", "-q", "--detach", fresh);

	const check = (folder: string): Outcome => {
		const result = spawnSync(join(root, "bin", "full-check"), ["checks", "node_modules/.bin/oxlint . && git status --porcelain"], {
			cwd: folder,
			encoding: "utf8",
			env: { PATH: `${scratch.stubBin}:${process.env.PATH ?? ""}`, HOME: join(scratch.dir, "home"), ARTIFACTS_DIR: scratch.dir },
		});

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	};

	const first = check(fresh);
	assert.equal(first.status, 0, first.stdout);
	assert.match(first.stdout, /installed the project's locked dependencies in \d+ seconds/);
	assert.match(first.stdout, /the stub linter ran/);
	assert.doesNotMatch(first.stdout, /\?\? node_modules/, "and nothing untracked stands beside the work");
	assert.doesNotMatch(check(fresh).stdout, /installed/, "once they stand there is nothing to install");
	assert.equal(installs(scratch), 1);

	const other = makeScratch(null);
	assert.notEqual(check(other.repo).status, 0);
	assert.equal(installs(other), 0, "a project with no lockfile is left alone");
});

void test("a Bead check has the project's locked dependencies in a fresh worktree too", () => {
	const scratch = makeScratch("1.0.0");
	const fresh = join(scratch.dir, "fresh-worktree");
	git(scratch.repo, "worktree", "add", "-q", "--detach", fresh);

	const result = spawnSync(join(root, "bin", "run-check"), ["recheck"], {
		cwd: fresh,
		encoding: "utf8",
		env: { PATH: `${scratch.stubBin}:${process.env.PATH ?? ""}`, HOME: join(scratch.dir, "home"), ARTIFACTS_DIR: scratch.dir, FACTORY_BASE_BRANCH: "main", FACTORY_CHECK: "false", FACTORY_BEAD_CHECK: "node_modules/.bin/oxlint ." },
	});

	assert.equal(result.status, 0, result.stdout);
	assert.match(result.stdout, /the stub linter ran/);
});
