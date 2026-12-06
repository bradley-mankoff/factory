/**
 * A Run's agents see images because install places Photon's wasm beside the pi
 * provider (fac-61pv). pi resizes every image it reads with the Photon library,
 * whose code loads photon_rs_bg.wasm from its own folder; Archon 0.18.0 runs pi
 * nodes inside the compiled program plugins/archon-provider-pi, which carries
 * Photon's code with the build machine's folder baked in, so that file is never
 * found and every resize returns nothing. install puts the file beside the
 * provider program, at $ARCHON_HOME/plugins/photon_rs_bg.wasm, from the
 * Factory's own pi, because both the build set's pi 1.7.0 and the Manager set's
 * pi 1.8.0 pin @silvia-odwyer/photon-node 0.3.4 exactly. The seam is
 * installation: scripts/install.sh runs on a temporary Mac with stand-ins at
 * the system's edges, and the test reads back the file install leaves beside
 * the provider. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, pinnedValue } from "./fixtures/install-mac.ts";

const repoRoot = join(import.meta.dirname, "..");

/** The Factory's own pi, whose photon-node copy is the one Runs need. */
const piRoot = (home: string): string => join(home, ".local", "share", "factory", "pi");

/** The photon-node copy inside the Factory's own pi. */
const photonDir = (home: string): string => join(piRoot(home), "node_modules", "@silvia-odwyer", "photon-node");

/** The wasm beside the pi provider program, where pi's fallback finds it. */
const destWasm = (home: string, archonHome: string): string => join(archonHome, "plugins", "photon_rs_bg.wasm");

/** The Archon home this test Mac installs into. */
const archonHomeOf = (home: string): string => join(home, ".local", "share", "factory", "archon");

/** A photon-node copy at the expected version, with its wasm bytes. */
const seedPhoton = (home: string, version: string, bytes: string): void => {
	const dir = photonDir(home);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "package.json"), `{"name": "@silvia-odwyer/photon-node", "version": "${version}"}\n`);
	writeFileSync(join(dir, "photon_rs_bg.wasm"), bytes);
};

void test("install names the Photon version the Runs' pi expects, 0.3.4, beside its other pins", () => {
	assert.equal(pinnedValue("photon_version"), "0.3.4");
});

void test("install puts the Factory pi's photon wasm beside the provider, byte for byte, and a second install leaves it so", () => {
	const mac = makeMac();
	const archonHome = archonHomeOf(mac.home);
	seedPhoton(mac.home, "0.3.4", "wasm-bytes-expected\n");

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		const dest = destWasm(mac.home, archonHome);
		assert.ok(existsSync(dest), "the wasm is beside the pi provider");
		assert.equal(readFileSync(dest, "utf8"), "wasm-bytes-expected\n", "the wasm is byte for byte the Factory pi's copy");

		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(readFileSync(dest, "utf8"), "wasm-bytes-expected\n", "a second install leaves it so");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Factory pi with another photon-node version installs nothing, keeps what is there, and says Runs cannot see images", () => {
	const mac = makeMac();
	const archonHome = archonHomeOf(mac.home);
	seedPhoton(mac.home, "0.9.9", "wasm-bytes-other\n");
	const dest = destWasm(mac.home, archonHome);
	mkdirSync(dirname(dest), { recursive: true });
	writeFileSync(dest, "wasm-bytes-kept\n");

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(readFileSync(dest, "utf8"), "wasm-bytes-kept\n", "any file already beside the provider is left alone");
		const output = `${result.stdout}\n${result.stderr}`;
		const lines = output.split("\n").filter((line) => line.includes("Runs cannot see images"));
		assert.equal(lines.length, 1, `install prints one line saying Runs cannot see images and why, got: ${output}`);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the spec's version section says Runs see images because install places this file", () => {
	const spec = readFileSync(join(repoRoot, "2026-10-16-factory-stack.md"), "utf8");
	assert.match(spec, /photon_version/, "the spec names the photon pin");
	assert.match(spec, /Runs see images because install places/, "the spec says where the version set is described that Runs see images");
});

void test("the map lists the wasm beside the provider with what it is for", () => {
	const map = readFileSync(join(repoRoot, "map", "paths.txt"), "utf8");
	assert.match(map, /plugins\/photon_rs_bg\.wasm/, "the map lists the new path");
});
