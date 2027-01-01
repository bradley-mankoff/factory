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

const theBead = "○ app-1.1 · Save a draft – no prompt   [P2 · OPEN]\n";
const theEpic = "○ app-1 [EPIC] · Drafts   [P2 · OPEN]\n";
const sentence = "The Bead decides what to build, the page decides how, and only the Spec may allow a departure.";

/** What bin/bead answers in a project whose Epic app-1 has this metadata and description, with these files under the home. */
const shown = (epic: Pick<Bead, "metadata" | "description">, files: Record<string, string> = {}, message = "em-app-app-1 · app-1.1"): Answer => {
	const mac = factoryHome();

	const app = mac.project("app", {
		beads: [
			{ id: "app-1", title: "Drafts", issue_type: "epic", parent: "app-root", ...epic },
			{ id: "app-1.1", title: "Save a draft – no prompt", issue_type: "task", parent: "app-1" },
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

/** The same two pages as an agent is shown them. */
const screensShown = "\nConvention page ~/.agents/skills/conventions/screens.md:\n\n# Screens\n\n1. One column – sized for a thumb.\n";
const toolsShown = "\nConvention page docs/conventions/tools.md:\n\n# Tools\n\n1. One function runs a command.\n";

void test("a shared page follows the Bead, under the sentence that says what a page decides", () => {
	assert.deepEqual(shown({ metadata: { pages: "~/.agents/skills/conventions/screens.md" } }, screens), {
		status: 0,
		stdout: `${theBead}\n${sentence}\n${screensShown}`,
		stderr: "",
	});
});

void test("a page without ~/ is read from the root of the project's repo", () => {
	assert.deepEqual(shown({ metadata: { pages: "docs/conventions/tools.md" } }, tools), {
		status: 0,
		stdout: `${theBead}\n${sentence}\n${toolsShown}`,
		stderr: "",
	});
});

void test("several pages are printed in the order the Epic names them, under one sentence", () => {
	const { stdout } = shown({ metadata: { pages: "docs/conventions/tools.md, ~/.agents/skills/conventions/screens.md" } }, { ...screens, ...tools });

	assert.equal(
		stdout,
		`${theBead}\n${sentence}\n${toolsShown}${screensShown}`,
	);
});

void test("an Epic without a pages field adds nothing to what bd printed", () => {
	assert.deepEqual(shown({ metadata: { short_name: "drafts" } }), { status: 0, stdout: theBead, stderr: "" });
});

void test("an Epic whose pages are none adds nothing to what bd printed", () => {
	assert.deepEqual(shown({ metadata: { pages: "none" } }), { status: 0, stdout: theBead, stderr: "" });
});

/** What bin/bead answers in a real repo whose Epic's branch is app-drafts: mainFiles committed on main, branchFiles committed on app-drafts, then back on main. */
const onEpicBranch = (page: string, mainFiles: Array<[string, string]>, branchFiles: Array<[string, string]>): Answer => {
	const mac = factoryHome();

	const app = mac.project("app", {
		beads: [
			{ id: "app-1", title: "Drafts", issue_type: "epic", parent: "app-root", labels: ["epic-branch:app-drafts"], metadata: { pages: page } },
			{ id: "app-1.1", title: "Save a draft – no prompt", issue_type: "task", parent: "app-1" },
		],
	});

	mac.git(app, "config", "user.name", "t");
	mac.git(app, "config", "user.email", "t@example.com");

	const putFile = ([path, text]: [string, string]) => {
		mkdirSync(dirname(join(app, path)), { recursive: true });
		writeFileSync(join(app, path), text);
		mac.git(app, "add", path);
		mac.git(app, "commit", "-q", "-m", "page");
	};

	for (const file of mainFiles) {putFile(file);}

	mac.git(app, "checkout", "-q", "-b", "app-drafts");

	for (const file of branchFiles) {putFile(file);}

	mac.git(app, "checkout", "-q", "main");

	return mac.run("bead", ["em-app-app-1 · app-1.1"], { cwd: app });
};

const fromFolder = "# Tools\n\n1. From this folder.\n";
const fromBranch = "# Tools\n\n1. From the Epic's branch.\n";
const toolsPath = "docs/conventions/tools.md";

void test("a project page this folder's copy lacks is read from its Epic's branch", () => {
	assert.deepEqual(onEpicBranch(toolsPath, [], [[toolsPath, fromBranch]]), {
		status: 0,
		stdout: `${theBead}\n${sentence}\n\nConvention page docs/conventions/tools.md:\n\n${fromBranch}`,
		stderr: "",
	});
});

void test("the page in this folder is printed when both places hold it", () => {
	assert.deepEqual(onEpicBranch(toolsPath, [[toolsPath, fromFolder]], [[toolsPath, fromBranch]]), {
		status: 0,
		stdout: `${theBead}\n${sentence}\n\nConvention page docs/conventions/tools.md:\n\n${fromFolder}`,
		stderr: "",
	});
});

void test("a project page in neither this folder nor its Epic's branch fails, naming its path", () => {
	const { status, stderr } = onEpicBranch(toolsPath, [], []);

	assert.notEqual(status, 0);
	assert.match(stderr, /docs\/conventions\/tools\.md/);
});

void test("a folder named as a page on its Epic's branch fails, naming its path", () => {
	const { status, stderr } = onEpicBranch("docs/conventions", [], [[toolsPath, fromBranch]]);

	assert.notEqual(status, 0);
	assert.match(stderr, /docs\/conventions/);
});

void test("a page that is not there, with no Epic branch named, fails and the error names its path", () => {
	const { status, stderr } = shown({ metadata: { pages: "docs/conventions/gone.md" } });

	assert.notEqual(status, 0);
	assert.match(stderr, /docs\/conventions\/gone\.md/);
});

void test("a missing shared page still fails, naming its path", () => {
	const { status, stderr } = shown({ metadata: { pages: "~/.agents/skills/conventions/gone.md" } });

	assert.notEqual(status, 0);
	assert.ok(stderr.includes("~/.agents/skills/conventions/gone.md"));
});

void test("an Epic in place of a Bead is followed by its own pages", () => {
	const { stdout } = shown({ metadata: { pages: "docs/conventions/tools.md" } }, tools, "em-app-app-1 · app-1");

	assert.equal(stdout, `${theEpic}\n${sentence}\n${toolsShown}`);
});

void test("a Bead whose Epic cannot be read fails, so no agent starts as if it named no pages", () => {
	const beads = [{ id: "app-1", title: "Drafts", issue_type: "epic" }, { id: "app-1.1", title: "Save a draft", parent: "app-1" }];
	const { status, stderr } = shown({}, { "projects/app/.beads/stand-in.json": JSON.stringify({ beads, unreadable: ["app-1"] }) });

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
		`${theBead}\n${sentence}\n${toolsShown}\n${designSentence}\n\n${design}\n`,
	);
});

void test("an Epic that only mentions the shared design adds nothing to what bd printed", () => {
	const description = "## Solution\n\nA Spec gets a part headed ## Shared design\n\n## Out of Scope\n\nSharing.\n";

	assert.deepEqual(shown({ description }), { status: 0, stdout: theBead, stderr: "" });
});

void test("an Epic in place of a Bead does not have its shared design printed a second time", () => {
	const { stdout } = shown({ description: design }, {}, "em-app-app-1 · app-1");

	assert.equal(stdout, theEpic);
});
