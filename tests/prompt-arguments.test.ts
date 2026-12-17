/**
 * Every prompt template the Factory ships under project-manager/ whose front matter
 * carries an argument-hint must carry $ARGUMENTS or $@ in its body (fac-as77.2). pi
 * expands a template's arguments only where a placeholder appears and drops them
 * otherwise, so a template with an argument-hint but no placeholder reaches its agent
 * with the person's arguments silently gone: /chains --holistic once ran as a scoped
 * edit because chains.md named the flag in its hint but never placed it in its text.
 * The seam is the shipped Markdown files, read as text; nothing here loads pi.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

/** Every Markdown file the Factory ships under project-manager/, in sorted order. */
const templateFiles = (): Array<string> => {
	const files: Array<string> = [];

	const walk = (folder: string): void => {
		for (const entry of readdirSync(folder, { withFileTypes: true })) {
			const path = join(folder, entry.name);

			if (entry.isDirectory()) {walk(path);}
			else if (entry.name.endsWith(".md")) {files.push(path);}
		}
	};

	walk(join(root, "project-manager"));

	return files.sort();
};

/**
 * The front matter block of a template, the text between its opening and closing
 * lines. A file with no block carries no hint, so it is not one of the templates
 * this test holds to the rule.
 */
const frontmatterOf = (text: string): string | undefined => /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1];

/** The body of a template, everything after its front matter's closing line. */
const bodyOf = (text: string): string => text.replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "");

void test("every shipped prompt template with an argument-hint carries $ARGUMENTS or $@ in its body", () => {
	// An argument-hint promises the template takes arguments, and only a placeholder in
	// the body delivers them: pi's substituteArgs places arguments where $ARGUMENTS or
	// $@ appears and appends them nowhere, so a hint without a placeholder is a flag
	// the agent never sees. Reading the body past the front matter keeps the hint
	// itself, which names the flag but places nothing, from passing the test.
	const hinted = templateFiles().filter((file) => {
		const frontmatter = frontmatterOf(readFileSync(file, "utf8"));

		return frontmatter !== undefined && /^argument-hint:/m.test(frontmatter);
	});

	assert.ok(hinted.length > 0, "project-manager/ ships at least one template with an argument-hint");

	for (const file of hinted) {
		const body = bodyOf(readFileSync(file, "utf8"));
		assert.ok(
			body.includes("$ARGUMENTS") || body.includes("$@"),
			`${file} names an argument-hint but its body places no $ARGUMENTS or $@, so the person's arguments never reach the agent`,
		);
	}
});
