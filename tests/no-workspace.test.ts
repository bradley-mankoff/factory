/**
 * The Mac-wide workspace setting is gone (fac-as77.1.6): every Mac runs one Project
 * Manager per project in its main checkout, and only an EM's shell names a branch, through
 * FACTORY_PM_BRANCH. No shipped file may read WORKSPACE, so a Profile that still names it
 * changes nothing. The seam is the shipped tree itself and an installation on a stand-in
 * Mac whose Profile still names the key.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { makeMac, squashProfile } from "./fixtures/install-mac.ts";

const repoRoot = join(import.meta.dirname, "..");

/** Every shipped file install copies or links into place, beside the root documents a
 * stranger reads. Tests, the spec, `docs/` and `reference/` are not shipped. */
const shippedFolders = ["bin", "project-manager", "scripts", "config", "workflows", "skills", "prompts", "demo", "pi-agent"];
const shippedDocuments = ["README.md", "SETUP.md", "GLOSSARY.md"];

const shippedFiles = (): Array<string> => {
	const files: Array<string> = [];

	const walk = (folder: string): void => {
		for (const entry of readdirSync(folder, { withFileTypes: true })) {
			// install never copies node_modules into place (its demo sync excludes it), so a
			// locally generated copy is not a shipped file to check.
			if (entry.isDirectory() && entry.name === "node_modules") {continue;}

			const path = join(folder, entry.name);

			if (entry.isDirectory()) {walk(path);}
			else {files.push(path);}
		}
	};

	for (const folder of shippedFolders) {walk(join(repoRoot, folder));}

	for (const document of shippedDocuments) {files.push(join(repoRoot, document));}

	return files;
};

/** A read of the old key: a shell expansion, a default or assignment, an export of it, or
 * another program asking its environment for it. The lines in `project-manager/start` and
 * `scripts/install.sh` that report the key as no longer read name it in that notice, and
 * are allowed; no other line is excused for mentioning the notice. */
const readsWorkspace = /(\$WORKSPACE\b|\$\{WORKSPACE(?=[}:+\-?#])|\bWORKSPACE\s*:=|\bWORKSPACE\s*=(?!=)|\bexport\s+WORKSPACE\b|environ[^)]*\bWORKSPACE\b|getenv\([^)]*\bWORKSPACE\b|process\.env(\.|\[["'])WORKSPACE\b)/;

const isNoticeLine = (line: string): boolean =>
	line.includes("note: WORKSPACE in") && line.includes("is no longer read and is ignored.");

void test("no shipped file reads WORKSPACE", () => {
	const offenders: Array<string> = [];

	for (const file of shippedFiles()) {
		const lines = readFileSync(file, "utf8").split("\n");

		for (const [index, line] of lines.entries()) {
			if (readsWorkspace.test(line) && !isNoticeLine(line)) {
				offenders.push(`${relative(repoRoot, file)}:${index + 1}: ${line.trim()}`);
			}
		}
	}

	assert.deepEqual(offenders, [], "every Mac runs one Project Manager per project; nothing reads the old workspace key");
});

void test("the shipped Profile and SETUP.md do not name WORKSPACE", () => {
	for (const file of ["config/profile", "SETUP.md"]) {
		assert.ok(!readFileSync(join(repoRoot, file), "utf8").includes("WORKSPACE"), `${file} stops naming the key`);
	}
});

void test("install on a Mac whose Profile still names WORKSPACE=worktree says once that it is no longer read, and leaves that Profile as it is", () => {
	// The stand-in Mac's Profile is the squash one with the old key still in it. Install
	// prints one line saying so, and the Profile itself is never rewritten.
	const mac = makeMac({ profile: `${squashProfile}WORKSPACE=worktree\n` });
	const warning = "note: WORKSPACE in";

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const said = `${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.startsWith(warning));
		assert.deepEqual(said, [`note: WORKSPACE in ${mac.profile} is no longer read and is ignored.`]);
		assert.ok(readFileSync(mac.profile, "utf8").includes("WORKSPACE=worktree"), "install leaves the Mac's Profile as it is");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install says nothing about WORKSPACE when only the shell carries it and the Profile does not", () => {
	// A shell opened under an earlier Manager may still export the old key. That is not the
	// Profile naming it, so install must not claim the Profile names it.
	const mac = makeMac({ profile: squashProfile });
	mac.env.WORKSPACE = "worktree";

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const said = `${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.startsWith("note: WORKSPACE in"));
		assert.deepEqual(said, [], "no notice names the Profile for a key only the shell carries");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
