/**
 * bin/epic-ready (fac-as77.70.1): one mechanical check says whether an Epic is ready
 * to land, naming every child Bead still in the way. The seam is the command against
 * a scratch Beads database made with the real bd: an Epic Manager runs it in seconds
 * before its ready-to-land Notice, and `factory land` runs the same check before it
 * moves any branch (tests/factory-land.test.ts covers that caller). Nothing here
 * looks inside bin/epic-ready.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const epicReady = join(root, "bin", "epic-ready");

type Repo = {
	dir: string;
	repo: string;
	/** One Epic in the repo, its id handed back. */
	epic: (title?: string) => string;
	/** One child Bead under the Epic, at the status (and with the labels) named. */
	child: (epicId: string, title: string, options?: { status?: string; labels?: Array<string> }) => string;
	/** Runs bin/epic-ready for the Epic in the repo, as an Epic Manager would. */
	run: (epicId: string) => { status: number | null; stdout: string; stderr: string };
};

/** Runs bd in the repo, failing the test with bd's own words when it refuses. */
const bd = (repo: string, args: Array<string>): string => {
	const result = spawnSync("bd", args, { cwd: repo, encoding: "utf8" });
	assert.equal(result.status, 0, `bd ${args.join(" ")}: ${result.stderr || result.stdout}`);

	return result.stdout.trim();
};

/** One scratch repo with a real Beads database. */
const makeRepo = (): Repo => {
	const dir = scratchDir("epic-ready-");
	const repo = join(dir, "repo");
	mkdirSync(repo, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", ["-C", repo, "config", "user.name", "Factory Test"]);
	execFileSync("git", ["-C", repo, "config", "user.email", "factory-test@example.invalid"]);
	execFileSync("bd", ["init", "--role", "maintainer", "--quiet"], { cwd: repo, stdio: "ignore" });

	const epic = (title = "The Epic"): string =>
		bd(repo, ["create", "--silent", "--type=epic", `--title=${title}`, "--no-inherit-labels"]);

	const child = (epicId: string, title: string, options: { status?: string; labels?: Array<string> } = {}): string => {
		const id = bd(repo, ["create", "--silent", `--title=${title}`, "--parent", epicId, "--no-inherit-labels"]);

		for (const label of options.labels ?? []) {
			bd(repo, ["label", "add", id, label]);
		}

		if (options.status === "closed") {
			bd(repo, ["close", id]);
		} else if (options.status) {
			bd(repo, ["update", id, "-s", options.status]);
		}

		return id;
	};

	const run = (epicId: string) => {
		const result = spawnSync(epicReady, [epicId], { cwd: repo, encoding: "utf8" });

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	};

	return { dir, repo, epic, child, run };
};

/** Runs git in the repo, handing back its trimmed output. */
const git = (repo: string, args: Array<string>): string => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();

/** The Epic branch the branch setup below names in the Epic's `epic-branch:` label. */
const epicBranch = "the-epic-branch";

/**
 * Gives the repo a bare origin and the Epic branch the label names, pushed to it with
 * its local tip and origin's tip naming the same commit, standing on the Epic branch:
 * the ground an Epic Manager runs epic-ready from. Returns that tip, read back from
 * both sides, the two tips the check compares (fac-as77.75).
 */
const epicBranchPushedToOrigin = (repo: Repo, epicId: string) => {
	writeFileSync(join(repo.repo, "start.txt"), "the starting tree\n");
	git(repo.repo, ["add", "start.txt"]);
	git(repo.repo, ["commit", "-qm", "start"]);
	git(repo.repo, ["checkout", "-q", "-b", epicBranch]);
	writeFileSync(join(repo.repo, "epic.txt"), "the Epic's work\n");
	git(repo.repo, ["add", "epic.txt"]);
	git(repo.repo, ["commit", "-qm", "Epic work"]);
	const remote = join(repo.dir, "remote.git");
	execFileSync("git", ["init", "-q", "--bare", remote]);
	git(repo.repo, ["remote", "add", "origin", remote]);
	git(repo.repo, ["push", "-q", "origin", "main", epicBranch]);
	bd(repo.repo, ["label", "add", epicId, `epic-branch:${epicBranch}`]);

	return {
		local: git(repo.repo, ["rev-parse", `refs/heads/${epicBranch}`]),
		origin: git(remote, ["rev-parse", `refs/heads/${epicBranch}`]),
	};
};

/** One more commit on the Epic branch in this repo alone, not yet pushed anywhere. */
const commitMoreEpicWork = (repo: Repo): void => {
	writeFileSync(join(repo.repo, "more.txt"), "more Epic work\n");
	git(repo.repo, ["add", "more.txt"]);
	git(repo.repo, ["commit", "-qm", "More Epic work"]);
};

/**
 * The one sentence epic-ready fails with when the Epic branch's two tips differ,
 * shared by the behind and ahead cases: one line naming the branch and both tips
 * and saying to push or pull until they match.
 */
const assertEpicBranchTipsDiffer = (result: { status: number | null; stdout: string; stderr: string }, local: string, origin: string): void => {
	assert.notEqual(result.status, 0, "an Epic branch whose local and origin tips differ is not ready to land");
	assert.equal(result.stderr.trim().split("\n").length, 1, "the failure is one sentence on one line");
	assert.match(result.stderr, new RegExp(epicBranch), "the sentence names the Epic branch");
	assert.ok(result.stderr.includes(local), "the sentence names the local tip");
	assert.ok(result.stderr.includes(origin), "the sentence names origin's tip");
	assert.match(result.stderr, /push or pull/, "the sentence says to make the two tips match");
};

/** Runs a test's body on its own scratch repo, then removes it. */
const onRepo = (body: (repo: Repo) => void): void => {
	const repo = makeRepo();

	try {
		body(repo);
	} finally {
		rmSync(repo.dir, { recursive: true, force: true });
	}
};

void test("epic-ready passes for an Epic whose children are all closed or carry after-landing", () => {
	onRepo((repo) => {
		const epicId = repo.epic();
		repo.child(epicId, "the finished piece", { status: "closed" });
		repo.child(epicId, "the steps after landing", { labels: ["after-landing"] });

		const result = repo.run(epicId);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, new RegExp(`${epicId}.*ready to land`));
	});
});

void test("epic-ready fails with one plain sentence when the Epic branch's local tip stands behind origin's tip", () => {
	onRepo((repo) => {
		const epicId = repo.epic();
		repo.child(epicId, "the finished piece", { status: "closed" });
		epicBranchPushedToOrigin(repo, epicId);
		commitMoreEpicWork(repo);
		git(repo.repo, ["push", "-q", "origin", epicBranch]);
		git(repo.repo, ["reset", "-q", "--hard", "HEAD~1"]);
		const local = git(repo.repo, ["rev-parse", `refs/heads/${epicBranch}`]);
		const origin = git(repo.repo, ["rev-parse", `refs/remotes/origin/${epicBranch}`]);
		assert.notEqual(local, origin, "the setup leaves the local tip behind origin's tip");

		const result = repo.run(epicId);

		assertEpicBranchTipsDiffer(result, local, origin);
	});
});

void test("epic-ready fails with one plain sentence when the Epic branch's local tip stands ahead of origin's tip", () => {
	onRepo((repo) => {
		const epicId = repo.epic();
		repo.child(epicId, "the finished piece", { status: "closed" });
		const { origin } = epicBranchPushedToOrigin(repo, epicId);
		commitMoreEpicWork(repo);
		const local = git(repo.repo, ["rev-parse", `refs/heads/${epicBranch}`]);
		assert.notEqual(local, origin, "the setup leaves the local tip ahead of origin's tip");

		const result = repo.run(epicId);

		assertEpicBranchTipsDiffer(result, local, origin);
	});
});

void test("epic-ready passes when the Epic branch's local tip and origin's tip match", () => {
	onRepo((repo) => {
		const epicId = repo.epic();
		repo.child(epicId, "the finished piece", { status: "closed" });
		const { local, origin } = epicBranchPushedToOrigin(repo, epicId);
		assert.equal(local, origin, "the setup leaves the two tips matching");

		const result = repo.run(epicId);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, new RegExp(`${epicId}.*ready to land`));
	});
});

void test("epic-ready fails with one plain sentence saying origin could not be fetched when the fetch from origin fails", () => {
	onRepo((repo) => {
		const epicId = repo.epic();
		repo.child(epicId, "the finished piece", { status: "closed" });
		epicBranchPushedToOrigin(repo, epicId);
		git(repo.repo, ["remote", "set-url", "origin", join(repo.dir, "missing-remote.git")]);

		const result = repo.run(epicId);

		assert.notEqual(result.status, 0, "an Epic branch whose origin could not be fetched is not ready, however stale a remote-tracking tip stands");
		assert.equal(result.stderr.trim().split("\n").length, 1, "the failure is one sentence on one line");
		assert.match(result.stderr, /origin could not be fetched/, "the sentence says origin could not be fetched");
	});
});

void test("epic-ready fails naming each open, in-progress, blocked and deferred child by id, title and status", () => {
	onRepo((repo) => {
		const epicId = repo.epic();
		const open = repo.child(epicId, "the open piece");
		const inProgress = repo.child(epicId, "the piece under way", { status: "in_progress" });
		const blocked = repo.child(epicId, "the blocked piece", { status: "blocked" });
		const deferred = repo.child(epicId, "the deferred piece", { status: "deferred" });
		const finished = repo.child(epicId, "the finished piece", { status: "closed" });
		const afterLanding = repo.child(epicId, "the steps after landing", { labels: ["after-landing"] });

		const result = repo.run(epicId);

		assert.notEqual(result.status, 0, "an Epic with children still in the way is not ready");

		for (const [id, title, status] of [
			[open, "the open piece", "open"],
			[inProgress, "the piece under way", "in progress"],
			[blocked, "the blocked piece", "blocked"],
			[deferred, "the deferred piece", "deferred"],
		] as const) {
			assert.match(result.stderr, new RegExp(`${id}.*${title}.*\\(${status}\\)`), `${id} is named by id, title and status`);
		}

		assert.doesNotMatch(result.stderr, new RegExp(finished), "a closed child is not named");
		assert.doesNotMatch(result.stderr, new RegExp(afterLanding), "an after-landing child is not named");
	});
});
