/**
 * The Factory's files and commits name nothing of anybody's employer (fac-qpv.6.7), and its files hold no
 * person's home path. The repo is public, so a work name must stay on the Mac whose Profile holds it, and
 * a path that names one person's Mac works on no other. The seam is what a stranger reads: every
 * tracked file outside the Beads database, and every commit a branch adds, because pushing a branch
 * publishes the versions a later commit corrected too.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

/** One such name, written in pieces so this file holds nothing the searches below match. */
const hidden = (...pieces: Array<string>): string => pieces.join("");

/** The names one Mac keeps to itself: its login's folders, provider logins and repos. */
const keptPrivate = [
	hidden("bau", "_git"),
	hidden("client", "_config"),
	hidden("ar", "ivan"),
	hidden("codex", "-bradley"),
	hidden("bau", "health"),
	hidden("bau", "-library"),
	hidden("bau", "-automations"),
	hidden("mankoff", "/poc"),
	hidden("work", "-factory"),
	hidden("bradley", "/silo"),
	hidden("profile", ".", "work"),
];

/** The names as one regular expression, each matched as a literal rather than a pattern. */
const literal = (name: string): string => name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
const pattern = keptPrivate.map(literal).join("|");

const git = (...args: Array<string>) => spawnSync("git", args, { cwd: root, encoding: "utf8" });

void test("no file names anything of an employer's", () => {
	const result = git("grep", "-i", "-n", "-E", pattern, "--", ".", ":(exclude).beads/*");

	// git grep exits 1 when nothing matches, which is the answer this test wants. Any other
	// status means either the search itself failed or a name is still published.
	assert.equal(result.status, 1, `the search failed or found a name (status ${result.status}):\n${result.stdout}${result.stderr}`);
	assert.equal(existsSync(join(root, "config", "profile")), true, "the one shipped example Profile is config/profile");
	assert.equal(existsSync(join(root, "config", hidden("profile", "personal"))), false, "no separate personal Profile ships");
	assert.equal(existsSync(join(root, "config", hidden("profile", "work"))), false, "no work Profile ships in this repo");
});

void test("no file contains one person's home path", () => {
	const found = git("grep", "-n", hidden("Users/", "bradley_mankoff"), "--", ".", ":(exclude).beads/*");
	assert.equal(found.status, 1, `the search failed or a file names one person's home (status ${found.status}):\n${found.stdout}${found.stderr}`);
});

void test("no commit this branch adds to main names it either, in what it changes or in what it says", () => {
	const main = ["origin/main", "main"].find((name) => git("rev-parse", "-q", "--verify", name).status === 0);

	// A copy with no main to compare with, such as an unpacked release, adds no commit to it.
	if (main === undefined) {return;}

	const changed = git("log", "--format=%h %s", "--regexp-ignore-case", `-G${pattern}`, `${main}..HEAD`, "--", ".", ":(exclude).beads/*");
	const said = git("log", "--format=%h %s", "--regexp-ignore-case", "--extended-regexp", `--grep=${pattern}`, `${main}..HEAD`);
	assert.deepEqual([changed.status, said.status], [0, 0], changed.stderr + said.stderr);
	assert.equal(changed.stdout + said.stdout, "", "squash these before the branch is pushed anywhere public");
});
