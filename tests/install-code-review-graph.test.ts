/**
 * install ensures code-review-graph where a Run's code-map node finds it (fac-1vm6.2):
 * with the embeddings extra, in the Factory's own tools folder, leaving a tool the Run
 * would already find alone. The seam is installation: scripts/install.sh runs on a
 * temporary Mac with stand-ins at the system's edges, and the test reads back the tool
 * it leaves and the uv calls it made. Nothing here looks inside install.sh. The PATH is
 * scrubbed of any folder holding a real code-review-graph, so a Mac with none is really
 * one without it; the absolute tool folders the helper checks are this Mac's own, which
 * hold no tool.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The Factory's own tools folder, where install puts the embeddings build. */
const toolsBin = (mac: Mac): string => join(mac.home, ".local", "share", "factory", "tools", "bin");

/** The embeddings build install leaves there. */
const installedTool = (mac: Mac): string => join(toolsBin(mac), "code-review-graph");

/** A Mac whose shell finds no real code-review-graph: every PATH folder holding one is
 * dropped, except the temporary Mac's own stub folders, which never hold one. A Run's
 * shell with launchd's bare PATH finds none either, so this is the Mac the Bead names. */
const withoutRealTool = (mac: Mac): void => {
	const keep = new Set([join(dirname(mac.home), "bin"), join(mac.home, ".homebrew", "bin")]);
	const entries = (mac.env.PATH ?? "").split(":").filter(Boolean);
	mac.env.PATH = entries
		.filter((dir) => {
			if (keep.has(dir) || dir.startsWith(`${mac.home}/`)) {return true;}

			try {
				return !existsSync(join(dir, "code-review-graph"));
			} catch {
				return true;
			}
		})
		.join(":");
};

/** A Mac with no uv: the stand-in removed and every PATH folder holding a real one
 * dropped, so `command -v uv` fails the way it does on a Mac without one. */
const withoutUv = (mac: Mac): void => {
	rmSync(join(dirname(mac.home), "bin", "uv"), { force: true });
	const keep = new Set([join(dirname(mac.home), "bin"), join(mac.home, ".homebrew", "bin")]);
	const entries = (mac.env.PATH ?? "").split(":").filter(Boolean);
	mac.env.PATH = entries
		.filter((dir) => {
			if (keep.has(dir) || dir.startsWith(`${mac.home}/`)) {return true;}

			try {
				return !existsSync(join(dir, "uv"));
			} catch {
				return true;
			}
		})
		.join(":");
};

void test("a Mac with no tool gets one uv install of code-review-graph[embeddings] into the Factory's own tools folder", () => {
	const mac = makeMac();
	withoutRealTool(mac);

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(logOf(mac.logs.uv), /code-review-graph\[embeddings\]/, "install asks uv for the embeddings build");
		assert.ok(existsSync(installedTool(mac)), "the embeddings build is where a Run's code-map helper looks");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second install makes no new uv call, leaving the tool in place", () => {
	const mac = makeMac();
	withoutRealTool(mac);

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		const calls = logOf(mac.logs.uv);
		assert.match(calls, /code-review-graph\[embeddings\]/, "the first install asks uv for the embeddings build");

		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(logOf(mac.logs.uv), calls, "the second install asks uv for nothing new");
		assert.ok(existsSync(installedTool(mac)), "the embeddings build is still where a Run's code-map helper looks");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Mac that already has ~/.local/bin/code-review-graph gets no uv call and no second copy", () => {
	const mac = makeMac();
	withoutRealTool(mac);
	const owned = join(mac.home, ".local", "bin", "code-review-graph");
	mkdirSync(dirname(owned), { recursive: true });
	writeFileSync(owned, "#!/bin/sh\nexit 0\n");
	chmodSync(owned, 0o755);

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(logOf(mac.logs.uv), "", "install asks uv for nothing when the Run already finds a tool");
		assert.ok(existsSync(owned), "the Mac's own tool is left alone");
		assert.ok(existsSync(toolsBin(mac)), "the Factory's own tools folder is still made");
		assert.equal(existsSync(installedTool(mac)), false, "no second copy is installed beside the one the Run finds");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Mac without uv still installs with exit 0, leaving a note and no tool", () => {
	const mac = makeMac();
	withoutRealTool(mac);
	withoutUv(mac);

	try {
		const result = mac.install();
		assert.equal(result.status, 0, "a missing uv never fails the install");

		assert.equal(logOf(mac.logs.uv), "", "install asks uv for nothing it cannot call");
		assert.ok(existsSync(toolsBin(mac)), "the Factory's own tools folder is still made");
		assert.equal(existsSync(installedTool(mac)), false, "no tool is left where a Run's code-map helper looks");
		assert.match(result.stderr, /uv is not installed/, "the install names the missing uv and where to retry");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
