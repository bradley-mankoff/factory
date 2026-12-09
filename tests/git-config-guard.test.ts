/**
 * bin/git-config-guard is the mechanical check a Run's git config write cannot reach the
 * live repo (fac-as77.3): a Run's worktree shares the main checkout's config, so a
 * `git config user.name ...` in a work node rewrote the Project Manager's Beads actor and
 * broke a Bead's closing. The first shell node records the shared config, the node after
 * the work or task node restores it and writes what changed to the Run's artifacts, and
 * nothing is written when it did not change. The seam is the script run in a linked
 * worktree of a scratch repo, read back through `git config` in the main checkout, which
 * is the folder a leak would have changed.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const guard = join(root, "bin", "git-config-guard");

const git = (repo: string, args: Array<string>): string => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });

type Scratch = { dir: string; repo: string; worktree: string; artifacts: string };

/** A scratch repo with one linked worktree, as a Run's worktree stands to its live repo. */
const makeScratch = (): Scratch => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "factory-git-config-guard-")));
	const repo = join(dir, "repo");
	const worktree = join(dir, "worktree");
	const artifacts = join(dir, "artifacts");

	git(dir, ["init", "-q", repo]);
	writeFileSync(join(repo, "file"), "one\n");
	git(repo, ["add", "file"]);
	git(repo, ["-c", "user.name=Factory", "-c", "user.email=factory@example.invalid", "commit", "-q", "-m", "one"]);
	git(repo, ["config", "user.name", "Bradley Mankoff"]);
	git(repo, ["worktree", "add", "-q", worktree, "-b", "run-branch"]);

	return { dir, repo, worktree, artifacts };
};

const runGuard = (scratch: Scratch, mode: string) =>
	spawnSync(guard, [mode], {
		cwd: scratch.worktree,
		encoding: "utf8",
		env: { ...process.env, ARTIFACTS_DIR: scratch.artifacts },
	});

/** The shared config's value as the main checkout reads it, or nothing when it is unset. */
const sharedConfig = (repo: string, key: string): string => {
	try {
		return git(repo, ["config", "--get", key]).trim();
	} catch {
		return "";
	}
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
		assert.match(diff, /bradley-mankoff/, "the difference names the new user.name");
		assert.match(diff, /--show-origin/, "the difference names the new core.hooksPath");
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

/** One node's block of a core Workflow's YAML, from its id line to the next node's. */
const workflowNode = (name: string, id: string): string => {
	const node = readFileSync(join(root, "workflows", "factory", name, `${name}.yaml`), "utf8")
		.split(/\n(?= {2}- id: )/)
		.find((candidate) => candidate.startsWith(`  - id: ${id}\n`));
	assert.ok(node, `${name} has a ${id} node`);

	return node;
};

void test("the core build Workflows and factory-task record the shared config before work and restore it after", () => {
	for (const [name, agent] of [
		["factory-build", "work"],
		["factory-build-gated", "work"],
		["factory-task", "task"],
	] as const) {
		assert.match(workflowNode(name, "bead"), /git-config-guard" record/, `${name}'s first shell node records the shared config, before its ${agent} node`);
		const restore = workflowNode(name, "git-config");
		assert.match(restore, new RegExp(`depends_on: \\[${agent}\\]`), `${name}'s git-config node runs after its ${agent} node`);
		assert.match(restore, /git-config-guard" restore/, `${name}'s git-config node restores the shared config`);
		assert.match(workflowNode(name, "checks"), /depends_on: \[git-config\]/, `${name}'s checks run after the restore, never before it`);
	}
});
