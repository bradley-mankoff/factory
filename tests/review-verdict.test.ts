/**
 * bin/review-verdict settles one review round directly, for a whole Epic (fac-as77.206.1):
 * a refusal's comment goes on the Epic opening with the words a final review's refusal
 * opens with today, an approval with a failed full check passed in is a refusal whose
 * brief for the next builder names that check's saved output, and a comment bd refuses
 * ends the program before it notes the commit as reviewed. The build Workflow's own
 * verdict step calls the same program and is judged, with its present expectations, by
 * tests/spec-review-findings.test.ts. Here the seam is the program itself, run with the
 * tests' one stand-in `bd` at the edge, holding each comment under the Bead it went on.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { putStandInBd } from "./fixtures/copy-template.ts";
import { scratchDir } from "./fixtures/scratch.ts";
import { commitHome } from "./fixtures/workflow.ts";

const root = join(import.meta.dirname, "..");

type Finding = { class: string; needs_manager: boolean; text: string };

type VerdictOutput = { next: string; approved: boolean; feedback: string; findings: Array<Finding>; rework_brief: string; earlier_findings: string };

type RecordedComment = { bead: string; comment: string };

/** A guard that checks a text value before the test reads it. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks one comment the stand-in bd holds under its Bead. */
function isStoredComment(value: unknown): value is { text: string } {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		&& "text" in value && isString(value.text);
}

/** A guard that checks one Bead the stand-in bd holds its comments under. */
function isStoredBead(value: unknown): value is { id: string; comments: Array<{ text: string }> } {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		&& "id" in value && isString(value.id) && "comments" in value && Array.isArray(value.comments)
		&& value.comments.every(isStoredComment);
}

/** A guard that checks parsed stand-in bd state before the test reads its comments. */
function isBdState(value: unknown): value is { beads: Array<{ id: string; comments: Array<{ text: string }> }> } {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		&& "beads" in value && Array.isArray(value.beads) && value.beads.every(isStoredBead);
}

/** A guard that checks parsed verdict output before the test reads its fields. */
function isVerdictOutput(value: unknown): value is VerdictOutput {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		&& "next" in value && "approved" in value && "feedback" in value && "findings" in value
		&& "rework_brief" in value && "earlier_findings" in value
		&& typeof value.next === "string" && typeof value.approved === "boolean" && typeof value.feedback === "string"
		&& Array.isArray(value.findings) && typeof value.rework_brief === "string" && typeof value.earlier_findings === "string";
}

const verdictOf = (stdout: string): VerdictOutput => {
	const verdict: unknown = JSON.parse(stdout);
	assert.ok(isVerdictOutput(verdict), "the program prints its verdict as JSON");

	return verdict;
};

/** A temporary home whose Factory bin is this repo's, the tests' one stand-in bd holding
 * its comments under the Epic, a git commit for the program to note as reviewed, and the
 * artifacts a final review saves before its verdict. */
const makeRun = (extraEnv: Record<string, string> = {}) => {
	const dir = scratchDir("factory-review-verdict-");
	const home = join(dir, "home");
	const factoryBin = join(home, ".local", "share", "factory", "bin");
	const stubBin = join(dir, "bin");
	const artifacts = join(dir, "artifacts");
	const stateFile = join(dir, "beads.json");
	mkdirSync(join(home, ".local", "share", "factory"), { recursive: true });
	mkdirSync(stubBin, { recursive: true });
	mkdirSync(artifacts, { recursive: true });
	symlinkSync(join(root, "bin"), factoryBin, "dir");
	writeFileSync(stateFile, `${JSON.stringify({ beads: [{ id: "fac-epic-1", comments: [] }] })}\n`);
	commitHome(dir);
	putStandInBd(stubBin);

	for (const [name, value] of [
		["epic-branch", "fac-9-epic-work"],
		["epic-target", "develop"],
		["epic-base-commit", "base0000"],
		["epic-head", "head1111"],
		["epic-joined-tree", "tree2222"],
		["check-result", "PASSED"],
	] as const) {
		writeFileSync(join(artifacts, name), `${value}\n`);
	}

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: home,
		PATH: `${stubBin}:${process.env.PATH ?? ""}`,
		ARTIFACTS_DIR: artifacts,
		WORKFLOW_ID: "run-123",
		ARGUMENTS: "em-factory · fac-epic-1",
		BD_STATE: stateFile,
		INPUTS_CHECK_COMMAND: undefined,
		...extraEnv,
	};

	return {
		artifacts,
		dir,
		head: () => execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }),
		run: (args: Array<string>, findings: Array<Finding>) => spawnSync(join(factoryBin, "review-verdict"), args, {
			encoding: "utf8",
			env,
			cwd: dir,
			input: JSON.stringify(findings),
		}),
		comments: (): Array<RecordedComment> => {
			const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));

			if (!isBdState(parsed)) {
				throw new Error("the stand-in bd holds no readable state");
			}

			return parsed.beads[0].comments.map((comment) => ({ bead: parsed.beads[0].id, comment: comment.text }));
		},
	};
};

/** The opening a final review's refusal carries today, from the artifacts seeded above. */
const epicPrefix = "Epic review verdict in Run run-123 (factory-epic-review): base branch develop at base0000, Epic branch fac-9-epic-work head head1111, joined tree tree2222. Check: PASSED. Review: withheld.";

void test("for a whole Epic, a refusal's comment goes on the Epic opening with a final review's refusal words today (fac-as77.206.1)", () => {
	const run = makeRun();
	const feedback = "Withheld: the Epic's second criterion isn't met.\n";

	const findings: Array<Finding> = [
		{ class: "unmet_criterion", needs_manager: true, text: "No Bead under the Epic adds the second criterion." },
		{ class: "note", needs_manager: false, text: "A spare flag nobody asked for." },
	];

	const result = run.run(["--epic", "--approved", "false", "--feedback", feedback], findings);

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "withheld");
	assert.equal(verdict.approved, false);
	assert.equal(verdict.feedback, feedback);
	assert.deepEqual(verdict.findings, findings);
	assert.equal(run.comments().length, 1, "the refusal leaves one comment");
	assert.equal(run.comments()[0].bead, "fac-epic-1", "the comment goes on the Epic");

	const comment = run.comments()[0].comment;
	assert.ok(comment.startsWith(`${epicPrefix} Spec review withheld approval in Run run-123; the Epic branch stays unlanded:`), "the comment opens with the verdict prefix and the refusal words a final review uses today");
	assert.ok(comment.includes(feedback.trim()), "the comment holds the verdict text exact");

	for (const finding of findings) {
		assert.ok(comment.includes(`- ${finding.class} (needs_manager=${finding.needs_manager}): ${finding.text}`), `the comment holds the ${finding.class} finding`);
	}

	assert.ok(comment.includes(`The whole output of the checks step is saved at ${join(run.artifacts, "checks-output")}.`), "the comment points to the saved whole checks output");
	assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the spec review\n", "the refusal leaves bin/finish the spec review's name");
	assert.equal(readFileSync(join(run.artifacts, "reviewed-commit"), "utf8"), run.head(), "the refusal notes the commit its review judged");
});

void test("for a whole Epic, a failed full check passed in is a refusal and the brief names its saved output (fac-as77.206.1)", () => {
	const run = makeRun();
	const checkOutput = join(run.artifacts, "recheck-output");
	writeFileSync(checkOutput, "the whole output of the failed full check\n");
	const feedback = "Approved: every criterion holds.";
	const findings: Array<Finding> = [{ class: "small", needs_manager: false, text: "README.md:4 says the old flag still works." }];

	const result = run.run(["--epic", "--approved", "true", "--feedback", feedback, "--failed-check-output", checkOutput], findings);

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "rework", "a failed full check sends the work back even though the review approved");
	assert.equal(verdict.approved, false);
	assert.equal(verdict.feedback, feedback, "the approving review's feedback passes through untouched");
	assert.ok(verdict.rework_brief.startsWith(`The full check failed on your last round: ${feedback}`), "the brief for the next builder says the full check failed, not that the review withheld approval");
	assert.ok(!verdict.rework_brief.includes("spec review withheld approval"), "the brief never says the approving review withheld approval");
	assert.ok(verdict.rework_brief.includes(checkOutput), "the brief names the failed full check's saved output");
	assert.ok(verdict.rework_brief.includes("settle every failure it names"), "the builder's brief keeps the order to settle the failures the output names");
	assert.ok(verdict.earlier_findings.includes("The full check failed"), "the earlier findings for the next reviewer say the full check failed");
	assert.ok(verdict.earlier_findings.includes(checkOutput), "the earlier findings name the failed full check's saved output");
	assert.ok(verdict.earlier_findings.includes("Check whether the repair settled the failures it names."), "the earlier findings ask the next reviewer to judge the repair, in its own place");
	assert.ok(!verdict.earlier_findings.includes("settle every failure"), "the next reviewer, who changes nothing, is never ordered to settle the failures itself");
	assert.equal(run.comments().length, 1, "the failed check leaves one comment");
	assert.equal(run.comments()[0].bead, "fac-epic-1", "the comment goes on the Epic");
	assert.ok(run.comments()[0].comment.startsWith(`${epicPrefix} Spec review withheld approval in Run run-123; the Epic branch stays unlanded:`), "the comment opens as a final review's refusal opens today");
	assert.ok(run.comments()[0].comment.includes("The full check failed, although the review approved it."), "the comment says the full check failed after the review approved it");
	assert.ok(run.comments()[0].comment.includes(feedback), "the comment holds the approving review's feedback");
	assert.ok(run.comments()[0].comment.includes(checkOutput), "the comment names the failed full check's saved output");
	assert.equal(existsSync(join(run.artifacts, "withheld")), false, "no withheld note stands while another round follows");
	assert.equal(readFileSync(join(run.artifacts, "reviewed-commit"), "utf8"), run.head(), "the refusal notes the commit its review judged");
});

void test("a comment bd refuses ends the program with a failure before it notes the commit as reviewed (fac-as77.206.1)", () => {
	const run = makeRun({ BD_FAIL_COMMENTS: "fac-epic-1" });
	const findings: Array<Finding> = [{ class: "broken_rule", needs_manager: false, text: "AGENTS.md:12 asks for one reader; bin/calc:3 adds a second." }];

	const result = run.run(["--epic", "--approved", "false", "--feedback", "Refused."], findings);

	assert.notEqual(result.status, 0, "the program fails when its comment on the Bead fails");
	assert.equal(result.stdout, "", "the failed program prints no verdict");
	assert.deepEqual(run.comments(), [], "the refused comment was recorded nowhere");
	assert.equal(existsSync(join(run.artifacts, "reviewed-commit")), false, "no reviewed-commit is noted when the comment fails, so a resume does not take the round for one already refused");
});

void test("for a whole Epic, an approval leaves no comment and notes the commit it judged (fac-as77.206.1)", () => {
	const run = makeRun();

	const result = run.run(["--epic", "--approved", "true", "--feedback", "Approved."], []);

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "done");
	assert.equal(verdict.approved, true);
	assert.equal(verdict.rework_brief, "");
	assert.equal(verdict.earlier_findings, "");
	assert.deepEqual(run.comments(), [], "the approval leaves no comment on the Epic");
	assert.equal(existsSync(join(run.artifacts, "withheld")), false, "the approval leaves no withheld note");
	assert.equal(readFileSync(join(run.artifacts, "reviewed-commit"), "utf8"), run.head(), "the approval notes the commit its review judged");
});

void test("a build refusal with no findings briefs the next round as the shell step did, trailing line ends stripped (fac-as77.206.1)", () => {
	const run = makeRun({ INPUTS_CHECK_COMMAND: "scripts/check --reach" });

	const result = run.run(["--approved", "false", "--feedback", "Refused: no test.\n"], []);

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "rework");
	assert.equal(verdict.rework_brief, "The spec review withheld approval of your last round: Refused: no test.\n\nBefore you finish, run the narrow check for this Bead: scripts/check --reach\nChange a file for at least one finding that holds. A rework that changes no file ends the Run, and the Epic Manager judges your reasons from the last message.", "the brief holds no blank lines the shell step's command substitutions stripped");
	assert.ok(verdict.earlier_findings.endsWith("Every other new finding is a note, or small when it is no more than that."), "the earlier findings end where the shell step's ended, with no trailing line ends");
});

void test("an empty failed-check-output value is a usage error, never read as no check failed (fac-as77.206.1)", () => {
	const run = makeRun();

	const result = run.run(["--epic", "--approved", "true", "--feedback", "Approved.", "--failed-check-output", ""], []);

	assert.notEqual(result.status, 0, "the program refuses an empty failed-check-output value");
	assert.equal(result.stdout, "", "the refused program prints no verdict");
	assert.deepEqual(run.comments(), [], "the refused program leaves no comment");
	assert.equal(existsSync(join(run.artifacts, "reviewed-commit")), false, "the refused program notes no reviewed commit");
});

void test("for a whole Epic, the brief asks for no narrow check even when the Run was given one (fac-as77.206.1)", () => {
	const run = makeRun({ INPUTS_CHECK_COMMAND: "scripts/check --reach" });
	const findings: Array<Finding> = [{ class: "unmet_criterion", needs_manager: false, text: "Half of the Epic is missing." }];

	const result = run.run(["--epic", "--approved", "false", "--feedback", "Refused."], findings);

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "rework");
	assert.ok(verdict.rework_brief.includes("- unmet_criterion (needs_manager=false): Half of the Epic is missing."), "the brief holds the finding");
	assert.ok(!verdict.rework_brief.includes("run the narrow check"), "an Epic's repair runs no required check, so the brief names none");
});

void test("for a whole Epic, a third round refused by the full check leaves bin/finish the full check's name (fac-as77.206.1)", () => {
	const run = makeRun();
	writeFileSync(join(run.artifacts, "spec-refusal-count"), "2\n");
	const checkOutput = join(run.artifacts, "recheck-output");
	writeFileSync(checkOutput, "the whole output of the failed full check\n");

	const result = run.run(["--epic", "--approved", "true", "--feedback", "Approved: every criterion holds.", "--failed-check-output", checkOutput], []);

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "rework", "the verdict reads only the classes and the failed check, and leaves the cap to the loop");
	assert.equal(readFileSync(join(run.artifacts, "spec-refusal-count"), "utf8"), "3\n", "the third refusal is counted");
	assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the full check\n", "the withheld note names the full check, which is what failed");
});

void test("when only the full check failed and the review listed no finding, the builder's brief ends asking to repair the saved output's failures and speaks of no finding (fac-as77.206.3)", () => {
	const run = makeRun();
	const checkOutput = join(run.artifacts, "recheck-output");
	writeFileSync(checkOutput, "not ok 7 - the broken test\n");

	const result = run.run(["--epic", "--approved", "true", "--feedback", "Approved: every criterion holds.", "--failed-check-output", checkOutput], []);

	assert.equal(result.status, 0, result.stderr);
	const verdict = verdictOf(result.stdout);
	assert.equal(verdict.next, "rework", "a failed full check with no finding still sends the round back");
	assert.ok(verdict.rework_brief.endsWith(`The whole output of the failed full check is saved at ${checkOutput}. Open it and settle every failure it names.`), "the brief ends by asking for a repair of the failures in the saved output");
	assert.doesNotMatch(verdict.rework_brief, /finding/i, "the brief speaks of no finding");
});
