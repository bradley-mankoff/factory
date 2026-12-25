/**
 * The model-graded grilling check (fac-as77.94.2) run against the stub model provider in
 * tests/fixtures/grilling-check-provider.ts, so scripts/check proves the check's verdict
 * rule offline and no live model is called by the full check. The stub serves both roles
 * the check calls: drafting Round 1 for each recorded Idea with the grilling skill at
 * the fixed old commit and with the working tree's skill, and grading each question
 * from its text alone. Runs against a fixed old-skill text (never main's own, so landing
 * the change cannot turn them red) prove the three verdicts: the changed skill passes where the old one
 * does not; a changed-skill question graded not answerable fails the check; and no
 * old-skill question graded not answerable fails the check. Further runs prove a
 * grader's markdown-wrapped and "**Q1:**"-labelled verdicts are read with their reasons
 * kept exactly, a question block with no question mark is graded, a question headed
 * "❓ **Q2 - …**" or "❓ Q3 - …" is graded and not dropped after a normal Q1, a drafted
 * round survives a grading failure and a round whose heading goes unrecognised in the
 * evidence, a folder passed as --evidence and a missing old-skill file each fail in one
 * plain sentence before any model call, and a model
 * that resolves to nothing stops the check before drafting. Each run also reads the
 * one evidence file back, so both rounds and every grade are the check's kept record.
 *
 * The seam is the check's own interface: scripts/grilling-check run as a program, with
 * the model it calls named by environment. A maintainer runs it live with nothing named,
 * so chain/pm drafts and chain/spec-review grades; a test names the stub provider's model
 * and extension instead, and the check reaches the same pi calls.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const check = join(root, "scripts", "grilling-check");

/** The JSON values a parsed record can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed record, whose fields the fixture reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the fixture reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed JSON array before the fixture reads its entries. */
function isArrayOfRecords(value: unknown): value is Array<JsonRecord> {
	return Array.isArray(value) && value.every(isRecord);
}

/** A guard that checks a field before the fixture reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** One Idea the check drafts Round 1 for, as its fixture records it. */
type IdeaFixture = { id: string; idea: string; facts: string };

/** The recorded Ideas, read from the fixtures the check loads. */
const fixtures = (): Array<IdeaFixture> =>
	["fac-as77.23", "fac-as77.48", "fac-as77.92"].flatMap((id) => {
		const parsed: unknown = JSON.parse(readFileSync(join(root, "tests", "fixtures", "grilling-check", `${id}.json`), "utf8"));

		if (!isRecord(parsed) || !isString(parsed.id) || !isString(parsed.idea) || !isString(parsed.facts)) {
			throw new Error(`the ${id} fixture does not hold an id, an idea and its facts`);
		}

		return [{ id: parsed.id, idea: parsed.idea, facts: parsed.facts }];
	});

/** One evidence file, read back through the check's own record of a run. */
type Evidence = {
	verdict: unknown;
	ideas: Array<JsonRecord>;
	draftModel: unknown;
	graderModel: unknown;
	oldSkillRef: unknown;
};

/** The evidence file at a path, parsed and shape-checked. */
const readEvidence = (path: string): Evidence => {
	const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));

	assert.ok(isRecord(parsed), "the evidence file is one JSON object");
	assert.ok(isArrayOfRecords(parsed.ideas), "the evidence holds one entry per Idea");

	return {
		verdict: parsed.verdict,
		ideas: parsed.ideas,
		draftModel: parsed.draftModel,
		graderModel: parsed.graderModel,
		oldSkillRef: parsed.oldSkillRef,
	};
};

/** Every question count the evidence records for one skill, across its three Ideas. */
const questionCount = (evidence: Evidence, skill: string): number =>
	evidence.ideas.reduce((total, idea) => {
		const round = idea[skill];

		return total + (isRecord(round) && Array.isArray(round.questions) ? round.questions.length : 0);
	}, 0);

/** Whether every grade the evidence records for one skill is answerable. */
const allAnswerable = (evidence: Evidence, skill: string): boolean =>
	evidence.ideas.every((idea) => {
		const round = idea[skill];

		return (
			isRecord(round) &&
			Array.isArray(round.questions) &&
			round.questions.length > 0 &&
			round.questions.every((question) => isRecord(question) && question.answerable === true && isString(question.reason) && question.reason !== "")
		);
	});

/** Every reason the evidence records, across both skills and its three Ideas. */
const recordedReasons = (evidence: Evidence): Array<string> =>
	evidence.ideas.flatMap((idea) =>
		["oldSkill", "newSkill"].flatMap((skill) => {
			const round = idea[skill];

			return isRecord(round) && Array.isArray(round.questions)
				? round.questions.flatMap((question) => isRecord(question) && isString(question.reason) ? [question.reason] : [])
				: [];
		}),
	);

/** The stub grader's two whole reasons, as literals: a stored reason corrupted by a leftover markdown wrap disagrees with them. */
const unanswerableReason = "the person must weigh a mechanism whose effect they cannot see";
const answerableReason = "the choices are stated as what the person would notice";

/** Whether at least one grade the evidence records for one skill is not answerable. */
const someUnanswerable = (evidence: Evidence, skill: string): boolean =>
	evidence.ideas.some((idea) => {
		const round = idea[skill];

		return isRecord(round) && Array.isArray(round.questions) && round.questions.some((question) => isRecord(question) && question.answerable === false);
	});

/**
 * The old skill every verdict run proves against, fixed in this test: frontmatter and
 * one plain instruction, with no "What a question may ask" section, as the skill at
 * the fixed old commit stood before the change this check proves. A fixed text, never main's
 * own, because once the change lands main carries the section and a run reading main would
 * draft the new round for both skills and fail every later full check.
 */
const oldSkillWithoutSection = "---\nname: grilling\n---\n\nAsk each frontier question with a recommendation.\n";

/** What one run changes from the usual: environment the check reads, the --evidence path, and whether pi finds the stub as an installed extension. */
type RunOverrides = { env?: NodeJS.ProcessEnv; evidencePath?: string; installedExtension?: boolean };

/**
 * One run of the check against the stub model provider: pi with no live model, the stub
 * extension loaded, each role's model named by the environment the check reads, and the
 * grader's scenario fixed by the caller. HOME and PI_CODING_AGENT_DIR are scratch
 * folders, so the run writes to no real pi folder.
 */
const runCheck = (scenario: string, overrides: RunOverrides = {}) => {
	const dir = scratchDir("factory-grilling-check-");
	const home = join(dir, "home");
	const agentDir = join(dir, "agent");
	const evidencePath = overrides.evidencePath ?? join(dir, "evidence.json");
	const logPath = join(dir, "requests.jsonl");
	const oldSkillPath = join(dir, "SKILL.md");
	const provider = join(root, "tests", "fixtures", "grilling-check-provider.ts");

	mkdirSync(home, { recursive: true });
	mkdirSync(join(agentDir, "extensions"), { recursive: true });
	writeFileSync(oldSkillPath, oldSkillWithoutSection);
	// Linked into every run's scratch pi folder; only a run that asks leaves it for pi to find by itself.
	symlinkSync(provider, join(agentDir, overrides.installedExtension ? "extensions" : "", "grilling-check-provider.ts"));

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: home,
		PI_CODING_AGENT_DIR: agentDir,
		PI_OFFLINE: "1",
		PI_SKIP_VERSION_CHECK: "1",
		PI_TELEMETRY: "0",
		GRILLING_CHECK_DRAFT_MODEL: "grilling-check-test/stub",
		GRILLING_CHECK_GRADER_MODEL: "grilling-check-test/stub",
		GRILLING_CHECK_EXTENSION: overrides.installedExtension ? "" : provider,
		GRILLING_CHECK_SCENARIO: scenario,
		GRILLING_CHECK_LOG: logPath,
		GRILLING_CHECK_OLD_SKILL: oldSkillPath,
		...overrides.env,
	};

	const result = spawnSync(check, ["--evidence", evidencePath], { cwd: root, encoding: "utf8", env, timeout: 180_000 });

	const evidence = existsSync(evidencePath) && statSync(evidencePath).isFile() ? readEvidence(evidencePath) : undefined;

	const requests = existsSync(logPath)
		? readFileSync(logPath, "utf8")
				.split("\n")
				.filter((line) => line !== "")
				.flatMap((line) => {
					const parsed: unknown = JSON.parse(line);

					const messages = isRecord(parsed) && Array.isArray(parsed.messages) ? parsed.messages.filter((m): m is string => typeof m === "string") : [];

					// Only the grader's requests: a drafting request carries the skill it drafts with, so it proves nothing about what the grader was sent.
					return messages.some((m) => m.includes("does not know the code")) && !messages.some((m) => m.includes("THE GRILLING SKILL")) ? messages : [];
				})
				.join("\n")
		: "";

	return { status: result.status, stdout: result.stdout, stderr: result.stderr, evidence, requests, modelCalled: existsSync(logPath) };
};

void test("the grilling check passes when every changed-skill question is answerable and at least one fixed-old-commit question is not", () => {
	const run = runCheck("pass");

	assert.equal(run.status, 0, `the check passes\n${run.stderr}\n${run.stdout}`);
	assert.ok(run.evidence, "the passing run writes its evidence file");
	assert.equal(run.evidence.verdict, "pass");
	assert.equal(run.evidence.ideas.length, 3, "the evidence holds a round per recorded Idea");
	assert.deepEqual(
		run.evidence.ideas.map((idea) => idea.id),
		fixtures().map((fixture) => fixture.id),
		"the evidence names the three recorded Ideas in fixture order",
	);
	assert.ok(questionCount(run.evidence, "oldSkill") > 0, "the old skill drafted questions");
	assert.ok(questionCount(run.evidence, "newSkill") > 0, "the changed skill drafted questions");
	assert.equal(allAnswerable(run.evidence, "newSkill"), true, "every changed-skill question is graded answerable, with a reason");
	assert.equal(someUnanswerable(run.evidence, "oldSkill"), true, "at least one fixed-old-commit question is graded not answerable");
	assert.equal(run.evidence.draftModel, "grilling-check-test/stub", "the evidence names the drafting model the check ran on");
	assert.equal(run.evidence.graderModel, "grilling-check-test/stub", "the evidence names the grader model the check ran on");
	assert.match(String(run.evidence.oldSkillRef), /SKILL\.md$/, "the evidence names where the old skill came from");

	for (const idea of run.evidence.ideas) {
		for (const skill of ["oldSkill", "newSkill"]) {
			const round = idea[skill];
			assert.ok(isRecord(round) && isString(round.round) && round.round.includes("Round 1"), `the ${skill} round is kept whole in the evidence`);
		}
	}
});

void test("the grilling check fails when a changed-skill question is graded not answerable", () => {
	const run = runCheck("fail-new");

	assert.notEqual(run.status, 0, "the check fails when a new-skill question is not answerable");
	assert.ok(run.evidence, "the failing run still writes its evidence file");
	assert.equal(run.evidence.verdict, "fail");
	assert.equal(someUnanswerable(run.evidence, "newSkill"), true, "the evidence grades a changed-skill question not answerable");
	assert.match(run.stdout + run.stderr, /not answerable/, "the failing run names the unanswerable changed-skill question");
});

void test("the grilling check fails when no fixed-old-commit question is graded not answerable", () => {
	const run = runCheck("fail-old-all");

	assert.notEqual(run.status, 0, "the check fails when every fixed-old-commit question is answerable too");
	assert.ok(run.evidence, "the failing run still writes its evidence file");
	assert.equal(run.evidence.verdict, "fail");
	assert.equal(allAnswerable(run.evidence, "oldSkill"), true, "no fixed-old-commit question is graded not answerable in this run");
	assert.match(run.stdout + run.stderr, /aa501f41/, "the failing run names that the skill at the fixed old commit did not fail");
});

void test("the grilling check grades only each question's text: the grader is sent no skill body and no glossary", () => {
	const run = runCheck("pass");

	assert.equal(run.status, 0, `the check passes against the old skill without the section\n${run.stderr}\n${run.stdout}`);
	assert.match(run.requests, /does not know the code/, "the grader is told the reader does not know the code");
	assert.doesNotMatch(run.requests, /What a question may ask/, "the grader request carries no changed skill text");
	assert.doesNotMatch(run.requests, /Ask each frontier question with a recommendation/, "the grader request carries no old skill text");
	assert.doesNotMatch(run.requests, /GLOSSARY/, "the grader request carries no glossary");
	assert.doesNotMatch(run.requests, /name the commit main must still be on/, "the grader request carries no recommendation line, not even its first line");
	assert.doesNotMatch(run.requests, /Waiting is the price of never landing unread/, "the grader request carries no recommendation continuation below the arrow line");
});

void test("the grilling check reads verdicts a grader copies with markdown and question labels, and grades the question it marks not answerable", () => {
	const run = runCheck("markdown-verdicts");

	assert.notEqual(run.status, 0, "the check fails when a changed-skill question is graded not answerable, in whatever wrap the grader copies");
	assert.ok(run.evidence, "the run writes its evidence file");
	assert.doesNotMatch(run.stdout + run.stderr, /verdicts for/, "no verdict is lost to its markdown wrap, so the grades match their questions");
	assert.equal(someUnanswerable(run.evidence, "oldSkill"), true, "the bold not-answerable verdict on the old round's first question is read");
	assert.equal(someUnanswerable(run.evidence, "newSkill"), true, "the labelled, backticked not-answerable verdict on the changed round's second question is read");
	assert.match(run.stdout + run.stderr, /not answerable/, "the failing run names the unanswerable changed-skill question taken from the wrapped verdict");
	assert.deepEqual(
		[...new Set(recordedReasons(run.evidence))].sort(),
		[answerableReason, unanswerableReason].sort(),
		"every stored reason is exactly the grader's words, with no bold or backtick wrap left in it",
	);
});

void test("the grilling check reads a verdict labelled **Q1:** with the colon inside the bold, and keeps its reason exactly", () => {
	const run = runCheck("colon-verdicts");

	assert.equal(run.status, 0, `the check passes when every **Q1:**-labelled verdict is read\n${run.stderr}\n${run.stdout}`);
	assert.ok(run.evidence, "the run writes its evidence file");
	assert.equal(run.evidence.verdict, "pass");
	assert.equal(someUnanswerable(run.evidence, "oldSkill"), true, "the **Q1:** not-answerable verdict on the old round's first question is read");
	assert.equal(allAnswerable(run.evidence, "newSkill"), true, "the **Q1:** answerable verdict on the changed round's first question is read");
	assert.deepEqual(
		[...new Set(recordedReasons(run.evidence))].sort(),
		[answerableReason, unanswerableReason].sort(),
		"every stored reason is exactly the grader's words, with no bold or backtick wrap left in it",
	);
});

void test("the grilling check grades every question block, even one with no question mark", () => {
	const run = runCheck("question-without-mark");

	assert.notEqual(run.status, 0, "the check fails when a changed-skill question with no question mark is graded not answerable");
	assert.ok(run.evidence, "the run writes its evidence file");

	const rounds = run.evidence.ideas.flatMap((idea) => {
		const round = idea.newSkill;

		return isRecord(round) && Array.isArray(round.questions) ? round.questions : [];
	});

	assert.ok(rounds.some((question) => isRecord(question) && isString(question.question) && question.question.includes("Pick one") && question.answerable === false), "the no-question-mark block is graded, not dropped");
});

void test("the grilling check grades a question headed ❓ **Q2 - …** and one headed ❓ Q3 - …, neither dropped after a normal Q1", () => {
	const run = runCheck("bold-headings");

	assert.notEqual(run.status, 0, "the check fails when the changed round's ❓ **Q2 - …** question is graded not answerable");
	assert.ok(run.evidence, "the run writes its evidence file");
	assert.equal(questionCount(run.evidence, "newSkill"), 9, "all three questions of every changed round are graded: Q1, the bold-headed Q2 and the unbolded Q3");

	const rounds = run.evidence.ideas.flatMap((idea) => {
		const round = idea.newSkill;

		return isRecord(round) && Array.isArray(round.questions) ? round.questions : [];
	});

	assert.ok(rounds.some((question) => isRecord(question) && isString(question.question) && question.question.includes("guard every push with a lease") && question.answerable === false), "the ❓ **Q2 - …** block is graded not answerable, not dropped");
	assert.ok(rounds.some((question) => isRecord(question) && isString(question.question) && question.question.includes("Waiting about 25 minutes") && question.answerable === true), "the ❓ Q3 - … block is graded answerable, not dropped");
});

void test("the grilling check keeps the drafted round in its evidence when grading fails", () => {
	const run = runCheck("bad-verdicts");

	assert.notEqual(run.status, 0, "the check fails when the grader grades fewer questions than it was sent");
	assert.ok(run.evidence, "the failing run still writes its evidence file");
	assert.match(run.stdout + run.stderr, /verdicts for/, "the failure names the verdicts that could not be matched");

	const first = run.evidence.ideas[0];
	const oldRound = first?.oldSkill;

	assert.ok(isRecord(oldRound) && isString(oldRound.round) && oldRound.round.includes("Round 1"), "the round drafted before the grading failure is kept in the evidence");
});

void test("the grilling check keeps a drafted round whose heading it does not recognise, in its evidence", () => {
	const run = runCheck("unrecognised-heading");

	assert.notEqual(run.status, 0, "the check fails when a drafted round holds no recognised question");
	assert.match(run.stdout + run.stderr, /held no question/, "the failure names the round that held no recognised question");
	assert.ok(run.evidence, "the failing run still writes its evidence file");

	const first = run.evidence.ideas[0];
	const oldRound = first?.oldSkill;

	assert.ok(isRecord(oldRound) && isString(oldRound.round) && oldRound.round.includes("Question 1"), "the round drafted before the heading check is kept in the evidence, so a maintainer can tell an unrecognised heading from a round that asked nothing");
	assert.ok(isRecord(oldRound) && Array.isArray(oldRound.questions) && oldRound.questions.length === 0, "the kept round records that none of its questions was recognised");
});

void test("the grilling check fails in one plain sentence when --evidence names a folder, before any model call", () => {
	const run = runCheck("pass", { evidencePath: scratchDir("factory-grilling-check-evidence-folder-") });

	assert.notEqual(run.status, 0, "the check fails when its evidence path is a folder");
	assert.doesNotMatch(run.stdout + run.stderr, /Traceback/, "the failure is one plain sentence, not a Python traceback");
	assert.match(run.stdout + run.stderr, /evidence file.*cannot be written/, "the failure names the unwritable evidence file");
	assert.equal((run.stdout + run.stderr).trim().split("\n").filter((line) => line !== "").length, 1, "the failure is a single plain sentence on one line");
	assert.equal(run.evidence, undefined, "a folder passed as --evidence holds no evidence file to read back");
	assert.equal(run.modelCalled, false, "no model was called before the evidence path was checked");
});

void test("the grilling check fails in one plain sentence when the old-skill file is missing, before any model call", () => {
	const run = runCheck("pass", { env: { GRILLING_CHECK_OLD_SKILL: join(root, "no-such-old-skill.md") } });

	assert.notEqual(run.status, 0, "the check fails when the old-skill file it is told to read does not exist");
	assert.doesNotMatch(run.stdout + run.stderr, /Traceback/, "the failure is one plain sentence, not a Python traceback");
	assert.match(run.stdout + run.stderr, /cannot be read/, "the failure names the unreadable old skill");
	assert.equal((run.stdout + run.stderr).trim().split("\n").filter((line) => line !== "").length, 1, "the failure is a single plain sentence on one line");
	assert.equal(run.modelCalled, false, "no model was called before the old skill was read");
	assert.ok(run.evidence, "the failing run still writes its evidence file");
	assert.equal(run.evidence?.ideas.length, 0, "nothing was drafted before the old skill was read");
});

void test("the grilling check reads verdicts whose bold carries the punctuation, and keeps each reason exactly", () => {
	const run = runCheck("punctuation-verdicts");

	assert.equal(run.status, 0, `the check passes when verdicts like **not answerable:** and Q1: **Not answerable.** are read\n${run.stderr}\n${run.stdout}`);
	assert.ok(run.evidence, "the run writes its evidence file");
	assert.equal(someUnanswerable(run.evidence, "oldSkill"), true, "a not-answerable verdict carrying punctuation in its bold is read");
	assert.equal(allAnswerable(run.evidence, "newSkill"), true, "every answerable verdict carrying punctuation in its bold is read");
	assert.deepEqual(
		[...new Set(recordedReasons(run.evidence))].sort(),
		[answerableReason, unanswerableReason].sort(),
		"every stored reason is exactly the grader's words, with no leftover bold, colon, dash or full stop in it",
	);
});

void test("the grilling check refuses a model that does not resolve, before drafting anything", () => {
	const run = runCheck("pass", { env: { GRILLING_CHECK_DRAFT_MODEL: "chain/pm" } });

	assert.notEqual(run.status, 0, "the check fails when the named drafting model resolves to nothing in this pi");
	assert.match(run.stdout + run.stderr, /chain\/pm/, "the failure names the model that did not resolve");
	assert.match(run.stdout + run.stderr, /does not resolve/, "the failure is the check's own, before any drafting call, not a drafting run's");
	assert.ok(run.evidence, "the failing run still writes its evidence file");
	assert.equal(run.evidence?.ideas.length, 0, "nothing was drafted on an unresolved model");
});

void test("the three recorded Ideas carry only what their original rounds had: the Idea as recorded and Round 1 facts, with no later round's facts and none sent twice", () => {
	const recorded = fixtures();

	assert.deepEqual(
		recorded.map((fixture) => fixture.id),
		["fac-as77.23", "fac-as77.48", "fac-as77.92"],
		"the fixtures are the three Ideas whose rounds the person could not answer",
	);

	for (const fixture of recorded) {
		assert.ok(fixture.idea.length > 0, `${fixture.id} states its original Idea text as first recorded on its Bead`);
		assert.doesNotMatch(fixture.idea, /No (earlier|original) (Idea|words)|no original Idea words are recorded|first recorded text is that round/, `${fixture.id} does not claim no original Idea words are recorded, which bd history disproves for all three`);
		assert.ok(fixture.facts.length > 200, `${fixture.id} states the facts its original Round 1 had`);
		assert.doesNotMatch(fixture.idea, /Facts the original round had/, `${fixture.id} does not append its facts to its Idea, sending them twice`);
	}

	assert.match(recorded[0].idea, /the crossroads should have led to a clearcut decision/, "fac-as77.23's Idea holds the person's original words from its first recorded description (2026-12-12), not its later Problem Statement");
	assert.match(recorded[0].idea, /one ownership statement per module that the GM routes from/, "fac-as77.23's Idea holds candidate 1 from that same first description");
	assert.match(recorded[1].idea, /an easy, simple, fast and consistent connection between this Mac's GM and the other Mac's GM/, "fac-as77.48's Idea holds the person's original words from its first recorded description (2026-12-15)");
	assert.match(recorded[1].idea, /so a handoff does not need the person or typing into a pane/, "fac-as77.48's Idea keeps the handoff wording the person asked for");
	assert.match(recorded[2].idea, /the approval binds the destination branch and all three object ids/, "fac-as77.92's Idea holds the other Mac GM's original Wanted text from its first recorded description (2026-12-19), not its later queue-and-develop Problem Statement");
	assert.match(recorded[2].idea, /An Epic lands only as the exact base, head and joined tree its review approved/, "fac-as77.92's Idea keeps the title its first description was opened under");
	assert.doesNotMatch(recorded[2].idea, /resolver agent settles clashes|Epics land one at a time through a queue/, "fac-as77.92's Idea is not its later Spec's queue, develop and resolver Idea");
	assert.match(recorded[0].facts, /34/, "fac-as77.23 keeps its 34 projects");
	assert.match(recorded[0].facts, /700 characters/, "fac-as77.23 keeps the 700 characters the GM skimmed");
	assert.match(recorded[0].facts, /pi-chains/, "fac-as77.23 keeps pi-chains and its usage");
	assert.match(recorded[1].facts, /scp/, "fac-as77.48 keeps the scp handoff");
	assert.match(recorded[1].facts, /ssh/, "fac-as77.48 keeps the ssh pane typing it replaces");
	assert.match(recorded[1].facts, /herdr path/, "fac-as77.48 keeps Round 1's herdr path, between the two Macs' GMs");
	assert.match(recorded[2].facts, /25 minutes/, "fac-as77.92 keeps the 25-minute review");
	assert.match(recorded[2].facts, /guarded push/, "fac-as77.92 keeps the guarded push");
	assert.doesNotMatch(recorded[2].facts, /8 Epics landed since/, "fac-as77.92's facts stop at Round 1: the 8 Epics first appear in its Round 3 evidence");
	assert.doesNotMatch(recorded[2].idea, /8 Epics landed since/, "fac-as77.92's Idea carries no later round's facts either");
	assert.doesNotMatch(recorded[2].idea, /every pair shared a file/, "fac-as77.92's Idea is not its later Problem Statement in other words");
});

void test("the check is outside the full check and not installed: scripts/check runs no live model and install copies no grilling check", () => {
	const checkScript = readFileSync(join(root, "scripts", "check"), "utf8");

	assert.doesNotMatch(checkScript, /grilling-check/, "scripts/check never runs the model-graded grilling check");
	assert.equal(existsSync(check), true, "the check stands at scripts/grilling-check");
	assert.equal(spawnSync("test", ["-x", check]).status, 0, "the check is executable, so a maintainer can run it as scripts/grilling-check");

	const install = readFileSync(join(root, "scripts", "install.sh"), "utf8");

	assert.doesNotMatch(install, /grilling-check/, "install never copies or links the grilling check");
});

void test("the grilling check reads its old skill from the fixed commit aa501f41, not from main", () => {
	const script = readFileSync(check, "utf8");

	assert.match(script, /aa501f4116b691357c6cef07cb79547ef2a238fd/, "the check names the fixed old commit aa501f41 in full");
	assert.match(script, /show", f"\{OLD_SKILL_COMMIT\}:skills\/grilling\/SKILL\.md"/, "the check reads the old skill from that fixed commit with git show");
	assert.doesNotMatch(script, /show", "main:skills\/grilling\/SKILL\.md"/, "the check never reads the old skill from main");
});

void test("workflows/factory/README.md says a maintainer and any Run that changes the grilling skill run the check", () => {
	const readme = readFileSync(join(root, "workflows", "factory", "README.md"), "utf8");

	assert.match(readme, /a Factory maintainer runs `scripts\/grilling-check`/, "a Factory maintainer runs the check when the grilling skill changes");
	assert.match(readme, /any Run that changes the grilling skill runs it/, "any Run that changes the grilling skill runs the check too");
});

void test("the grilling check reaches a model that only an installed pi extension provides, as chain/pm and chain/spec-review are", () => {
	const run = runCheck("pass", { installedExtension: true });

	assert.equal(run.status, 0, `the check passes with no extension named to it\n${run.stderr}\n${run.stdout}`);
});
