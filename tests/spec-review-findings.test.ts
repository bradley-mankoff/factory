/**
 * A withheld spec review's findings reach the Bead, and the standards review receives the
 * spec review's document findings (fac-as77.47.1); an approved spec review's notes reach
 * the Bead as one comment and leave the count bin/finish names in the landed Notice
 * (fac-as77.47.2). The final review's nodes do the same on the Epic, its withheld comments
 * holding each verdict intact and every finding with its class (fac-as77.47.4). The seam is the Workflow's own shell
 * nodes as Archon runs them: the test reads each node's `bash:` out of the real YAML,
 * splices the spec review's structured result shell-quoted, the way Archon's shell surface
 * quotes a node's output into a bash node: canonical JSON for the findings and raw text for
 * the feedback, each single-quoted with embedded single quotes escaped,
 * and runs the node with a stand-in `bd` at the edge. What a person then reads is the
 * comment on the Bead, the lines the standards review is given, and the note count
 * bin/finish reads.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const buildWorkflows = ["factory-build", "factory-build-gated"];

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

/** The shell Archon runs for one node of a core Workflow, dedented from its YAML. */
const nodeBash = (workflow: string, id: string): string => {
	const lines = readFileSync(join(root, "workflows", "factory", workflow, `${workflow}.yaml`), "utf8").split("\n");
	const nodeAt = lines.indexOf(`  - id: ${id}`);
	assert.ok(nodeAt >= 0, `${workflow} has a ${id} node`);
	const bashAt = lines.findIndex((line, at) => at > nodeAt && line.startsWith("    bash:"));
	assert.ok(bashAt >= 0, `${workflow}'s ${id} node carries a bash block`);
	assert.equal(lines[bashAt].trim(), "bash: |", `${workflow}'s ${id} node is a bash block this test can read`);

	const body: Array<string> = [];

	for (const line of lines.slice(bashAt + 1)) {
		if (line.trim() !== "" && !line.startsWith("      ")) {break;}

		body.push(line.slice(6));
	}

	return body.join("\n");
};

/** A value the way Archon's shell surface quotes it into a bash script. */
const shellQuote = (value: string): string => `'${value.replaceAll("'", String.raw`'\''`)}'`;

/** The spec review's verdict and findings spliced into a node's shell as Archon's shell
 * surface quotes a node's output into a bash node: both values single-quoted, so an
 * apostrophe in either arrives as `'\''` at the splice and as a plain apostrophe in the
 * shell variable the node assigns. */
const spliceSpecReview = (script: string, feedback: string, findings: Array<Finding>): string => script
	.replaceAll("$spec.output.feedback", shellQuote(feedback))
	.replaceAll("$spec.output.findings", shellQuote(JSON.stringify(findings)));

/** A temporary home whose Factory bin is this repo's, a stand-in bd recording its
 * comments, and the environment a Run gives its shell nodes. */
const makeRun = () => {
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

	// Beads, at the edge: `comments add` records the comment the node left on the Bead.
	const bdStub = [
		"#!/usr/bin/env node",
		'const fs = require("node:fs");',
		"const state = JSON.parse(fs.readFileSync(process.env.BD_STATE, \"utf8\"));",
		"const args = process.argv.slice(2);",
		'if (args[0] === "comments" && args[1] === "add") { state.comments.push(args[3]); }',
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
	};

	return {
		artifacts,
		node: (script: string) => spawnSync("bash", ["-c", script], { encoding: "utf8", env }),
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
	{ class: "document", needs_manager: false, text: "README.md:4 says the old flag still works." },
	{ class: "note", needs_manager: false, text: "An extra `--version` flag nobody asked for, judged by \"$HOME\"." },
];

/** The readable line one finding becomes in a comment or a prompt. */
const findingLine = (finding: Finding): string => `- ${finding.class} (needs_manager=${finding.needs_manager}): ${finding.text}`;

void test("a withheld spec review's comment on the Bead holds the verdict and every finding with its class and needs_manager value, backticks, dollar signs, quotes and line breaks intact", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = spliceSpecReview(nodeBash(workflow, "spec-withheld"), feedback, findings);

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s spec-withheld node: ${result.stderr}`);
		assert.equal(run.comments().length, 1, `${workflow}'s withheld spec review leaves one comment on the Bead`);
		const comment = run.comments()[0];
		assert.ok(comment.includes(`Spec review withheld approval in Run run-123`), `${workflow}'s comment names the verdict`);
		assert.ok(comment.includes(feedback.trim()), `${workflow}'s comment holds the verdict text exact, with no shell quoting around its apostrophe or double quotes`);
		assert.ok(!comment.includes(String.raw`'\''`), `${workflow}'s comment holds no shell-quote escape from the verdict`);

		for (const finding of findings) {
			assert.ok(comment.includes(findingLine(finding)), `${workflow}'s comment holds the ${finding.class} finding with its class and needs_manager value: ${findingLine(finding)}`);
		}

		assert.ok(comment.includes(`saved at ${join(run.artifacts, "checks-output")}`), `${workflow}'s comment points to the saved whole checks output`);
		assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the spec review\n", `${workflow}'s withheld node leaves bin/finish the spec review's name`);
	}
});

void test("a withheld standards review's comment on the Bead holds its verdict intact in the same way", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = nodeBash(workflow, "standards-withheld").replaceAll("$standards.output.feedback", shellQuote(feedback));

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s standards-withheld node: ${result.stderr}`);
		assert.equal(run.comments().length, 1, `${workflow}'s withheld standards review leaves one comment on the Bead`);
		const comment = run.comments()[0];
		assert.ok(comment.includes(`Standards review withheld approval in Run run-123`), `${workflow}'s comment names the verdict`);
		assert.ok(comment.includes(feedback.trim()), `${workflow}'s comment holds the verdict text exact, with no shell quoting around its apostrophe or double quotes`);
		assert.ok(!comment.includes(String.raw`'\''`), `${workflow}'s comment holds no shell-quote escape from the verdict`);
		assert.equal(readFileSync(join(run.artifacts, "withheld"), "utf8"), "the standards review\n", `${workflow}'s withheld node leaves bin/finish the standards review's name`);
	}
});

void test("the document-findings node gives the standards review every document finding and no other finding, as readable lines", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = spliceSpecReview(nodeBash(workflow, "document-findings"), feedback, findings);

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s document-findings node: ${result.stderr}`);
		assert.equal(result.stdout.trim(), "- document (needs_manager=false): README.md:4 says the old flag still works.", `${workflow}'s standards review receives only the document findings, in order`);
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

void test("an approved spec review's notes stay on the Bead when the standards review then withholds (fac-as77.47.2)", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const notesScript = spliceSpecReview(nodeBash(workflow, "spec-notes"), feedback, findings);
		const notesResult = run.node(notesScript);

		assert.equal(notesResult.status, 0, `${workflow}'s spec-notes node: ${notesResult.stderr}`);
		assert.equal(run.comments().length, 1, `${workflow}'s notes comment is on the Bead before the standards review runs`);

		const withheldScript = nodeBash(workflow, "standards-withheld").replaceAll("$standards.output.feedback", shellQuote(feedback));
		const withheldResult = run.node(withheldScript);

		assert.equal(withheldResult.status, 0, `${workflow}'s standards-withheld node: ${withheldResult.stderr}`);
		assert.equal(run.comments().length, 2, `${workflow}'s standards review withholding adds its own comment without removing the notes`);
		assert.ok(run.comments()[0].includes("Spec review notes in Run run-123"), `${workflow}'s first comment is still the notes comment`);
		assert.ok(run.comments()[0].includes(findingLine(findings[3])), `${workflow}'s notes comment still holds the note`);
		assert.ok(run.comments()[1].includes("Standards review withheld approval in Run run-123"), `${workflow}'s second comment is the standards review's withheld findings`);
		assert.equal(readFileSync(join(run.artifacts, "spec-notes"), "utf8"), "1\n", `${workflow}'s spec-notes node left bin/finish the one note's count`);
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

void test("the final review's document-findings node gives its standards review every document finding and no other finding", () => {
	const run = makeRun();
	const script = spliceSpecReview(nodeBash("factory-epic-review", "document-findings"), feedback, findings);

	const result = run.node(script);

	assert.equal(result.status, 0, `factory-epic-review's document-findings node: ${result.stderr}`);
	assert.equal(result.stdout.trim(), "- document (needs_manager=false): README.md:4 says the old flag still works.", "the final standards review receives only the document findings, in order");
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

void test("the document-findings node gives the standards review nothing when the spec review found no document finding", () => {
	for (const workflow of buildWorkflows) {
		const run = makeRun();
		const script = spliceSpecReview(nodeBash(workflow, "document-findings"), feedback, findings.filter((finding) => finding.class !== "document"));

		const result = run.node(script);

		assert.equal(result.status, 0, `${workflow}'s document-findings node: ${result.stderr}`);
		assert.equal(result.stdout.trim(), "", `${workflow}'s standards review prompt holds no document findings`);
		assert.equal(existsSync(join(run.artifacts, "withheld")), false, `${workflow}'s document-findings node leaves no withheld note`);
	}
});
