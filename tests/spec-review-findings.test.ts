/**
 * A withheld spec review's findings reach the Bead, and the builder's mending pass receives
 * the spec review's small findings (fac-as77.47.1, fac-as77.193.1, fac-as77.193.2), and in
 * the final review its standards review receives the broken written rules as well; an approved spec review's notes reach the Bead as one
 * comment and leave the count bin/finish names in the landed Notice (fac-as77.47.2). The
 * final review's nodes do the same on the Epic, its withheld comments holding each verdict
 * intact and every finding with its class (fac-as77.47.4). In a build, the verdict step
 * inside the rounds loop records each round's refusal the same way, sets whether another
 * round follows from the findings' classes alone, removes the round's start tree when one
 * does, and leaves bin/finish its withheld note only when none does (fac-as77.45.1). The
 * seam is the Workflow's own shell nodes as Archon runs them: the test reads each node's
 * `bash:` out of the real YAML, splices the spec review's structured result shell-quoted,
 * the way Archon's shell surface quotes a node's output into a bash node: canonical JSON
 * for the findings and raw text for the feedback, each single-quoted with embedded single
 * quotes escaped, and runs the node with a stand-in `bd` at the edge. What a person then
 * reads is the comment on the Bead, the lines the mending pass is given, and the note
 * count bin/finish reads.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";
import { commitHome, nodeBody, shellQuote, spliceVerdict } from "./fixtures/workflow.ts";

const root = join(import.meta.dirname, "..");
const buildWorkflows = ["factory-build"];

/** One finding as the spec review's structured result carries it. */
type Finding = { class: string; needs_manager: boolean; text: string };

/** A guard that checks a text value before the test reads it. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks parsed stand-in bd state before the test reads its comments. */
function isBdState(value: unknown): value is { comments: Array<string> } {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		&& "comments" in value && Array.isArray(value.comments)
		&& value.comments.every(isString);
}

/** The shell Archon runs for one node of a core Workflow. */
const nodeBash = (workflow: string, id: string): string => nodeBody(join(root, "workflows", "factory", workflow, `${workflow}.yaml`), id, "bash");

/** The spec review's verdict and findings spliced into a node's shell as Archon's shell
 * surface quotes a node's output into a bash node: both values single-quoted, so an
 * apostrophe in either arrives as `'\''` at the splice and as a plain apostrophe in the
 * shell variable the node assigns. A build's steps after the loop read the same result as
 * $rounds.output, so both spellings are spliced. */
const spliceSpecReview = (script: string, feedback: string, findings: Array<Finding>): string => script
	.replaceAll("$spec.output.feedback", shellQuote(feedback))
	.replaceAll("$spec.output.findings", shellQuote(JSON.stringify(findings)))
	.replaceAll("$rounds.output.feedback", shellQuote(feedback))
	.replaceAll("$rounds.output.findings", shellQuote(JSON.stringify(findings)));

/** The verdict step's own output, as JSON, with its next and briefs read back. */
type VerdictOutput = { next: string; approved: boolean; feedback: string; findings: Array<Finding>; rework_brief: string; earlier_findings: string };

/** A guard that checks parsed verdict output before the test reads its fields. */
function isVerdictOutput(value: unknown): value is VerdictOutput {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		&& "next" in value && "approved" in value && "feedback" in value && "findings" in value
		&& "rework_brief" in value && "earlier_findings" in value
		&& typeof value.next === "string" && typeof value.approved === "boolean" && typeof value.feedback === "string"
		&& Array.isArray(value.findings) && typeof value.rework_brief === "string" && typeof value.earlier_findings === "string";
}

/** The verdict a verdict step printed: its whole stdout, as Archon requires of a step with an output_format. */
const verdictOf = (stdout: string): VerdictOutput => {
	const verdict: unknown = JSON.parse(stdout);
	assert.ok(isVerdictOutput(verdict), "the verdict step prints its verdict as JSON");

	return verdict;
};

/** A temporary home whose Factory bin is this repo's, a stand-in bd recording its
 * comments, and the environment a Run gives its shell nodes. No narrow check is given
 * unless the test names one, so the Run that started the tests cannot lend it theirs. */
const makeRun = (extraEnv: Record<string, string> = {}) => {
	const dir = scratchDir("factory-spec-findings-");
	const home = join(dir, "home");
	const factoryBin = join(home, ".local", "share", "factory", "bin");
	const stubBin = join(dir, "bin");
	const artifacts = join(dir, "artifacts");
	const stateFile = join(dir, "beads.json");
	mkdirSync(join(home, ".local", "share", "factory"), { recursive: true });
	mkdirSync(stubBin, { recursive: true });
	mkdirSync(artifacts, { recursive: true });
	symlinkSync(join(root, "bin"), factoryBin, "dir");
	writeFileSync(stateFile, `${JSON.stringify({ comments: [] })}\n`);

	// The scratch folder is a git repo with one commit, so a verdict records that commit as the
	// one its review judged, as it does in a Run's worktree.
	commitHome(dir);

	// Beads, at the edge: `comments add` records the comment the node left on the Bead.
	const bdStub = [
		"#!/usr/bin/env node",
		'const fs = require("node:fs");',
		"const state = JSON.parse(fs.readFileSync(process.env.BD_STATE, \"utf8\"));",
		"const args = process.argv.slice(2);",
		// The real bd prints this on stdout; a step that declares an output_format must not let it reach stdout.
		String.raw`if (args[0] === "comments" && args[1] === "add") { if (process.env.BD_FAIL_COMMENTS) { process.stderr.write("bd stand-in: comments add failed\n"); process.exit(1); } state.comments.push(args[3]); process.stdout.write("Comment added to " + args[2] + "\n"); }`,
		String.raw`else { process.stderr.write("bd stand-in: unhandled " + args.join(" ") + "\n"); process.exit(1); }`,
		String.raw`fs.writeFileSync(process.env.BD_STATE, JSON.stringify(state) + "\n");`,
		"",
	].join("\n");

	writeFileSync(join(stubBin, "bd"), bdStub, { mode: 0o755 });

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: home,
		PATH: `${stubBin}:${process.env.PATH ?? ""}`,
		ARTIFACTS_DIR: artifacts,
		WORKFLOW_ID: "run-123",
		ARGUMENTS: "pm-calc · fac-1",
		BD_STATE: stateFile,
		INPUTS_CHECK_COMMAND: undefined,
		...extraEnv,
	};

	return {
		artifacts,
		dir,
		/** The commit that stands, with the line end a file holding it has. */
		head: () => execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }),
		node: (script: string) => spawnSync("bash", ["-c", script], { encoding: "utf8", env, cwd: dir }),
		comments: (): Array<string> => {
			const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));

			if (!isBdState(parsed)) {
				throw new Error("the stand-in bd holds no readable state");
			}

			return parsed.comments;
		},
	};
};

/** The verdict and findings of one withheld spec review, carrying every character a
 * comment must keep intact: backticks, a dollar sign, quotes and a line break. */
const feedback = "Withheld: the Bead's second criterion isn't met \u2014 `subtract()` prints $0 for \"calc --sub 2 1\".\n";

const findings: Array<Finding> = [
	{
		class: "unmet_criterion",
		needs_manager: false,
		text: "The Bead asks for `subtract()` to print a - b; README.md:12 shows `calc --sub \"$HOME\" '2' 1` printing $0 instead of 1.",
	},
	{
		class: "reachable_error",
		needs_manager: true,
		text: "A person typing `calc --sub 'x'` reaches an unhandled exception.\nThe same finding keeps its second line.",
	},
	{ class: "small", needs_manager: false, text: "README.md:4 says the old flag still works." },
	{ class: "note", needs_manager: false, text: "An extra `--version` flag nobody asked for, judged by \"$HOME\"." },
];

/** The readable line one finding becomes in a comment or a prompt. */
const findingLine = (finding: Finding): string => `- ${finding.class} (needs_manager=${finding.needs_manager}): ${finding.text}`;

void test("a withheld spec review's comment on the Bead holds the verdict and every finding with its class and needs_manager value, backticks, dollar signs, quotes and line breaks intact", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = spliceVerdict(nodeBash(workflow, "verdict"), false, feedback, findings);

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s verdict node: ${result.stderr}`);
		assert.equal(run.comments().length, 1, `${workflow}'s withheld spec review leaves one comment on the Bead`);
		const comment = run.comments()[0];
		assert.ok(comment.includes(`Spec review withheld approval in Run run-123`), `${workflow}'s comment names the verdict`);
		assert.ok(comment.includes(feedback.trim()), `${workflow}'s comment holds the verdict text exact, with no shell quoting around its apostrophe or double quotes`);
		assert.ok(!comment.includes(String.raw`'\''`), `${workflow}'s comment holds no shell-quote escape from the verdict`);

		for (const finding of findings) {
			assert.ok(comment.includes(findingLine(finding)), `${workflow}'s comment holds the ${finding.class} finding with its class and needs_manager value: ${findingLine(finding)}`);
		}

		assert.ok(comment.includes(`saved at ${join(run.artifacts, "checks-output")}`), `${workflow}'s comment points to the saved whole checks output`);
	}
});

void test("a withholding finding that needs the Epic Owner ends the rounds with the withheld note (fac-as77.45.1)", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		writeFileSync(join(run.artifacts, "flows-start-tree"), "tree-abc\n");
		// The findings carry a reachable_error with needs_manager true.
		const result = run.node(spliceVerdict(nodeBash(workflow, "verdict"), false, feedback, findings));

		assert.equal(result.status, 0, `${workflow}'s verdict node: ${result.stderr}`);
		assert.equal(verdictOf(result.stdout).next, "withheld", `${workflow}'s verdict reads the withheld ending from the findings' classes`);
		assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the spec review\n", `${workflow}'s verdict node leaves bin/finish the spec review's name`);
		assert.equal(readFileSync(join(run.artifacts, "flows-start-tree"), "utf8"), "tree-abc\n", `${workflow}'s verdict leaves the start tree standing when no round follows`);
	}
});

void test("the verdict step passes the review's feedback and findings on untouched (fac-as77.45.1)", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();

		const result = run.node(spliceVerdict(nodeBash(workflow, "verdict"), false, feedback, findings));

		assert.equal(result.status, 0, `${workflow}'s verdict node: ${result.stderr}`);
		const verdict = verdictOf(result.stdout);
		assert.equal(verdict.feedback, feedback, `${workflow}'s verdict passes the feedback on untouched, apostrophe and double quotes intact`);
		assert.deepEqual(verdict.findings, findings, `${workflow}'s verdict passes the findings on untouched`);
	}
});

/** A rule the project wrote down that the change breaks. */
const brokenRule: Finding = { class: "broken_rule", needs_manager: false, text: "AGENTS.md:12 asks for one reader for each question; bin/calc:3 adds a second." };

void test("a refusal for a broken written rule alone goes to another round, whose builder is given the finding (fac-as77.193.1)", () => {
	const run = makeRun();
	const result = run.node(spliceVerdict(nodeBash("factory-build", "verdict"), false, "One broken rule.", [brokenRule]));

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "rework");
	assert.ok(verdict.rework_brief.includes(findingLine(brokenRule)));
	assert.equal(existsSync(join(run.artifacts, "withheld")), false, "no withheld note stands while a round follows");
});

void test("a review that approves while listing a finding that sends work back counts as a refusal, and that finding reaches the builder (fac-as77.193.2)", () => {
	const run = makeRun();
	const result = run.node(spliceVerdict(nodeBash("factory-build", "verdict"), true, "Approved, aside from one thing.", [brokenRule]));

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "rework", "the verdict step counts the approval a refusal, because a broken written rule stands in the findings");
	assert.equal(verdict.approved, false, "the verdict step does not pass the review's approval on, because the round was refused");
	assert.ok(verdict.rework_brief.includes(findingLine(brokenRule)), "the builder is given the finding the review listed");
	assert.equal(run.comments().length, 1, "the refusal is recorded on the Bead as any other refusal is");
	assert.ok(run.comments()[0].includes("Spec review withheld approval in Run run-123"), "the comment on the Bead names the refusal");
	assert.ok(run.comments()[0].includes(findingLine(brokenRule)), "the comment on the Bead holds the finding");
	assert.equal(existsSync(join(run.artifacts, "withheld")), false, "no withheld note stands while another round follows");
});

void test("a review that approves while listing a finding that sends work back and needs the Epic Owner ends the rounds withheld (fac-as77.193.2)", () => {
	const run = makeRun();
	const needing: Finding = { class: "unmet_criterion", needs_manager: true, text: "The Spec asks for the old flag, which the Bead dropped." };
	const result = run.node(spliceVerdict(nodeBash("factory-build", "verdict"), true, "Approved, aside from one thing.", [needing]));

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "withheld");
	assert.equal(verdict.approved, false);
	assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the spec review\n", "bin/finish is left the spec review's name");
});

/** What a build does after a refusal for a fault inside the Bead, when a finding of this kind needs the Epic Owner. */
const nextFor = (needing: string): string => {
	const list = [{ class: "unmet_criterion", needs_manager: false, text: "Half done." }, { class: needing, needs_manager: true, text: "The Spec has to change." }];

	return verdictOf(makeRun().node(spliceVerdict(nodeBash("factory-build", "verdict"), false, "Refused.", list)).stdout).next;
};

void test("only a finding that withholds approval ends the rounds by needing the Epic Owner: a broken written rule does, a small one and a note do not (fac-as77.193.1)", () => {
	assert.deepEqual({ broken_rule: nextFor("broken_rule"), small: nextFor("small"), note: nextFor("note") }, { broken_rule: "withheld", small: "rework", note: "rework" });
});

/** How bin/review-findings ends when it is given one finding of this kind. */
const statusFor = (kind: string): number | null => spawnSync(join(root, "bin", "review-findings"), { encoding: "utf8", input: JSON.stringify([{ class: kind, needs_manager: false, text: "x" }]) }).status;

/** The kinds of finding a review can give, as the Bead names them. */
const kinds = ["unmet_criterion", "reachable_error", "false_test", "broken_rule", "small", "note"];

void test("bin/review-findings knows the six kinds, and one it does not know fails instead of being lost (fac-as77.193.1)", () => {
	assert.deepEqual(kinds.map(statusFor), [0, 0, 0, 0, 0, 0]);
	assert.equal(statusFor("document"), 1);
});

void test("each review's answer may hold exactly the six kinds bin/review-findings knows (fac-as77.193.1)", () => {
	for (const workflow of ["factory-build", "factory-epic-review"]) {
		const allowed = /class: \{type: string, enum: \[([^\]]+)\]\}/.exec(readFileSync(join(root, "workflows", "factory", workflow, `${workflow}.yaml`), "utf8"));
		assert.deepEqual(allowed?.[1]?.split(", "), kinds, `${workflow}'s review may give each of them`);
	}
});

/** The findings a rework can settle: none of them needs the Epic Owner. */
const insideBead = findings.filter((finding) => !finding.needs_manager);

void test("a refusal another round follows leaves its comment, removes the start tree and leaves no withheld note (fac-as77.45.1)", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		writeFileSync(join(run.artifacts, "flows-start-tree"), "tree-abc\n");
		const script = spliceVerdict(nodeBash(workflow, "verdict"), false, feedback, insideBead);

		const followed = run.node(script);

		assert.equal(followed.status, 0, `${workflow}'s verdict node: ${followed.stderr}`);
		assert.equal(verdictOf(followed.stdout).next, "rework", `${workflow}'s verdict reworks a refusal inside the Bead`);
		assert.equal(run.comments().length, 1, `${workflow}'s refusal leaves its comment on the Bead when it happens`);
		assert.ok(run.comments()[0].includes("Spec review withheld approval in Run run-123"), `${workflow}'s comment opens as a refusal's comment always has`);
		assert.equal(existsSync(join(run.artifacts, "flows-start-tree")), false, `${workflow}'s verdict removes the start tree when another round follows`);
		assert.equal(existsSync(join(run.artifacts, "withheld")), false, `${workflow}'s verdict leaves no withheld note while a round follows`);
	}
});

void test("the third refusal leaves its comment and the withheld note (fac-as77.45.1)", () => {
	for (const workflow of buildWorkflows) {
		const script = spliceVerdict(nodeBash(workflow, "verdict"), false, feedback, insideBead);
		// The same Run was refused twice already, so this third refusal spends the last round.
		const lastRun = makeRun();
		writeFileSync(join(lastRun.artifacts, "flows-start-tree"), "tree-def\n");
		writeFileSync(join(lastRun.artifacts, "spec-refusal-count"), "2\n");
		const last = lastRun.node(script);

		assert.equal(last.status, 0, `${workflow}'s verdict node: ${last.stderr}`);
		assert.equal(verdictOf(last.stdout).next, "rework", `${workflow}'s verdict reads only the classes, and leaves the cap to the loop`);
		assert.equal(lastRun.comments().length, 1, `${workflow}'s last refusal leaves its comment on the Bead`);
		assert.equal(readFileSync(join(lastRun.artifacts, "withheld"), "utf8"), "the spec review\n", `${workflow}'s last refusal leaves bin/finish the spec review's name`);
		assert.equal(readFileSync(join(lastRun.artifacts, "flows-start-tree"), "utf8"), "tree-def\n", `${workflow}'s last refusal leaves the start tree standing`);
	}
});

void test("an approved spec review leaves no comment, no withheld note and no start-tree removal at the verdict step (fac-as77.45.1)", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		writeFileSync(join(run.artifacts, "flows-start-tree"), "tree-abc\n");
		const approvedFeedback = "Does what the Bead asks.";
		const script = spliceVerdict(nodeBash(workflow, "verdict"), true, approvedFeedback, []);

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s verdict node: ${result.stderr}`);
		const verdict = verdictOf(result.stdout);
		assert.equal(verdict.next, "done", `${workflow}'s verdict ends the rounds on approval`);
		assert.equal(verdict.rework_brief, "", `${workflow}'s approved verdict briefs no rework`);
		assert.equal(verdict.earlier_findings, "", `${workflow}'s approved verdict briefs no later round`);
		assert.deepEqual(run.comments(), [], `${workflow}'s approved verdict leaves no comment on the Bead`);
		assert.equal(existsSync(join(run.artifacts, "withheld")), false, `${workflow}'s approved verdict leaves no withheld note`);
		assert.equal(readFileSync(join(run.artifacts, "flows-start-tree"), "utf8"), "tree-abc\n", `${workflow}'s approved verdict leaves the start tree standing`);
		assert.equal(readFileSync(join(run.artifacts, "reviewed-commit"), "utf8"), run.head(), `${workflow}'s verdict records the commit its review judged, so a later round is never excused for an adopted Run's sake`);
	}
});

void test("a verdict whose comment on the Bead fails leaves no reviewed-commit, so a resume does not take the round for one already refused (fac-as77.45.1)", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun({ BD_FAIL_COMMENTS: "1" });
		const script = spliceVerdict(nodeBash(workflow, "verdict"), false, feedback, insideBead);

		const result = run.node(script);

		assert.notEqual(result.status, 0, `${workflow}'s verdict node fails when its comment on the Bead fails`);
		assert.equal(existsSync(join(run.artifacts, "reviewed-commit")), false, `${workflow}'s verdict leaves no reviewed-commit when its comment fails`);
	}
});

void test("a refusal records the commit it judged, and the next verdict replaces it with the commit that round judged (fac-as77.45.5)", () => {
	const run = makeRun();
	const script = spliceVerdict(nodeBash("factory-build", "verdict"), false, feedback, insideBead);

	const first = run.node(script);
	assert.equal(first.status, 0, first.stderr);
	assert.equal(readFileSync(join(run.artifacts, "reviewed-commit"), "utf8"), run.head(), "the refusal records the commit standing when its review judged it");

	writeFileSync(join(run.dir, "more.txt"), "round two's work\n");
	commitHome(run.dir);

	const second = run.node(script);
	assert.equal(second.status, 0, second.stderr);
	assert.equal(readFileSync(join(run.artifacts, "reviewed-commit"), "utf8"), run.head(), "the file holds the latest finished review's commit, not the first");
});

void test("the handed-findings node gives the builder's mending pass every small finding and no other finding, as readable lines (fac-as77.193.2)", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = spliceSpecReview(nodeBash(workflow, "handed-findings"), feedback, findings);

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s handed-findings node: ${result.stderr}`);
		assert.equal(result.stdout.trim(), "- small (needs_manager=false): README.md:4 says the old flag still works.", `${workflow}'s mending pass receives only the small findings, in order`);
	}
});

void test("an approved spec review's notes leave one comment on the Bead holding every note and no other finding, and leave bin/finish the note count (fac-as77.47.2)", () => {
	const secondNote: Finding = { class: "note", needs_manager: true, text: "A second note nobody asked for, with `code` and $HOME." };
	const withNotes = [...findings, secondNote];

	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = spliceSpecReview(nodeBash(workflow, "spec-notes"), feedback, withNotes);

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s spec-notes node: ${result.stderr}`);
		assert.equal(result.stdout.trim(), "", `${workflow}'s spec-notes node prints nothing for a later prompt`);
		assert.equal(run.comments().length, 1, `${workflow}'s approved spec review leaves one comment on the Bead for its notes`);
		const comment = run.comments()[0];
		assert.ok(comment.includes("Spec review notes in Run run-123"), `${workflow}'s notes comment names the Run`);
		assert.ok(!comment.includes(String.raw`'\''`), `${workflow}'s notes comment holds no shell-quote escape from the findings`);

		for (const finding of withNotes) {
			if (finding.class === "note") {
				assert.ok(comment.includes(findingLine(finding)), `${workflow}'s notes comment holds the note with its class and needs_manager value: ${findingLine(finding)}`);
			} else {
				assert.ok(!comment.includes(findingLine(finding)), `${workflow}'s notes comment holds no ${finding.class} finding: ${findingLine(finding)}`);
			}
		}

		assert.equal(readFileSync(join(run.artifacts, "spec-notes"), "utf8"), "2\n", `${workflow}'s spec-notes node leaves bin/finish how many notes the comment holds`);
	}
});

void test("a note that quotes a line starting '- note (needs_manager=' counts once, counted from the findings JSON and not the printed lines (fac-as77.47.2)", () => {
	const quotingNote: Finding = {
		class: "note",
		needs_manager: false,
		text: "The helper printed this line:\n- note (needs_manager=true): quoted from the helper's own output",
	};

	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = spliceSpecReview(nodeBash(workflow, "spec-notes"), feedback, [quotingNote]);

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s spec-notes node: ${result.stderr}`);
		assert.equal(run.comments().length, 1, `${workflow}'s approved spec review leaves one comment on the Bead for its one note`);
		assert.ok(run.comments()[0].includes(findingLine(quotingNote)), `${workflow}'s notes comment holds the quoting note whole`);
		assert.equal(readFileSync(join(run.artifacts, "spec-notes"), "utf8"), "1\n", `${workflow}'s spec-notes node counts the one quoting note once`);
	}
});

void test("an approved spec review with no notes leaves no comment on the Bead and no note count for bin/finish (fac-as77.47.2)", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = spliceSpecReview(nodeBash(workflow, "spec-notes"), feedback, findings.filter((finding) => finding.class !== "note"));

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s spec-notes node: ${result.stderr}`);
		assert.equal(run.comments().length, 0, `${workflow}'s approved spec review with no notes leaves no comment on the Bead`);
		assert.equal(existsSync(join(run.artifacts, "spec-notes")), false, `${workflow}'s spec-notes node with no notes leaves bin/finish no count to name`);
	}
});

void test("a withheld spec review's comment on the Epic holds the verdict and every finding with its class, backticks, dollar signs, quotes and line breaks intact, and no shell quoting", () => {
	const run = makeRun();
	const script = spliceSpecReview(nodeBash("factory-epic-review", "spec-withheld"), feedback, findings);

	const result = run.node(script);

	assert.equal(result.status, 0, `factory-epic-review's spec-withheld node: ${result.stderr}`);
	assert.equal(run.comments().length, 1, "the withheld final spec review leaves one comment on the Epic");
	const comment = run.comments()[0];
	assert.ok(comment.includes("Spec review withheld approval in Run run-123; the Epic branch stays unlanded:"), "the comment names the withheld final spec review");
	assert.ok(comment.includes(feedback.trim()), "the comment holds the verdict text exact, with no shell quoting around its apostrophe or double quotes");
	assert.ok(!comment.includes(String.raw`'\''`), "the comment holds no shell-quote escape from the verdict");

	for (const finding of findings) {
		assert.ok(comment.includes(findingLine(finding)), `the comment holds the ${finding.class} finding with its class and needs_manager value: ${findingLine(finding)}`);
	}

	assert.ok(comment.includes(`saved at ${join(run.artifacts, "checks-output")}`), "the comment points to the saved whole checks output");
	assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the spec review\n", "the withheld node leaves bin/finish the spec review's name");
});

void test("a withheld standards review's comment on the Epic holds its verdict intact in the same way and names the kept fix commit from the one helper sentence", () => {
	const run = makeRun();
	const fix = "0123456789abcdef0123456789abcdef01234567";
	writeFileSync(join(run.artifacts, "fix-commit"), `${fix}\n`);
	writeFileSync(join(run.artifacts, "epic-branch"), "fac-9-epic-work\n");
	const script = nodeBash("factory-epic-review", "standards-withheld").replaceAll("$standards.output.feedback", shellQuote(feedback));

	const result = run.node(script);

	assert.equal(result.status, 0, `factory-epic-review's standards-withheld node: ${result.stderr}`);
	assert.equal(run.comments().length, 1, "the withheld final standards review leaves one comment on the Epic");
	const comment = run.comments()[0];
	assert.ok(comment.includes("Standards review withheld approval in Run run-123; the Epic branch stays unlanded:"), "the comment names the withheld final standards review");
	assert.ok(comment.includes(feedback.trim()), "the comment holds the verdict text exact, with no shell quoting around its apostrophe or double quotes");
	assert.ok(!comment.includes(String.raw`'\''`), "the comment holds no shell-quote escape from the verdict");
	assert.ok(comment.includes(`The fix commit ${fix} stays in this repo's shared git store; bring it onto Epic branch fac-9-epic-work by running 'git merge --ff-only ${fix}' in the Epic Manager's worktree.`), "the comment names the kept fix commit and the command that brings it onto the Epic branch");
	assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the standards review\n", "the withheld node leaves bin/finish the standards review's name");
});

void test("the final review's handed-findings node gives its standards review every broken written rule and small finding and no other finding", () => {
	const run = makeRun();
	const script = spliceSpecReview(nodeBash("factory-epic-review", "handed-findings"), feedback, [brokenRule, ...findings]);

	const result = run.node(script);

	assert.equal(result.status, 0, `factory-epic-review's handed-findings node: ${result.stderr}`);
	assert.equal(result.stdout.trim(), `${findingLine(brokenRule)}\n- small (needs_manager=false): README.md:4 says the old flag still works.`, "the final standards review receives what it is to settle, in order");
});

void test("an approved final spec review's notes leave one comment on the Epic holding every note and no other finding, and leave bin/finish the note count", () => {
	const run = makeRun();
	const script = spliceSpecReview(nodeBash("factory-epic-review", "spec-notes"), feedback, findings);

	const result = run.node(script);

	assert.equal(result.status, 0, `factory-epic-review's spec-notes node: ${result.stderr}`);
	assert.equal(result.stdout.trim(), "", "the spec-notes node prints nothing for a later prompt");
	assert.equal(run.comments().length, 1, "the approved final spec review leaves one comment on the Epic for its notes");
	const comment = run.comments()[0];
	assert.ok(comment.includes("Spec review notes in Run run-123"), "the notes comment names the Run");
	assert.ok(!comment.includes(String.raw`'\''`), "the notes comment holds no shell-quote escape from the findings");

	for (const finding of findings) {
		if (finding.class === "note") {
			assert.ok(comment.includes(findingLine(finding)), `the notes comment holds the note with its class and needs_manager value: ${findingLine(finding)}`);
		} else {
			assert.ok(!comment.includes(findingLine(finding)), `the notes comment holds no ${finding.class} finding: ${findingLine(finding)}`);
		}
	}

	assert.equal(readFileSync(join(run.artifacts, "spec-notes"), "utf8"), "1\n", "the spec-notes node leaves bin/finish how many notes the comment holds");
});

void test("an approved final spec review with no notes leaves no comment on the Epic and no note count for bin/finish", () => {
	const run = makeRun();
	const script = spliceSpecReview(nodeBash("factory-epic-review", "spec-notes"), feedback, findings.filter((finding) => finding.class !== "note"));

	const result = run.node(script);

	assert.equal(result.status, 0, `factory-epic-review's spec-notes node: ${result.stderr}`);
	assert.equal(run.comments().length, 0, "the approved final spec review with no notes leaves no comment on the Epic");
	assert.equal(existsSync(join(run.artifacts, "spec-notes")), false, "the spec-notes node with no notes leaves bin/finish no count to name");
});

void test("the handed-findings node gives the mending pass nothing when the spec review found nothing small (fac-as77.193.2)", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = spliceSpecReview(nodeBash(workflow, "handed-findings"), feedback, findings.filter((finding) => finding.class !== "small"));

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s handed-findings node: ${result.stderr}`);
		assert.equal(result.stdout.trim(), "", `${workflow}'s mending pass prompt is handed no findings`);
		assert.equal(existsSync(join(run.artifacts, "withheld")), false, `${workflow}'s handed-findings node leaves no withheld note`);
	}
});
