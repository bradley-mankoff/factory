/**
 * bin/code-map builds the code map report a build Run's standards review reads
 * (fac-1vm6.2): it rebuilds code-review-graph's map in the Run's worktree and prints
 * `detect-changes --base $BASE_BRANCH --brief`, writing the same text to
 * $ARTIFACTS_DIR/code-map.md for the Run's record. The seam is the command: a temporary
 * home and artifacts folder, a stand-in code-review-graph at the edge that writes down
 * how it was called, and a bare PATH plus an empty home so the missing-tool path finds
 * no real installation. Nothing here looks inside bin/code-map.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const codeMap = join(root, "bin", "code-map");

type Mac = {
	dir: string;
	bin: string;
	run: (env?: NodeJS.ProcessEnv) => { status: number | null; stdout: string; stderr: string };
	report: () => string;
};

/** One temporary Mac: a home with no tool installation, a stub bin, and a Run's artifacts. */
const makeMac = (): Mac => {
	const dir = mkdtempSync(join(tmpdir(), "factory-code-map-"));
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const artifacts = join(dir, "artifacts");
	mkdirSync(home, { recursive: true });
	mkdirSync(bin, { recursive: true });
	mkdirSync(artifacts, { recursive: true });

	const env = {
		...process.env,
		HOME: home,
		PATH: bin,
		ARTIFACTS_DIR: artifacts,
		WORKFLOW_ID: "run-123",
		STUB_LOG: join(dir, "tool-log"),
		STUB_MODE: "ok",
	};

	const run = (extra?: NodeJS.ProcessEnv) => spawnSync(codeMap, [], { cwd: dir, encoding: "utf8", env: { ...env, ...extra } });
	const report = () => readFileSync(join(artifacts, "code-map.md"), "utf8");

	return { dir, bin, run, report };
};

/** A stand-in code-review-graph on the Mac's stub bin: it writes down every call, then
 * answers the way the tool does, or fails the call the mode names. */
const stubTool = (bin: string): void => {
	writeFileSync(
		join(bin, "code-review-graph"),
		[
			"#!/bin/sh",
			String.raw`printf '%s\n' "$*" >> "$STUB_LOG"`,
			'if [ "$1" = build ]; then [ "$STUB_MODE" = build-fails ] && exit 1; exit 0; fi',
			'[ "$STUB_MODE" = detect-fails ] && exit 1',
			String.raw`printf 'Analyzed 2 changed file(s):\n  - Overall risk score: 0.10\n'`,
			"",
		].join("\n"),
		{ mode: 0o755 },
	);
};

void test("without code-review-graph the Run still reaches the review, with a one-line note in the report's place", () => {
	const mac = makeMac();

	const result = mac.run({ BASE_BRANCH: "main" });

	assert.equal(result.status, 0, "a missing tool never fails the Run");

	const note = "code-map: code-review-graph is not installed on this Mac, so the standards review has no code map report; reviewing from the diff alone.\n";
	assert.equal(result.stdout, note, "the note is the node's whole output, so the review prompt holds it");
	assert.equal(result.stdout.trim().split("\n").length, 1, "the note is one line");
	assert.equal(mac.report(), note, "the same note is the Run's record in the artifacts");
});

void test("with code-review-graph the standards review reads the detect-changes report for the Run's diff against its base", () => {
	const mac = makeMac();
	stubTool(mac.bin);

	const result = mac.run({ BASE_BRANCH: "main", STUB_MODE: "ok" });

	assert.equal(result.status, 0, "the report never fails the Run");

	const brief = "Analyzed 2 changed file(s):\n  - Overall risk score: 0.10\n";
	assert.equal(result.stdout, brief, "the node prints the brief report, so the review prompt holds it");
	assert.equal(mac.report(), brief, "the same report is the Run's record in the artifacts");

	const calls = readFileSync(join(mac.dir, "tool-log"), "utf8").split("\n").filter(Boolean);
	assert.deepEqual(calls, ["build -q", "detect-changes --base main --brief"], "the map is rebuilt, then read for the Run's base");
});

void test("a tool install.sh put in the Factory's own tools folder is found without anything on PATH", () => {
	const mac = makeMac();
	const toolsBin = join(mac.dir, "home", ".local", "share", "factory", "tools", "bin");
	mkdirSync(toolsBin, { recursive: true });
	stubTool(toolsBin);

	const result = mac.run({ BASE_BRANCH: "main", STUB_MODE: "ok" });

	assert.equal(result.status, 0, "the report never fails the Run");

	const brief = "Analyzed 2 changed file(s):\n  - Overall risk score: 0.10\n";
	assert.equal(result.stdout, brief, "the node prints the brief report, so the review prompt holds it");
	assert.equal(mac.report(), brief, "the same report is the Run's record in the artifacts");

	const calls = readFileSync(join(mac.dir, "tool-log"), "utf8").split("\n").filter(Boolean);
	assert.deepEqual(calls, ["build -q", "detect-changes --base main --brief"], "the map is rebuilt, then read for the Run's base");
});

void test("a map the tool cannot rebuild leaves a one-line note, and the Run still reaches the review", () => {
	const mac = makeMac();
	stubTool(mac.bin);

	const result = mac.run({ BASE_BRANCH: "main", STUB_MODE: "build-fails" });

	assert.equal(result.status, 0, "a failed build never fails the Run");

	const note = "code-map: code-review-graph could not rebuild its map in this Run's worktree, so the standards review has no code map report; reviewing from the diff alone.\n";
	assert.equal(result.stdout, note, "the note is the node's whole output, so the review prompt holds it");
	assert.equal(result.stdout.trim().split("\n").length, 1, "the note is one line");
	assert.equal(mac.report(), note, "the same note is the Run's record in the artifacts");
});

void test("a diff the tool cannot read leaves a one-line note, and the Run still reaches the review", () => {
	const mac = makeMac();
	stubTool(mac.bin);

	const result = mac.run({ BASE_BRANCH: "main", STUB_MODE: "detect-fails" });

	assert.equal(result.status, 0, "a failed report never fails the Run");

	const note = "code-map: code-review-graph could not read this Run's diff against its base, so the standards review has no code map report; reviewing from the diff alone.\n";
	assert.equal(result.stdout, note, "the note is the node's whole output, so the review prompt holds it");
	assert.equal(result.stdout.trim().split("\n").length, 1, "the note is one line");
	assert.equal(mac.report(), note, "the same note is the Run's record in the artifacts");
});
