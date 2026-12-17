/**
 * scripts/check runs the Factory's linter, so a lint break fails the Run that made it instead
 * of reaching a final review (fac-as77.44.4). A Run's worktree has no node_modules by default,
 * and the linter's config imports the pinned packages in package.json, so the check installs
 * them with `npm ci` the first time it runs in a checkout and lints with the installed binary
 * after that. The seam is scripts/check itself, run the way a Run's recheck runs it: in a
 * scratch checkout holding only the real scripts/check, with a stub `npm` first on PATH that
 * plays the install by putting a stub oxlint in node_modules/.bin, recording what it was asked
 * for. The stub oxlint's own exit code is the lint verdict under test, so no test here needs
 * the network or the real lint packages.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

type ScratchCheck = {
	repo: string;
	stubBin: string;
	npmLog: string;
	lintLog: string;
	remove: () => void;
};

type Outcome = {
	status: number | null;
	stdout: string;
	stderr: string;
};

/** An executable file holding `body`, so a stub script needs no second write-and-chmod pair at each site. */
const writeExecutable = (file: string, body: string): void => {
	writeFileSync(file, body);
	chmodSync(file, 0o755);
};

/**
 * One scratch checkout: the real scripts/check under scripts/, a stub npm first on PATH, and
 * logs for what npm and the stub oxlint were asked to do. When `installed` is false the
 * checkout has no node_modules, as a Run's fresh worktree has none; the stub npm's install puts
 * the stub oxlint, exiting with `lintExit`, where npm ci would put the real one.
 */
const makeScratch = (lintExit: number, installed: boolean): ScratchCheck => {
	const dir = scratchDir("factory-lint-check-");
	const repo = join(dir, "repo");
	const stubBin = join(dir, "bin");
	const npmLog = join(dir, "npm.log");
	const lintLog = join(dir, "lint.log");
	const lintStub = join(dir, "oxlint-stub");
	mkdirSync(join(repo, "scripts"), { recursive: true });
	mkdirSync(stubBin, { recursive: true });
	writeFileSync(join(repo, "scripts", "check"), readFileSync(join(root, "scripts", "check"), "utf8"));

	const lintBody = `#!/bin/sh\nprintf '%s\\n' "$*" >> '${lintLog}'\nprintf 'the linter ran\\n'\nexit ${lintExit}\n`;

	writeExecutable(lintStub, lintBody);

	if (installed) {
		mkdirSync(join(repo, "node_modules", ".bin"), { recursive: true });
		writeExecutable(join(repo, "node_modules", ".bin", "oxlint"), lintBody);
	}

	writeExecutable(
		join(stubBin, "npm"),
		`#!/bin/sh\nprintf '%s\\n' "$*" >> '${npmLog}'\nmkdir -p node_modules/.bin\ncp '${lintStub}' node_modules/.bin/oxlint\nchmod +x node_modules/.bin/oxlint\n`,
	);

	return {
		repo,
		stubBin,
		npmLog,
		lintLog,
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
};

/** scripts/check run in the scratch checkout with the stub npm first on PATH. */
const runCheck = (scratch: ScratchCheck): Outcome => {
	const result = spawnSync("sh", [join(scratch.repo, "scripts", "check")], {
		cwd: scratch.repo,
		encoding: "utf8",
		env: { ...process.env, PATH: `${scratch.stubBin}:${process.env.PATH ?? ""}` },
	});

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

/** What a stub recorded in its log, or an empty string when it never ran. */
const logged = (log: string): string => (existsSync(log) ? readFileSync(log, "utf8") : "");

void test("scripts/check fails when the linter reports an error-level finding", () => {
	const scratch = makeScratch(1, false);

	try {
		const outcome = runCheck(scratch);
		assert.notEqual(outcome.status, 0, "the check fails on a lint error instead of passing the Run");
		assert.doesNotMatch(outcome.stdout, /check passed/, "a check the linter failed never claims it passed");
		assert.equal(logged(scratch.lintLog).trim(), ".", "the installed linter ran and its exit code is the verdict");
	} finally {
		scratch.remove();
	}
});

void test("scripts/check passes on a clean lint, after installing the pinned linter a fresh worktree does not have", () => {
	const scratch = makeScratch(0, false);

	try {
		const outcome = runCheck(scratch);
		assert.equal(outcome.status, 0, `a clean tree passes: ${outcome.stderr}`);
		assert.match(outcome.stdout, /check passed/, "the check reports its pass");
		assert.match(logged(scratch.npmLog), /^ci\b/, "with no node_modules, the check installs the pinned packages with npm ci first");
		assert.equal(logged(scratch.lintLog).trim(), ".", "the installed linter then lints the tree");
	} finally {
		scratch.remove();
	}
});

void test("scripts/check reuses the installed linter on a later run instead of installing again", () => {
	const scratch = makeScratch(0, true);

	try {
		const outcome = runCheck(scratch);
		assert.equal(outcome.status, 0, `a checkout with the linter installed passes: ${outcome.stderr}`);
		assert.equal(logged(scratch.npmLog), "", "npm never runs once node_modules holds the linter");
		assert.equal(logged(scratch.lintLog).trim(), ".", "the installed linter lints the tree");
	} finally {
		scratch.remove();
	}
});
