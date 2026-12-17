/**
 * No shipped file names the removed outer layer (fac-38p.3): no OpenClaw agent, no claw,
 * no phone app it used, and no program that carried an Ask outward. The seam is the
 * shipped files themselves: what scripts/size counts, plus the Project Manager's
 * instructions, the glossary, the README, the setup guide and the core Workflows' files,
 * read as a stranger pulling the repo would read them. The spec and docs/adr sit outside
 * it, because they record the decision itself.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

/** One shipped file the Factory installs or tells a newcomer to read. */
type ShippedFile = { path: string };

/** The grouped count scripts/size prints, with the files it counted. */
type SizeReport = { areas: Array<{ files: Array<ShippedFile> }> };

/** A guard that checks one shipped file row before the test reads its path. */
function isShippedFile(value: unknown): value is ShippedFile {
	if (typeof value !== "object" || value === null || !("path" in value)) {
		return false;
	}

	const filePath: unknown = value.path;

	return typeof filePath === "string";
}

/** A guard that checks one counted area before the test reads its files. */
function isSizeArea(value: unknown): value is SizeReport["areas"][number] {
	if (typeof value !== "object" || value === null || !("files" in value)) {
		return false;
	}

	const files: unknown = value.files;

	return Array.isArray(files) && files.every(isShippedFile);
}

/** A guard that checks the parsed report before the test reads its file lists. */
function isSizeReport(value: unknown): value is SizeReport {
	if (typeof value !== "object" || value === null || !("areas" in value)) {
		return false;
	}

	const areas: unknown = value.areas;

	return Array.isArray(areas) && areas.every(isSizeArea);
}

/** Every file the Factory ships: what scripts/size counts, plus the root documents a
 * newcomer reads that the count leaves out. The spec and docs/adr are outside it. */
const shippedFiles = (): Array<string> => {
	const parsed: unknown = JSON.parse(execFileSync("python3", [join(root, "scripts", "size"), root, "--json"], { encoding: "utf8" }));

	if (!isSizeReport(parsed)) {throw new Error("scripts/size printed no file list");}

	const counted = parsed.areas.flatMap((area) => area.files.map((file) => file.path));

	for (const extra of ["README.md", "SETUP.md", "AGENTS.md"]) {
		if (!counted.includes(extra)) {counted.push(extra);}
	}

	return counted.sort();
};

/** The removed layer's names as one case-insensitive pattern. */
const removedLayer = /openclaw|factoryclaw|personalclaw|workclaw|\bclaw(s)?\b|telegram|\bconnectors?\b|outer_layer/i;

void test("no shipped file names the removed outer layer", () => {
	const failures: Array<string> = [];

	for (const path of shippedFiles()) {
		const text = readFileSync(join(root, path), "utf8");
		const hits = text.split("\n").map((line, at) => ({ line, at: at + 1 })).filter(({ line }) => removedLayer.test(line));

		for (const { line, at } of hits) {failures.push(`${path}:${at}: ${line.trim()}`);}
	}

	assert.deepEqual(failures, [], `shipped files name the removed layer:\n${failures.join("\n")}`);
});
