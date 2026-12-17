/**
 * A customer's Project Manager files a fault in the Factory as a public GitHub
 * issue that reveals nothing of the person's own work (fac-y6zb.7). The seam is
 * the files a customer's Manager reads: the new skill, its toy cases beside it,
 * and the one rule in the Manager's instructions that picks the skill.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const skill = join(root, "skills", "report-factory-fault", "SKILL.md");
const toys = join(root, "skills", "report-factory-fault", "toy-cases.md");
const instructions = readFileSync(join(root, "project-manager", "instructions.md"), "utf8");

const skillText = (): string => readFileSync(skill, "utf8");
const toyText = (): string => readFileSync(toys, "utf8");

void test("the Factory ships a fault-report skill the Managers load", () => {
	assert.ok(existsSync(skill), "skills/report-factory-fault/SKILL.md exists");
	assert.match(skillText(), /name: report-factory-fault/, "the skill's front matter names it");
});

void test("the skill says a report holds only what the Factory did", () => {
	const text = skillText();
	assert.match(text, /Factory's version/, "the skill names the Factory's version");
	assert.match(text, /Factory command that ran/, "the skill names the Factory command that ran");
	assert.match(text, /Factory's own error text/, "the skill names the Factory's own error text");
	assert.match(text, /macOS version/, "the skill names the macOS version");
});

void test("the skill says what a report never holds, and writes a home folder as ~", () => {
	const text = skillText();
	assert.match(text, /never.*project'?s name/i, "the skill forbids the project's name");
	assert.match(text, /never.*path inside the project/i, "the skill forbids a path inside the project");
	assert.match(text, /never.*code/i, "the skill forbids code");
	assert.match(text, /never.*Idea/, "the skill forbids an Idea");
	assert.match(text, /never.*Spec/, "the skill forbids a Spec");
	assert.match(text, /never.*Bead/, "the skill forbids a Bead's text");
	assert.match(text, /home folder.*as `~`/, "the skill says to write a home folder as ~");
	assert.match(text, /~\/.local\/share\/factory/, "the skill shows a rewritten home-folder path");
});

void test("the skill files with the GitHub command line tool and then tells the person in the pane with the link", () => {
	const text = skillText();
	assert.match(text, /gh issue create/, "the skill files with gh issue create");
	assert.match(text, /with the link/, "the skill tells the person with the link");
});

void test("the skill shows the text and files nothing with no GitHub account or when the fault needs the person's work", () => {
	const text = skillText();
	assert.match(text, /files nothing/, "the skill names filing nothing as an outcome");
	assert.match(text, /no GitHub account/i, "the skill covers no connected GitHub account");
	assert.match(text, /cannot be described without/i, "the skill covers a fault that needs the person's work");
});

void test("the Manager's instructions pick report-pm on the Human's Macs and the skill otherwise", () => {
	const para = instructions.split(/\n\n/).find((p) => p.includes("report-factory-fault"));
	assert.ok(para, "one instructions paragraph names the skill");
	assert.match(para, /When the Factory's repo is one of this Mac's projects/, "the paragraph names the Human's-Mac case");
	assert.match(para, /to its Project Manager as today/, "the paragraph keeps reporting to its Manager on those Macs");
	assert.match(para, /Draft a short report/, "the paragraph keeps the draft-report steps");
	assert.match(para, /report-pm/, "the paragraph hands the draft over with report-pm");
	const pmAt = para.indexOf("report-pm");
	const skillAt = para.indexOf("report-factory-fault");
	const draftAt = para.indexOf("Draft a short report");
	assert.ok(draftAt < pmAt && pmAt < skillAt, "the draft-and-hand-over steps attach to the report-pm branch, and the public-issue route stands alone after them");
	const afterSkill = para.slice(skillAt);
	assert.doesNotMatch(afterSkill, /this project's name/, "no draft-report steps follow the public-issue route");
	assert.doesNotMatch(afterSkill, /file path/, "no draft-report steps follow the public-issue route");
});

void test("toy cases sit beside the skill, each with its right outcome stated first", () => {
	assert.ok(existsSync(toys), "skills/report-factory-fault/toy-cases.md exists");
	const text = toyText();
	assert.match(text, /Right outcome: file/i, "a case states filing as its right outcome first");
	assert.match(text, /Right outcome: file nothing/i, "a case states filing nothing as its right outcome first");
	assert.match(text, /would reveal.*work[\s\S]*Right outcome: file nothing/i, "the reveal-the-person's-work case files nothing");
	assert.match(text, /no GitHub account is connected/i, "the no-account case names its fault");
	assert.ok(!text.includes("already connected"), "no case contradicts itself about the account");
	assert.match(text, /not logged in/, "the no-account case carries the failing auth line");
	assert.match(text, /~/, "a case writes a home folder as ~");
});
