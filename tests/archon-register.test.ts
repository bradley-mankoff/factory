/**
 * bin/archon-register registers a repo from its main checkout by running the core
 * Workflow factory-register there (fac-qpv.6.5). Archon 0.19.0 makes a start on a
 * checkout another Run holds wait for that Run instead of returning, so a registration
 * beside a running build would hang the Manager start that called it; registration
 * passes --no-wait, which makes Archon refuse at once naming the holding Run instead
 * (observed on a scratch Archon home against the real 0.19.0, fac-as77.21.4). The seam
 * is the command: a scratch git repo with a worktree, a stand-in Archon at the edge that
 * records its arguments, and the test reads what registration asked Archon for.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const register = join(root, "bin", "archon-register");

/** A scratch repo with a main checkout and one linked worktree, ready to register. */
const scratchRepo = (scratch: string): { main: string; worktree: string } => {
	const main = join(scratch, "main");
	mkdirSync(main, { recursive: true });
	const env = {
		...process.env,
		GIT_AUTHOR_NAME: "Test",
		GIT_AUTHOR_EMAIL: "test@example.invalid",
		GIT_COMMITTER_NAME: "Test",
		GIT_COMMITTER_EMAIL: "test@example.invalid",
	};
	const git = (...args: Array<string>): void => {
		execFileSync("git", ["-C", main, ...args], { encoding: "utf8", env });
	};
	git("init", "-b", "main", "-q");
	writeFileSync(join(main, "README.md"), "scratch\n");
	git("add", "README.md");
	git("commit", "-qm", "init");
	const worktree = join(scratch, "linked");
	git("worktree", "add", "-q", worktree);

	return { main, worktree };
};

/** A stand-in Archon under a scratch Archon home that records every call's arguments. */
const standInArchon = (scratch: string): { archonHome: string; log: string } => {
	const archonHome = join(scratch, "archon-home");
	const bin = join(archonHome, "bin");
	const log = join(scratch, "archon-calls.log");
	mkdirSync(bin, { recursive: true });
	writeFileSync(join(bin, "archon"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\n`);
	chmodSync(join(bin, "archon"), 0o755);

	return { archonHome, log };
};

/** Runs bin/archon-register for the linked worktree against the stand-in Archon. */
const runRegister = (archonHome: string, worktree: string): { status: number | null; stderr: string } => {
	const result = spawnSync(register, [worktree], {
		encoding: "utf8",
		env: { ...process.env, ARCHON_HOME: archonHome },
	});

	return { status: result.status, stderr: result.stderr };
};

void test("registration passes --no-wait to its registration Run, so a held checkout refuses at once instead of waiting", () => {
	const scratch = scratchDir("factory-archon-register-");
	const { worktree } = scratchRepo(scratch);
	const { archonHome, log } = standInArchon(scratch);

	const result = runRegister(archonHome, worktree);

	assert.equal(result.status, 0, result.stderr);
	const call = readFileSync(log, "utf8");
	assert.match(call, /^workflow run factory-register --no-worktree --no-wait --base-branch main register$/m, `registration asks Archon for the register Run without waiting, got: ${call}`);
});

void test("registration without a named branch still passes --no-wait and names no base branch", () => {
	const scratch = scratchDir("factory-archon-register-");
	const { main, worktree } = scratchRepo(scratch);
	const { archonHome, log } = standInArchon(scratch);
	execFileSync("git", ["-C", main, "checkout", "-q", "--detach", "HEAD"], { encoding: "utf8" });

	const result = runRegister(archonHome, worktree);

	assert.equal(result.status, 0, result.stderr);
	const call = readFileSync(log, "utf8");
	assert.match(call, /^workflow run factory-register --no-worktree --no-wait register$/m, `registration asks Archon for the register Run without waiting or a base branch, got: ${call}`);
});
