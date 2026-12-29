/**
 * bin/git-config-guard is the mechanical check a Run's git config write cannot reach the
 * live repo (fac-as77.3): a Run's worktree shares the main checkout's config, so a
 * `git config user.name ...` in a work node rewrote the Project Manager's Beads actor and
 * broke a Bead's closing. The first shell node records the shared config, the node after
 * the work or task node restores the keys that changed and writes their names to the Run's
 * artifacts, and when no guarded key changed it clears the file an earlier restore wrote.
 * Only keys outside the `branch.*` and `remote.*` sections are guarded: landing (`git push -u`) and cleanup
 * own those sections, and a parallel Run's `branch.*` write during this Run's window must
 * survive its restore, never be blamed on this Run or undone by it (fac-as77.3 review).
 * The seam is the script run in a linked worktree of a scratch repo, read back through
 * `git config` in the main checkout, which is the folder a leak would have changed.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";
import { nodeBlock } from "./fixtures/workflow.ts";

const root = join(import.meta.dirname, "..");
const guard = join(root, "bin", "git-config-guard");

const git = (repo: string, args: Array<string>): string => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });

type Scratch = { dir: string; repo: string; worktree: string; artifacts: string };

/** A scratch repo with one linked worktree, as a Run's worktree stands to its live repo. */
const makeScratch = (): Scratch => {
	const dir = realpathSync(scratchDir("factory-git-config-guard-"));
	const repo = join(dir, "repo");
	const worktree = join(dir, "worktree");
	const artifacts = join(dir, "artifacts");

	git(dir, ["init", "-q", repo]);
	writeFileSync(join(repo, "file"), "one\n");
	git(repo, ["add", "file"]);
	git(repo, ["-c", "user.name=Factory", "-c", "user.email=factory@example.invalid", "commit", "-q", "-m", "one"]);
	git(repo, ["config", "user.name", "Bradley Mankoff"]);
	git(repo, ["config", "user.email", "factory@example.invalid"]);
	git(repo, ["worktree", "add", "-q", worktree, "-b", "run-branch"]);
	// A bare origin, so a second worktree can `git push -u` into the shared config.
	const origin = join(dir, "origin.git");
	git(dir, ["init", "-q", "--bare", origin]);
	git(repo, ["remote", "add", "origin", origin]);

	return { dir, repo, worktree, artifacts };
};

const runGuard = (scratch: Scratch, mode: string) =>
	spawnSync(guard, [mode], {
		cwd: scratch.worktree,
		encoding: "utf8",
		env: { ...process.env, ARTIFACTS_DIR: scratch.artifacts },
	});

/** The shared config's local value as the main checkout reads it, or nothing when unset. */
const sharedConfig = (repo: string, key: string): string => {
	try {
		return git(repo, ["config", "--local", "--get", key]).trim();
	} catch {
		return "";
	}
};

/** A second worktree on its own branch, standing in for a parallel Run or a landing. */
const secondWorktree = (scratch: Scratch): string => {
	const other = join(scratch.dir, "other-worktree");
	git(scratch.repo, ["worktree", "add", "-q", other, "-b", "other-branch"]);
	writeFileSync(join(other, "other"), "two\n");
	git(other, ["add", "other"]);
	git(other, ["commit", "-q", "-m", "two"]);

	return other;
};

void test("restore undoes a worktree's git config writes in the shared config and writes what changed to the artifacts", () => {
	const scratch = makeScratch();

	try {
		const recorded = runGuard(scratch, "record");
		assert.equal(recorded.status, 0, recorded.stderr);

		// The writes the bug names: a commit identity, and a hooks path set by a read that took a flag for its value.
		git(scratch.worktree, ["config", "user.name", "bradley-mankoff"]);
		git(scratch.worktree, ["config", "core.hooksPath", "--show-origin"]);
		assert.equal(sharedConfig(scratch.repo, "user.name"), "bradley-mankoff", "the write reached the main checkout before the guard ran");

		const restored = runGuard(scratch, "restore");
		assert.equal(restored.status, 0, restored.stderr);

		assert.equal(sharedConfig(scratch.repo, "user.name"), "Bradley Mankoff", "the main checkout's user.name is as it was recorded");
		assert.equal(sharedConfig(scratch.repo, "core.hooksPath"), "", "the main checkout has no core.hooksPath again");

		const changed = join(scratch.artifacts, "git-config-changed.txt");
		assert.equal(existsSync(changed), true, "the change is written to the Run's artifacts");
		const diff = readFileSync(changed, "utf8");
		assert.match(diff, /^user\.name /m, "the report names the user.name key");
		assert.match(diff, /bradley-mankoff/, "the report names the new user.name");
		assert.match(diff, /Bradley Mankoff/, "the report names the restored user.name");
		assert.match(diff, /^core\.hookspath /im, "the report names the core.hooksPath key, in git's canonical lowercase");
		assert.match(diff, /--show-origin/, "the report names the new core.hooksPath");
	} finally {
		rmSync(scratch.dir, { recursive: true, force: true });
	}
});

void test("restore writes nothing and changes nothing when the shared config did not change", () => {
	const scratch = makeScratch();

	try {
		assert.equal(runGuard(scratch, "record").status, 0);

		const restored = runGuard(scratch, "restore");
		assert.equal(restored.status, 0, restored.stderr);

		assert.equal(existsSync(join(scratch.artifacts, "git-config-changed.txt")), false, "no change, no file in the artifacts");
		assert.equal(sharedConfig(scratch.repo, "user.name"), "Bradley Mankoff", "the shared config stands as it was");
	} finally {
		rmSync(scratch.dir, { recursive: true, force: true });
	}
});

void test("a second restore that changes nothing clears the file the first restore wrote, so a later round does not report it again", () => {
	const scratch = makeScratch();

	try {
		assert.equal(runGuard(scratch, "record").status, 0);
		git(scratch.worktree, ["config", "user.name", "bradley-mankoff"]);
		assert.equal(runGuard(scratch, "restore").status, 0);
		const changed = join(scratch.artifacts, "git-config-changed.txt");
		assert.equal(existsSync(changed), true, "the first restore wrote what it changed");

		assert.equal(runGuard(scratch, "restore").status, 0);
		assert.equal(existsSync(changed), false, "the second restore changed nothing, so the first restore's file does not stand for it to be reported again");
	} finally {
		rmSync(scratch.dir, { recursive: true, force: true });
	}
});

void test("restore leaves a concurrent git push -u from a second worktree alone and does not resurrect a deleted branch section", () => {
	const scratch = makeScratch();

	try {
		// A branch section cleanup deletes during this Run's window, and the branch
		// section a landing's `git push -u` writes in the same window: landing and
		// cleanup own `branch.*`, so neither may be restored away or reported.
		git(scratch.repo, ["config", "branch.doomed.remote", "origin"]);
		assert.equal(runGuard(scratch, "record").status, 0);

		const other = secondWorktree(scratch);
		git(other, ["push", "-q", "-u", "origin", "other-branch"]);
		assert.equal(sharedConfig(scratch.repo, "branch.other-branch.remote"), "origin", "the push -u wrote its branch section into the shared config");
		git(scratch.repo, ["config", "--remove-section", "branch.doomed"]);
		git(other, ["config", "remote.origin.mirror", "true"]);

		git(scratch.worktree, ["config", "user.name", "bradley-mankoff"]);
		const restored = runGuard(scratch, "restore");
		assert.equal(restored.status, 0, restored.stderr);

		assert.equal(sharedConfig(scratch.repo, "user.name"), "Bradley Mankoff", "this Run's own leak is restored");
		assert.equal(sharedConfig(scratch.repo, "branch.other-branch.remote"), "origin", "the concurrent push -u's branch section survives");
		assert.equal(sharedConfig(scratch.repo, "branch.other-branch.merge"), "refs/heads/other-branch", "the concurrent push -u's merge ref survives");
		assert.equal(sharedConfig(scratch.repo, "branch.doomed.remote"), "", "the branch section deleted during the window stays deleted");
		assert.equal(sharedConfig(scratch.repo, "remote.origin.mirror"), "true", "a remote.* write during the window is left alone");

		const changed = readFileSync(join(scratch.artifacts, "git-config-changed.txt"), "utf8");
		assert.match(changed, /^user\.name /m, "the report names this Run's leaked key");
		assert.doesNotMatch(changed, /branch\./, "the report does not blame this Run for branch.* writes");
		assert.doesNotMatch(changed, /remote\./, "the report does not blame this Run for remote.* writes");
	} finally {
		rmSync(scratch.dir, { recursive: true, force: true });
	}
});

void test("restore writes nothing when only an unguarded branch section changed during the window", () => {
	const scratch = makeScratch();

	try {
		assert.equal(runGuard(scratch, "record").status, 0);

		const other = secondWorktree(scratch);
		git(other, ["push", "-q", "-u", "origin", "other-branch"]);

		const restored = runGuard(scratch, "restore");
		assert.equal(restored.status, 0, restored.stderr);
		assert.equal(existsSync(join(scratch.artifacts, "git-config-changed.txt")), false, "no guarded key changed, so no file in the artifacts");
		assert.equal(sharedConfig(scratch.repo, "branch.other-branch.remote"), "origin", "the push -u's branch section stands");
	} finally {
		rmSync(scratch.dir, { recursive: true, force: true });
	}
});

void test("restore brings back every value of a multi-valued key the work node replaced", () => {
	const scratch = makeScratch();

	try {
		git(scratch.repo, ["config", "--add", "credential.helper", "store"]);
		git(scratch.repo, ["config", "--add", "credential.helper", "!gh auth git-credential"]);
		assert.equal(runGuard(scratch, "record").status, 0);

		git(scratch.worktree, ["config", "--replace-all", "credential.helper", "only-this"]);
		const restored = runGuard(scratch, "restore");
		assert.equal(restored.status, 0, restored.stderr);

		// --local: the guard owns the shared repo config only, never the global one a
		// Mac may also carry a credential.helper in.
		assert.equal(git(scratch.repo, ["config", "--local", "--get-all", "credential.helper"]).trim(), "store\n!gh auth git-credential", "both recorded values stand again, in order");
		assert.match(readFileSync(join(scratch.artifacts, "git-config-changed.txt"), "utf8"), /^credential\.helper /m, "the report names the multi-valued key");
	} finally {
		rmSync(scratch.dir, { recursive: true, force: true });
	}
});

/** One node of a core Workflow's YAML, as written. */
const workflowNode = (name: string, id: string): string => nodeBlock(join(root, "workflows", "factory", name, `${name}.yaml`), id);

void test("the core build Workflows and factory-task record the shared config before work and restore it after", () => {
	for (const [name, agent] of [
		["factory-build", "work"],
		["factory-task", "task"],
	] as const) {
		assert.match(workflowNode(name, "bead"), /git-config-guard" record \|\| exit 1/, `${name}'s first shell node records the shared config before its ${agent} node and fails the Run when the record fails, before its ${agent} node spends any work`);
		const restore = workflowNode(name, "git-config");
		assert.match(restore, new RegExp(`depends_on: \\[${agent}\\]`), `${name}'s git-config node runs after its ${agent} node`);
		assert.match(restore, /git-config-guard" restore/, `${name}'s git-config node restores the shared config`);
		assert.match(workflowNode(name, "checks"), /depends_on: \[git-config\]/, `${name}'s checks run after the restore, never before it`);
	}
});

void test("factory-build's mending pass restores the shared config after mend, and the check before landing waits for mend (fac-as77.193.2)", () => {
	const mendConfig = workflowNode("factory-build", "mend-config");

	assert.match(mendConfig, /depends_on: \[mend\]/, "the mend-config node runs after the mend node");
	assert.match(mendConfig, /git-config-guard" restore/, "the mend-config node restores the shared config the mending pass may have changed");
	assert.match(
		workflowNode("factory-build", "recheck"),
		/depends_on: \[mend, mend-config, handed-findings, spec-notes\]/,
		"recheck waits for mend and its config restore, so the check before landing runs on the mended tree and never beside it",
	);
});
