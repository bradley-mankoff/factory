/**
 * What an agent in a Run is shown (bin/bead): for a Bead under an Epic, the Epic's whole
 * description as the plan, then the convention pages the Epic names, then one line for each
 * Bead of the Epic, then the Bead itself as bd prints it, comments included. For an Epic in
 * place of a Bead, the Epic as bd prints it, its pages and the lines. For a Bead under no
 * Epic, the Bead as bd prints it and nothing added. The seam is the program's output and
 * exit status, with a stand-in only for bd.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { Answer, Bead } from "./fixtures/factory-home.ts";

const sentence = "The Bead decides what to build, the page decides how, and only the Spec may allow a departure.";

/** What bin/bead answers in a project holding exactly these Beads, with these files under the home. */
const shownBeads = (beads: Array<Bead>, files: Record<string, string> = {}, message = "em-app-app-1 · app-1.1"): Answer => {
	const mac = factoryHome();

	const app = mac.project("app", { beads });

	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(mac.home, path)), { recursive: true });
		writeFileSync(join(mac.home, path), text);
	}

	return mac.run("bead", [message], { cwd: app });
};

/** What bin/bead answers in a project whose Epic app-1 has this metadata and description, with these files under the home. */
const shown = (epic: Pick<Bead, "metadata" | "description">, files: Record<string, string> = {}, message = "em-app-app-1 · app-1.1"): Answer => {
	return shownBeads(
		[
			{ id: "app-1", title: "Drafts", issue_type: "epic", parent: "app-root", ...epic },
			{ id: "app-1.1", title: "Save a draft – no prompt", issue_type: "task", parent: "app-1" },
		],
		files,
		message,
	);
};

const screens = { ".agents/skills/conventions/screens.md": "# Screens\n\n1. One column – sized for a thumb.\n" };
const tools = { "projects/app/docs/conventions/tools.md": "# Tools\n\n1. One function runs a command.\n" };

/** No line of bd's printed text ends in a blank, as bd pads its prose lines with them. */
const noTrailingBlanks = (stdout: string): void => {
	for (const line of stdout.split("\n")) {
		assert.equal(line, line.trimEnd(), `a line ends in blanks: ${JSON.stringify(line)}`);
	}
};

/** The neighbour line for one Bead of an Epic, as bin/bead prints it. */
const neighbourLine = (stdout: string, id: string): string => {
	const line = stdout.split("\n").find((each) => each.startsWith(`- ${id} ·`));

	assert.ok(line, `a line for ${id} stands in:\n${stdout}`);

	return line;
};

void test("a Bead under an Epic starts with the whole plan, then its pages, one line for each Bead of the Epic, and itself last", () => {
	const description = "## Solution\n\nDrafts.   \n\n## Shared design\n\n- **Saving**: `save_record` does it.\n\n## Out of Scope\n\nSharing.\n";

	const { status, stdout, stderr } = shownBeads(
		[
			{ id: "app-1", title: "Drafts", issue_type: "epic", parent: "app-root", description, metadata: { pages: "docs/conventions/tools.md" }, comments: [{ text: "settled-on-the-epic", created_at: "2026-12-25T00:00:00Z" }] },
			{ id: "app-1.1", title: "Save a draft – no prompt", issue_type: "task", parent: "app-1", status: "in_progress", description: "Save it.\n", waits_for: ["app-1.2"], comments: [{ text: "owncommentword", created_at: "2026-12-25T00:00:00Z" }] },
			{ id: "app-1.2", title: "First draft", issue_type: "task", parent: "app-1", status: "closed" },
			{ id: "app-1.3", title: "Open the draft", issue_type: "task", parent: "app-1", waits_for: ["app-1.1"] },
			{ id: "app-1.4", title: "Tidy notes", issue_type: "task", parent: "app-1" },
		],
		tools,
	);

	assert.equal(status, 0, stderr);
	const plan = stdout.indexOf("## Solution");
	const sharedDesign = stdout.indexOf("## Shared design");
	const outOfScope = stdout.indexOf("## Out of Scope");
	const pageSentence = stdout.indexOf(sentence);
	const page = stdout.indexOf("Convention page docs/conventions/tools.md:");
	const lines = stdout.indexOf("- app-1.2 ·");
	const differ = stdout.indexOf("Where this Bead and the plan differ, the Bead decides, and you say so at the end.");
	const itself = stdout.indexOf("app-1.1 · Save a draft – no prompt   [P2");

	assert.ok(stdout.startsWith("The plan this piece was cut from"), `the plan opens the output:\n${stdout}`);
	assert.ok(plan < sharedDesign && sharedDesign < outOfScope, "the whole description stands, past the Shared design part to the end");
	assert.ok(plan < pageSentence && pageSentence < page, "the pages follow the plan, under the sentence that says what a page decides");
	assert.ok(page < lines, "one line for each Bead of the Epic follows the pages");
	assert.ok(lines < differ && differ < itself, "the Bead itself stands last, under the sentence on where it and the plan differ");
	assert.ok(stdout.includes("Every piece of this Epic follows the Shared design part of the plan, where it has one."));
	assert.equal(stdout.split("## Shared design").length - 1, 1, "the Shared design part stands once, in the plan");
	assert.ok(!stdout.includes("Every Bead of this Epic follows the shared design in its Spec:"), "and is not printed by itself");
	assert.ok(!stdout.includes("settled-on-the-epic"), "the Epic's comments are not printed");
	assert.ok(stdout.includes("owncommentword"), "the Bead's own comments are printed with it");
	assert.ok(stdout.includes("`bd show <id>`"), "a sentence names the command that opens any Bead whole");
	assert.ok(stdout.includes("`bd comments app-1`"), "and the command that shows the Epic's comments");
	noTrailingBlanks(stdout);

	const closedBlocker = neighbourLine(stdout, "app-1.2");
	assert.ok(closedBlocker.includes("First draft") && closedBlocker.includes("closed"), `the line holds title and state: ${closedBlocker}`);
	assert.ok(closedBlocker.includes("this Bead waits for it"), `the line says this Bead waits for the closed blocker: ${closedBlocker}`);

	const waiter = neighbourLine(stdout, "app-1.3");
	assert.ok(waiter.includes("Open the draft") && waiter.includes("open"), `the line holds title and state: ${waiter}`);
	assert.ok(waiter.includes("it waits for this Bead"), `the line says it waits for this Bead: ${waiter}`);

	const unlinked = neighbourLine(stdout, "app-1.4");
	assert.ok(unlinked.includes("Tidy notes") && unlinked.includes("open"), `the line holds title and state: ${unlinked}`);
	assert.ok(!unlinked.includes("waits for"), `the line names no wait where there is no link: ${unlinked}`);

	const own = neighbourLine(stdout, "app-1.1");
	assert.ok(own.includes("(this Bead)"), `the line says which Bead is the agent's own: ${own}`);
	assert.ok(own.includes("in_progress"), `the line holds its state: ${own}`);
});

void test("a shared page follows the plan, under the sentence that says what a page decides", () => {
	const { status, stdout, stderr } = shown({ metadata: { pages: "~/.agents/skills/conventions/screens.md" } }, screens);

	assert.equal(status, 0, stderr);
	assert.ok(stdout.indexOf("The plan this piece was cut from") < stdout.indexOf(sentence), "the plan comes first");
	assert.ok(stdout.indexOf(sentence) < stdout.indexOf("Convention page ~/.agents/skills/conventions/screens.md:"), "the page follows under its sentence");
	assert.ok(stdout.includes("# Screens\n\n1. One column – sized for a thumb."), "the page's text stands");
	assert.ok(stdout.indexOf("Convention page") < stdout.indexOf("○ app-1.1 ·"), "the Bead itself stands after the pages");
});

void test("a page without ~/ is read from the root of the project's repo", () => {
	const { status, stdout, stderr } = shown({ metadata: { pages: "docs/conventions/tools.md" } }, tools);

	assert.equal(status, 0, stderr);
	assert.ok(stdout.includes("Convention page docs/conventions/tools.md:\n\n# Tools\n\n1. One function runs a command."), "the project's page stands as it is written");
});

void test("several pages are printed in the order the Epic names them, under one sentence", () => {
	const { status, stdout, stderr } = shown({ metadata: { pages: "docs/conventions/tools.md, ~/.agents/skills/conventions/screens.md" } }, { ...screens, ...tools });

	assert.equal(status, 0, stderr);
	assert.equal(stdout.split(sentence).length - 1, 1, "one sentence stands over both pages");
	assert.ok(stdout.indexOf("Convention page docs/conventions/tools.md:") < stdout.indexOf("Convention page ~/.agents/skills/conventions/screens.md:"), "in the order the Epic names them");
});

void test("an Epic without a pages field adds no page sentence, and still gives the plan and the lines", () => {
	const { status, stdout, stderr } = shown({ metadata: { short_name: "drafts" } });

	assert.equal(status, 0, stderr);
	assert.ok(!stdout.includes("Convention page") && !stdout.includes(sentence), "no pages are printed");
	assert.ok(stdout.includes("The plan this piece was cut from"), "the plan stands");
	assert.ok(neighbourLine(stdout, "app-1.1").includes("Save a draft – no prompt"), "the line for the Bead stands");
	assert.ok(stdout.indexOf("- app-1.1 ·") < stdout.indexOf("○ app-1.1 ·"), "and the Bead itself stands after the lines");
});

void test("an Epic whose pages are none adds no page sentence", () => {
	const { status, stdout, stderr } = shown({ metadata: { pages: "none" } });

	assert.equal(status, 0, stderr);
	assert.ok(!stdout.includes("Convention page") && !stdout.includes(sentence), "no pages are printed");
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
	const { status, stdout, stderr } = onEpicBranch(toolsPath, [], [[toolsPath, fromBranch]]);

	assert.equal(status, 0, stderr);
	assert.ok(stdout.includes(fromBranch.trim()), "the branch's copy stands");
});

void test("the page in this folder is printed when both places hold it", () => {
	const { status, stdout, stderr } = onEpicBranch(toolsPath, [[toolsPath, fromFolder]], [[toolsPath, fromBranch]]);

	assert.equal(status, 0, stderr);
	assert.ok(stdout.includes(fromFolder.trim()), "this folder's copy stands");
	assert.ok(!stdout.includes(fromBranch.trim()), "and the branch's does not");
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

void test("an Epic in place of a Bead is printed as bd shows it, with its pages and one line for each of its Beads", () => {
	const design = "## Solution\n\nDrafts.\n\n## Shared design\n\n- **Saving**: `save_record` does it.\n";

	const { status, stdout, stderr } = shownBeads(
		[
			{ id: "app-1", title: "Drafts", issue_type: "epic", parent: "app-root", description: design, metadata: { pages: "docs/conventions/tools.md" }, comments: [{ text: "epiccommentword", created_at: "2026-12-25T00:00:00Z" }] },
			{ id: "app-1.1", title: "Save a draft – no prompt", issue_type: "task", parent: "app-1" },
			{ id: "app-1.2", title: "First draft", issue_type: "task", parent: "app-1", status: "closed" },
		],
		tools,
		"em-app-app-1 · app-1",
	);

	assert.equal(status, 0, stderr);
	assert.equal(stdout.split("\n")[0], "○ app-1 [EPIC] · Drafts   [P2 · OPEN]", "the Epic stands first, as bd shows it");
	assert.ok(stdout.includes("epiccommentword"), "with its comments, as bd shows them");
	assert.ok(!stdout.includes("The plan this piece was cut from"), "and no plan is introduced over it");
	assert.equal(stdout.split("## Shared design").length - 1, 1, "its Shared design part stands once, in its description");
	const page = stdout.indexOf("Convention page docs/conventions/tools.md:");
	const lines = stdout.indexOf("- app-1.1 ·");
	assert.ok(page > 0 && lines > page, "its pages follow it, then the lines for its Beads");
	assert.ok(neighbourLine(stdout, "app-1.1").includes("open"), "a line holds its Bead's state");
	assert.ok(neighbourLine(stdout, "app-1.2").includes("closed"), "closed Beads are lined too");
	assert.ok(stdout.includes("`bd show <id>`") && stdout.includes("`bd comments app-1`"), "the sentences naming the commands stand with the lines");
	noTrailingBlanks(stdout);
});

void test("a Bead under no Epic is printed as bd shows it, without the blanks and with nothing added", () => {
	const { status, stdout, stderr } = shownBeads(
		[{ id: "app-9", title: "Alone", issue_type: "task", description: "Alone work.\n", comments: [{ text: "alonecommentword", created_at: "2026-12-25T00:00:00Z" }] }],
		{},
		"pm-app · app-9",
	);

	assert.equal(status, 0, stderr);
	assert.equal(stdout.split("\n")[0], "○ app-9 · Alone   [P2 · OPEN]", "the Bead stands as bd shows it");
	assert.ok(stdout.includes("Alone work.") && stdout.includes("alonecommentword"), "its description and comments stand with it");

	for (const added of ["The plan this piece was cut from", "Convention page", sentence, "One line for each Bead", "`bd show <id>`", "`bd comments", "Where this Bead and the plan differ"]) {
		assert.ok(!stdout.includes(added), `nothing is added: no ${JSON.stringify(added)}`);
	}

	noTrailingBlanks(stdout);
});

void test("a Bead directly under the project's root Bead is under no Epic, and nothing is added", () => {
	const { status, stdout, stderr } = shownBeads(
		[{ id: "app-9", title: "Alone", issue_type: "task", parent: "app-root", description: "Alone work.\n", comments: [{ text: "alonecommentword", created_at: "2026-12-25T00:00:00Z" }] }],
		{},
		"pm-app · app-9",
	);

	assert.equal(status, 0, stderr);
	assert.equal(stdout.split("\n")[0], "○ app-9 · Alone   [P2 · OPEN]", "the Bead stands as bd shows it");
	assert.ok(stdout.includes("Alone work.") && stdout.includes("alonecommentword"), "its description and comments stand with it");
	assert.ok(!stdout.includes("The plan this piece was cut from") && !stdout.includes("One line for each Bead"), "the root Bead is no Epic with a plan, so nothing is added");
	noTrailingBlanks(stdout);
});

void test("a Bead whose Epic cannot be read fails, naming the Epic, so no agent starts without the plan", () => {
	const beads = [{ id: "app-1", title: "Drafts", issue_type: "epic" }, { id: "app-1.1", title: "Save a draft", parent: "app-1" }];
	const { status, stdout, stderr } = shownBeads(beads, { "projects/app/.beads/stand-in.json": JSON.stringify({ beads, unreadable: ["app-1"] }) });

	assert.notEqual(status, 0);
	assert.match(stderr, /could not read app-1/);
	assert.equal(stdout, "", "nothing stands for an agent to start from");
});

void test("a Bead whose Epic's Beads cannot be listed fails, naming the Epic, so no agent starts without its neighbours", () => {
	const beads = [
		{ id: "app-1", title: "Drafts", issue_type: "epic", description: "## Solution\n\nDrafts.\n" },
		{ id: "app-1.1", title: "Save a draft", parent: "app-1" },
	];

	const { status, stdout, stderr } = shownBeads(beads, { "projects/app/.beads/stand-in.json": JSON.stringify({ beads, unlistable: ["app-1"] }) });

	assert.notEqual(status, 0);
	assert.match(stderr, /could not list/);
	assert.ok(stderr.includes("app-1"), "the sentence names the Epic whose Beads could not be listed");
	assert.equal(stdout, "", "nothing stands for an agent to start from");
});

void test("an Epic whose description only mentions the shared design still gives the whole plan", () => {
	const description = "## Solution\n\nA Spec gets a part headed ## Shared design\n\n## Out of Scope\n\nSharing.\n";
	const { status, stdout, stderr } = shown({ description });

	assert.equal(status, 0, stderr);
	assert.ok(stdout.includes(description.trim()), "the whole description stands as the plan");
	assert.ok(stdout.includes("Every piece of this Epic follows the Shared design part of the plan, where it has one."), "under the sentence on the Shared design part, where it has one");
});
