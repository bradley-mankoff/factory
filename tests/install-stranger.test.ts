/**
 * A stranger's install completes (fac-gk3q): on a Mac that has never had the Factory, with
 * no Workflow library and a Profile that names no library repo, install makes the library
 * as the person's own new git repo, and both Factory pi folders trust that Mac's own
 * Archon workspaces folder. The seam is installation: scripts/install.sh runs with a
 * temporary HOME and stand-ins at the system's edges, and the test reads back the files
 * install leaves on that Mac and the log each stand-in wrote. Nothing here looks inside
 * install.sh, and no test reaches the network: the clone case names a local bare repo.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, profileValue, shippedProfile, squashProfile, repoRoot as root } from "./fixtures/install-mac.ts";

void test("with no library and no library repo named, install makes the library as the person's own new git repo", () => {
	const mac = makeMac({ noLibrary: true });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const archon = join(mac.home, ".local", "share", "factory", "archon");
		const library = join(archon, "workflows");

		// No network was reached: the pinned Archon and pi were already in place, so no
		// download was asked for, and the library carries no remote to fetch from.
		assert.equal(logOf(mac.logs.curl), "", "install downloads nothing");
		assert.equal(
			execFileSync("git", ["-C", library, "remote", "-v"], { encoding: "utf8" }),
			"",
			"the new library has no remote",
		);

		// The library is the person's own git repo: its git folder sits beside it under
		// the Archon home as a cloned one does, because Archon refuses a .git folder
		// inside the library, and git works in it.
		assert.equal(readFileSync(join(library, ".git"), "utf8"), `gitdir: ${join(archon, "library.git")}\n`);
		assert.ok(statSync(join(archon, "library.git")).isDirectory(), "the git folder sits beside the library");
		execFileSync("git", ["-C", library, "status"], { encoding: "utf8" });
		assert.ok(
			Number(execFileSync("git", ["-C", library, "rev-list", "--count", "HEAD"], { encoding: "utf8" }).trim()) >= 1,
			"the new library holds at least one commit",
		);

		// The installed core group is in place on top of it.
		assert.ok(
			existsSync(join(library, "factory", "factory-build", "factory-build.yaml")),
			"the core group is installed into the new library",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** A bare repo on the stand-in Mac holding one committed file, so a clone test never reaches the network. */
const seedBareRepo = (mac: { home: string }, name: string, file: string, content: string): string => {
	const seed = join(mac.home, `${name}-seed`);
	mkdirSync(seed, { recursive: true });
	execFileSync("git", ["init", "-q", seed]);
	mkdirSync(join(seed, dirname(file)), { recursive: true });
	writeFileSync(join(seed, file), content);
	execFileSync("git", ["-C", seed, "add", file]);
	execFileSync("git", ["-C", seed, "-c", "user.name=seed", "-c", "user.email=seed@localhost", "commit", "-qm", "seed"]);
	const bare = join(mac.home, `${name}.git`);
	execFileSync("git", ["clone", "-q", "--bare", seed, bare]);

	return bare;
};

void test("with the Profile's library-repo key naming a repo, install clones that repo as the library", () => {
	const mac = makeMac({ profile: squashProfile, noLibrary: true });

	try {
		const bare = seedBareRepo(mac, "library", "other/mine/mine.yaml", "name: mine\n");
		appendFileSync(mac.profile, `LIBRARY_REPO='${bare}'\n`);
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const archon = join(mac.home, "factory-local", ".archon");
		const library = join(archon, "workflows");

		// The library is a clone of the named repo, laid out as a cloned one is today.
		assert.equal(
			readFileSync(join(library, "other", "mine", "mine.yaml"), "utf8"),
			"name: mine\n",
			"the clone holds the named repo's file",
		);
		assert.ok(
			execFileSync("git", ["-C", library, "remote", "-v"], { encoding: "utf8" }).includes(bare),
			"the clone still names the repo it came from",
		);
		assert.equal(readFileSync(join(library, ".git"), "utf8"), `gitdir: ${join(archon, "library.git")}\n`);
		assert.ok(statSync(join(archon, "library.git")).isDirectory(), "the git folder sits beside the library");
		assert.ok(
			existsSync(join(library, "factory", "factory-build", "factory-build.yaml")),
			"the core group is installed into the cloned library",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a library that already exists is left exactly as it was, whatever the Profile names", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const bare = seedBareRepo(mac, "elsewhere", "other/theirs/theirs.yaml", "name: theirs\n");
		appendFileSync(mac.profile, `LIBRARY_REPO='${bare}'\n`);

		const archon = join(mac.home, "factory-local", ".archon");
		const library = join(archon, "workflows");
		const gitFile = readFileSync(join(library, ".git"), "utf8");
		const mine = readFileSync(join(library, "other", "mine", "mine.yaml"), "utf8");

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(readFileSync(join(library, ".git"), "utf8"), gitFile, "the git pointer is untouched");
		assert.equal(readFileSync(join(library, "other", "mine", "mine.yaml"), "utf8"), mine, "the person's own group is untouched");
		assert.equal(
			existsSync(join(library, "other", "theirs", "theirs.yaml")),
			false,
			"the named repo is not cloned over it",
		);
		assert.ok(
			existsSync(join(library, "factory", "factory-build", "factory-build.yaml")),
			"the core group is still installed beside it",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** A guard that checks a boolean value before the test reads it. */
function isBoolean(value: unknown): value is boolean {
	return typeof value === "boolean";
}

/** A guard that checks an installed trust list before the test reads which folders it trusts. */
function isTrustMap(value: unknown): value is Record<string, boolean> {
	return typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every(isBoolean);
}

/** One Factory pi folder's installed trust list, read through the file install leaves. */
const trustOf = (mac: { home: string }, folder: string): Record<string, boolean> => {
	const parsed: unknown = JSON.parse(readFileSync(join(mac.home, ".local", "share", "factory", folder, "trust.json"), "utf8"));

	if (!isTrustMap(parsed)) {
		throw new Error("the folder's trust list is not a map of booleans");
	}

	return parsed;
};

void test("both Factory pi folders trust the Archon workspaces folder of the Mac install runs on", () => {
	const mac = makeMac({});

	try {
		assert.equal(mac.install().status, 0);

		const workspaces = join(mac.home, ".local", "share", "factory", "archon", "workspaces");
		assert.equal(trustOf(mac, "pi-agent")[workspaces], true, "the Run folder trusts this Mac's workspaces folder");
		assert.equal(trustOf(mac, "pm-agent")[workspaces], true, "the Manager folder trusts this Mac's workspaces folder");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("after install, the Managers' pi trusts the Epic worktrees' folder", () => {
	const mac = makeMac({});

	try {
		assert.equal(mac.install().status, 0);

		const epics = join(mac.home, ".local", "share", "factory", "epics");
		assert.equal(trustOf(mac, "pm-agent")[epics], true, "the Manager folder trusts this Mac's Epic worktrees' folder");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("on a Mac whose Profile moves Archon's home, both pi folders trust the workspaces folder there", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		assert.equal(mac.install().status, 0);

		const workspaces = join(mac.home, "factory-local", ".archon", "workspaces");
		assert.equal(trustOf(mac, "pi-agent")[workspaces], true, "the Run folder trusts the Profile's workspaces folder");
		assert.equal(trustOf(mac, "pm-agent")[workspaces], true, "the Manager folder trusts the Profile's workspaces folder");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** One home path, written in pieces so this file holds nothing the search below matches. */
const hiddenHome = (...pieces: Array<string>): string => pieces.join("");

void test("no shipped file contains one person's home path", () => {
	// A stranger publishing this repo would publish every tracked file outside the Beads
	// database, so none of them may name the Human's Mac. git grep exits 1 when nothing
	// matches, which is the answer this test wants.
	const found = spawnSync("git", ["grep", "-n", hiddenHome("Users/", "bradley_mankoff"), "--", ".", ":(exclude).beads/*"], {
		cwd: root,
		encoding: "utf8",
	});

	assert.equal(found.status, 1, `a shipped file still names one person's home:\n${found.stdout}`);
});

void test("the shipped Profile explains the library-repo key in a comment, unset", () => {
	const mac = makeMac({});

	try {
		assert.match(shippedProfile(), /^# LIBRARY_REPO=/m, "the example shows how LIBRARY_REPO is written");
		assert.equal(profileValue(mac.home, join(root, "config", "profile"), "LIBRARY_REPO"), "", "the example names no repo");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
