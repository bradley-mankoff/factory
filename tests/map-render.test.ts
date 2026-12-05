/**
 * The map names every listed path that is missing (fac-fca). The seam is map/render run
 * against a temporary paths.txt: the test reads its stdout, which is the only place the
 * missing paths appear, never the code that finds them.
 *
 * A path line carries an optional tag, in brackets, and the tag sits wherever it reads
 * best: after the note, or between the path and the note. The tag is not part of the
 * path, so render must test the path alone either way.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

/**
 * Runs the repo's map/render beside a paths.txt the test writes, and returns its stdout.
 * render reads paths.txt and page.html from its own folder, so the copy needs both, and
 * it writes the page it builds to the file named on its command line.
 */
const render = (paths: string): string => {
	const dir = mkdtempSync(join(tmpdir(), "factory-map-"));
	copyFileSync(join(root, "map", "render"), join(dir, "render"));
	chmodSync(join(dir, "render"), 0o755);
	copyFileSync(join(root, "map", "page.html"), join(dir, "page.html"));
	writeFileSync(join(dir, "paths.txt"), paths);

	return execFileSync("python3", [join(dir, "render"), join(dir, "map.html")], { encoding: "utf8" });
};

void test("map/render checks a tagged path alone, wherever its tag sits", () => {
	const dir = mkdtempSync(join(tmpdir(), "factory-map-tree-"));

	// Every folder here exists, so none of these lines may be reported missing. One line
	// puts the tag after the note, one puts it before, and one puts two tags in one
	// bracket before the note, which is where the map's own paths.txt put them.
	const present = {
		"tag-after-note": "  tag-after-note/  — The tag comes after the note  [runtime]",
		"tag-before-note": "  tag-before-note/  [runtime]  — The tag comes before the note",
		"two-tags-one-bracket": "  two-tags-one-bracket/  [source, installed]  — Two tags in one bracket",
	};

	for (const name of Object.keys(present)) {mkdirSync(join(dir, name));}
	const missingName = "genuinely-missing";
	const missing = `  ${missingName}/  [runtime]  — No folder here, so it is reported`;

	const out = render(
		["## Fixture", `${dir}  — The fixture root`, ...Object.values(present), missing, ""].join("\n"),
	);

	const reported = out
		.split("\n")
		.filter((line) => line.startsWith("missing: "))
		.map((line) => line.slice("missing: ".length));

	// The tag is not part of the path: the path reported is the folder alone, joined to the
	// fixture root it sits under.
	assert.deepEqual(reported, [`${join(dir, missingName)}/`]);
});

/**
 * Builds the map from this repo, whose scripts/size sits beside map/, and reads the core
 * view render embedded in the page. The page is the seam: the view a person sees, not the
 * count behind it.
 */
type CoreFile = { path: string; lines: number };

type CoreArea = { lines: number; files: Array<CoreFile> };

type CoreView = { total: number; areas: Array<CoreArea> };

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks a number before the test reads it as a count. */
function isNumber(value: unknown): value is number {
	return typeof value === "number";
}

/** A guard that checks the embedded core view before the test reads its areas. */
function isCoreView(value: unknown): value is CoreView {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("total" in value) || !("areas" in value)) {
		return false;
	}

	if (!isNumber(value.total) || !Array.isArray(value.areas)) {
		return false;
	}

	return value.areas.every((area: unknown): area is CoreArea => {
		if (typeof area !== "object" || area === null || Array.isArray(area)) {
			return false;
		}

		if (!("lines" in area) || !("files" in area)) {
			return false;
		}

		if (!isNumber(area.lines) || !Array.isArray(area.files)) {
			return false;
		}

		return area.files.every((file: unknown): file is CoreFile => {
			if (typeof file !== "object" || file === null || Array.isArray(file)) {
				return false;
			}

			if (!("path" in file) || !("lines" in file)) {
				return false;
			}

			return isString(file.path) && isNumber(file.lines);
		});
	});
}

/**
 * Builds the map from this repo, whose scripts/size sits beside map/, and reads the core
 * view render embedded in the page. The page is the seam: the view a person sees, not the
 * count behind it.
 */
const coreView = (): CoreView => {
	const dir = mkdtempSync(join(tmpdir(), "factory-map-core-"));
	const page = join(dir, "map.html");
	execFileSync("python3", [join(root, "map", "render"), page], { cwd: root });

	const match = /<script type="application\/json" id="core-data">([\s\S]*?)<\/script>/.exec(
		readFileSync(page, "utf8"),
	);

	assert.ok(match, "the page carries the core view");

	const parsed: unknown = JSON.parse(match[1]);

	if (!isCoreView(parsed)) {
		throw new Error("the page carries no core view");
	}

	return parsed;
};

// scripts/size --by-file prints one `lines<TAB>path` line per file, grouped by area, then
// the total, which names no file and so is dropped: what remains is the expected listing.
const counted = (): Array<string> => {
	const lines = execFileSync("python3", [join(root, "scripts", "size"), "--by-file"], {
		encoding: "utf8",
	})
		.trim()
		.split("\n");

	lines.pop();

	return lines;
};

void test("map/render's core view lists exactly the files scripts/size counts, with their lines", () => {
	const listed = coreView().areas.flatMap((area) =>
		area.files.map((file) => `${file.lines}\t${file.path}`),
	);

	assert.deepEqual(listed.sort(), counted().sort());
});

void test("map/render's core view area totals sum to the total scripts/size prints", () => {
	const core = coreView();

	const total = Number(
		execFileSync("python3", [join(root, "scripts", "size")], { encoding: "utf8" }).trim(),
	);

	const areaTotal = core.areas.reduce((sum, area) => sum + area.lines, 0);
	assert.equal(core.total, total);
	assert.equal(areaTotal, total);
});
