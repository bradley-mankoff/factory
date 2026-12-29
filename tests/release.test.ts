/**
 * scripts/release cuts a Factory release: a named version of the Factory that the
 * one-command installer and factory update fetch (fac-y6zb.5). The seam is the command in a
 * scratch repo with a stand-in `gh` at the GitHub edge: a real git repo with a bare remote
 * as origin, a committed scripts/check that passes or fails as a file outside the repo
 * says, and a stand-in `gh` that writes down how it was called. Nothing here looks inside
 * scripts/release.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const release = join(root, "scripts", "release");

const git = (repo: string, args: Array<string>, env?: NodeJS.ProcessEnv) =>
	execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", env });

type Scratch = {
	dir: string;
	repo: string;
	remote: string;
	outcome: string;
	ghLog: string;
	/** Whether the scratch repo's check ran. */
	checkRan: () => boolean;
	/** Run the release script in the scratch repo, the way the maintainer runs it. */
	release: (args: Array<string>) => { status: number | null; stdout: string; stderr: string };
	/** The tags on the scratch repo and on its remote. */
	tags: () => { local: string; remote: string };
	/** What the stand-in `gh` was called with, one line per call. */
	ghCalls: () => string;
	remove: () => void;
};

/**
 * One scratch repo: a clean repo on main with its upstream pushed to a bare remote beside
 * it, a committed scripts/check that passes when the outcome file outside the repo says
 * `pass` and fails otherwise, and a stand-in `gh` on PATH that writes down each call. The
 * outcome file lives outside the repo so a failing check never means a dirty tree.
 */
const makeScratch = (): Scratch => {
	const dir = scratchDir("factory-release-");
	const repo = join(dir, "factory");
	const remote = join(dir, "remote.git");
	const bin = join(dir, "bin");
	const outcome = join(dir, "check-outcome");
	const ghLog = join(dir, "gh.log");
	mkdirSync(bin, { recursive: true });
	writeFileSync(outcome, "pass\n");
	// The stand-in for the GitHub command line tool, at the edge: it writes down how it
	// was called and succeeds, so the test reads the release it was asked to publish.
	writeFileSync(
		join(bin, "gh"),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> '${ghLog}'\n`,
		{ mode: 0o755 },
	);
	git(dir, ["init", "-q", "-b", "main", repo]);
	git(repo, ["config", "user.email", "release@example.com"]);
	git(repo, ["config", "user.name", "A Maintainer"]);
	mkdirSync(join(repo, "scripts"), { recursive: true });
	// The scratch repo's full check: it passes or fails as the outcome file says, outside
	// the repo, so the tree stays clean either way. It writes down that it ran, so a test
	// tells a refused check from one that never ran.
	writeFileSync(
		join(repo, "scripts", "check"),
		`#!/bin/sh\nprintf 'check ran\\n' >> '${join(dir, "check.log")}'\n[ "$(cat '${outcome}')" = pass ]\n`,
		{ mode: 0o755 },
	);
	writeFileSync(join(repo, "one.txt"), "one\n");
	git(repo, ["add", "."]);
	git(repo, ["commit", "-q", "-m", "one"]);
	git(dir, ["init", "-q", "--bare", remote]);
	git(repo, ["remote", "add", "origin", remote]);
	git(repo, ["push", "-q", "-u", "origin", "main"]);

	return {
		dir,
		repo,
		remote,
		outcome,
		ghLog,
		release: (args) => {
			const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}${process.env.PATH ? `:${process.env.PATH}` : ""}` };
			// The Factory's own check must never leak in: the scratch repo's scripts/check
			// is the full check here.
			delete env.FACTORY_CHECK;
			const result = spawnSync(release, args, { cwd: repo, encoding: "utf8", env });

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
		tags: () => ({
			local: git(repo, ["tag", "--list"]),
			remote: execFileSync("git", ["ls-remote", "--tags", remote], { encoding: "utf8" }),
		}),
		ghCalls: () => (existsSync(ghLog) ? readFileSync(ghLog, "utf8") : ""),
		checkRan: () => existsSync(join(dir, "check.log")),
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
};

void test("the release script refuses when the full check fails, changing nothing", () => {
	const scratch = makeScratch();

	try {
		writeFileSync(scratch.outcome, "fail\n");
		const result = scratch.release(["1.0"]);
		assert.notEqual(result.status, null, `the release script ran, got: ${result.stdout}${result.stderr}`);
		assert.notEqual(result.status, 0, `a failing check refuses, got: ${result.stdout}${result.stderr}`);
		assert.equal(scratch.tags().local, "", "no tag is cut when the check fails");
		assert.equal(scratch.tags().remote, "", "no tag reaches the remote when the check fails");
		assert.equal(scratch.ghCalls(), "", "no GitHub release is published when the check fails");
	} finally {
		scratch.remove();
	}
});

void test("the release script refuses a tree with uncommitted changes before running the check", () => {
	const scratch = makeScratch();

	try {
		writeFileSync(join(scratch.repo, "one.txt"), "changed\n");
		const result = scratch.release(["1.0"]);
		assert.notEqual(result.status, null, `the release script ran, got: ${result.stdout}${result.stderr}`);
		assert.notEqual(result.status, 0, `a dirty tree refuses, got: ${result.stdout}${result.stderr}`);
		assert.equal(scratch.checkRan(), false, "the check never ran on a dirty tree");
		assert.equal(scratch.tags().local, "", "no tag is cut on a dirty tree");
		assert.equal(scratch.ghCalls(), "", "no GitHub release is published on a dirty tree");
	} finally {
		scratch.remove();
	}
});

void test("the release script refuses a tree with unpushed changes, changing nothing", () => {
	const scratch = makeScratch();

	try {
		writeFileSync(join(scratch.repo, "two.txt"), "two\n");
		git(scratch.repo, ["add", "two.txt"]);
		git(scratch.repo, ["commit", "-q", "-m", "two"]);
		const result = scratch.release(["1.0"]);
		assert.notEqual(result.status, null, `the release script ran, got: ${result.stdout}${result.stderr}`);
		assert.notEqual(result.status, 0, `unpushed changes refuse, got: ${result.stdout}${result.stderr}`);
		assert.equal(scratch.tags().local, "", "no tag is cut with unpushed changes");
		assert.equal(scratch.tags().remote, "", "no tag reaches the remote with unpushed changes");
		assert.equal(scratch.ghCalls(), "", "no GitHub release is published with unpushed changes");
	} finally {
		scratch.remove();
	}
});

void test("the release script refuses a version whose tag already exists, changing nothing", () => {
	const scratch = makeScratch();

	try {
		git(scratch.repo, ["tag", "1.0"]);
		const result = scratch.release(["1.0"]);
		assert.notEqual(result.status, null, `the release script ran, got: ${result.stdout}${result.stderr}`);
		assert.notEqual(result.status, 0, `an existing tag refuses, got: ${result.stdout}${result.stderr}`);
		assert.equal(scratch.tags().remote, "", "no tag reaches the remote when the tag exists");
		assert.equal(scratch.ghCalls(), "", "no GitHub release is published when the tag exists");
	} finally {
		scratch.remove();
	}
});

void test("the release script refuses a version whose tag exists only on the remote", () => {
	const scratch = makeScratch();

	try {
		git(scratch.repo, ["tag", "1.0"]);
		git(scratch.repo, ["push", "-q", "origin", "1.0"]);
		git(scratch.repo, ["tag", "-d", "1.0"]);
		const result = scratch.release(["1.0"]);
		assert.notEqual(result.status, null, `the release script ran, got: ${result.stdout}${result.stderr}`);
		assert.notEqual(result.status, 0, `a remote-only tag refuses, got: ${result.stdout}${result.stderr}`);
		assert.equal(scratch.tags().local, "", "no tag is cut when the remote holds the tag");
		assert.equal(scratch.ghCalls(), "", "no GitHub release is published when the remote holds the tag");
	} finally {
		scratch.remove();
	}
});

void test("a clean tree with a passing check tags, pushes the tag and publishes the release", () => {
	const scratch = makeScratch();

	try {
		const result = scratch.release(["1.0"]);
		assert.equal(result.status, 0, `a clean tree releases, got: ${result.stdout}${result.stderr}`);
		assert.equal(scratch.checkRan(), true, "the full check ran before the release");
		assert.equal(scratch.tags().local.trim(), "1.0", "the version is tagged");
		assert.match(scratch.tags().remote, /^.+\trefs\/tags\/1\.0$/m, "the tag is pushed to the remote");
		assert.match(scratch.ghCalls(), /release create 1\.0/, "the GitHub release is published for the version");
	} finally {
		scratch.remove();
	}
});

void test("the release script publishes the notes file it is given as the release text", () => {
	const scratch = makeScratch();

	try {
		const notes = join(scratch.dir, "notes.txt");
		writeFileSync(notes, "Factory 1.0\n\nThis release carries:\n- Build the Epic work\n");
		const result = scratch.release(["1.0", notes]);
		assert.equal(result.status, 0, `a clean tree releases with notes, got: ${result.stdout}${result.stderr}`);
		assert.match(scratch.ghCalls(), new RegExp(`release create 1\\.0 --notes-file ${notes}`), "the GitHub release is published with the notes file, not generated notes");
		assert.equal(readFileSync(notes, "utf8"), "Factory 1.0\n\nThis release carries:\n- Build the Epic work\n", "the notes file stands as it was given");
	} finally {
		scratch.remove();
	}
});

void test("the release script refuses a notes file that does not exist, changing nothing", () => {
	const scratch = makeScratch();

	try {
		const result = scratch.release(["1.0", join(scratch.dir, "no-notes.txt")]);
		assert.notEqual(result.status, 0, "a missing notes file refuses");
		assert.match(`${result.stdout}${result.stderr}`, /notes file .* does not exist/, "the refusal names the notes file");
		assert.equal(scratch.tags().local, "", "no tag is cut when the notes file is missing");
		assert.equal(scratch.ghCalls(), "", "no GitHub release is published when the notes file is missing");
	} finally {
		scratch.remove();
	}
});

void test("the release script names its usage when the version is missing", () => {
	const scratch = makeScratch();

	try {
		const result = scratch.release([]);
		assert.notEqual(result.status, null, `the release script ran, got: ${result.stdout}${result.stderr}`);
		assert.notEqual(result.status, 0, "a missing version refuses");
		assert.match(`${result.stdout}${result.stderr}`, /usage: scripts\/release <version>/, "the usage names the version");
		assert.equal(scratch.tags().local, "", "no tag is cut without a version");
		assert.equal(scratch.ghCalls(), "", "no GitHub release is published without a version");
	} finally {
		scratch.remove();
	}
});
