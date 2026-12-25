/**
 * The work node, the task node and the two reviews carry the guidance a Run gives its agents
 * in Factory words: the module and test design rules (fac-6a7.2), the work node's rule that
 * its agent does the Bead in its own session and treats a failed tool call as information
 * (fac-h73), and the closing-account rule both checked nodes state, since the same
 * closing-account check reads each node's final message (fac-h73). The seam is what a Run's
 * node prompt says: bin/node-prompts' output for a Workflow, and the guide files under
 * prompts/guides/ that output sends an agent to read on a named condition. One test also
 * runs the put-work-down copy command a prompt hands an agent against a real linked worktree,
 * so a convention that would damage the Run's folder cannot pass by reading right (fac-iaw.1). The work
 * prompt, the Manager instructions and the spec review also carry the rule that a change altering a
 * fact updates every document stating it in the same change (fac-as77.23.3).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

/** A guard that checks parsed prompts before the test reads their text. */
function isStringRecord(value: unknown): value is Record<string, string> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The prompts a Workflow's AI nodes read, as bin/node-prompts prints them. */
const workflowPrompts = (workflow: string): Record<string, string> => {
	const result = spawnSync(join(root, "bin", "node-prompts"), [join(root, "workflows", "factory", workflow)], {
		encoding: "utf8",
	});

	assert.equal(result.status, 0, result.stderr);

	const parsed: unknown = JSON.parse(result.stdout);

	if (!isStringRecord(parsed)) {
		throw new Error("node-prompts did not print a prompt map");
	}

	return parsed;
};

/** The two core build Workflows, which carry the review nodes checked below. */
const buildWorkflows = ["factory-build", "factory-build-gated"];

/** One node's block of a core Workflow's YAML, from its id line to the next node's. */
const workflowNode = (name: string, id: string): string | undefined =>
	readFileSync(join(root, "workflows", "factory", name, `${name}.yaml`), "utf8")
		.split(/\n(?= {2}- id: )/)
		.find((node) => node.startsWith(`  - id: ${id}\n`));

/** A guard that checks a pattern before the test matches a line against it. */
function isStringPattern(value: RegExp | string): value is string {
	return typeof value === "string";
}

/** Every line of a prompt that matches, so a rule is checked where its agent reads it. */
const linesMatching = (text: string, pattern: RegExp | string): Array<string> => {
	const matches = (each: string) => (isStringPattern(pattern) ? each.includes(pattern) : pattern.test(each));

	return text.split("\n").filter(matches);
};

/** The first line of a prompt that matches, for a rule stated once. */
const lineMatching = (text: string, pattern: RegExp | string): string => {
	const [line] = linesMatching(text, pattern);
	assert.ok(line, `a line of the prompt matches ${pattern}`);

	return line;
};

/** One guide as its agent reads it, named by the path a prompt sends the agent to. */
const guide = (path: string): string => readFileSync(join(root, "prompts", "guides", basename(path)), "utf8");

const moduleGuide = "~/.local/share/factory/prompts/guides/module-design.md";
const testGuide = "~/.local/share/factory/prompts/guides/test-design.md";

/** The build Workflow's prompts, the task Workflow's prompts and the two guides, read once: every test below checks the same text. */
const buildPrompts = workflowPrompts("factory-build");
const taskPrompts = workflowPrompts("factory-task");
const moduleDesign = guide(moduleGuide);
const testDesign = guide(testGuide);

/** A prompt's closing-account paragraph, the line the closing-account check sends an agent back to fix. */
const closingAccount = (prompt: string): string => lineMatching(prompt, /^\*\*End with a closing account/);

/** A checked node's closing account sends its agent back to do the work an unmet line names, not to finish with it unmet. */
const assertClosingAccountSendsBack = (prompt: string): void => {
	const paragraph = closingAccount(prompt);
	assert.match(paragraph, /marking a line unmet is never a way past the check/);
	assert.match(paragraph, /do the work it names, run the check again, and end with a fresh account/);
};

void test("the work prompt keeps the work in the work agent's own session, even with a subagent tool loaded", () => {
	const line = lineMatching(buildPrompts.work, /never delegate the work/);
	assert.match(line, /Do the Bead's work in this session/);
	assert.match(line, /even when a `subagent` tool is loaded/);
	assert.match(line, /checks read your worktree and your own final message/);
	assert.match(line, /work another agent does is work the Run cannot see/);
});

/** A work or task prompt's shared-install rule (fac-as77.129.3): prepare a Node project's dependencies through bin/shared-deps, never install over its link, rekey for new pins, and install privately only where the helper does not fit. */
const assertSharedDepsGuidance = (prompt: string, name: string): void => {
	const flat = prompt.replaceAll(/\s+/g, " ");
	assert.match(flat, /prepare dependencies through `~\/\.local\/share\/factory\/bin\/shared-deps`/, `${name} prepares dependencies through the shared-install helper`);
	assert.match(flat, /never run `npm ci` or another installer over a linked `node_modules`/, `${name} never runs an installer over the helper's link`);
	assert.match(flat, /empties the shared install/, `${name} says why: an installer over the link empties the shared install`);
	assert.match(flat, /lockfile was edited[^.]*rekeys the worktree/, `${name} rekeys through the helper when the lockfile's pins change`);
	assert.match(flat, /Where the helper does not fit[^.]*install privately exactly as before/, `${name} keeps the private install where the helper does not fit`);
};

void test("the work prompt prepares a Node project's dependencies through the shared-install helper, never installs over its link, and rekeys for new pins (fac-as77.129.3)", () => {
	assertSharedDepsGuidance(buildPrompts.work, "the work prompt");
});

void test("the task prompt prepares a Node project's dependencies through the shared-install helper, never installs over its link, and rekeys for new pins (fac-as77.129.3)", () => {
	assertSharedDepsGuidance(taskPrompts.task, "the task prompt");
});

void test("the work prompt runs only the scoped check, leaves the whole check to recheck, and waits for the results it needs", () => {
	const flat = buildPrompts.work.replaceAll(/\s+/g, " ");
	assert.match(flat, /run only that one and leave the project's whole check to recheck/);
	assert.match(flat, /full check is the Run's job after the reviews, not the agent's/);
	assert.match(flat, /Wait for the results you need/);
	assert.doesNotMatch(flat, /never wait on a background check/);
	assert.doesNotMatch(flat, /single long sleep/);
	assert.doesNotMatch(flat, /short polls/);
	assert.doesNotMatch(flat, /in short calls/);
});

/** A review reads the checks result the Run gives it and never runs the whole check itself (fac-as77.61.1). Returns the prompt flattened, so a caller checking one more sentence need not flatten it again. */
const assertReviewNeverRunsWholeCheck = (prompt: string): string => {
	const flat = prompt.replaceAll(/\s+/g, " ");
	assert.match(flat, /Never run the project's whole check \(`FACTORY_CHECK` or `scripts\/check`\)/);
	assert.match(flat, /read the checks result the Run gives you/);
	assert.match(flat, /recheck runs the full check after this review/);
	assert.doesNotMatch(flat, /The check runs again after you, so leave the change passing it/);

	return flat;
};

/** How an agent finds the tests a change reaches: the code map's tests_for first, then a text search of the tests where the map finds none (fac-as77.61.2). */
const assertFindsReachedTests = (prompt: string): void => {
	const flat = prompt.replaceAll(/\s+/g, " ");
	assert.match(flat, /code-review-graph query tests_for <symbol>.*finds none.*`rg -l '<path>' tests\/`/s, "the code map's tests_for comes first and the text search is the fallback where it finds none");
	assert.match(flat, /search the tests for the changed file's path/, "the fallback searches the tests for the changed file's path");
	assert.match(flat, /run the code as a separate program/, "the fallback is explained: tests that run the code as a separate program import nothing for the map to see");
};

void test("the spec review never runs the project's whole check: it reads the checks result and runs only the tests that the change can reach to check a claim", () => {
	const flat = assertReviewNeverRunsWholeCheck(buildPrompts.review_spec);
	assert.match(flat, /To check a claim, run only the tests that the change can reach, and wait for them/, "the spec review changes no file, so it checks a claim rather than proving a fix");
	assert.doesNotMatch(flat, /To prove a fix, run only the tests that fix can reach/, "the spec review makes no fix to prove");
});

/** A review finds reached tests in the worktree map the Run's code-map node builds. */
const assertReviewFindsReachedTests = (prompt: string): void => {
	assertFindsReachedTests(prompt);
	const flat = prompt.replaceAll(/\s+/g, " ");
	assert.match(flat, /code-map node builds the map/, "the review's worktree map is the one the Run's code-map node builds");
};

void test("the spec review finds the tests a change reaches with the code map's tests_for, then a text search where the map finds none", () => {
	assertReviewFindsReachedTests(buildPrompts.review_spec);
});

void test("the standards review never runs the project's whole check: it reads the checks result and runs only the tests a fix can reach", () => {
	const flat = assertReviewNeverRunsWholeCheck(buildPrompts.review_standards);
	assert.match(flat, /run only the tests that fix can reach, and wait for them/, "the standards review proves a fix it makes with only the tests that fix can reach");
});

void test("the standards review finds the tests a change reaches with the code map's tests_for, then a text search where the map finds none", () => {
	assertReviewFindsReachedTests(buildPrompts.review_standards);
});

void test("the work prompt finds the tests a change reaches with tests_for after building the map itself, then a text search where the map finds none or the tool is absent", () => {
	assertFindsReachedTests(buildPrompts.work);
	const flat = buildPrompts.work.replaceAll(/\s+/g, " ");
	assert.match(flat, /This node runs before the Run's code-map node/, "the work node runs before the code-map node, so no map stands ready for its change");
	assert.match(flat, /when `code-review-graph` is present, build the map yourself with `code-review-graph build`/, "the work agent builds the map itself when the tool is present");
	assert.match(flat, /When the tool is absent, use that search instead/, "the work agent uses the text search when the tool is absent");
});

void test("the work prompt treats a failed tool call as information, not a reason to stop", () => {
	const line = lineMatching(buildPrompts.work, /failed tool call/);
	assert.match(line, /information, not a reason to stop/);
	assert.match(line, /read the error, choose another way/);
	assert.match(line, /keep going until the work is done/);
});

void test("the work prompt's closing account sends the agent back to do an unmet line's work rather than to stop", () => {
	assertClosingAccountSendsBack(buildPrompts.work);
});

void test("the task prompt's closing account sends the agent back to do an unmet line's work rather than to stop", () => {
	assertClosingAccountSendsBack(taskPrompts.task);
});

void test("the work and task prompts carry the closing-account rule word for word, so its two copies cannot drift", () => {
	assert.equal(closingAccount(taskPrompts.task), closingAccount(buildPrompts.work));
});

/** The paragraph every node prompt carries so its agent puts work down before it destroys anything. */
const putWorkDown = (prompt: string): string => lineMatching(prompt, "Put work down so cleanup is ordinary");

/** The conditional pi-soft-delete paragraph a document carries in "Putting work down". */
const softDelete = (text: string): string => lineMatching(text, /^When this Mac's pi loads pi-soft-delete/);

void test("every Run node prompt carries the same put-work-down conventions", () => {
	const copies = [buildPrompts.work, buildPrompts.review_spec, buildPrompts.review_standards, taskPrompts.task].map(putWorkDown);
	assert.equal(new Set(copies).size, 1, `one paragraph in every prompt:\n${copies.join("\n\n")}`);
});

void test("the Run node prompts carry the same conditional pi-soft-delete paragraph as the instructions", () => {
	const copies = [buildPrompts.work, buildPrompts.review_spec, buildPrompts.review_standards, taskPrompts.task].map(softDelete);
	assert.equal(new Set([...copies, softDelete(part("## Putting work down", sharedInstructions))]).size, 1, `one paragraph everywhere:\n${copies.join("\n\n")}`);
});

/** The conventions a put-work-down paragraph states, whichever document carries the copy. */
const assertPutWorkDownConventions = (paragraph: string): void => {
	assert.match(paragraph, /`\/tmp\/<task name>\/`/);
	assert.match(paragraph, /delete that folder before you end/);
	assert.match(paragraph, /keeping only what a Bead comment, a findings file or a pushed branch already holds/);
	assert.doesNotMatch(paragraph, /restart clears/);
	assert.match(paragraph, /`git clone <repo> \/tmp\/<task name>\/<name>`/);
	assert.match(paragraph, /never a linked worktree/);
	assert.match(paragraph, /git worktree remove --force/);
	assert.doesNotMatch(paragraph, /cp -R <repo>/);
	assert.match(paragraph, /`bin\/land` and `archon complete`/);
	assert.match(paragraph, /a setting comes from the environment your shell was given/);
	assert.match(paragraph, /never from reading the project's `\.archon\/\.env`/);
};

void test("the Run node prompts say where scratch and throwaway repos go, who cleans up branches, and where a setting comes from", () => {
	assertPutWorkDownConventions(putWorkDown(buildPrompts.work));
});

/** The paragraph that forbids a git config write in a Run's worktree, which shares the live repo's config (fac-as77.3). */
const assertNoGitConfigWrite = (prompt: string): void => {
	const flat = prompt.replaceAll(/\s+/g, " ");
	assert.match(flat, /Never run `git config` with a value in this Run's worktree/);
	assert.match(flat, /shares the live repo's git config/);
	assert.match(flat, /changes the live repo for the Project Manager and every other Run/);
	assert.match(flat, /commit identity is already set by the project's `\.archon\/\.env` \(`GIT_AUTHOR_NAME`, `GIT_COMMITTER_NAME` and the emails\)/);
	assert.match(flat, /commit as it stands/);
};

void test("the work prompt forbids a git config write in the Run's worktree and says to commit as it stands", () => {
	assertNoGitConfigWrite(buildPrompts.work);
});

void test("the task prompt forbids a git config write in the Run's worktree and says to commit as it stands", () => {
	assertNoGitConfigWrite(taskPrompts.task);
});

/** The paragraph that keeps a Run's agent inside its worktree and leaves after-landing steps to the Manager (fac-mre8.41). */
const assertStaysInWorktreeAndLeavesAfterLanding = (prompt: string): void => {
	const flat = prompt.replaceAll(/\s+/g, " ");
	assert.match(flat, /Steps a Bead names for after its landing, and a Bead carrying the `after-landing` label, belong to the Manager/, "after-landing steps belong to the Manager");
	assert.match(flat, /do none of them yourself, and name them in your final message as left for the Manager/, "the agent does none of them and names them as left for the Manager");
	assert.match(flat, /change nothing outside this Run's worktree and `\/tmp`/, "the agent changes nothing outside its worktree and /tmp");
	assert.match(flat, /never touch the project's main checkout or any other checkout, its branches, a launchd job, a file under `~\/\.config` or `~\/Library`, or any other live setting on this Mac/, "no main checkout, other checkout or branch, launchd job, ~/.config or ~/Library file, or live setting is touched");
	assert.match(flat, /even when the Bead's text names such a step/, "that holds even when the Bead names such a step");
};

void test("the work prompt leaves after-landing steps to the Manager and stays inside the Run's worktree and /tmp", () => {
	assertStaysInWorktreeAndLeavesAfterLanding(buildPrompts.work);
});

void test("the task prompt leaves after-landing steps to the Manager and stays inside the Run's worktree and /tmp", () => {
	assertStaysInWorktreeAndLeavesAfterLanding(taskPrompts.task);
});

void test("the work prompt keeps Beads and git experiments in a scratch repo, never in the Run's worktree", () => {
	const line = lineMatching(buildPrompts.work, /BEADS_DIR/);
	assert.match(line, /Beads or git experiments/);
	assert.match(line, /scratch repo under `\/tmp/);
	assert.match(line, /never in the Run's worktree/);
	assert.match(line, /`BEADS_DIR`.*\.beads/);
	assert.match(line, /`bd where`/);
	assert.match(line, /live project's Beads database/);
	assert.match(line, /\.git\/config/);
});

void test("the spec review's before-and-after check clones the repo into /tmp rather than a linked worktree", () => {
	const line = lineMatching(buildPrompts.review_spec, /before the change/);
	assert.match(line, /`git clone \. \/tmp\/<task name>\/<name>`/);
	assert.doesNotMatch(line, /cp -R/);
	assert.doesNotMatch(line, /worktree add/);
});

/** The copy command the prompts hand an agent for a throwaway repo, with its placeholders filled. */
const throwawayCopy = (paragraph: string, repo: string, copy: string): string => {
	const [, command = ""] = paragraph.match(/`(git clone <repo> \/tmp\/<task name>\/<name>)`/) ?? [];
	assert.ok(command, "the paragraph hands the agent a git clone of the repo into /tmp/<task name>");

	return command.replace("<repo>", repo).replace("/tmp/<task name>/<name>", copy);
};

const git = (repo: string, args: Array<string>): string => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });

const commit = (repo: string, message: string): void => {
	git(repo, ["add", "-A"]);
	git(repo, ["-c", "user.name=Factory", "-c", "user.email=factory@example.invalid", "commit", "-q", "-m", message]);
};

void test("a checkout in the throwaway copy the prompts hand an agent leaves the worktree it cloned from on its branch", () => {
	// The Run's folder is a linked worktree, whose .git is a file pointing at the repo that
	// owns it. A cp -R of it copies that file, so a checkout in the copy moves the original's
	// HEAD; a clone has a .git of its own (fac-iaw.1 review).
	const dir = realpathSync(scratchDir("factory-put-work-down-"));

	try {
		const repo = join(dir, "repo");
		const worktree = join(dir, "worktree");
		const copy = join(dir, "copy");
		git(dir, ["init", "-q", repo]);
		writeFileSync(join(repo, "file"), "one\n");
		git(repo, ["add", "file"]);
		commit(repo, "one");
		writeFileSync(join(repo, "file"), "two\n");
		commit(repo, "two");
		git(repo, ["branch", "br"]);
		git(repo, ["worktree", "add", "-q", worktree, "br"]);
		// The command the paragraph hands an agent, run where its agent runs it: in the worktree.
		const command = throwawayCopy(putWorkDown(buildPrompts.review_spec), ".", copy);
		const result = spawnSync("sh", ["-c", command], { cwd: worktree, encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		git(copy, ["checkout", "-q", "HEAD~1"]);
		assert.equal(git(worktree, ["branch", "--show-current"]).trim(), "br", "the worktree stays on its branch");
		assert.equal(git(worktree, ["status", "--porcelain"]), "", "and keeps an index, a HEAD and a work tree of its own");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

void test("the work prompt sends the agent to the module guide when a module, an interface or a seam changes", () => {
	const line = lineMatching(buildPrompts.work, moduleGuide);
	assert.match(line, /when the change adds a module, changes an interface or moves a seam/);
});

void test("the work prompt sends the agent to the test guide when a test must reach something that is not plain computation", () => {
	const line = lineMatching(buildPrompts.work, testGuide);
	assert.match(line, /when a test must reach something that is not plain computation/);
	assert.match(line, /database/);
	assert.match(line, /clock/);
});

void test("the work prompt says which seam to take when neither the Bead nor its Epic names one", () => {
	const line = lineMatching(buildPrompts.work, /highest existing seam/);
	assert.match(line, /commit message/);
	assert.match(line, /catches and misses/);
});

/** The rule that every document stays true, as the work prompt, the Manager instructions and the spec review each state it (fac-as77.23.3). */
const assertEveryDocumentStaysTrue = (text: string): void => {
	const flat = text.replaceAll(/\s+/g, " ");
	assert.match(flat, /a change that alters a fact updates, in the same change, every document that states it/);
	assert.match(flat, /the project's ownership statement included/);
};

void test("the work prompt says a change that alters a fact updates every document that states it, in the same change", () => {
	assertEveryDocumentStaysTrue(buildPrompts.work);
});

void test("the spec review counts a document the change made false as a finding", () => {
	const flat = buildPrompts.review_spec.replaceAll(/\s+/g, " ");
	assert.match(flat, /a document left stating something the change made false/);
	assert.match(flat, /as a finding/);
});

void test("the spec review states the rule that a change that alters a fact updates every document that states it", () => {
	assertEveryDocumentStaysTrue(buildPrompts.review_spec);
});

void test("the Manager instructions say a change that alters a fact updates every document that states it, in the same change", () => {
	assertEveryDocumentStaysTrue(instructions);
});

void test("the work prompt treats a hard test as the wrong module shape, and says which way to reshape it", () => {
	const line = lineMatching(buildPrompts.work, /wrong shape/);
	assert.match(line, /pass the dependency in/);
	assert.match(line, /return the result/);
});

void test("the work prompt asks for one thing checked per test", () => {
	assert.match(buildPrompts.work, /one thing checked per test/);
});

void test("the work prompt's test-name example names a caller of the project's domain, not a person", () => {
	const line = lineMatching(buildPrompts.work, /reads like a specification/);
	assert.match(line, /a caller can check out with a valid cart/);
	assert.doesNotMatch(line, /\ba user\b/i);
});

void test("the work prompt gives depth a sentence", () => {
	const line = lineMatching(buildPrompts.work, /depth/i);
	assert.match(line, /a lot of behaviour behind a small interface/);
	assert.match(line, /shallow/);
});

void test("the work prompt gives the deletion test a sentence", () => {
	const line = lineMatching(buildPrompts.work, /imagine deleting the module/i);
	assert.match(line, /pass-through/);
	assert.match(line, /earns its keep/);
});

void test("the work prompt lets a new internal seam in only with a second adapter, and no external seam the Spec did not name", () => {
	const line = lineMatching(buildPrompts.work, /internal seam/);
	assert.match(line, /second adapter/);
	assert.match(line, /external seam/);
	assert.match(line, /Spec did not name/);
});

void test("the work prompt lets the agent replace the tests at a seam the Bead moved", () => {
	assert.match(buildPrompts.work, /moves a seam, replace the tests at it/);
});

void test("the work prompt asks the commit message to name the interface built and the alternative's cost", () => {
	const line = lineMatching(buildPrompts.work, /alternative would have cost/);
	assert.match(line, /commit message/);
	assert.match(line, /which interface you built/);
});

void test("the work prompt makes a refactor its Bead asks for part of the work loop", () => {
	const line = lineMatching(buildPrompts.work, /refactoring the Bead asks for/i);
	assert.match(line, /is this loop's work/);
});

void test("the work prompt leaves refactoring its Bead does not ask for to the review", () => {
	const line = lineMatching(buildPrompts.work, /refactoring it does not ask for/i);
	assert.match(line, /belongs to the review/);
});

void test("the standards review sends the agent to the module guide when a module, an interface or a seam changes", () => {
	const line = lineMatching(buildPrompts.review_standards, moduleGuide);
	assert.match(line, /when the diff adds a module, changes an interface or moves a seam/);
	assert.match(line, /four judgements/);
});

void test("the standards review sends the agent to the test guide when the diff adds or changes tests", () => {
	const line = lineMatching(buildPrompts.review_standards, testGuide);
	assert.match(line, /when the diff adds or changes tests/);
});

void test("the standards review names the four design judgements", () => {
	const text = buildPrompts.review_standards;
	assert.match(text, /shallow module/i);
	assert.match(text, /interface grown to match its implementation/i);
	assert.match(text, /pass-through/i);
	assert.match(text, /indirection with one adapter/i);
});

void test("the standards review gives a module that only passes calls on one finding, not two", () => {
	const findings = linesMatching(buildPrompts.review_standards, /middle man|only passes calls on/i);
	assert.equal(findings.length, 1, findings.join("\n"));
});

void test("the standards review judges the tests as code, after the spec review judged whether they reach the seam", () => {
	const line = lineMatching(buildPrompts.review_standards, /judge the tests as code/i);
	assert.match(line, /spec review judged/);
	assert.match(line, /fail without the change/);
	assert.match(line, /one thing checked per test/);
	assert.match(line, /independent source/);
	assert.match(line, /no fake of something the repo owns/);
});

void test("the standards review says a name with no honest version leaves the design murky", () => {
	const line = lineMatching(buildPrompts.review_standards, /no honest name/);
	assert.match(line, /murky/);
});

void test("the standards review may not remove or reshape the seam and interface the spec review approved", () => {
	const line = lineMatching(buildPrompts.review_standards, /may not remove or reshape/i);
	assert.match(line, /spec review owns the seam and the interface the Spec named/);
});

void test("the standards review withholds when the only fix would reshape the seam the spec review approved", () => {
	const line = lineMatching(buildPrompts.review_standards, /^Withhold approval only/);
	assert.match(line, /remove or reshape the seam the spec review approved/);
});

void test("the spec review sends the agent to the module guide for vocabulary only when a module, an interface or a seam changes", () => {
	const line = lineMatching(buildPrompts.review_spec, moduleGuide);
	assert.match(line, /when the diff adds a module, changes an interface or moves a seam/);
	assert.match(line, /vocabulary only/);
});

void test("the spec review falls back to the Bead's acceptance criteria when the Epic holds no Spec or there is no parent", () => {
	const line = lineMatching(buildPrompts.review_spec, /holds no Spec/);
	assert.match(line, /no parent/);
	assert.match(line, /acceptance criteria/);
	assert.match(line, /not a reason to withhold/);
});

void test("the spec review treats behaviour nobody asked for and a seam the change moved or added that the Spec did not decide as notes, unless they leave a criterion unmet", () => {
	const line = lineMatching(buildPrompts.review_spec, /moved or added/);
	assert.match(line, /Implementation Decisions/);
	assert.match(line, /note/);
	assert.match(line, /unless either leaves a criterion unmet/);
});

void test("the spec review withholds only for an unmet criterion, a reachable crash or error, or a false test, and classes every finding", () => {
	const flat = buildPrompts.review_spec.replaceAll(/\s+/g, " ");
	assert.match(flat, /only for these three reasons/, "the prompt names the three withholding reasons as the only ones");
	assert.match(flat, /a criterion in the Bead or the Spec is unmet/, "the first reason is an unmet criterion");
	assert.match(flat, /reach a crash, an error page or an unhandled exception/, "the second reason is a crash or error a person can reach");
	assert.match(flat, /a test does not test what it claims/, "the third reason is a false test");

	for (const klass of ["unmet_criterion", "reachable_error", "false_test", "document", "note"]) {
		assert.match(flat, new RegExp(`\`${klass}\``), `every finding carries one of the five classes, among them ${klass}`);
	}

	assert.match(flat, /`approved` false exactly when/, "approved is false exactly when a withholding class is present");
	assert.doesNotMatch(flat, /Approve only when nothing is missing or wrong/, "the old approve-only-when-nothing-is-wrong sentence is gone");
	assert.doesNotMatch(flat, /too small for a person to notice/, "unasked behaviour no longer decides by its size");
});

void test("the spec review withholds on an invented input only when a person or the project's real source can produce it, and says where it would come from", () => {
	const flat = buildPrompts.review_spec.replaceAll(/\s+/g, " ");
	assert.match(flat, /can produce that input/, "a made-up input withholds only when someone real can produce it");
	assert.match(flat, /says where it would come from/, "the finding names the source of the input");
	assert.match(flat, /When you cannot tell/, "when the review cannot tell, it does not guess");
	assert.match(flat, /class the finding `note`/, "an input that may not exist is a note for the Epic Owner");
	assert.match(flat, /bounds .* `reachable_error`/, "the bound applies to crashes and errors too");
});

void test("for unchanged behaviour the spec review confirms the named check exists, runs in the project's check and would fail if the behaviour changed, and looks for no new inputs", () => {
	const flat = buildPrompts.review_spec.replaceAll(/\s+/g, " ");
	assert.match(flat, /For a criterion that asks for unchanged behaviour/, "the rule is stated for unchanged-behaviour criteria");
	assert.match(flat, /the named check exists, runs in the project's check, and would fail if the behaviour changed/, "the check the criterion names is the confirmation");
	assert.match(flat, /Look for no new inputs/, "the review invents no new inputs for it");
});

void test("a wrong descriptive sentence never withholds in the spec review: it is a document finding, while words that are the work are judged as behaviour", () => {
	const flat = buildPrompts.review_spec.replaceAll(/\s+/g, " ");
	assert.match(flat, /never withholds by itself, even when a criterion asked for that sentence/, "a wrong sentence withholds by itself never, even when a criterion asked for it");
	assert.match(flat, /class it `document`/, "the wrong sentence is a document finding for the standards review");
	assert.match(flat, /Words that are the work/, "the prompt draws the line at words that are the work");
	assert.match(flat, /are judged as behaviour/, "a prompt, a skill or printed text that is wrong is judged as behaviour");
});

void test("each spec review finding carries needs_manager and a text holding the whole finding, and feedback is only the verdict", () => {
	const flat = buildPrompts.review_spec.replaceAll(/\s+/g, " ");
	assert.match(flat, /`needs_manager` is true when no change to the code can settle the finding/, "needs_manager says when the Bead or the Spec must change first");
	assert.match(flat, /`text` holds the whole finding/, "the text holds the whole finding");
	assert.match(flat, /the file and line, and the evidence/, "the text names the file and line and the evidence");
	assert.match(flat, /`feedback` is the verdict in one or two sentences/, "feedback is the verdict, so nothing is written twice");
});

void test("both build Workflows and the final review require findings in the spec review's result, each finding with a class from the five classes, needs_manager and text", () => {
	for (const name of [...buildWorkflows, "factory-epic-review"]) {
		const spec = workflowNode(name, "spec");
		assert.ok(spec, `${name} has a spec node`);
		assert.match(spec, /findings:\s+type: array/, `${name}'s spec review returns a findings list`);
		assert.match(spec, /enum: \[unmet_criterion, reachable_error, false_test, document, note\]/, `${name}'s finding class is one of the five classes`);
		assert.match(spec, /needs_manager: \{type: boolean\}/, `${name}'s findings carry needs_manager`);
		assert.match(spec, /required: \[class, needs_manager, text\]/, `${name} requires every field of a finding`);
		assert.match(spec, /required: \[approved, feedback, findings\]/, `${name} requires findings beside approved and feedback`);
	}
});

void test("the standards review corrects every document finding even in a file the diff does not touch, the only exception to its file rule, and withholds if it cannot correct one", () => {
	const flat = buildPrompts.review_standards.replaceAll(/\s+/g, " ");
	assert.match(flat, /correct every one/, "it corrects each document finding itself");
	assert.match(flat, /even in a file the diff does not touch/, "a document finding outside the diff is corrected there");
	assert.match(flat, /only exception/, "document corrections are the only exception to changing only files in the diff");
	assert.match(flat, /a document finding you cannot correct/, "it withholds when it cannot correct a document finding");
});

void test("both build Workflows and the final review give the standards review node the spec review's document findings in its assembled prompt", () => {
	for (const name of [...buildWorkflows, "factory-epic-review"]) {
		const standards = workflowNode(name, "standards");
		assert.ok(standards, `${name} has a standards node`);
		assert.ok(standards.includes("$document-findings.output"), `${name}'s standards prompt receives the document findings`);
		assert.match(standards, /depends_on: \[[^\]]*\bdocument-findings\b[^\]]*\]/, `${name}'s standards node waits for the document findings`);
	}
});

void test("the final review's assembled spec prompt carries the shared document rule and no paragraph of its own about document corrections", () => {
	const prompts = workflowPrompts("factory-epic-review");
	const specNode = workflowNode("factory-epic-review", "spec");
	assert.ok(specNode, "factory-epic-review has a spec node");
	const assembled = specNode.replace("$prompts.output.review_spec", prompts.review_spec);
	const flat = assembled.replaceAll(/\s+/g, " ");
	assert.match(flat, /never withholds by itself, even when a criterion asked for that sentence/, "the shared prompt's document rule stands in the final review's spec prompt");
	assert.match(flat, /class it `document`/, "the shared prompt classes a wrong sentence as a document finding");
	assert.doesNotMatch(flat, /final review only|approve and list each finding that correcting words/, "no paragraph of the final review's own tells its spec review to approve document corrections separately");
});

void test("the final review's assembled standards prompt corrects every document finding it is handed, even in a file the diff does not touch, or withholds", () => {
	const prompts = workflowPrompts("factory-epic-review");
	const standardsNode = workflowNode("factory-epic-review", "standards");
	assert.ok(standardsNode, "factory-epic-review has a standards node");
	const assembled = standardsNode.replace("$prompts.output.review_standards", prompts.review_standards);
	const flat = assembled.replaceAll(/\s+/g, " ");
	assert.match(flat, /correct every one/, "the assembled prompt has it correct each document finding");
	assert.match(flat, /even in a file the diff does not touch/, "a document finding outside the diff is corrected there");
	assert.match(flat, /withhold approval if you cannot correct one/, "it withholds when it cannot correct a document finding");
	assert.ok(assembled.includes("$document-findings.output"), "the assembled prompt hands it the document findings");
});

void test("the spec review owns the seam and the interface the Spec named", () => {
	const line = lineMatching(buildPrompts.review_spec, /owns? the seam and the interface the Spec named/);
	assert.match(line, /standards review/);
	assert.match(line, /may not remove or reshape/);
});

void test("the module guide says an interface is everything a caller must know", () => {
	assert.match(moduleDesign, /signature/);
	assert.match(moduleDesign, /invariants/);
	assert.match(moduleDesign, /ordering/);
	assert.match(moduleDesign, /error modes/);
	assert.match(moduleDesign, /commit message/);
});

void test("the module guide says depth is leverage, not a ratio of lines", () => {
	assert.match(moduleDesign, /depth is leverage, not a ratio of lines/i);
});

void test("the module guide asks three questions about an interface", () => {
	assert.match(moduleDesign, /fewer methods/);
	assert.match(moduleDesign, /simpler parameters/);
	assert.match(moduleDesign, /hide more/);
});

void test("the module guide asks how the project's words and the design words divide", () => {
	assert.match(moduleDesign, /GLOSSARY\.md/);
	assert.match(moduleDesign, /boundary/);
	assert.match(moduleDesign, /outside world/);
});

void test("the module guide says how to make a module testable", () => {
	assert.match(moduleDesign, /take the dependency/i);
	assert.match(moduleDesign, /return the result/i);
	assert.match(moduleDesign, /keep the surface small/i);
});

void test("the module guide places a dependency by its category, choosing how to stand in and never whether to add a seam", () => {
	for (const category of ["in-process", "local-substitutable", "remote but owned", "true external"]) {
		assert.match(moduleDesign, new RegExp(category, "i"));
	}

	assert.match(moduleDesign, /how a test stands in/i);
	assert.match(moduleDesign, /never whether/);
	assert.match(moduleDesign, /seam the Spec did not name/);
});

void test("the module guide replaces the tests at a moved seam in the same commit", () => {
	assert.match(moduleDesign, /same commit as the new seam test/);
	assert.match(moduleDesign, /only where the new test covers/);
	assert.match(moduleDesign, /its own Bead/);
});

void test("the module guide keeps a deep module's internal composition legal", () => {
	assert.match(moduleDesign, /internal composition is not a speculative seam/);
});

void test("the module guide defines the four judgements the standards review names", () => {
	for (const judgement of ["shallow module", "interface grown to match its implementation", "pass-through", "indirection with one adapter"]) {
		assert.match(moduleDesign, new RegExp(judgement, "i"));
	}
});

void test("the test guide shapes the code so a test can reach the dependency", () => {
	assert.match(testDesign, /take the dependency/i);
	assert.match(testDesign, /return the result/i);
	assert.match(testDesign, /keep the surface small/i);
});

void test("the test guide gives each external operation its own function so a stand-in never branches", () => {
	assert.match(testDesign, /one function per external operation/i);
	assert.match(testDesign, /conditional logic/);
});

void test("the test guide chooses the stand-in by the dependency's category, never to add a seam the Spec did not name", () => {
	for (const category of ["in-process", "local-substitutable", "remote but owned", "true external"]) {
		assert.match(testDesign, new RegExp(category, "i"));
	}

	assert.match(testDesign, /never whether/);
	assert.match(testDesign, /seam the Spec did not name/);
});

void test("the test guide judges a test as code", () => {
	assert.match(testDesign, /one thing checked per test/i);
	assert.match(testDesign, /name that says what it checks/);
	assert.match(testDesign, /independent source/);
	assert.match(testDesign, /no branching in setup/i);
	assert.match(testDesign, /no fake of something the repo owns/i);
});

/** Every prompt and guide file under prompts/, as a Run installs them. */
const promptAndGuideFiles = (): Array<string> => {
	const files: Array<string> = [];

	const walk = (folder: string): void => {
		for (const entry of readdirSync(folder, { withFileTypes: true })) {
			const path = join(folder, entry.name);

			if (entry.isDirectory()) {walk(path);}
			else if (entry.name.endsWith(".md")) {files.push(path);}
		}
	};

	walk(join(root, "prompts"));

	return files;
};

void test("no prompt or guide names Pocock's own setup: no issue tracker, setup command, ticket or user to confirm with", () => {
	const forbidden = /issue[- ]tracker|setup-matt-pocock-skills|\btickets?\b|\busers? to confirm|confirm (?:it|them|the seam|each seam) with (?:a|the) user/i;

	for (const file of promptAndGuideFiles()) {
		assert.doesNotMatch(readFileSync(file, "utf8"), forbidden, `${file} names none of it`);
	}
});

void test("the map lists both guides under prompts/", () => {
	const lines = readFileSync(join(root, "map", "paths.txt"), "utf8").split("\n");
	const start = lines.findIndex((line) => /^ {2}prompts\/\s/.test(line));
	assert.ok(start >= 0, "the map has a prompts/ entry");
	const end = lines.findIndex((candidate, at) => at > start && /^ {2}\S/.test(candidate));
	const block = lines.slice(start + 1, end < 0 ? undefined : end);
	assert.ok(block.some((line) => /^ {4}guides\/\s+—/.test(line)), "the prompts entry has a guides/ folder");

	for (const guidePath of [moduleGuide, testGuide]) {
		const name = basename(guidePath);
		assert.ok(
			block.some((line) => new RegExp(`^      ${name.replace(".", String.raw`\.`)}\\s+—`).test(line)),
			`the map lists ${name}`,
		);
	}
});

void test("both build Workflows load the spec and standards review prompts", () => {
	// bin/node-prompts prints every prompt beside the Workflow whatever its nodes read, so
	// the Workflow's own YAML is what says it loads one, in the node that reads it: a
	// dropped review node leaves the prompt file in place and removes its name here, and a
	// name in another node's block is not this review's prompt.
	for (const name of buildWorkflows) {
		for (const [id, prompt] of [["spec", "review_spec"], ["standards", "review_standards"]] as const) {
			const node = workflowNode(name, id);
			assert.ok(node, `${name} has a ${id} node`);
			assert.ok(node.includes(`$prompts.output.${prompt}`), `${name}'s ${id} node reads ${prompt}.md`);
		}
	}
});

void test("every review node receives the checks result the Run gives it", () => {
	for (const name of [...buildWorkflows, "factory-epic-review"]) {
		for (const id of ["spec", "standards"] as const) {
			const node = workflowNode(name, id);
			assert.ok(node, `${name} has a ${id} node`);
			assert.ok(node.includes("$checks.output"), `${name}'s ${id} node reads the checks result the Run gives it`);
		}
	}
});

void test("each spec review node depends on code-map, so the map it queries is built before it starts", () => {
	for (const name of [...buildWorkflows, "factory-epic-review"]) {
		const specNode = workflowNode(name, "spec");
		assert.ok(specNode, `${name} has a spec node`);
		assert.match(specNode, /depends_on: \[[^\]]*\bcode-map\b[^\]]*\]/, `${name}'s spec node depends on code-map, so the map it queries is built before the review starts`);
	}
});

/** The Factory spec flattened to one line, read once: several tests below check what it states. */
const factorySpec = readFileSync(join(root, "2026-10-16-factory-stack.md"), "utf8").replaceAll(/\s+/g, " ");

void test("the Factory spec puts code-map before the spec review, not beside it", () => {
	assert.doesNotMatch(factorySpec, /beside the spec review|only reads beside a `code-map`/, "the old beside-the-spec order is gone from the Spec");
	assert.match(factorySpec, /`code-map` shell node rebuilds code-review-graph's map in the Run's worktree before the spec review, which depends on it/, "the Code review paragraph puts the spec review after code-map, depending on it");
});

void test("the Factory spec's Code review paragraph says reviews never run the project's whole check", () => {
	const start = factorySpec.indexOf("**Code review.**");
	const end = factorySpec.indexOf("The Human answers in the pane that asked", start);
	assert.ok(start >= 0 && end > start, "the spec has a Code review paragraph, ending before The Human answers in the pane that asked");
	const codeReview = factorySpec.slice(start, end);
	assert.match(codeReview, /reviews never run the project's whole check/, "the Code review paragraph records that reviews never run the whole check");
});

void test("both build Workflows gate the standards review on the spec review's approval", () => {
	for (const name of buildWorkflows) {
		const standards = workflowNode(name, "standards");
		assert.ok(standards, `${name} has a standards node`);
		assert.match(standards, /when: "\$spec\.output\.approved == true"/, `${name}'s standards node runs only on the spec review's approval`);
	}
});

/**
 * The Managers' instructions as each session loads them (fac-3mz.6, fac-as77.31.1): the
 * shared file and the role file project-manager/start appends to pi's system prompt, which
 * the start tests hold to those paths. Every question a Manager puts to the Human is an Ask,
 * and every answer is recorded, whether the Human typed it into the pane or a connector
 * carried it.
 */
const instructions = readFileSync(join(root, "project-manager", "instructions.md"), "utf8");
const sharedInstructions = readFileSync(join(root, "project-manager", "shared.md"), "utf8");
const emInstructions = readFileSync(join(root, "project-manager", "em.md"), "utf8");
const eoInstructions = readFileSync(join(root, "project-manager", "eo.md"), "utf8");

/** The preamble's text, folded into the Epic Manager file's head (fac-as77.31.1). */
const emPreamble = emInstructions;

/** One part of a Manager file, from the line it starts on to the next heading or bold
 * paragraph, so a rule is checked where the Manager reads it and no further. */
const part = (start: string, text: string = instructions): string => {
	const lines = text.split("\n");
	const at = lines.findIndex((line) => line.startsWith(start));
	assert.ok(at >= 0, `a Manager file holds ${start}`);
	const end = lines.findIndex((line, index) => index > at && /^(?:#|\*\*)/.test(line));

	return lines.slice(at, end < 0 ? undefined : end).join("\n");
};

/** The Epic Manager file `project-manager/start` appends after the shared file when it starts as an EM (fac-as77.31.1); the old em-preamble.md is folded into it. Its `<epic id>` and `<branch>` placeholders are filled in with the Epic and branch the EM leads. */
void test("the Epic Manager file names the one Epic and branch the EM leads, under the Project Manager who leads the project", () => {
	const flat = emInstructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /You are the Epic Manager for Epic <epic id>/);
	assert.match(flat, /You lead only that one Epic, in this worktree on its branch, <branch>/);
	assert.match(flat, /The Project Manager leads the project/);
	assert.match(flat, /You reach your Project Manager through its pane, `pm-<folder>`/, "the preamble names the Project Manager's pane the EM reaches it through");
});

void test("the Epic Manager file limits the EM to building its own Epic's Beads", () => {
	const flat = emInstructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /You only build/);
	assert.match(flat, /For the Beads of your Epic you choose Workflows, start and read Runs, record each Run on its Bead, and clean up each Run's worktree/);
	assert.doesNotMatch(flat, /follow up when a Run ends/, "the preamble no longer sends the EM to follow up a Run that ended on its own");
	assert.match(flat, /The building steps in this file are yours, for your Epic's Beads only/);
});

void test("the Epic Manager file says the EM writes the Workflows its Beads need, in its opening", () => {
	const flat = emInstructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /You write the Workflows your Epic's Beads need/, "writing Workflows is the Epic Manager's work, said in its opening");
});

void test("the Writing Workflows section names the archon-cli skill, the Managers' Archon skill, as the home of the full syntax", () => {
	const flat = part("## Writing Workflows", emInstructions).replaceAll(/\s+/g, " ");
	assert.match(flat, /The `archon-cli` skill has the full syntax/);
	assert.doesNotMatch(flat, /The `archon` skill has the full syntax/, "the archon skill was retired in favour of archon-cli");
});

void test("the Epic Manager file says an EM starts Runs only for its own Epic's Beads, and the wrapper refuses any other", () => {
	const flat = emInstructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /You start Runs only for Beads of your Epic/);
	assert.match(flat, /the archon wrapper refuses a Run for a Bead outside it/);
	assert.match(flat, /the Project Manager plans other work/);
});

void test("the Epic Manager file forbids the EM to grill, write Specs or split Epics", () => {
	const flat = emInstructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /You never plan/);
	assert.match(flat, /never grill the Human, write Specs, or split Epics into Beads/);
});

void test("the Epic Manager file puts no Ask but a Bead's demo gate to the Human, from its own tab, and decides nothing (fac-as77.81.7)", () => {
	const flat = emInstructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /You decide nothing\./);
	assert.match(flat, /Put no Ask to the Human but a Bead's demo gate, from your own tab/);
	assert.match(flat, /Send every other question — a Decision, a clash/);
	assert.doesNotMatch(flat, /You ask the Human about your Epic's own Beads yourself/);
});

void test("the shared rules carry factory ask and showing each question in full", () => {
	const shared = sharedInstructions.replaceAll(/\s+/g, " ");
	assert.match(shared, /Put an Ask in with `factory ask <bead id> <kind>/);
	assert.match(shared, /Show the question in full in this pane/);
});

void test("the EM preamble puts only the demo gate to the Human, shown in full in its own tab (fac-as77.81.7)", () => {
	const flat = emPreamble.replaceAll(/\s+/g, " ");
	assert.match(flat, /Put no Ask to the Human but a Bead's demo gate, from your own tab/);
	assert.match(flat, /taste is the gate's question/, "taste stays with the gate the Epic Manager puts");
	assert.doesNotMatch(flat, /a Decision inside your Epic from a Run that landed, and a gate on one of its Beads/, "a landed Run's Decision no longer stays with the Epic Manager to ask itself");
});

void test("the EM preamble sends a question a Bead's Run that ended without landing leaves to its Epic Owner, not to the Human from the Epic Manager itself (fac-as77.81.7)", () => {
	const flat = emPreamble.replaceAll(/\s+/g, " ");
	assert.match(flat, /what to do after a Run ended without landing apart from a first known machine failure, which step 9 has you adopt or resume at once without asking — to your Epic Owner by Notice, to your Project Manager when this Epic has no Owner, then wait/, "an unlanded Run's question, apart from a first known machine failure, goes to the Epic Owner, or the Project Manager when there is no Owner");
	assert.doesNotMatch(flat, /reaches the Human through your Project Manager's answer, not from you/, "no question reaches the Human through the Project Manager's answer unqualified");
});

void test("the EM preamble sends its Epic Owner a Notice in four cases, its Project Manager instead only when the Epic has no Owner, and otherwise decides nothing (fac-as77.81.7, fac-as77.47.2)", () => {
	const flat = emPreamble.replaceAll(/\s+/g, " ");
	assert.match(flat, /You send your Epic Owner a Notice in exactly four cases, and in no others — your Project Manager instead when this Epic has no Owner/);
	assert.doesNotMatch(flat, /exactly three cases/, "the old exactly-three-cases wording is gone, now that a landed Run with spec review notes is a fourth case (fac-as77.47.2)");
	assert.doesNotMatch(flat, /exactly two cases/, "the old exactly-two-cases wording is gone");
	assert.match(flat, /your Epic's last Bead has closed and your Epic is ready to land, naming its branch and its landing target \(its landing branch: the branch its FACTORY_LANDING_BRANCH names where it names one, else develop where it has one, else main\), so your Epic Owner can start the epic review on it — your Project Manager starts it instead when this Epic has no Owner/);
	assert.match(flat, /whole Epic reviewed as one change and landed on the two reviews' approvals, through `factory land`, with no landing question to the Human/);
	assert.match(flat, /each piece's demo yes already approved that piece, and no landing Ask is put for your Epic/);
	assert.match(flat, /your Epic Owner sends you its findings, which are on the Epic, as a Notice — your Project Manager sends them when there is no Owner: rework what they name/);
	assert.match(flat, /your Epic itself is wrong, or leaves a question or clash you cannot decide, and needs your Epic Owner's planning \(your Project Manager's planning when this Epic has no Owner\)/);
	assert.match(flat, /a decision that would change the Spec, your Epic's scope, or another Epic/);
	assert.doesNotMatch(flat, /Whoever owns what an answer would change gets the question/, "the old settle-or-send-by-ownership rule is replaced by deciding nothing");
});

void test("the Project Manager's opening says it routes each new Idea and opens a new Epic with its Owner, writes Specs and Beads only for an Epic with none, and carries no Workflows, never-start rule or exceptions (fac-as77.81.7)", () => {
	const opening = instructions.split("## When a session starts")[0].replaceAll(/\s+/g, " ");
	assert.match(opening, /route each new Idea to an open Epic's Owner when that Epic covers it, and otherwise open a new Epic with its own Owner: `em <epic id>` starts that Owner in a new tab to plan the Epic, and the Owner starts its Epic Manager below it to build the Epic/);
	assert.match(opening, /The Epic Manager starts and reads the Runs that build its Epic's Beads/);
	assert.match(opening, /for an Epic with none, you write its Spec and Beads and the project's `GLOSSARY\.md` and ADRs/);
	assert.doesNotMatch(opening, /Workflows, the project's `GLOSSARY\.md`/, "writing Workflows is the Epic Manager's work, not the Project Manager's");
	assert.doesNotMatch(opening, /never start a building Run yourself/, "the never-start rule is stated once, in Opening an Epic Manager");
	assert.doesNotMatch(opening, /exceptions are/, "the rule's two exceptions are stated once, in Opening an Epic Manager");
	assert.doesNotMatch(opening, /A lone fix is an Epic of one Bead/, "a lone fix is stated once, in Opening an Epic Manager");
});

void test("the EM preamble says to run epic-ready before the ready-to-land Notice, send it only on a pass, and ask the Epic Owner about a deferred or unwanted child (fac-as77.81.7)", () => {
	const flat = emPreamble.replaceAll(/\s+/g, " ");
	assert.match(flat, /run `~\/\.local\/share\/factory\/bin\/epic-ready <epic id>` and send it only when the check passes/, "the ready-to-land Notice follows a passing epic-ready check");
	assert.match(flat, /every child Bead of your Epic is closed or carries `after-landing`/, "the pass the preamble names is every child closed or after-landing");
	assert.match(flat, /When the check fails on a deferred or unwanted child, do not send the ready-to-land Notice/, "a failing check stops the ready Notice");
	assert.match(flat, /ask your Epic Owner by Notice what to do with it — your Project Manager when this Epic has no Owner/, "the deferred or unwanted child goes to the Epic Owner to decide, the Project Manager only when there is no Owner (fac-as77.81.7)");
});

void test("the EM preamble's third Notice case names the facts of a Run that ended without landing", () => {
	const flat = emPreamble.replaceAll(/\s+/g, " ");
	assert.match(flat, /a Bead's Run ended without landing apart from step 9's first known machine failure \(a second failure of that Run is this case\), naming the Run id, the Bead, the Workflow, the node where the Run ended, the withheld findings or the failing check, and the branch and worktree state/);
});

void test("the EM preamble says the EM records an unlanded Run, sends one Notice to its Epic Owner, ends its turn, and waits for that answer (fac-as77.81.7)", () => {
	const flat = emPreamble.replaceAll(/\s+/g, " ");
	assert.match(flat, /you record the Run on its Bead first, send your Epic Owner one Notice with the Run id, the Bead, the Workflow, the node where the Run ended, the withheld findings or the failing check, and the branch and worktree state — your Project Manager instead when this Epic has no Owner — and end your turn/);
	assert.match(flat, /apart from a first known machine failure, which step 9 adopts or resumes at once, once per Run, without asking your Epic Owner/);
	assert.match(flat, /you do not adopt, resume, rerun, merge, hand-edit or write a new Bead until that answer Notice arrives/);
	assert.match(flat, /then you do the next step it names/);
});

void test("the EM preamble states the Epic-id Notice form explicitly, so the EM sends any of its Notices to its Epic Owner (or its Project Manager when no Owner runs) and not back to itself", () => {
	const flat = emPreamble.replaceAll(/\s+/g, " ");
	assert.match(flat, /To send any of these Notices, run `~\/\.local\/share\/factory\/bin\/tell-pm "<epic id>" "<one line>"`/, "the preamble names the tell-pm Epic-id form the EM sends its Notices with");
	assert.match(flat, /From this Epic Manager pane that Epic-id form reaches your Epic Owner when one runs, and your Project Manager when none does, instead of coming back to you/, "the preamble says that form reaches the Epic Owner, or the Project Manager when no Owner runs, from the EM's own pane (fac-as77.81.3)");
	assert.match(flat, /FACTORY_PM_AGENT names this Epic's own Epic Manager pane/, "the preamble names why: the sender's pane is this Epic's own Epic Manager pane");
	assert.match(flat, /The same form from your Project Manager's pane reaches you/, "the preamble says the same form from the Project Manager reaches this Epic Manager");
});

void test("the Project Manager's instructions say it opens an Epic with em and never starts a building Run itself, apart from the background research Run and factory-epic-review", () => {
	const flat = instructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /Open a new Epic under Routing new work with `em <epic id>`/);
	assert.match(flat, /never start a building Run yourself, on any Mac/);
	assert.match(flat, /The exceptions are a background research Run \(`factory-research`\), which only reads/);
	assert.match(flat, /`factory-epic-review` when an Epic opened before Owners existed is ready to land/);
	assert.match(flat, /For an Epic with an Owner that exception is the Owner's, not yours: its Owner starts the review\./);
	assert.match(flat, /which reviews the finished Epic as one change and lands it and builds nothing/);
	assert.doesNotMatch(flat, /never start a Run yourself, on any Mac\. A lone fix/);
	assert.match(flat, /A lone fix is a new Epic of one Bead/);
});

void test("the Opening an Epic Manager section agrees that a PM never starts a building Run, the research Run and the epic review aside", () => {
	const flat = part("## Opening an Epic Manager").replaceAll(/\s+/g, " ");
	assert.match(flat, /You never start a building Run yourself, on any Mac, the Factory included/);
	assert.match(flat, /The exceptions are a background research Run \(`factory-research`\)/);
	assert.match(flat, /`factory-epic-review` when an Epic opened before Owners existed is ready to land/);
	assert.match(flat, /only reads and writes a findings note and never changes code/);
	assert.match(flat, /building an Epic is the Epic Manager's work from the first Bead to the last/);
});

void test("the Research Workflows section starts factory-research by its one command, without restating the never-start rule or its exceptions", () => {
	const flat = part("## Research Workflows").replaceAll(/\s+/g, " ");
	assert.doesNotMatch(flat, /one of the two exceptions/, "the exceptions are stated once, in Opening an Epic Manager");
	assert.doesNotMatch(flat, /never start a building Run yourself/, "the never-start rule is stated once, in Opening an Epic Manager");
	assert.match(flat, /start a research Workflow in the background/);
	assert.match(flat, /`archon workflow run factory-research --detach/);
});

void test("the Project Manager's instructions say to start factory-epic-review when its Epic Manager says the Epic is ready to land, with no Ask to the Human", () => {
	const flat = part("## Landing an Epic").replaceAll(/\s+/g, " ");
	assert.match(flat, /naming the Epic branch and its landing target \(its landing branch: the branch its FACTORY_LANDING_BRANCH names where it names one, else develop where it has one, else main\)/);
	assert.match(flat, /archon workflow run factory-epic-review --from <epic branch> --base <landing target> --detach/);
	assert.match(flat, /Put no Ask to the Human: the Human does not approve an Epic's landing, and no landing Ask is put for one\./);
	assert.match(flat, /Each piece's demo approval already approved that piece\./);
	assert.match(flat, /a spec review against the Epic's Spec and every Bead under it, then a standards review, in separate fresh nodes/);
	assert.doesNotMatch(flat, /factory ask <epic id> landing/);
});

void test("the Project Manager's instructions say the epic review Run lands the Epic through factory land and sends withheld findings back to the Epic Manager", () => {
	const flat = part("## Landing an Epic").replaceAll(/\s+/g, " ");
	assert.match(flat, /On both approvals the Run itself lands the Epic: it records its approval of the Epic branch head/);
	assert.match(flat, /runs `factory land <epic id> --onto <landing target>`/);
	assert.match(flat, /lands the Epic's branch on the base the Run judged/);
	assert.match(flat, /through `bin\/land`/);
	assert.match(flat, /closes the Epic Bead itself with the landing as its reason \(the pull request, or the squash onto the target\); it then closes the Epic's whole tab \(its Epic Owner's and Epic Manager's panes together, where the Epic has an Owner\) and removes its worktree/);
	assert.doesNotMatch(flat, /needs no hand close/, "no sentence promises the landing always closes the Epic, because a step the landing left can include the close itself");
	assert.match(flat, /Any step the landing could not finish is named in the landing's last line, which the Run's Notice carries; finish each step named there from the Notice\./, "the landing names any step it left in its Notice, and the Project Manager finishes those steps from the Notice");
	assert.match(flat, /You do not run `factory land <epic id>` yourself after a review that lands\./);
	assert.match(flat, /After a review-only verdict — the Profile protects the base the review judged in `PROTECTED_TARGETS` — the Run lands nothing and its Notice says the reviews approved or withheld, that nothing was landed, and names the base commit, the Epic head and the joined tree\./);
	assert.match(flat, /refuses a head no epic review approved, saying the review has not approved this head, and lands nothing; with --onto it likewise refuses, in one plain sentence each and leaving the approval unused, a branch the recorded approval did not compare against, a head the approval did not review, and a branch the Profile protects; a refused landing leaves the Epic open/);
	assert.match(flat, /One approval lands once: `factory land` marks it used when the landing happens, so landing again needs a fresh epic review approving the new head\./);
	assert.match(flat, /A withheld review's findings are on the Epic as a comment: send them back to the Epic Manager as a Notice for rework, with `bin\/tell-pm` to its pane naming the findings on the Epic/);
});

void test("the Project Manager's instructions say the Epic Manager runs epic-ready before its ready Notice, factory land runs the same check refusing by name, and an Epic lands under its own title", () => {
	const flat = part("## Landing an Epic").replaceAll(/\s+/g, " ");
	assert.match(flat, /sends that ready-to-land Notice only after `bin\/epic-ready <epic id>` passes/, "the ready Notice means the check passed");
	assert.match(flat, /asks you by Notice what to do with it rather than deciding alone/, "a deferred or unwanted child is the Project Manager's to decide");
	assert.match(flat, /`factory land` runs the same check before any branch moves and refuses by name, by id, title and status, any child still in the way, leaving the epic review's approval unused/, "factory land refuses by name before a branch moves");
	assert.match(flat, /titled `Epic <epic id>: <title>, landed by Archon Run <run id>` in its pull request and its squash commit/, "an Epic lands under its own title");
	assert.match(flat, /A Bead's own landing keeps its current title\./, "a Bead's landing keeps its title");
});

void test("the Project Manager's instructions say factory land removes the EM's worktree only when it holds nothing the landing did not take, and otherwise keeps and names it", () => {
	const flat = part("## Landing an Epic").replaceAll(/\s+/g, " ");
	assert.match(flat, /removes its worktree only when the worktree holds nothing the landing did not take/, "the worktree is removed only when it is clean the same way");
	assert.match(flat, /no uncommitted or untracked file and no commit origin does not have, read by a short script with no model call/, "the check names uncommitted and untracked files and commits origin does not have, with no model call");
	assert.match(flat, /the landing keeps the worktree, still closes the Epic and its tab, and says in one sentence which worktree it kept and what it holds/, "a worktree holding unsaved work is kept and named while the Epic and tab still close");
});

void test("the Project Manager's instructions say promoting develop onto main takes its own approved landing Ask on the root Bead", () => {
	const flat = part("## Landing an Epic").replaceAll(/\s+/g, " ");
	assert.match(flat, /moving develop onto main keeps its own landing Ask/);
	assert.match(flat, /Put a landing Ask on the project's root Bead \(the Epic labelled `project-root` with no parent\) listing the Epics develop carries/);
	assert.match(flat, /factory land --promote/);
	assert.match(flat, /refuses without an approved landing Ask on the root Bead, and on a project with no develop/);
	assert.match(flat, /One approval promotes once, the way an epic-review approval lands once/);
	assert.match(flat, /The landing Ask kind is for promotions of this kind only/);
});

void test("the PM file gives no archon workflow run apart from the factory-research and factory-epic-review exceptions", () => {
	// The building steps are the Epic Manager's file, so every `run` in the PM file must be
	// one of the two exceptions; the one other `run` line is a `--dry-run` fixture command,
	// which starts no Run.
	const starts = instructions.split("\n").filter((line) => line.includes("archon workflow run "));
	assert.ok(starts.some((line) => line.includes("factory-research")), "the research exception stands in the PM file");
	assert.ok(starts.some((line) => line.includes("factory-epic-review")), "the epic review exception stands in the PM file");

	for (const line of starts) {
		assert.ok(line.includes("factory-research") || line.includes("factory-epic-review") || line.includes("--dry-run"), `no Run start apart from the two exceptions: ${line}`);
	}
});

void test("the status check's step 7 has a PM propose new Epics with their Owners and no-Owner Epics ready for an EM, rather than finishing Runs (fac-as77.81.7)", () => {
	const check = part("## When a session starts").replaceAll(/\s+/g, " ");
	assert.match(check, /a Project Manager proposes the new Epics it would open with their Owners and the Epics with no Owner whose Beads are ready for their Epic Manager/);
	assert.doesNotMatch(check, /how you will finish them/);
});

void test("an EM carries on with its ready Beads and sends a status check's findings to its Owner, never to the Human", () => {
	const check = part("## When a session starts", emInstructions).replaceAll(/\s+/g, " ");
	assert.match(check, /carries on with the ready Beads without asking/);
	assert.match(check, /send what it finds to your Epic Owner and never to the Human/);
	assert.match(check, /[Aa]ny claimed Bead of your Epic whose Run ended without landing, which you have recorded and reported to your Epic Owner — to your Project Manager when this Epic has no Owner — and wait on rather than deciding yourself/);
	assert.doesNotMatch(check, /how it will finish it/, "the old follow-up wording is gone: the EM does not say how it will finish an unlanded Run");
});

void test("the Project Manager's instructions say the EM decides nothing and sends every ending without landing — apart from a first failure for a known machine reason it adopts or resumes at once, once per Run — to its Epic Owner, to the Project Manager only when there is no Owner (fac-as77.81.7, fac-as77.104.6)", () => {
	const flat = instructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /It decides nothing: it puts no Ask but a Bead's demo gate, and sends every question, clash and ending without landing — apart from a first failure for a known machine reason, which it adopts or resumes at once, once per Run, without asking its Epic Owner or you — to its Epic Owner — to you when its Epic has no Owner — then waits for the answer\./);
	assert.doesNotMatch(flat, /decides what comes next inside its Epic/, "the old line that the EM decides what comes next inside its Epic is gone");
});

void test("the Opening an Epic Manager section says the PM hears from an EM directly for an Epic with no Owner, in four cases, and a Notice about an Epic with an Owner reaches it only when the Owner's pane was not running (fac-as77.81.7, fac-as77.47.2)", () => {
	const flat = part("## Opening an Epic Manager").replaceAll(/\s+/g, " ");
	assert.match(flat, /You hear from an Epic Manager directly when its Epic has no Owner, in the four cases its Epic Manager file names/);
	assert.match(flat, /when a Bead's Run landed but its ending Notice says the spec review left notes on the Bead/, "the fourth case the Project Manager hears directly, for an Epic with no Owner, is a landed Run's spec review notes (fac-as77.47.2)");
	assert.match(flat, /For an Epic with an Owner those Notices reach its Owner instead, and you hear of that Owner's Epic only that it landed, from the epic review's own Notice: `bin\/finish` leaves a landed review's Notice in your pane whether or not the landing closed the Owner's tab, and you finish the steps its landing line names/);
	assert.match(flat, /when a Bead's Run ended without landing/);
	assert.match(flat, /A Notice about an Epic that has an Owner reaches you only when that Owner's pane was not running/, "the fallback is named in the Project Manager's file");
	assert.doesNotMatch(flat, /only in the two cases/, "the old two-cases wording is gone");
	assert.doesNotMatch(flat, /You hear from an Epic Manager directly only when its Epic has no Owner/, "the only-when wording is gone: the fallback Notice reaches the Project Manager while an Owner's pane is down");
});

void test("the Opening an Epic Manager section says the PM reads the Run and Bead, may change the plan, and answers by Notice naming the next step", () => {
	const flat = part("## Opening an Epic Manager").replaceAll(/\s+/g, " ");
	assert.match(flat, /For an Epic with no Owner, on that Notice you decide what happens next for that Bead\. Read the Run and the Bead first\./);
	assert.match(flat, /You may change the Bead or the Epic's Spec or write a new Bead when that is the answer/);
	assert.match(flat, /answer the Epic Manager by Notice/);
	assert.match(flat, /adopt the Run with a check_command, resume the Run, start a named Bead with a Workflow and check_command, merge with the decisions you make, stop, or send the question to the Human/);
});

void test("the Epic Manager's instructions give every build Run on a project with a slow full check a scoped check_command scoped by the paths the Bead can reach, keep recheck and the landing on the full check, and say a red base cannot land until it is fixed on the base", () => {
	const flat = part("## Building the Beads", emInstructions).replaceAll(/\s+/g, " ");
	assert.match(flat, /When the project's full check is slow, give every build Run a scoped check_command/);
	assert.match(flat, /Scope the command by the paths the Bead's change can reach, including the shared code it leans on/);
	assert.match(flat, /recheck and the landing still run the full FACTORY_CHECK/);
	assert.match(flat, /cannot land until that red check is fixed on the base first/, "a Run scoped past a red base is told it cannot land until the base is fixed");
});

void test("the Epic Manager's instructions tell it to prepare a Node project's dependencies through the shared-install helper in a scoped check instead of an install-if-missing prefix, never install over the link, and keep today's install where the helper does not fit (fac-as77.129.3)", () => {
	const flat = part("## Building the Beads", emInstructions).replaceAll(/\s+/g, " ");
	assert.match(flat, /root `package-lock\.json` beside (a|its) root `package\.json`/);
	assert.match(flat, /prepare them through the shared-install helper — `~\/\.local\/share\/factory\/bin\/shared-deps` — as the command's first step, instead of an install-if-missing prefix/);
	assert.match(flat, /rekeys to a new shared install when the lockfile changes/);
	assert.match(flat, /Never write a scoped check that runs an installer such as `npm ci` over a `node_modules` link the helper made/);
	assert.match(flat, /Where the helper does not fit[^.]*keep the command's own install step exactly as today/);
});

void test("the Building steps say an EM waits for its Epic Owner's answer after a Run ends without landing apart from a first known machine failure, its Project Manager's only when there is no Owner (fac-as77.81.7)", () => {
	const flat = emInstructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /you record the Run on its Bead first, send your Epic Owner one Notice with the Run id/);
	assert.match(flat, /send your Epic Owner one Notice with the Run id/);
	assert.match(flat, /do not adopt, resume, rerun, merge, hand-edit or write a new Bead until that answer Notice arrives/);
});

void test("the Building steps adopt a withheld Run only on the Epic Owner's answer, the Project Manager's when there is no Owner (fac-as77.81.7)", () => {
	const flat = part("## Building the Beads", emInstructions).replaceAll(/\s+/g, " ");
	assert.match(flat, /When the answer Notice from your Epic Owner — from your Project Manager when this Epic has no Owner — names adopting a withheld Run/);
});

void test("the Factory spec states the new rule for a Run that ends without landing", () => {
	assert.match(factorySpec, /a first failure for a known machine reason, which the Epic Manager records on its Bead and adopts or resumes at once, once per Run, without asking its Epic Owner/);
	assert.match(factorySpec, /A second failure of that Run goes to its Epic Owner as the next sentences say/);
	assert.match(factorySpec, /Apart from that one first machine failure, when a Bead's Run ends without landing, the Epic Manager records the Run on its Bead, sends its Epic Owner one Notice with the Run id, the Bead, the Workflow, the node where the Run ended, the withheld findings or the failing check, and the branch and worktree state — its Project Manager instead when its Epic has no Owner — and ends its turn, then waits/);
	assert.match(factorySpec, /does not adopt, resume, rerun, merge, hand-edit or write a new Bead until that answer Notice arrives/);
	assert.match(factorySpec, /Then its Epic Owner \(its Project Manager when the Epic has no Owner\) reads the Run and the Bead, decides the next step and the rework, may change the Bead or the Epic's Spec or write a new Bead, and answers by Notice naming that step/);
	assert.doesNotMatch(factorySpec, /exactly two cases|only in the two cases/);
});

void test("the Notices paragraph sends every Decision a Run ending leaves to the Epic Owner, the Project Manager only when there is no Owner, keeping only the demo gate with the Epic Manager (fac-as77.81.7)", () => {
	const flat = emInstructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /Ask the Human only at a demo gate\. When an ending leaves a Decision or any other question, send it to your Epic Owner — to your Project Manager when this Epic has no Owner — then wait;/, "every Decision a Run ending leaves goes to the Epic Owner to ask or decide");
	assert.doesNotMatch(flat, /when that Run landed, the Epic Manager asks the Human itself/, "a landed Run's Decision no longer stays with the Epic Manager to ask itself");
	assert.doesNotMatch(flat, /for an Epic Manager, that question reaches the Human through its Project Manager's answer\./, "the old clause that covered every ending is gone");
});

void test("the Factory spec says the em role runs DeepSeek v4.1 Flash at high on both Macs, and only the other roles run DeepSeek at maximum", () => {
	assert.match(factorySpec, /the em role runs on DeepSeek v4\.1 Flash at high thinking on both Macs/, "the spec names em in its personal-Mac model list at high thinking on both Macs");
	assert.match(factorySpec, /Muse Spark always runs at maximum, and DeepSeek always runs at maximum apart from the em role/, "the spec limits always-at-maximum to the roles other than em");
	assert.doesNotMatch(factorySpec, /Muse Spark and DeepSeek always run at maximum/, "the old always-at-maximum line that put em on maximum is gone");
});

void test("the GM's instructions say an EM reports back in four cases (fac-as77.47.2)", () => {
	const gm = readFileSync(join(root, "project-manager", "gm.md"), "utf8").replaceAll(/\s+/g, " ");
	assert.match(gm, /reports back only to its Owner when the Epic is ready to land, when the Epic itself is wrong, or when a Bead's Run ended without landing apart from a first known machine failure it adopts or resumes at once, once per Run, without asking its Owner — a second failure of that Run reports back to its Owner the same way — or when a landed Run's Notice says the spec review left notes on its Bead, and to its Project Manager instead for an Epic opened before Owners existed/);
	assert.match(gm, /while its Owner's pane is down reaches its Project Manager instead, who brings the Owner back in its Epic Manager's tab and sends it on and decides nothing on it/, "the GM file carries the same fallback as the Project Manager file (fac-as77.81.7)");
});

void test("the Project Manager's file leaves the building steps to the Epic Manager file", () => {
	assert.doesNotMatch(instructions, /## Building the Beads/, "the PM file carries no building steps");
	const flat = emInstructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /## Building the Beads/, "the EM file carries the building steps");
	assert.match(part("## Building the Beads", emInstructions), /Take ready Beads with/);
});

void test("the Epic Manager file's started comment carries the Run's Archon web UI address after the Run id", () => {
	const lines = linesMatching(emInstructions, '"Run <run id> <address> started with <name>');
	assert.ok(lines.length > 0, "the Epic Manager file holds the started comment");

	for (const line of lines) {
		assert.match(line, /bin\/run-link <run id>/, "the address is the one bin/run-link prints for the Run");
		assert.match(line, /right after the Run id/, "the address follows the Run id, so the Bead links to the Run's page");
	}
});

void test("the Epic Manager file's own Run record carries the Run's Archon web UI address after the Run id", () => {
	const line = lineMatching(emInstructions, "Run <run id> <address>, Workflow <name>");
	assert.match(line, /bin\/run-link <run id>/, "the address is the one bin/run-link prints for the Run");
	assert.match(line, /right after the Run id/, "the address follows the Run id, so the Bead links to the Run's page");
});

void test("the Project Manager reaches the Human with factory ask", () => {
	const line = lineMatching(part("## Reaching the Human", sharedInstructions), /factory ask <bead id> <kind>/);
	assert.match(line, /"<the question>"/);
});

void test("the Project Manager's instructions carry no connector's own command", () => {
	assert.doesNotMatch(instructions + sharedInstructions + emInstructions, /openclaw agent/);
});

void test("the instructions record an answer typed into the pane with factory answer before acting on it", () => {
	const line = lineMatching(part("## Reaching the Human", sharedInstructions), "factory answer");
	assert.match(line, /typed into this pane/);
	assert.match(line, /before you act/);
});

void test("the instructions mark an answer acted on with factory acted once the Manager has acted on it, with --close and --all", () => {
	const line = lineMatching(sharedInstructions, "factory acted <bead id>");
	assert.match(line, /acted on an answer/, "once the Manager has acted on the answer, the step is factory acted");
	assert.match(line, /Acted on/, "the step writes the dated acted-on comment naming the answer");
	assert.match(line, /--close/, "the step can close the Bead in the same step with --close");
	assert.match(line, /--all/, "the step can mark every waiting answer with --all");
	assert.match(line, /open while its Bead carries `waiting-on-human`/, "an Ask is open while its Bead carries waiting-on-human");
	assert.match(line, /answered once `factory answer` swaps that label for `answered`/, "an Ask is answered once factory answer swaps the label");
	assert.match(line, /done once its Manager runs `factory acted`/, "an Ask is done once its Manager runs factory acted");
	assert.match(line, /bd close/, "a Manager that closes with bd close instead is told in its own command's output");
	assert.doesNotMatch(sharedInstructions, /bd label remove <bead id> answered/, "no instruction sends a Manager to remove the answered label by hand");
});

void test("the spec's Ask paragraph marks an answer acted on with factory acted, with its dated comment, --close and --all, and the close notice", () => {
	assert.match(factorySpec, /An Ask is open while its Bead carries `waiting-on-human`, answered once `factory answer` swaps that label for `answered`, and done once its Manager runs `factory acted`/, "the spec states the one lifecycle");
	assert.match(factorySpec, /`factory acted <bead id>`[^.]*Acted on/, "the spec's factory acted step writes the acted-on comment");
	assert.match(factorySpec, /--close/, "the spec names --close on the factory acted step");
	assert.match(factorySpec, /--all/, "the spec names --all on the factory acted step");
	assert.match(factorySpec, /while an answered Ask still stands gets one line in that command's output in its own conversation naming the Bead, the Ask's kind and `factory acted <bead id>`/, "the spec's Ask paragraph describes the close notice where a Manager meets it");
	assert.doesNotMatch(factorySpec, /once it has acted it removes the `answered` label/, "the spec no longer sends a Manager to remove the answered label by hand");
});

void test("the Decisions section makes a Decision an Ask of kind decision on its Bead, which stays claimed", () => {
	const flat = part("## Decisions").replaceAll(/\s+/g, " ");
	assert.match(flat, /put it in as an Ask of kind `decision` on that Bead/);
	assert.match(flat, /stays claimed, so `bd ready` leaves it out until you go on/);
});

void test("the shared rules record a Decision's answer with factory answer before the Project Manager acts on it", () => {
	const line = lineMatching(sharedInstructions, "factory answer <bead id>");
	assert.match(line, /before you act on the answer/);
});

void test("the Human gates section records the gate's question with factory ask", () => {
	const line = lineMatching(part("## Human gates", emInstructions), "factory ask");
	assert.match(line, /factory ask <bead id> gate "<the question>"/);
});

void test("the Human gates section answers no gate with archon's own verbs, and the shared rules record a gate's answer with factory answer", () => {
	const gates = part("## Human gates", emInstructions);
	assert.match(gates.replaceAll(/\s+/g, " "), /Never answer a gate with `archon approve`, `respond` or `answer`/);
	assert.doesNotMatch(gates, /archon workflow (?:approve|reject)/);
	assert.match(lineMatching(sharedInstructions, "factory answer <run id>"), /factory answer <run id> approve/);
});

void test("the instructions' status check lists the project's answered Asks not yet acted on", () => {
	const check = part("## When a session starts");
	assert.match(lineMatching(check, "answered Ask"), /factory asks --project \./);
});

void test("the instructions' Routing new work steps hand a new Idea to a covering Epic's Owner or a new Epic's Owner, with no grilling, to-spec or to-beads step for new work (fac-as77.81.7)", () => {
	const routing = part("## Routing new work");
	const flatRouting = routing.replaceAll(/\s+/g, " ");
	assert.match(lineMatching(routing, "<epic id>\""), /Epic Owner|Owner/);
	assert.match(flatRouting, /An open Epic already covers it/);
	assert.match(flatRouting, /open a new Epic with its own Owner/);
	assert.doesNotMatch(flatRouting, /grill the Human about it with the `grilling` skill/);
	assert.doesNotMatch(flatRouting, /Write the Spec with the `to-spec` skill/);
});

void test("the Epic Owner's instructions say what FACTORY_SPEC_REVIEW=ask, =auto and =self each do with a Spec (fac-as77.81.5, fac-as77.81.7)", () => {
	const flat = part("## Planning the Epic", eoInstructions).replaceAll(/\s+/g, " ");
	assert.match(flat, /`\$FACTORY_SPEC_REVIEW`/, "the instructions read the setting start exported to the Manager's shell");
	assert.match(flat, /ask.*factory ask <epic id> spec-review/s, "ask puts every Spec to the Human as a spec-review Ask");
	assert.match(flat, /auto/, "auto is named beside ask");
	assert.match(flat, /say[^.]*pane[^.]*Spec[^.]*name[^.]*Epic/s, "auto says in the pane the Spec was written and names the Epic where it can be read");
	assert.match(flat, /go straight on to step 3/, "auto goes straight on");
	assert.match(flat, /self[^.]*approve[^.]*Spec yourself/s, "self approves its own Spec");
	assert.match(flat, /self[^.]*spec-review Ask[^.]*only when[^.]*want the Human's judgment/s, "under self the planner puts a spec-review Ask only when the planner wants the Human's judgment");
	assert.match(flat, /Split the Spec into Beads[^.]*`to-beads` skill/, "the Spec is split into Beads with the to-beads skill once the overlap check passes");
	assert.match(flat, /Grilling is unchanged under any (?:of the three values|value)/, "grilling is unchanged under any value");
});

void test("the Project Manager's instructions name FACTORY_SPEC_REVIEW among the settings start exports", () => {
	const section = part("## When a session starts");
	const settings = lineMatching(section, "`start` has already exported");
	assert.match(settings, /`FACTORY_SPEC_REVIEW`/);
});

void test("the shared rules say where scratch and throwaway repos go, who cleans up branches, and where a setting comes from", () => {
	// Every archive is a copy an agent can lose nothing to, and scratch work that needs no
	// copy keeps the archives small (fac-iaw.1). The same conventions as the node prompts,
	// plus the exported values the instructions name so the Project Manager never opens the
	// project's .env file.
	const section = part("## Putting work down", sharedInstructions);
	assertPutWorkDownConventions(section);
	const settings = lineMatching(part("## When a session starts"), "`start` has already exported");
	assert.match(settings, /`FACTORY_CHECK`/);
});

void test("the shared rules say where soft delete's archives go when this Mac's pi loads it", () => {
	const archives = softDelete(part("## Putting work down", sharedInstructions));
	assert.match(archives, /its archives are in `~\/\.local\/share\/soft-delete\/`/i);
	assert.match(archives, /Nothing is refused/);
	assert.match(archives, /one folder per command/);
});

void test("the shared rules say to restore an archive by reading its note.md and following its restore steps", () => {
	const restores = softDelete(part("## Putting work down", sharedInstructions));
	assert.match(restores, /read that `note\.md`/);
	assert.match(restores, /follow its restore steps/);
});

void test("the Project Manager's instructions state the Epic Manager's Epic-id Notice form explicitly, so no Manager has to guess the address", () => {
	const flat = part("## Opening an Epic Manager").replaceAll(/\s+/g, " ");
	assert.match(flat, /An Epic Manager sends a Notice in the same Epic-id form from its own pane/, "the instructions state the EM's Epic-id form in the EM's own direction");
	assert.match(flat, /~\/\.local\/share\/factory\/bin\/tell-pm "<epic id>" "<one line>"/, "the instructions name the tell-pm Epic-id command for that form");
	assert.match(flat, /routes it to that Epic's Epic Owner pane when one runs, and to this Project Manager pane when none does, instead of back to the sender/, "the instructions say it reaches the Epic Owner, or this Project Manager pane when no Owner runs, not back to the sender (fac-as77.81.3)");
	assert.match(flat, /FACTORY_PM_AGENT there names that Epic's own Epic Manager pane/, "the instructions name why: the sender's FACTORY_PM_AGENT is that Epic's own Epic Manager pane");
	assert.match(flat, /From this pane the same form reaches that Epic Manager/, "the instructions say the same form from this pane reaches that Epic Manager");
});

void test("the Manager instructions say to send an Epic Manager a Notice by its Epic id or the name em printed, never a pane name typed by hand", () => {
	const flat = instructions.replaceAll(/\s+/g, " ");
	assert.match(flat, /send an Epic Manager a Notice.*~\/.local\/share\/factory\/bin\/tell-pm.*<epic id>/, "a Notice to an Epic Manager names the Epic by its id, by the installed path a Manager in another project can run");
	assert.match(flat, /pane name `em` printed/, "or by the pane name em printed");
	assert.match(flat, /never a pane name typed by hand/, "never a pane name typed by hand");
});

void test("the Project Manager hands a report to another project with report-pm, never by the herdr steps or tell-pm itself", () => {
	const report = lineMatching(sharedInstructions, "When something is wrong with another project");
	assert.match(report, /bin\/report-pm <its folder> "<one line>"/);
	assert.match(
		report,
		/below the Mac's priority floor.*waits until the project is next woken/,
		"the paragraph says a report to a project below the priority floor waits for that project's next start instead of opening its Manager (fac-as77.22.2)",
	);
	assert.doesNotMatch(sharedInstructions, /herdr workspace create/, "the instructions do not list the herdr steps");
	assert.doesNotMatch(sharedInstructions, /herdr pane wait-output/, "the instructions do not list the wait");
	assert.doesNotMatch(report, /bin\/tell-pm/, "the report paragraph does not send a Notice around the start");
});

/** The web search rules a research, task or scout agent carries, read as one paragraph: a line break in a prompt may split a rule, and the rule is what the agent must follow (fac-691). */
const assertWebSearchRules = (prompt: string): void => {
	const flat = prompt.replaceAll(/\s+/g, " ");
	assert.match(flat, /search the web with the `web_search` tool/, "the agent searches with web_search");
	assert.match(flat, /read pages with `fetch_content` or `curl`/, "the agent reads a page with fetch_content or curl");
	assert.match(flat, /cite each result's URL/, "the agent cites the URL of each result");
	assert.match(
		flat,
		/when search is unavailable or fails, say so in your answer and never present your own knowledge as a search result/,
		"a failed search is said so, never answered from the model's memory",
	);
	assert.match(
		flat,
		/never put personal details \(a person's name, an email address, a private project's name or code\) in a search query, because queries go to a third party/,
		"no personal detail reaches a third party's search",
	);
};

void test("both research looks carry the web search rules", () => {
	for (const id of ["look-a", "look-b"]) {
		const node = workflowNode("factory-research", id);
		assert.ok(node, `factory-research has a ${id} node`);
		assertWebSearchRules(node);
	}
});

void test("the task prompt carries the same web search rules as the research looks", () => {
	assertWebSearchRules(taskPrompts.task);
});

void test("the Scout's tools include the web search tools, so the subagent's --tools allowlist passes them", () => {
	const scout = readFileSync(join(root, "pi-agent", "agents", "scout.md"), "utf8");
	const tools = lineMatching(scout, /^tools: /).slice("tools: ".length).split(", ");

	for (const name of ["web_search", "fetch_content", "get_search_content"]) {
		assert.ok(tools.includes(name), `the Scout's tools name ${name}: ${tools.join(", ")}`);
	}
});

void test("the Scout carries the web search rules", () => {
	const scout = readFileSync(join(root, "pi-agent", "agents", "scout.md"), "utf8");
	assertWebSearchRules(scout);
});

void test("the Scout uses only the lookups the task allows and finishes only after each required lookup", () => {
	const scout = readFileSync(join(root, "pi-agent", "agents", "scout.md"), "utf8");
	const flat = scout.replaceAll(/\s+/g, " ");
	assert.match(
		flat,
		/When the task names the lookups you may use, use only those/,
		"a Scout named allowed lookups uses only those",
	);
	assert.match(
		flat,
		/When the task names the lookups you must use, it names them in a line of the form `Lookups you must use:.*`, and a check in your session keeps you from finishing until each required lookup has run/,
		"a Scout named required lookups uses each of them before finishing",
	);
});

void test("the Scout keeps no memory of its own and reads only its sender's Beads memory", () => {
	const scout = readFileSync(join(root, "pi-agent", "agents", "scout.md"), "utf8");
	const flat = scout.replaceAll(/\s+/g, " ");
	assert.match(flat, /write no memory/, "a Scout writes no memory");
	assert.match(flat, /`bd memories`/, "a Scout reads the sending Manager's memory with bd memories");
	assert.match(flat, /`bd search`/, "a Scout reads the sending Manager's memory with bd search");
	assert.match(flat, /never another agent's memory/, "a Scout never reads another agent's memory");
});

void test("the Scout names its required lookups in a line the lookup gate reads", () => {
	const scout = readFileSync(join(root, "pi-agent", "agents", "scout.md"), "utf8");
	const flat = scout.replaceAll(/\s+/g, " ");
	assert.match(
		flat,
		/it names them in a line of the form `Lookups you must use: web_search, code-review-graph`/,
		"the task names required lookups where the gate looks for them",
	);
	assert.match(
		flat,
		/a check in your session keeps you from finishing until each required lookup has run/,
		"the Scout is kept from finishing by a check, not by advice alone",
	);
	assert.match(scout, /You are a Scout\./, "the gate's activation line opens the Scout");
});

void test("the Scout looks code structure up with code-review-graph, which install puts in place", () => {
	const scout = readFileSync(join(root, "pi-agent", "agents", "scout.md"), "utf8");
	assert.match(scout, /`code-review-graph`/, "code structure is looked up with code-review-graph");
	assert.doesNotMatch(scout, /gitnexus/, "the retired GitNexus name is gone");
});

void test("the Spec checker has no write or edit tool: it reads through bd with bash", () => {
	const checker = readFileSync(join(root, "pi-agent", "agents", "spec-checker.md"), "utf8");
	const tools = lineMatching(checker, /^tools: /).slice("tools: ".length).split(", ");

	for (const name of ["read", "bash", "grep", "find", "ls"]) {
		assert.ok(tools.includes(name), `the Spec checker can use ${name}: ${tools.join(", ")}`);
	}

	for (const name of ["write", "edit", "web_search", "fetch_content"]) {
		assert.ok(!tools.includes(name), `the Spec checker has no ${name}: ${tools.join(", ")}`);
	}
});

void test("the Spec checker runs on the spec-review Chain, and no Chains file ships in the repo", () => {
	const checker = readFileSync(join(root, "pi-agent", "agents", "spec-checker.md"), "utf8");
	const model = /^model:\s*(\S+)\s*$/m.exec(checker)?.[1];
	assert.equal(model, "chain/spec-review", "the Spec checker's agent definition names the spec-review Chain, not a model");
	assert.equal(existsSync(join(root, "config", "chains.json")), false, "install ships no models: no Chains file ships in the repo, and install writes a blank one");
});

void test("the Spec checker reads the Spec and the recorded rounds and answers from the Epic the task names, and nothing else", () => {
	const checker = readFileSync(join(root, "pi-agent", "agents", "spec-checker.md"), "utf8");
	const flat = checker.replaceAll(/\s+/g, " ");
	assert.match(checker, /name: spec-checker/, "the agent is named spec-checker, as the GM's file sends it");
	assert.match(flat, /the task names the project folder and the Epic/i, "the task names the project folder and the Epic");
	assert.match(flat, /`bd show <epic>`/, "the checker reads the Spec as the Epic's description with bd show");
	assert.match(flat, /`bd comments <epic>`/, "the checker reads the grilling rounds and answers recorded on the Epic with bd comments");
	assert.match(flat, /read only the grilling rounds and the person's answer comments/i, "the checker reads only the grilling rounds and the person's answer comments on the Epic");
	assert.match(flat, /ignore every other comment on the Epic, such as a comment carrying an earlier failed check's reasons, and take no round or answer from it/i, "the checker ignores other Epic comments, such as the GM's earlier failed-check reasons, and takes no round or answer from them");
	assert.match(flat, /read no other Epic, project or file/i, "the checker reads no other Epic, project or file");
});

void test("the Spec checker returns pass only when every answer is in the Spec and nothing unasked is promised, and fail naming each other case", () => {
	const checker = readFileSync(join(root, "pi-agent", "agents", "spec-checker.md"), "utf8");
	const flat = checker.replaceAll(/\s+/g, " ");
	assert.match(flat, /begin your final message with `pass` or `fail`/, "the verdict opens the final message");
	assert.match(flat, /`pass` only when every recorded answer is reflected in the Spec and the Spec promises nothing the person was not asked about/, "pass requires every answer reflected and no unasked promise");
	assert.match(flat, /missing answer:/, "each fail reason names a missing answer as such");
	assert.match(flat, /unasked promise:/, "each fail reason names an unasked promise as such");
	assert.match(flat, /where you cannot tell/i, "a case the checker cannot tell fails for the person to decide");
});

void test("the Spec checker decides nothing and writes nothing", () => {
	const checker = readFileSync(join(root, "pi-agent", "agents", "spec-checker.md"), "utf8");
	const flat = checker.replaceAll(/\s+/g, " ");
	assert.match(flat, /change no file and write nothing/i, "the checker changes no file and writes nothing");
	assert.match(flat, /no comment, no answer, no Bead edit and no memory/, "the checker leaves no comment, answer, edit or memory");
	assert.match(flat, /never run `bd comments add`, `bd update` or `factory answer`/i, "the checker is told by name never to run the write commands its bash could run");
	assert.match(flat, /you decide nothing/i, "the checker decides nothing: the GM decides from its verdict");
});

void test("the triage agent has no bash, write, edit, land or answer tool: read access plus tell-pm and report-pm, through its own tell_pm, report_pm and look tools only", () => {
	const triage = readFileSync(join(root, "pi-agent", "agents", "triage.md"), "utf8");
	const flat = triage.replaceAll(/\s+/g, " ");
	const tools = lineMatching(triage, /^tools: /).slice("tools: ".length).split(", ");

	for (const name of ["read", "grep", "find", "ls", "tell_pm", "report_pm", "look"]) {
		assert.ok(tools.includes(name), `the triage agent can use ${name}: ${tools.join(", ")}`);
	}

	for (const name of ["bash", "write", "edit", "web_search", "fetch_content"]) {
		assert.ok(!tools.includes(name), `the triage agent has no ${name} tool: ${tools.join(", ")}`);
	}

	assert.equal(tools.join(","), "read,grep,find,ls,tell_pm,report_pm,look", "the triage agent's tools are the read tools plus tell_pm, report_pm and look and nothing else");
	assert.match(flat, /you never fix, land or answer an Ask/i, "the triage agent never fixes, lands or answers an Ask");
	assert.match(flat, /you have no bash, write or edit tool/i, "the triage agent is told it has no bash tool through which land or answer could be reached");
	assert.match(flat, /`factory land`, `factory answer` and `git push` cannot be run here at all/, "land and answer are named as commands look refuses, so no tool here can run them");
	assert.match(flat, /the one write you may make is the one Notice above, through tell_pm or report_pm/i, "the one write available to it is its one Notice through its own tools");
});

void test("the triage agent runs on the watchdog Chain and sends exactly one Notice, to the Manager that owns the stuck work or to the Factory Project Manager when the machinery is at fault", () => {
	const triage = readFileSync(join(root, "pi-agent", "agents", "triage.md"), "utf8");
	const flat = triage.replaceAll(/\s+/g, " ");
	const model = /^model:\s*(\S+)\s*$/m.exec(triage)?.[1];
	assert.equal(model, "chain/watchdog", "the triage agent definition names the watchdog Chain, not a model");
	assert.match(triage, /name: triage/, "the agent is named triage, as the watchdog starts it");
	assert.match(flat, /Send exactly one Notice: one `tell_pm` or one `report_pm` call, never both and never a second one/, "the triage agent sends exactly one Notice");
	assert.match(flat, /names the pane `blocked` and no dialog stands in it and no open Ask names it/, "a blocked pane with no dialog and no Ask is stuck work its Manager owns");
	assert.match(flat, /names a status no watchdog rule names/, "an unnamed status is the machinery at fault");
	assert.match(flat, /Send your Notice to that pane with `tell_pm`/, "work it owns goes to that Manager's pane through tell_pm");
	assert.match(flat, /Send your Notice to the Factory's Project Manager with `report_pm`/, "a machinery fault goes to the Factory's Project Manager through report_pm");
});

/** Runs one command in a folder, failing the test with its output when the command fails. */
const runIn = (cwd: string, command: string, args: Array<string>): string => {
	const result = spawnSync(command, args, { cwd, encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout;
};

/** The grilling rounds both fixture Epics record: two questions, two answers. */
const fixtureRounds = "Round 1\nQ1: When should the digest go out? A1: at 7am.\nQ2: What ships first? A2: the plain list first.";

/** A GM comment carrying an earlier failed check's reasons, as a re-check would find on the Epic. */
const gmFailComment = "missing answer: the digest goes out at 7am\nunasked promise: the read-aloud button";

/** A fixture Spec that keeps every recorded answer. */
const specKeepingEveryAnswer = "## Spec\nThe digest goes out at 7am. The plain list ships first.";

/** A fixture Spec that drops the 7am answer and promises a read-aloud button nobody was asked about. */
const specDroppingTheSevenAmAnswer =
	"## Spec\nThe digest goes out in the morning. The plain list ships first. It also includes a read-aloud button that reads the digest aloud.";

/** How many comments `bd comments` prints for an Epic: one header line per comment. */
const commentCount = (repo: string, id: string): number =>
	runIn(repo, "bd", ["comments", id])
		.split("\n")
		.filter((line) => line.startsWith("["))
		.length;

/**
 * One fixture Epic in a scratch Beads repo, read back with the plain `bd show <epic>` and
 * `bd comments <epic>` its checker prompt names: the Spec as the description the first
 * prints, the recorded grilling rounds as the comment the second prints, then any further
 * comments the test hands it. The scratch folder is removed when this file ends.
 */
const fixtureEpic = (spec: string, furtherComments: Array<string> = []) => {
	const dir = scratchDir("factory-spec-checker-fixture-");
	const repo = join(dir, "repo");

	runIn(dir, "git", ["init", "-q", repo]);
	runIn(repo, "bd", ["init", "--role", "maintainer", "-q"]);
	const id = runIn(repo, "bd", ["create", "--silent", "--type=epic", "--title=Digest", `--description=${spec}`]).trim();
	runIn(repo, "bd", ["comments", "add", id, fixtureRounds]);

	for (const comment of furtherComments) {
		runIn(repo, "bd", ["comments", "add", id, comment]);
	}

	const shown = runIn(repo, "bd", ["show", id]);

	assert.match(shown, /DESCRIPTION/, "bd show prints the fixture Epic with its Spec as its description");
	assert.match(runIn(repo, "bd", ["comments", id]), /A1: at 7am\./, "bd comments prints the recorded grilling rounds");

	return { repo, id, comments: commentCount(repo, id) };
};

/** pi itself, found on the test's own PATH, as the Scout lookup tests find it. */
const piOnPath = (): string => {
	const found = (process.env.PATH ?? "")
		.split(":")
		.map((entry) => join(entry, "pi"))
		.find((file) => existsSync(file));

	assert.ok(found, "the Spec checker tests need pi on PATH");

	return found;
};

/** The Spec checker's own system prompt body and tool list, as its agent file states them. */
const specCheckerPrompt = () => {
	const text = readFileSync(join(root, "pi-agent", "agents", "spec-checker.md"), "utf8");
	const frontmatterEnd = text.indexOf("\n---\n");

	assert.ok(frontmatterEnd >= 0, "the Spec checker agent file has frontmatter pi can read");

	return { body: text.slice(frontmatterEnd + "\n---\n".length), tools: lineMatching(text, /^tools: /).slice("tools: ".length) };
};

/** The environment a Spec checker run through pi inherits, with pi's own phone-home off. */
const specCheckerEnv = (): NodeJS.ProcessEnv => ({ ...process.env, PI_SKIP_VERSION_CHECK: "1", PI_TELEMETRY: "0" });

/**
 * One Spec checker run through pi against a fixture Epic: pi with the checker's own system
 * prompt body and tools, in the Epic's project folder, given the folder and the Epic as the
 * GM gives them. The caller names the model, the rest of pi's arguments and the environment
 * for the run it wants: offline through the spec-check test provider, or live on the
 * chain/spec-review model. Returns pi's final message and, when the run logged them, the
 * text of every request the test provider was sent, system prompt included.
 */
const runPiSpecChecker = (
	repo: string,
	id: string,
	modelArgs: Array<string>,
	env: NodeJS.ProcessEnv,
	timeout: number,
	logFile?: string,
) => {
	const dir = scratchDir("factory-spec-checker-run-");
	const { body, tools } = specCheckerPrompt();
	const promptFile = join(dir, "spec-checker-prompt.md");

	writeFileSync(promptFile, body);
	const task = `Task: Project folder: ${repo}\nEpic: ${id}\nCheck this Epic's Spec against the grilling rounds and the person's answers recorded on it.`;
	const args = ["-p", "--no-session", "-nc", "--append-system-prompt", promptFile, "--tools", tools, ...modelArgs, task];
	const result = spawnSync(piOnPath(), args, { cwd: repo, encoding: "utf8", env, timeout });

	assert.equal(result.status, 0, `pi ran the Spec checker to its end\n${result.stderr}\n${result.stdout}`);

	const requests =
		logFile !== undefined && existsSync(logFile)
			? readFileSync(logFile, "utf8")
					.split("\n")
					.filter((line) => line !== "")
					.flatMap((line) => {
						const parsed: unknown = JSON.parse(line);

						return isStringRecord(parsed) && Array.isArray(parsed.messages) ? parsed.messages.filter((m): m is string => typeof m === "string") : [];
					})
					.join("\n")
			: "";

	return { output: result.stdout, requests };
};

/**
 * One offline Spec checker run through pi: the model is the spec-check test provider in a
 * scratch agent folder, so scripts/check calls no live model. Returns pi's final message
 * and the text of every request the provider was sent, system prompt included.
 */
const runOfflineSpecChecker = (repo: string, id: string): { output: string; requests: string } => {
	const dir = scratchDir("factory-spec-checker-offline-");
	const agentDir = join(dir, "pi-agent");
	const home = join(dir, "home");
	const logFile = join(dir, "requests.jsonl");

	mkdirSync(agentDir, { recursive: true });
	mkdirSync(home, { recursive: true });

	const env = specCheckerEnv();

	env.HOME = home;
	env.PI_CODING_AGENT_DIR = agentDir;
	env.PI_OFFLINE = "1";
	env.SPEC_CHECK_LOG = logFile;

	return runPiSpecChecker(repo, id, ["-ne", "-ns", "-np", "--no-mcp", "-e", join(root, "tests", "fixtures", "spec-check-provider.ts"), "--model", "spec-check-test/checker"], env, 60_000, logFile);
};

/**
 * One live Spec checker run through pi on the chain/spec-review model the agent file names,
 * resolved in the Managers' pi folder when this Mac has one (the folder a GM's sub-agent
 * spawns from), else in the pi folder this session inherited. Returns pi's final message.
 */
const runLiveSpecChecker = (repo: string, id: string): string => {
	const env = specCheckerEnv();
	const managerAgentDir = join(homedir(), ".local", "share", "factory", "pm-agent");

	if (existsSync(join(managerAgentDir, "chains.json"))) {
		env.PI_CODING_AGENT_DIR = managerAgentDir;
		delete env.PI_CHAINS_FILE;
	}

	return runPiSpecChecker(repo, id, ["--model", "chain/spec-review"], env, 180_000).output;
};

/** The verdict word opening a Spec checker run's final message. */
const verdictWord = (output: string): string => output.trim().split("\n")[0].trim();

void test("a fixture Epic that keeps every recorded answer passes the Spec check run through pi", () => {
	const { repo, id, comments } = fixtureEpic(specKeepingEveryAnswer);
	const { output, requests } = runOfflineSpecChecker(repo, id);

	assert.equal(verdictWord(output), "pass", "the Spec check passes a Spec that keeps every recorded answer");
	assert.match(requests, /Ignore every other comment on the Epic/, "pi sent the model the narrowed reading rule");
	assert.match(requests, new RegExp(`bd show ${id}`), "the checker read the Spec with bd show on the Epic");
	assert.doesNotMatch(requests, /bd show \S+ --json/, "the checker read the Spec with the plain bd show its prompt names, not bd show --json");
	assert.match(requests, new RegExp(`bd comments ${id}`), "the checker read the recorded rounds with bd comments on the Epic");
	assert.equal(commentCount(repo, id), comments, "the checker wrote no comment on the fixture Epic");
});

void test("a fixture Epic that drops a recorded answer fails the Spec check run through pi, naming the missing answer and the unasked promise", () => {
	const { repo, id, comments } = fixtureEpic(specDroppingTheSevenAmAnswer, [gmFailComment]);
	const { output } = runOfflineSpecChecker(repo, id);

	assert.equal(verdictWord(output), "fail", "the Spec check fails a Spec that drops a recorded answer");
	assert.match(output, /missing answer:.*7am/, "the fail names the missing 7am answer");
	assert.match(output, /unasked promise:.*read-aloud button/, "the fail names the unasked read-aloud promise, though an earlier GM comment already named it");
	assert.equal(commentCount(repo, id), comments, "the checker wrote no comment on the fixture Epic");
});

void test("a revised Spec that keeps every answer passes a re-check that ignores the GM's earlier failed-check comment", () => {
	const { repo, id, comments } = fixtureEpic(specKeepingEveryAnswer, [gmFailComment]);
	const { output } = runOfflineSpecChecker(repo, id);

	assert.equal(verdictWord(output), "pass", "the re-check passes the revised Spec and takes no answer from the earlier failed-check comment");
	assert.equal(commentCount(repo, id), comments, "the checker wrote no comment on the fixture Epic");
});

/** The live Spec checker tests run only when the caller asks for a real model; scripts/check never calls one. */
const liveSpecCheckerOnly = {
	skip: process.env.FACTORY_SPEC_CHECKER_LIVE
		? false
		: "set FACTORY_SPEC_CHECKER_LIVE=1 to run the Spec checker on the real chain/spec-review model; scripts/check never calls a live model",
	timeout: 600_000,
};

void test("live (opt-in): the real spec-review model passes a Spec that keeps every recorded answer", liveSpecCheckerOnly, () => {
	const keeps = fixtureEpic(specKeepingEveryAnswer);
	const keptOutput = runLiveSpecChecker(keeps.repo, keeps.id);

	assert.equal(verdictWord(keptOutput), "pass", "the real model passes a Spec that keeps every recorded answer");
	assert.equal(commentCount(keeps.repo, keeps.id), keeps.comments, "the real checker wrote no comment on the keeps fixture Epic");
});

void test(
	"live (opt-in): the real spec-review model fails a Spec that drops a recorded answer, naming the missing answer and the unasked promise",
	liveSpecCheckerOnly,
	() => {
		const drops = fixtureEpic(specDroppingTheSevenAmAnswer, [gmFailComment]);
		const droppedOutput = runLiveSpecChecker(drops.repo, drops.id);

		assert.equal(verdictWord(droppedOutput), "fail", "the real model fails a Spec that drops a recorded answer");
		assert.match(droppedOutput, /missing answer:.*7am/is, "the real model's fail names the missing 7am answer");
		assert.match(droppedOutput, /unasked promise:.*read-aloud/is, "the real model's fail names the unasked read-aloud promise");
		assert.equal(commentCount(drops.repo, drops.id), drops.comments, "the real checker wrote no comment on the drops fixture Epic");
	},
);

void test(
	"live (opt-in): the real spec-review model passes a revised Spec on a re-check that ignores the GM's earlier failed-check comment",
	liveSpecCheckerOnly,
	() => {
		const revised = fixtureEpic(specKeepingEveryAnswer, [gmFailComment]);
		const revisedOutput = runLiveSpecChecker(revised.repo, revised.id);

		assert.equal(verdictWord(revisedOutput), "pass", "the real model passes the revised Spec, ignoring the GM's earlier failed-check comment");
		assert.equal(commentCount(revised.repo, revised.id), revised.comments, "the real checker wrote no comment on the revised fixture Epic");
	},
);

void test("the instructions send a blocking question to a Scout and a waiting question to factory-research", () => {
	const research = part("## Research");
	const flat = research.replaceAll(/\s+/g, " ");
	assert.match(
		flat,
		/When you need the answer before you can go on, send a sub-agent.*`subagent` tool with the `scout` agent.*which waits/,
		"a question that blocks the Project Manager goes to a Scout, which waits",
	);
	assert.match(
		flat,
		/When the answer can wait, start a research Workflow in the background/,
		"a question that can wait goes to factory-research in the background",
	);
	assert.match(
		flat,
		/name the lookups it may use and the ones it must use, the required ones in a line of the form `Lookups you must use: web_search, code-review-graph`, which keeps the Scout from finishing until each of them has run/,
		"the Project Manager names each Scout's required lookups where the gate reads them",
	);
	assert.match(
		flat,
		/read only as far as you need/,
		"the Project Manager reads a findings file only as far as it needs",
	);
});
