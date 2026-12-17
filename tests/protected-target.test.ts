/**
 * bin/protected-target at its command seam (fac-as77.51.6): the one owner of the
 * Profile's PROTECTED_TARGETS rule. It reads the Profile as a shell file, so the last
 * assignment of PROTECTED_TARGETS wins, and answers by exit status whether a branch is
 * protected for a repo. A repo named bare protects no branch; `<repo>:<branch>,<branch>`
 * protects the branches it names; a repo with no entry protects nothing.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const helper = join(import.meta.dirname, "..", "bin", "protected-target");

/** Runs bin/protected-target against a scratch Profile holding the given text. */
const runProtectedTarget = (
	profileText: string,
	...args: Array<string>
): { status: number | null; stdout: string; stderr: string } => {
	const home = join(scratchDir("factory-protected-target-"), "home");
	const config = join(home, ".config", "factory");
	mkdirSync(config, { recursive: true });
	writeFileSync(join(config, "profile"), profileText);
	const result = spawnSync(helper, args, { encoding: "utf8", env: { ...process.env, HOME: home } });

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

void test("a repo with no entry protects no branch", () => {
	const result = runProtectedTarget("LANDING=squash\n", "repo", "main");

	assert.equal(result.status, 1, "nothing protects a branch of a repo the Profile does not name");
	assert.equal(result.stdout, "");
});

void test("a bare repo entry protects no branch", () => {
	const result = runProtectedTarget('PROTECTED_TARGETS="repo otherrepo:main"\n', "repo", "main");

	assert.equal(result.status, 1, "the bare repo name names the repo but protects none of its branches");
});

void test("a repo:branch,branch entry protects each branch it names", () => {
	const profileText = 'PROTECTED_TARGETS="repo:main,develop"\n';

	assert.equal(runProtectedTarget(profileText, "repo", "main").status, 0, "the first named branch is protected");
	assert.equal(runProtectedTarget(profileText, "repo", "develop").status, 0, "the second named branch is protected");
});

void test("a repo:branch,branch entry protects no branch it does not name", () => {
	const profileText = 'PROTECTED_TARGETS="repo:main,develop"\n';

	assert.equal(runProtectedTarget(profileText, "repo", "feature").status, 1, "a branch the entry does not name is not protected");
});

void test("an entry naming another repo is read for that repo", () => {
	const profileText = 'PROTECTED_TARGETS="otherrepo:main repo:develop"\n';

	assert.equal(runProtectedTarget(profileText, "otherrepo", "main").status, 0, "the other repo's named branch is protected");
});

void test("--named answers whether the Profile names the repo at all", () => {
	const profileText = 'PROTECTED_TARGETS="repo repo2:main"\n';

	assert.equal(runProtectedTarget(profileText, "--named", "repo").status, 0, "a bare entry names its repo");
	assert.equal(runProtectedTarget(profileText, "--named", "repo2").status, 0, "a branch entry names its repo");
	assert.equal(runProtectedTarget(profileText, "--named", "absent").status, 1, "a repo with no entry is not named");
});

void test("a Profile assigning PROTECTED_TARGETS twice lets the last assignment win", () => {
	const profileText = 'PROTECTED_TARGETS="repo:main"\nPROTECTED_TARGETS="repo:develop"\n';

	assert.equal(runProtectedTarget(profileText, "repo", "main").status, 1, "the earlier assignment no longer protects main");
	assert.equal(runProtectedTarget(profileText, "repo", "develop").status, 0, "the later assignment protects develop");
});
