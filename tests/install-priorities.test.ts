/**
 * Install puts the priority guide where the shared rules send priority-setters (fac-as77.168.4).
 * The seam is installation: scripts/install.sh runs on a temporary HOME, and the test reads
 * the path from the installed project-manager/shared.md and finds the guide there. It catches
 * a guide the shared rules name but install does not ship, or ship somewhere else; it misses
 * what the guide says, which no test compares.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, squashProfile } from "./fixtures/install-mac.ts";

void test("after an install, the priority guide stands at the path the installed shared rules name", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const shared = readFileSync(join(mac.home, ".local", "share", "factory", "project-manager", "shared.md"), "utf8");
		const named = shared.match(/priority.*`(~\/[^`]+)`/)?.[1];
		assert.ok(named, "the installed shared rules name a priority guide by an installed path");

		const guide = join(mac.home, named.slice(2));
		assert.ok(existsSync(guide), `${named} stands on the installed Mac`);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
