import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { scratchDir } from "./fixtures/scratch.ts";

// The seam is scripts/size, run against a throwaway git repo and against fixtures that sit
// in the areas install ships, and against a throwaway home folder holding a stand-in
// pi-chains where pi-chains is in it. The repo is never committed: untracked files git does
// not ignore count, so fixtures need no commit.
const repoRoot = path.resolve(import.meta.dirname, "..");
const size = path.join(repoRoot, "scripts", "size");

const writeFiles = (root: string, files: Record<string, string>): void => {
	for (const [name, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
		fs.writeFileSync(path.join(root, name), text);
	}
};

const fixtureRepo = (files: Record<string, string>): string => {
	const root = scratchDir("factory-size-");
	execFileSync("git", ["init", "-q", "-b", "main", root]);
	writeFiles(root, files);

	return root;
};

// scripts/size finds pi-chains under the home folder it is run with, so each run names
// its home: an empty one holds no pi-chains, a stand-in one holds the copy given.
const runInHome = (root: string, home: string, ...flags: Array<string>): string =>
	execFileSync("python3", [size, root, ...flags], { encoding: "utf8", env: { ...process.env, HOME: home } }).trim();

const piChainsHome = (copies: Partial<Record<"pm-agent" | "pi-agent", Record<string, string>>>): string => {
	const home = scratchDir("factory-size-home-");

	for (const [agent, files] of Object.entries(copies)) {
		writeFiles(path.join(home, ".local", "share", "factory", agent, "git", "github.com", "bradley-mankoff", "pi-chains"), files);
	}

	return home;
};

// scripts/size --by-file prints one `lines<TAB>path` line per Factory file, then the
// Factory total and the pi-chains line, neither of which names a Factory file.
const countedByFile = (root: string, home: string): Record<string, number> => {
	const lines = runInHome(root, home, "--by-file").split("\n");
	lines.pop();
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
const counted = {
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
} satisfies Record<string, string>;

// A stand-in pi-chains, as pi installs it: program files in bin/, extensions/ and lib/
// count without comments or blank lines, .mjs, .ts and .mts alike; its tests/ and lint/
// folders stand outside the counted folders, and a document does not count even in a
// counted folder (lib/notes.md), because only program files are counted.
// bin/tool.mjs counts 2 and extensions/chains.ts 1 and lib/rules.mts 2, so the stand-in counts 5.
const piChains = {
	"bin/tool.mjs": `// a full-line comment goes
/* a block comment
   goes on */
const x = 1; // a trailing comment leaves its line counted

export const y = 2;
`,
	"extensions/chains.ts": `// a comment goes

const chain = 1;
`,
	"lib/rules.mts": `/* a block comment goes */
export type Rule = number; // a trailing comment leaves its line counted
const z = 3;
`,
	"tests/tool.test.ts": `const a = 1;
const b = 2;
const c = 3;
`,
	"lint/rules.ts": `const a = 1;
const b = 2;
const c = 3;
`,
	"README.md": `# pi-chains

Words do not count.
`,
	"lib/notes.md": `# Notes

Words in a counted folder do not count either.
`,
} satisfies Record<string, string>;

void test("scripts/size counts the lines the Factory runs, not comments, docstrings or blanks", () => {
	const root = fixtureRepo(counted);
	// hello.py 4 (def, message lines, return) + hello.js 1 + hello.md 2 + hello.sh 1.
	assert.equal(runInHome(root, scratchDir("factory-size-home-")).split("\n")[0], "8");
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
		"scripts/install-version": "put a version in place\n",
		"scripts/install-workflows": "copy the core Workflows\n",
		"bin/factory": "list the Asks\n",
		"project-manager/instructions.md": "lead the project\n",
		"skills/tdd/SKILL.md": "test first\n",
		"prompts/work.md": "build the Bead\n",
		"pi-agent/settings.json": "{}\n",
		"config/profile": "LANDING=squash\n",
		// Left out by the older decisions too: copied evidence, the tests, the Beads
		// database and the integration files bd init writes.
		"reference/notes.md": "Copied evidence.\n",
		"tests/size.test.ts": "the spec\n",
		".beads/a-record": "a Bead\n",
		".agents/skills/beads/SKILL.md": "Beads from pi\n",
	});

	const byFile = countedByFile(root, scratchDir("factory-size-home-"));
	assert.deepEqual(byFile, {
		"GLOSSARY.md": 1,
		"workflows/factory/README.md": 1,
		"workflows/factory/factory-build/factory-build.yaml": 1,
		"scripts/install.sh": 1,
		"scripts/install-version": 1,
		"scripts/install-workflows": 1,
		"bin/factory": 1,
		"project-manager/instructions.md": 1,
		"skills/tdd/SKILL.md": 1,
		"prompts/work.md": 1,
		"pi-agent/settings.json": 1,
		"config/profile": 1,
	});
});

void test("scripts/size prints pi-chains on its own line after the Factory total, from the Managers' copy", () => {
	const root = fixtureRepo(counted);
	const home = piChainsHome({ "pm-agent": piChains });

	// The Factory fixture counts 8 and the pi-chains stand-in 5, neither added to the other.
	assert.equal(runInHome(root, home), "8\npi-chains: 5");

	// With --by-file the files listed stay the Factory's own, and the same two lines close it.
	assert.deepEqual(Object.keys(countedByFile(root, home)).sort(), Object.keys(counted).sort());
	assert.equal(runInHome(root, home, "--by-file").split("\n").slice(-2).join("\n"), "8\npi-chains: 5");
});

void test("scripts/size counts the Runs' pi-chains where the Managers have none, and says pi-chains is not installed where neither is", () => {
	const root = fixtureRepo(counted);
	const runsOnly = { "lib/only.ts": "const a = 1;\nconst b = 2;\n// a comment goes\nconst c = 3;\n" };

	assert.equal(runInHome(root, piChainsHome({ "pi-agent": runsOnly })), "8\npi-chains: 3");
	assert.equal(
		runInHome(root, piChainsHome({ "pm-agent": { "bin/mine.mjs": "const mine = 1;\n" }, "pi-agent": runsOnly })),
		"8\npi-chains: 1",
	);
	assert.equal(runInHome(root, scratchDir("factory-size-home-")), "8\npi-chains is not installed");
});
