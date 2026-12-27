/**
 * What an agent in a Run is shown of its Bead (bin/bead): the Bead as bd prints it, then the
 * convention pages its Epic names and the shared design its Epic's Spec holds. The seam is the
 * program's output and exit status, with a stand-in only for bd.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { Answer, Bead } from "./fixtures/factory-home.ts";

const theBead = "○ app-1.1 · Save a draft\n\nDESCRIPTION\n\n  Drafts save – without a prompt.\n\n";
const theEpic = "○ app-1 · Drafts\n\nDESCRIPTION\n\n  The Spec of drafts.\n\n";
const sentence = "The Bead decides what to build, the page decides how, and only the Spec may allow a departure.";

/** What bin/bead answers in a project whose Epic app-1 has this metadata and description, with these files under the home. */
const shown = (epic: Pick<Bead, "metadata" | "description">, files: Record<string, string> = {}, message = "em-app-app-1 · app-1.1"): Answer => {
	const mac = factoryHome();

	const app = mac.project("app", {
		beads: [
			{ id: "app-1", title: "Drafts", issue_type: "epic", parent: "app-root", description: "The Spec of drafts.", ...epic },
			{ id: "app-1.1", title: "Save a draft", issue_type: "task", parent: "app-1", description: "Drafts save – without a prompt." },
		],
	});

	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(mac.home, path)), { recursive: true });
		writeFileSync(join(mac.home, path), text);
	}

	return mac.run("bead", [message], { cwd: app });
};

const screens = { ".agents/skills/conventions/screens.md": "# Screens\n\n1. One column – sized for a thumb.\n" };
const tools = { "projects/app/docs/conventions/tools.md": "# Tools\n\n1. One function runs a command.\n" };

void test("a shared page follows the Bead, under the sentence that says what a page decides", () => {
	assert.deepEqual(shown({ metadata: { pages: "~/.agents/skills/conventions/screens.md" } }, screens), {
		status: 0,
		stdout: `${theBead}\n${sentence}\n\nConvention page ~/.agents/skills/conventions/screens.md:\n\n# Screens\n\n1. One column – sized for a thumb.\n`,
		stderr: "",
	});
});

void test("a page without ~/ is read from the root of the project's repo", () => {
	assert.deepEqual(shown({ metadata: { pages: "docs/conventions/tools.md" } }, tools), {
		status: 0,
		stdout: `${theBead}\n${sentence}\n\nConvention page docs/conventions/tools.md:\n\n# Tools\n\n1. One function runs a command.\n`,
		stderr: "",
	});
});

void test("several pages are printed in the order the Epic names them, under one sentence", () => {
	const { stdout } = shown({ metadata: { pages: "docs/conventions/tools.md, ~/.agents/skills/conventions/screens.md" } }, { ...screens, ...tools });

	assert.equal(
		stdout,
		`${theBead}\n${sentence}\n`
			+ "\nConvention page docs/conventions/tools.md:\n\n# Tools\n\n1. One function runs a command.\n"
			+ "\nConvention page ~/.agents/skills/conventions/screens.md:\n\n# Screens\n\n1. One column – sized for a thumb.\n",
	);
});

void test("an Epic without a pages field adds nothing to what bd printed", () => {
	assert.deepEqual(shown({ metadata: { short_name: "drafts" } }), { status: 0, stdout: theBead, stderr: "" });
});

void test("an Epic whose pages are none adds nothing to what bd printed", () => {
	assert.deepEqual(shown({ metadata: { pages: "none" } }), { status: 0, stdout: theBead, stderr: "" });
});

void test("a page that is not there fails, and the error names its path", () => {
	const { status, stderr } = shown({ metadata: { pages: "docs/conventions/gone.md" } });

	assert.notEqual(status, 0);
	assert.match(stderr, /docs\/conventions\/gone\.md/);
});

void test("an Epic in place of a Bead is followed by its own pages", () => {
	const { stdout } = shown({ metadata: { pages: "docs/conventions/tools.md" } }, tools, "eo-app-app-1 · app-1");

	assert.equal(stdout, `${theEpic}\n${sentence}\n\nConvention page docs/conventions/tools.md:\n\n# Tools\n\n1. One function runs a command.\n`);
});

void test("a Bead whose Epic cannot be read fails, so no agent starts as if it named no pages", () => {
	const { status, stderr } = shown({ metadata: { pages: "docs/conventions/tools.md" } }, { ...tools, "projects/app/.beads/broken": "app-1" });

	assert.notEqual(status, 0);
	assert.match(stderr, /could not read app-1/);
});

const designSentence = "Every Bead of this Epic follows the shared design in its Spec:";
const design = "## Shared design\n\n- **Saving**: `save_record` does it – no second way.\n\n### Drawing\n\n- **A list**: `draw_list`.";

void test("the Spec's shared design follows the Bead, up to the Spec's next part", () => {
	const description = `## Solution\n\nDrafts.\n\n${design}\n\n## Out of Scope\n\nSharing.\n`;

	assert.deepEqual(shown({ description }), { status: 0, stdout: `${theBead}\n${designSentence}\n\n${design}\n`, stderr: "" });
});

void test("a shared design that is the Spec's last part is printed to its end", () => {
	const { stdout } = shown({ description: `## Solution\n\nDrafts.\n\n${design}` });

	assert.equal(stdout, `${theBead}\n${designSentence}\n\n${design}\n`);
});

void test("the shared design comes after the pages", () => {
	const { stdout } = shown({ metadata: { pages: "docs/conventions/tools.md" }, description: design }, tools);

	assert.equal(
		stdout,
		`${theBead}\n${sentence}\n\nConvention page docs/conventions/tools.md:\n\n# Tools\n\n1. One function runs a command.\n`
			+ `\n${designSentence}\n\n${design}\n`,
	);
});

void test("an Epic that only mentions the shared design adds nothing to what bd printed", () => {
	const description = "## Solution\n\nA Spec gets a part headed ## Shared design.\n\n## Out of Scope\n\nSharing.\n";

	assert.deepEqual(shown({ description }), { status: 0, stdout: theBead, stderr: "" });
});

void test("an Epic in place of a Bead does not have its shared design printed a second time", () => {
	const { stdout } = shown({ description: design }, {}, "eo-app-app-1 · app-1");

	assert.equal(stdout, `○ app-1 · Drafts\n\nDESCRIPTION\n\n  ${design}\n\n`);
});
