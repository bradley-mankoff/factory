/**
 * bin/protected-target at its command seam (fac-as77.51.6): the one owner of the
 * Profile's PROTECTED_TARGETS rule. The value is asked of the one settings list
 * (fac-as77.145.3), which reads the Profile as a shell file, so the last assignment of
 * PROTECTED_TARGETS wins, and answers by exit status whether a branch is protected for
 * a repo. A repo named bare protects no branch; `<repo>:<branch>,<branch>` protects the
 * branches it names; a repo with no entry protects nothing.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const helper = join(import.meta.dirname, "..", "bin", "protected-target");

/** A scratch home whose Profile the caller rewrites between runs, so a last good value noted by an earlier run stands for a later one. */
const profileHome = (): string => {
	const home = join(scratchDir("factory-protected-target-"), "home");

	mkdirSync(join(home, ".config", "factory"), { recursive: true });

	return home;
};

/** Runs bin/protected-target in `home` against a Profile holding the given text. */
const runProtectedAt = (home: string, profileText: string, ...args: Array<string>) => {
	writeFileSync(join(home, ".config", "factory", "profile"), profileText);
	const result = spawnSync(helper, args, { encoding: "utf8", env: { ...process.env, HOME: home } });

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

/** Runs bin/protected-target against a scratch Profile holding the given text. */
const runProtectedTarget = (profileText: string, ...args: Array<string>) => runProtectedAt(profileHome(), profileText, ...args);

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

void test("a Profile the shell cannot read keeps the last good value, protects as it did, and warns once", () => {
	const home = profileHome();

	assert.equal(runProtectedAt(home, 'PROTECTED_TARGETS="repo:main"\n', "repo", "main").status, 0, "the good Profile protects main and notes its value");
	const broken = runProtectedAt(home, "PROTECTED_TARGETS='repo:main\n", "repo", "main");

	assert.equal(broken.status, 0, "main stays protected by the last good value when the Profile cannot be read as a shell file");
	assert.equal(broken.stdout, "");
	assert.match(broken.stderr, /every setting stands on its last good value, or its default where none was noted, until the file is right/, "the one warning covers every setting, not this branch alone");
	assert.equal(broken.stderr.split("every setting stands on its last good value").length - 1, 1, "the warning is said once");
	assert.doesNotMatch(broken.stderr, /is in use meanwhile/, "no one setting's warning is printed in its place");
});

void test("a Profile the shell cannot read with no last good value protects nothing and warns once", () => {
	const broken = runProtectedTarget("PROTECTED_TARGETS='repo:main\n", "repo", "main");

	assert.equal(broken.status, 1, "with nothing noted, the default protects no branch");
	assert.match(broken.stderr, /every setting stands on its last good value, or its default where none was noted, until the file is right/, "the one warning covers every setting, a default standing where none was noted");
	assert.equal(broken.stderr.split("every setting stands on its last good value").length - 1, 1, "the warning is said once");
	assert.doesNotMatch(broken.stderr, /is in use meanwhile/, "no one setting's warning is printed in its place");
});

void test("a value holding a command to run is taken in as words and runs nothing", () => {
	// Each Profile below holds its value as words a shell sourcing it would assign without
	// running anything, so a marker can only appear if what the settings call prints for
	// the shell to take in runs it, however the value is dressed: after a semicolon, in a
	// command substitution, in backticks, past a line break, or breaking out of its quotes.
	const cases: Array<{ profile: (marker: string) => string; status: number; why: string }> = [
		{ profile: (marker) => `PROTECTED_TARGETS="repo:main; touch ${marker}"\n`, status: 1, why: "the words after the semicolon name no protected main" },
		{ profile: (marker) => `PROTECTED_TARGETS='$(touch ${marker})'\n`, status: 1, why: "the substitution names no repo" },
		{ profile: (marker) => "PROTECTED_TARGETS='`touch " + marker + "`'\n", status: 1, why: "the backticks name no repo" },
		{ profile: (marker) => `PROTECTED_TARGETS='repo:main\ntouch ${marker}'\n`, status: 0, why: "repo:main still protects main across the line break" },
		{ profile: (marker) => `PROTECTED_TARGETS="repo:main'; touch ${marker}; echo '"\n`, status: 1, why: "the words as written name no protected main" },
	];

	for (const { profile, status, why } of cases) {
		const home = profileHome();
		const marker = join(home, "ran");
		const result = runProtectedAt(home, profile(marker), "repo", "main");

		assert.equal(result.status, status, why);
		assert.equal(existsSync(marker), false, "what the settings call prints for the shell to take in ran no command");
	}
});

void test("a handed value answers in place of the Profile's, for a landing that already asked", () => {
	const home = profileHome();
	const profileText = 'PROTECTED_TARGETS="repo:develop"\n';

	assert.equal(runProtectedAt(home, profileText, "--value", "repo:main", "repo", "main").status, 0, "the handed value protects main though the Profile protects only develop");
	assert.equal(runProtectedAt(home, profileText, "--value", "", "--named", "repo").status, 1, "an empty handed value names no repo though the Profile names it");
	assert.equal(runProtectedAt(home, profileText, "repo", "main").status, 1, "without a handed value the Profile's own value answers");
});

void test("a Profile assigning PROTECTED_TARGETS twice lets the last assignment win", () => {
	const profileText = 'PROTECTED_TARGETS="repo:main"\nPROTECTED_TARGETS="repo:develop"\n';

	assert.equal(runProtectedTarget(profileText, "repo", "main").status, 1, "the earlier assignment no longer protects main");
	assert.equal(runProtectedTarget(profileText, "repo", "develop").status, 0, "the later assignment protects develop");
});
