/**
 * bin/epic-ready (fac-as77.70.1): one mechanical check says whether an Epic is ready
 * to land, naming every child Bead still in the way. The seam is the command, run on a
 * home whose Beads a stand-in bd holds: an Epic Manager runs it in seconds
 * before its ready-to-land Notice, and `factory land` runs the same check before it
 * moves any branch (tests/factory-land.test.ts covers that caller). Nothing here
 * looks inside bin/epic-ready.
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { Answer, Bead } from "./fixtures/factory-home.ts";

const epicId = "repo-1";

/** The Epic branch the Epic's `epic-branch:` label names, where a test gives it one. */
const epicBranch = "the-epic-branch";

const finished: Bead = { id: `${epicId}.1`, title: "the finished piece", status: "closed" };
const afterLanding: Bead = { id: `${epicId}.2`, title: "the steps after landing", labels: ["after-landing"] };

/** A project holding one Epic with the pieces given, and epic-ready as its Epic Manager runs it there. */
const epicWith = (children: Array<Bead>, labels: Array<string> = []) => {
	const home = factoryHome();
	const epic: Bead = { id: epicId, title: "The Epic", issue_type: "epic", labels };
	const repo = home.project("repo", { beads: [epic, ...children.map((child) => ({ ...child, parent: epicId }))] });

	return { home, repo, run: (): Answer => home.run("epic-ready", [epicId], { cwd: repo }) };
};

/**
 * An Epic ready to land but for its branch, which stands on origin and is checked out here with
 * the same tip: the ground an Epic Manager runs epic-ready from. `tip` reads one of the two tips
 * the check compares (fac-as77.75).
 */
const epicOnOrigin = () => {
	const { home, repo, run } = epicWith([finished], [`epic-branch:${epicBranch}`]);
	const origin = home.origin("repo", ["main", epicBranch]);
	const git = (...args: Array<string>): string => home.git(repo, ...args);
	git("checkout", "-q", epicBranch);

	return {
		run,
		git,
		origin,
		tip: (where: "heads" | "remotes/origin"): string => git("rev-parse", `refs/${where}/${epicBranch}`),
		/** One more commit on the Epic branch in this repo alone, not yet pushed anywhere. */
		commitMore: (): void => {
			writeFileSync(join(repo, "more.txt"), "more Epic work\n");
			git("add", "more.txt");
			git("commit", "-qm", "More Epic work");
		},
	};
};

/**
 * The one sentence epic-ready fails with when the Epic branch's two tips differ,
 * shared by the behind and ahead cases: one line naming the branch and both tips
 * and saying to push or pull until they match.
 */
const assertEpicBranchTipsDiffer = (result: Answer, local: string, origin: string): void => {
	assert.notEqual(local, origin, "the setup leaves the two tips apart");
	assert.notEqual(result.status, 0, "an Epic branch whose local and origin tips differ is not ready to land");
	assert.equal(result.stderr.trim().split("\n").length, 1, "the failure is one sentence on one line");
	assert.match(result.stderr, new RegExp(epicBranch), "the sentence names the Epic branch");
	assert.ok(result.stderr.includes(local), "the sentence names the local tip");
	assert.ok(result.stderr.includes(origin), "the sentence names origin's tip");
	assert.match(result.stderr, /push or pull/, "the sentence says to make the two tips match");
};

void test("epic-ready passes for an Epic whose children are all closed or carry after-landing", () => {
	const result = epicWith([finished, afterLanding]).run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, new RegExp(`${epicId}.*ready to land`));
});

void test("epic-ready fails with one plain sentence when the Epic branch's local tip stands behind origin's tip", () => {
	const epic = epicOnOrigin();
	epic.commitMore();
	epic.git("push", "-q", "origin", epicBranch);
	epic.git("reset", "-q", "--hard", "HEAD~1");

	assertEpicBranchTipsDiffer(epic.run(), epic.tip("heads"), epic.tip("remotes/origin"));
});

void test("epic-ready fails with one plain sentence when the Epic branch's local tip stands ahead of origin's tip", () => {
	const epic = epicOnOrigin();
	epic.commitMore();

	assertEpicBranchTipsDiffer(epic.run(), epic.tip("heads"), epic.tip("remotes/origin"));
});

void test("epic-ready passes when the Epic branch's local tip and origin's tip match", () => {
	const epic = epicOnOrigin();
	assert.equal(epic.tip("heads"), epic.tip("remotes/origin"), "the setup leaves the two tips matching");

	const result = epic.run();

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, new RegExp(`${epicId}.*ready to land`));
});

void test("epic-ready fails with one plain sentence saying origin could not be fetched when the fetch from origin fails", () => {
	const epic = epicOnOrigin();
	rmSync(epic.origin, { recursive: true });

	const result = epic.run();

	assert.notEqual(result.status, 0, "an Epic branch whose origin could not be fetched is not ready, however stale a remote-tracking tip stands");
	assert.equal(result.stderr.trim().split("\n").length, 1, "the failure is one sentence on one line");
	assert.match(result.stderr, /origin could not be fetched/, "the sentence says origin could not be fetched");
});

void test("epic-ready fails naming each open, in-progress, blocked and deferred child by id, title and status", () => {
	const inTheWay = [
		{ id: `${epicId}.3`, title: "the open piece", status: "open", said: "open" },
		{ id: `${epicId}.4`, title: "the piece under way", status: "in_progress", said: "in progress" },
		{ id: `${epicId}.5`, title: "the blocked piece", status: "blocked", said: "blocked" },
		{ id: `${epicId}.6`, title: "the deferred piece", status: "deferred", said: "deferred" },
	];

	const result = epicWith([...inTheWay.map(({ id, title, status }) => ({ id, title, status })), finished, afterLanding]).run();

	assert.notEqual(result.status, 0, "an Epic with children still in the way is not ready");

	for (const { id, title, said } of inTheWay) {
		assert.match(result.stderr, new RegExp(`${id}.*${title}.*\\(${said}\\)`), `${id} is named by id, title and status`);
	}

	assert.ok(!result.stderr.includes(finished.id), "a closed child is not named");
	assert.ok(!result.stderr.includes(afterLanding.id), "an after-landing child is not named");
});
