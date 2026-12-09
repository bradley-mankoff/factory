/**
 * bin/run-link prints a Run's address in Archon's web UI from its id (fac-mre8.17), so a
 * Bead's record of a Run links to the Run's page: the loopback address, the port the
 * archon-web login job uses, and the Run page's path in Archon's web UI, `/console/r/<id>`
 * in Archon 0.18.0, read from the downloaded web bundle (`archon serve --download-only`).
 * The seam is the command. Nothing here looks inside bin/run-link.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const runLink = join(root, "bin", "run-link");

void test("a Run id prints its Archon web UI address on the loopback address and the archon-web port", () => {
	const result = spawnSync(runLink, ["615c9e20-a108-45f3-82b7-64c489579248"], { encoding: "utf8" });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout, "http://127.0.0.1:3090/console/r/615c9e20-a108-45f3-82b7-64c489579248\n");
});

void test("the address reads its port from the pin beside it, the one the archon-web login job reads", () => {
	// Install puts the helper in bin/ and scripts/install.sh beside it in both a checkout
	// and an installed Factory, so the pin travels with the helper: a copy laid out the
	// way install lays it out, with another port pinned, prints that port.
	const dir = mkdtempSync(join(tmpdir(), "factory-run-link-"));

	try {
		mkdirSync(join(dir, "bin"), { recursive: true });
		mkdirSync(join(dir, "scripts"), { recursive: true });
		copyFileSync(runLink, join(dir, "bin", "run-link"));
		writeFileSync(join(dir, "scripts", "install.sh"), "#!/bin/sh\narchon_web_port=3199\n");

		const result = spawnSync(join(dir, "bin", "run-link"), ["run-123"], { encoding: "utf8" });

		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stdout, "http://127.0.0.1:3199/console/r/run-123\n");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
