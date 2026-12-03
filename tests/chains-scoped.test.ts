/**
 * The /chains targets' words (fac-tue.2). The seam is the glossary text itself:
 * a scoped edit touches one Manager's own file, a holistic edit touches the
 * Mac-wide file, so a stranger opening the glossary learns which edit reaches
 * whom without reading the template.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const glossary = (): string => readFileSync(join(root, "GLOSSARY.md"), "utf8");

test("the glossary gains the scoped edit, which reaches one Manager alone", () => {
	const words = glossary();
	assert.match(words, /\bscoped\b/i, "the glossary names the scoped edit");
	assert.match(words, /one (Project )?Manager/i, "a scoped edit reaches one Manager alone");
});

test("the glossary gains the holistic edit, which reaches every Manager", () => {
	const words = glossary();
	assert.match(words, /\bholistic\b/i, "the glossary names the holistic edit");
	assert.match(words, /Mac-wide/i, "a holistic edit touches the Mac-wide file");
});
