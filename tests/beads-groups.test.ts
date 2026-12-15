/**
 * Which listed checkouts share one Beads database is one rule, held by bin/beads-groups and
 * called by bin/factory and bin/board alike (fac-uf8d.3). The seam is the helper's own
 * command: given listed checkouts it prints one tab-separated line per checkout, in the
 * order given — the checkout, the shared database it belongs to (its git common dir), the
 * listed checkout that database is read through, and whether the checkout is its repo's
 * main checkout or a linked worktree of it.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const helper = join(import.meta.dirname, "..", "bin", "beads-groups");

type GroupLine = { checkout: string; key: string; reader: string; kind: string };

/** The helper's lines for the given checkouts, parsed as the callers read them. */
const groupsOf = (...checkouts: Array<string>): Array<GroupLine> => {
	const result = spawnSync(helper, checkouts, { encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);

	return result.stdout
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const [checkout, key, reader, kind] = line.split("\t");

			return { checkout, key, reader, kind };
		});
};

/** A repo with a commit, its main checkout and one linked worktree of it. */
const mainWithLinked = (dir: string): { main: string; linked: string } => {
	const main = join(dir, "repo");
	mkdirSync(main);
	execFileSync("git", ["init", "-q", "-b", "main", main]);
	writeFileSync(join(main, "README.md"), "the repo\n");
	execFileSync("git", ["-C", main, "add", "README.md"]);
	execFileSync("git", ["-C", main, "-c", "user.name=Factory Test", "-c", "user.email=factory-test@example.com", "commit", "-q", "-m", "first"]);
	const linked = join(dir, "repo-build");
	execFileSync("git", ["-C", main, "worktree", "add", "-q", "--detach", linked]);

	return { main, linked };
};

void test("a main checkout and its linked worktree are one database, read through the main checkout", () => {
	const { main, linked } = mainWithLinked(scratchDir("factory-beads-groups-"));

	// Listed linked-first, as a projects file can name them: one shared key (the main
	// checkout's git folder), the main checkout as reader either way, and each checkout
	// keeping the spelling it was given.
	const lines = groupsOf(linked, main);
	assert.equal(lines.length, 2, "one line per listed checkout, in listed order");
	assert.deepEqual(
		lines.map((line) => line.checkout),
		[linked, main],
		"the lines keep the order and spelling they were given",
	);
	assert.equal(lines[0].key, realpathSync(join(main, ".git")), "the linked worktree shares the main checkout's git common dir");
	assert.equal(lines[1].key, lines[0].key, "both checkouts key to the one database");
	assert.equal(lines[0].reader, main, "the database is read through the main checkout when it is listed");
	assert.equal(lines[1].reader, main, "the main checkout reads through itself");
	assert.deepEqual(
		lines.map((line) => line.kind),
		["linked", "main"],
		"the linked worktree is linked and the main checkout is main",
	);
});

void test("a linked worktree listed without its main checkout is read through the first listed checkout", () => {
	const { linked } = mainWithLinked(scratchDir("factory-beads-groups-"));

	const [line] = groupsOf(linked);
	assert.equal(line.reader, linked, "with no main checkout listed, the linked worktree itself represents the database");
	assert.equal(line.kind, "linked", "it is still a linked worktree of its unlisted main checkout");
});

void test("an ordinary repo, a folder git does not know and a missing folder are each their own database", () => {
	const dir = scratchDir("factory-beads-groups-");
	const { main } = mainWithLinked(dir);
	const plain = join(dir, "plain");
	mkdirSync(plain);
	const missing = join(dir, "gone");

	const lines = groupsOf(main, plain, missing);
	assert.equal(lines[1].key, realpathSync(plain), "a folder git cannot read is its own database, keyed by itself");
	assert.equal(lines[1].reader, plain, "and read through itself");
	assert.equal(lines[1].kind, "main", "and counts as its own main checkout");
	assert.equal(lines[2].key, join(realpathSync(dir), "gone"), "a missing folder is its own database too, so listing it never fails the helper");
	assert.equal(lines[2].reader, missing, "and read through itself");
	assert.notEqual(lines[0].key, lines[1].key, "the repo and the plain folder share nothing");
});
