/**
 * The archon command install leaves on a Mac (fac-lw9). A Mac whose earlier Factory put a
 * link at ~/.local/bin/archon must keep the file that link pointed at, so install writes its
 * wrapper inside its own root and links that into ~/.local/bin, as it does pm. The seam is
 * installation: scripts/install.sh runs on a temporary Mac, and the test reads back the
 * files it left. The wrapper is also the Project Manager's run command, so a test runs it
 * as a Project Manager's shell does and reads the arguments Archon was handed (fac-02k).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, squashProfile } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** Where the wrapper sits on a Mac's PATH, the path FactoryClaw calls. */
const onPath = (mac: Mac): string => join(mac.home, ".local", "bin", "archon");

/** Where install keeps the wrapper itself, under the Factory's one root. */
const installedWrapper = (mac: Mac): string => join(mac.home, ".local", "share", "factory", "commands", "archon");

/**
 * The arguments the installed wrapper handed Archon, run as a Project Manager's shell runs
 * it: the wrapper's own lines, then the ones this test sets. Archon is the temporary Mac's
 * stand-in, which writes down every call it gets.
 */
const wrapperArgs = (mac: Mac, args: Array<string>, overrides: NodeJS.ProcessEnv = {}): string => {
	const env: NodeJS.ProcessEnv = { ...mac.env };
	delete env.WORKSPACE;
	delete env.FACTORY_PM_BRANCH;
	Object.assign(env, overrides);
	const result = spawnSync(installedWrapper(mac), args, { encoding: "utf8", env });
	assert.equal(result.status, 0, result.stderr || result.stdout);
	const last = logOf(mac.logs.archon).trim().split("\n").at(-1) ?? "";

	return last.slice(last.indexOf("args=") + "args=".length);
};

void test("install replaces a symlinked ~/.local/bin/archon rather than writing through it", () => {
	// The link goes in only where the Profile names the commands add-on (fac-amz.5).
	const mac = makeMac({ profile: squashProfile });

	try {
		// An earlier Factory on this Mac: its wrapper, reached from ~/.local/bin/archon by a
		// link, holding its own text so an overwrite through the link is unmistakable.
		const previous = join(mac.home, "earlier-factory", "bin", "archon");
		const previousWrapper = '#!/bin/sh\n# The earlier Factory on this Mac\nexec "$HOME/earlier-factory/bin/archon" "$@"\n';
		mkdirSync(dirname(previous), { recursive: true });
		mkdirSync(dirname(onPath(mac)), { recursive: true });
		writeFileSync(previous, previousWrapper);
		symlinkSync(previous, onPath(mac));

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(readFileSync(previous, "utf8"), previousWrapper, "the file the earlier Factory's link pointed at is unchanged");
		assert.ok(lstatSync(onPath(mac)).isSymbolicLink(), "~/.local/bin/archon is still a link");
		assert.equal(realpathSync(onPath(mac)), realpathSync(installedWrapper(mac)), "the link resolves to the Factory's own wrapper");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the wrapper adds --base from FACTORY_PM_BRANCH alone, with no old workspace key named", () => {
	// An EM's shell exports FACTORY_PM_BRANCH with its Epic's branch, and Archon would cut
	// the Run from the project's default branch instead, landing it there; the Epic branch
	// is the right base (fac-02k, fac-as77.1.6).
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "em-repo-fac-1 · fac-1"], {
				FACTORY_PM_BRANCH: "fac-1-build-the-epic",
			}),
			"workflow run factory-build --base fac-1-build-the-epic --detach em-repo-fac-1 · fac-1",
			"the Run's base is the branch FACTORY_PM_BRANCH names",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("WORKSPACE=worktree alone adds no --base, because no branch is named", () => {
	// The Mac-wide workspace setting is gone (fac-as77.1.6): a shell that still carries the
	// old key, but no FACTORY_PM_BRANCH, gets its command unchanged.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-build-1 · fac-1"], {
				WORKSPACE: "worktree",
			}),
			"workflow run factory-build --detach pm-build-1 · fac-1",
			"the command passes through as it was given, with no --base invented",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the wrapper leaves an adopting Run alone when FACTORY_PM_BRANCH is set, because Archon refuses --base with --adopt", () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--adopt", "withheld-1", "--detach", "pm-build-1 · fac-1"], {
				FACTORY_PM_BRANCH: "pm/build-1",
			}),
			"workflow run factory-build --adopt withheld-1 --detach pm-build-1 · fac-1",
			"the adopting Run keeps the command its caller gave",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a --base the caller passed is kept, not doubled, when FACTORY_PM_BRANCH is set", () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-research", "--base", "release", "--detach", "pm-build-1 · why"], {
				FACTORY_PM_BRANCH: "pm/build-1",
			}),
			"workflow run factory-research --base release --detach pm-build-1 · why",
			"a base the caller chose is not replaced",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a shell with no FACTORY_PM_BRANCH gets the wrapper's command unchanged", () => {
	// FactoryClaw and the Human's own shells call the same archon; only an EM's shell names
	// FACTORY_PM_BRANCH, so only its Runs take the branch default.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			wrapperArgs(mac, ["workflow", "run", "factory-build", "--detach", "pm-build-1 · fac-1"]),
			"workflow run factory-build --detach pm-build-1 · fac-1",
			"the command passes through as it was given",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
