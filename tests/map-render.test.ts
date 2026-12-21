/**
 * The map names every listed path that is missing (fac-fca). The seam is map/render run
 * against a temporary paths.txt: the test reads its stdout, which is the only place the
 * missing paths appear, never the code that finds them.
 *
 * A path line carries an optional tag, in brackets, and the tag sits wherever it reads
 * best: after the note, or between the path and the note. The tag is not part of the
 * path, so render must test the path alone either way.
 *
 * This file also holds the pi-image-paste shipped-source check (fac-as77.128.1): its seam
 * is the shipped files themselves, read as text, as in tests/no-claws.test.ts.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

/**
 * Runs the repo's map/render beside a paths.txt the test writes, and returns its stdout.
 * render reads paths.txt and page.html from its own folder, so the copy needs both, and
 * it writes the page it builds to the file named on its command line.
 */
const render = (paths: string): string => {
	const dir = scratchDir("factory-map-");
	copyFileSync(join(root, "map", "render"), join(dir, "render"));
	chmodSync(join(dir, "render"), 0o755);
	copyFileSync(join(root, "map", "page.html"), join(dir, "page.html"));
	writeFileSync(join(dir, "paths.txt"), paths);

	return execFileSync("python3", [join(dir, "render"), join(dir, "map.html")], { encoding: "utf8" });
};

void test("map/render checks a tagged path alone, wherever its tag sits", () => {
	const dir = scratchDir("factory-map-tree-");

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
	const dir = scratchDir("factory-map-core-");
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

/** Every shipped file: what scripts/size counts, which is what install copies or links
 * into place, beside the documents a stranger reads that the count leaves out: the root
 * documents, pi-agent/README.md's package paragraph, and map/paths.txt, which names the
 * packages a pi folder loads. Tests, the spec, `docs/` and `reference/` are not shipped. */
const shippedFiles = (): Array<string> => {
	const countedFiles = counted().map((line) => line.slice(line.indexOf("\t") + 1));
	const extras = ["README.md", "SETUP.md", "AGENTS.md", "pi-agent/README.md", "map/paths.txt"];

	return [...countedFiles, ...extras.filter((extra) => !countedFiles.includes(extra))].map((file) =>
		join(root, file),
	);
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

void test("the map names the pi-image-paste fork checkout among the projects (fac-as77.128.1)", () => {
	const lines = readFileSync(join(root, "map", "paths.txt"), "utf8").split("\n");
	const projectsAt = lines.indexOf("## Projects");
	const relatedAt = lines.indexOf("## Related");

	assert.ok(projectsAt >= 0 && relatedAt > projectsAt, "paths.txt carries a Projects section before Related");

	const at = lines.findIndex((line) => line.startsWith("~/Developer/projects/pi-image-paste  — "));

	assert.ok(at > projectsAt && at < relatedAt, "paths.txt names ~/Developer/projects/pi-image-paste among the projects");
	assert.match(
		lines[at],
		/^~\/Developer\/projects\/pi-image-paste {2}— pi-image-paste; see its ownership statement on its root Bead; pane pm-pi-image-paste; check npm test; the fork of pi-image-paste 1\.0\.0, released as v1\.0\.1 \(fac-as77\.128\.1\)$/,
		"the fork line takes the neighbouring project form",
	);
	assert.equal(lines[at + 1], "  .beads/  [runtime]", "the fork line lists its Beads folder");
	assert.equal(lines[at + 2], "  .archon/.env  [secret]", "the fork line lists its .archon/.env");
});

void test("no shipped file presents npm:pi-image-paste as the source to install (fac-as77.128.1)", () => {
	// The fork keeps the package name pi-image-paste, so a shipped file may name the
	// package; what none may do is present the npm source as the one to install. The
	// fork source is named by the Profile and the person's own pi settings after
	// landing, outside this repo, and the pi-agent README paragraph that lists the
	// package among the example Profile's packages belongs to fac-as77.91.1.
	const source = "npm:pi-image-paste";
	const offenders: Array<string> = [];

	for (const file of shippedFiles()) {
		const lines = readFileSync(file, "utf8").split("\n");

		for (const [index, line] of lines.entries()) {
			if (line.includes(source)) {
				offenders.push(`${relative(root, file)}:${index + 1}: ${line.trim()}`);
			}
		}
	}

	assert.deepEqual(offenders, [], "no shipped file presents npm:pi-image-paste as the source to install");
});
