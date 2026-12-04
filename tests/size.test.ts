import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The seam is scripts/size, run against a throwaway git repo and against fixtures that sit
// in the areas install ships. The repo is never committed: untracked files git does not
// ignore count, so fixtures need no commit.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const size = path.join(repoRoot, "scripts", "size");

const fixtureRepo = (files: Record<string, string>): string => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "factory-size-"));
	execFileSync("git", ["init", "-q", "-b", "main", root]);

	for (const [name, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
		fs.writeFileSync(path.join(root, name), text);
	}

	return root;
};

const run = (root: string, ...flags: Array<string>): string =>
	execFileSync("python3", [size, root, ...flags], { encoding: "utf-8" }).trim();

// scripts/size --by-file prints one `lines<TAB>path` line per file, grouped by area, then
// the total, which names no file and so is dropped.
const countedByFile = (root: string): Record<string, number> => {
	const lines = run(root, "--by-file").split("\n");
	lines.pop();

	return Object.fromEntries(
		lines.map((line) => {
			const [count, file] = line.split("\t");

			return [file, Number(count)];
		}),
	);
};

// The comment stripping is one behaviour, so its fixtures sit in the helpers area, which
// the keep rule counts: the seam is the count a person reads, never an internal function.
const counted: Record<string, string> = {
	// Module and function docstrings go; the multiline string assigned to message stays,
	// since it is code, and the trailing comment leaves its line counted.
	"bin/hello.py": `"""Module docstring."""

# A comment.

def greet(name):
    """Greet someone."""
    message = """not a docstring,
still code"""
    return message  # trailing comment counts the line
`,
	// The full-line // comment and the /* */ block go; the trailing comment leaves its
	// line counted.
	"bin/hello.js": `// full-line comment goes
/* block opens
   block continues */
const x = 1; // trailing comment counts the line
/* one-liner goes */
`,
	// A # heading is content in Markdown, unlike in code.
	"skills/hello.md": `# Heading counts

Text counts.
`,
	// The shebang is a comment like any other # line.
	"bin/hello.sh": `#!/bin/sh
# comment goes

echo hi
`,
};

void test("scripts/size counts the lines the Factory runs, not comments, docstrings or blanks", () => {
	const root = fixtureRepo(counted);
	// hello.py 4 (def, message lines, return) + hello.js 1 + hello.md 2 + hello.sh 1.
	assert.equal(run(root), "8");
});

void test("scripts/size counts what install copies or links into place, and only that", () => {
	const root = fixtureRepo({
		// Maintainers' reading and tooling, none of which ships to someone who pulls the
		// Factory: the spec, the repo's rules, the READMEs (except the Workflows page a
		// Project Manager picks from), the build files, the docs and map, the counter and
		// the check.
		"2026-10-16-factory-stack.md": "# Spec\n",
		"AGENTS.md": "# Rules\n",
		"README.md": "# Overview\n",
		"pi-agent/README.md": "# The pi folder\n",
		"Makefile": "check:\n\tscripts/check\n",
		".gitignore": "*.db\n",
		"docs/adr/001-a-decision.md": "# A decision\n",
		"map/paths.txt": "## Every path\n",
		"scripts/size": "# The counter\n",
		"scripts/check": "# The check\n",
		// The core: what install copies or links into place, and what those files run. Each
		// holds one counted line, so a literal count of one per file is the expected value.
		"GLOSSARY.md": "The words.\n",
		"workflows/factory/README.md": "How to pick a Workflow.\n",
		"workflows/factory/factory-build/factory-build.yaml": "name: factory-build\n",
		"scripts/install.sh": "install the Factory\n",
		"scripts/install-workflows": "copy the core Workflows\n",
		"bin/factory": "list the Asks\n",
		"project-manager/instructions.md": "lead the project\n",
		"skills/tdd/SKILL.md": "test first\n",
		"prompts/work.md": "build the Bead\n",
		"pi-agent/settings.json": "{}\n",
		"config/profile": "LANDING=squash\n",
		"demo/trim-idle": "trim the video\n",
		"factoryclaw/AGENTS.md": "carry the message\n",
		"openclaw-plugins/workshop-catch/index.js": "archive the skill\n",
		// Left out by the older decisions too: copied evidence, the tests, the Beads
		// database and the integration files bd init writes.
		"reference/notes.md": "Copied evidence.\n",
		"tests/size.test.ts": "the spec\n",
		".beads/a-record": "a Bead\n",
		".agents/skills/beads/SKILL.md": "Beads from pi\n",
	});

	const byFile = countedByFile(root);
	assert.deepEqual(byFile, {
		"GLOSSARY.md": 1,
		"workflows/factory/README.md": 1,
		"workflows/factory/factory-build/factory-build.yaml": 1,
		"scripts/install.sh": 1,
		"scripts/install-workflows": 1,
		"bin/factory": 1,
		"project-manager/instructions.md": 1,
		"skills/tdd/SKILL.md": 1,
		"prompts/work.md": 1,
		"pi-agent/settings.json": 1,
		"config/profile": 1,
		"demo/trim-idle": 1,
		"factoryclaw/AGENTS.md": 1,
		"openclaw-plugins/workshop-catch/index.js": 1,
	});
});
