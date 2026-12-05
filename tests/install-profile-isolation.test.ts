/**
 * A test Profile that names no Archon home or library must never reach the live Factory:
 * the fixture reads a Profile the way the installer does (sourcing it), so a key the
 * Profile leaves out must not fall back to the parent shell, where every Run and Manager
 * shell exports the live ARCHON_HOME and LIBRARY (fac-kdzp). The seam is installation.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeMac, profileValue } from "./fixtures/install-mac.ts";

void test("a Profile naming neither Archon home nor library never resolves the live Factory", () => {
	const sentinelDir = mkdtempSync(join(tmpdir(), "factory-live-sentinel-"));
	const sentinelArchon = join(sentinelDir, "archon");
	const sentinelLibrary = join(sentinelDir, "workflows");
	const previousArchon = process.env.ARCHON_HOME;
	const previousLibrary = process.env.LIBRARY;
	process.env.ARCHON_HOME = sentinelArchon;
	process.env.LIBRARY = sentinelLibrary;

	try {
		const homeDir = mkdtempSync(join(tmpdir(), "factory-profile-home-"));
		const profilePath = join(homeDir, "profile");
		writeFileSync(profilePath, "WORKSPACE=project\n");

		assert.equal(profileValue(homeDir, profilePath, "ARCHON_HOME"), "", "an omitted Archon home resolves to nothing, never the live Factory");
		assert.equal(profileValue(homeDir, profilePath, "LIBRARY"), "", "an omitted library resolves to nothing, never the live Factory");

		assert.throws(
			() => makeMac({ profile: "WORKSPACE=project\n" }),
			/outside/,
			"a Mac whose Archon home resolves outside its temporary HOME stops instead of writing there",
		);
		assert.deepEqual(readdirSync(sentinelDir), [], "the sentinel folder the parent shell named stays empty");
	} finally {
		if (previousArchon === undefined) {delete process.env.ARCHON_HOME;}
		else {process.env.ARCHON_HOME = previousArchon;}

		if (previousLibrary === undefined) {delete process.env.LIBRARY;}
		else {process.env.LIBRARY = previousLibrary;}

		rmSync(sentinelDir, { recursive: true, force: true });
	}
});
