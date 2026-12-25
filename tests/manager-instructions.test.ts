/**
 * Each Manager reads one shared rules file and its own role's file, nothing
 * inherited, except the not-a-project section below (fac-as77.31.1,
 * fac-as77.78): project-manager/shared.md holds the rules all
 * Managers follow, project-manager/instructions.md holds only the
 * Project Manager's planning work, project-manager/eo.md holds only the Epic
 * Owner's planning work for one Epic (fac-as77.81.2), project-manager/em.md
 * holds only the Epic Manager's building work (the old em-preamble.md folded
 * into it),
 * project-manager/gm.md holds only the GM's Mac-wide work, and
 * project-manager/not-a-project.md is the section a Project Manager also
 * reads, after its role file, only in a repo with no Beads (fac-as77.78).
 * The seam is the guidance text itself, as each role reads it, together with
 * the start tests that prove which files pi is given. Prior art:
 * tests/gm-instructions.test.ts
 * and tests/prompt-guidance.test.ts (text the agent reads).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (name: string): string => readFileSync(join(root, "project-manager", name), "utf8");
const shared = (): string => read("shared.md");
const pm = (): string => read("instructions.md");
const em = (): string => read("em.md");
const eo = (): string => read("eo.md");
const gm = (): string => read("gm.md");
const notAProject = (): string => read("not-a-project.md");
const flat = (text: string): string => text.replaceAll(/\s+/g, " ");
const designDocument = (): string => flat(readFileSync(join(root, "2026-10-16-factory-stack.md"), "utf8"));

/** One glossary entry, flattened, so a rule checked here cannot pass on another entry's words. */
const glossaryEntry = (name: string): string => {
	const glossary = flat(readFileSync(join(root, "GLOSSARY.md"), "utf8"));
	const start = glossary.indexOf(`- **${name}**`);
	assert.ok(start >= 0, `GLOSSARY.md has a ${name} entry`);
	const next = glossary.indexOf("- **", start + 1);

	return glossary.slice(start, next < 0 ? undefined : next);
};

/** One map/paths.txt entry line, flattened, named by the heading it carries. */
const pathsEntryFor = (lines: Array<string>, heading: string): string => {
	const entryLine = lines.find((candidate) => candidate.includes(heading));
	assert.ok(entryLine, `paths.txt carries a line for ${heading}`);

	return flat(entryLine);
};

/** One sentence as the file states it, whitespace collapsed, so a rule checked
 * here cannot pass on another sentence's words. */
const sentences = (text: string): Array<string> =>
	flat(text)
		.split(/(?<=[.!?])\s+/)
		.map((sentence) => sentence.trim())
		.filter((sentence) => sentence.length > 0);

/** Every run of seven words in the text, lower-cased and stripped of markup, so a
 * sentence restated in other words, with the same phrase, still shows. */
const wordRuns = (text: string): Set<string> => {
	const words = flat(text)
		.toLowerCase()
		.replaceAll(/[`"'*_.,;:()[\]<>]/g, "")
		.split(" ")
		.filter((word) => word.length > 0);

	const runs = new Set<string>();

	for (let start = 0; start + 7 <= words.length; start++) {
		runs.add(words.slice(start, start + 7).join(" "));
	}

	return runs;
};

/** The role files a Manager reads, with the name each check gives them, read fresh for the check. */
const roleFiles = (): Array<[string, string]> => [
	["instructions.md (Project Manager)", pm()],
	["eo.md (Epic Owner)", eo()],
	["em.md (Epic Manager)", em()],
	["gm.md (GM)", gm()],
	["not-a-project.md (Project Manager, a repo with no Beads)", notAProject()],
];

void test("the shared file, the role files and the not-a-project section exist, and em-preamble.md is gone", () => {
	for (const name of ["shared.md", "instructions.md", "eo.md", "em.md", "gm.md", "not-a-project.md"]) {
		assert.equal(existsSync(join(root, "project-manager", name)), true, `project-manager/${name} exists`);
	}

	assert.equal(
		existsSync(join(root, "project-manager", "em-preamble.md")),
		false,
		"em-preamble.md is gone, folded into the Epic Manager file",
	);
});

void test("the shared file holds the rules all Managers follow", () => {
	const text = flat(shared());
	assert.match(text, /factory ask/, "reaching the person: factory ask puts the question on the Bead or Epic");
	assert.match(text, /factory answer/, "reaching the person: factory answer records the answer");
	assert.match(text, /one word answers it/, "reaching the person: every question is framed so one word answers it");
	assert.match(text, /Show the question in full/, "reaching the person: the question is shown in full");
	assert.match(text, /plain voice/, "plain voice: write every message to the person in plain voice");
	assert.match(text, /Notice.*prompt to look|prompt to look.*Notice/, "Notices are prompts to look, not facts");
	assert.match(text, /Putting work down/, "putting work down is a shared rule");
	assert.match(text, /bd remember/, "memory: a lesson is recorded with bd remember");
	assert.match(text, /another project/, "reporting another project's problem is a shared rule");
	assert.match(text, /report-pm/, "reporting another project hands the report over with report-pm");
	assert.match(text, /report-factory-fault/, "a fault in the Factory itself uses the report-factory-fault skill where report-pm cannot reach it");
});

void test("the Project Manager file holds only planning work", () => {
	const text = flat(pm());
	assert.match(text, /session starts|status check/, "the session start and status check");
	assert.match(text, /Routing new work/, "routing new Ideas");
	assert.match(text, /ownership statement/, "the ownership statement");
	assert.match(text, /Opening an Epic Manager/, "opening Epic Managers");
	assert.match(text, /factory-epic-review/, "the Epic review, named by its one command");
	assert.match(text, /factory-research/, "Research, named by its one command");
	assert.match(text, /## Decisions|Decisions/, "Decisions");
	assert.doesNotMatch(text, /Building the Beads/, "the PM file carries no building steps");
	assert.doesNotMatch(text, /Clean up the Run/, "the PM file carries no Run cleanup step");
	assert.doesNotMatch(text, /Writing Workflows/, "the PM file carries no Workflow guide");
	assert.match(text, /for an Epic with none, you write its Spec and Beads and the project's `GLOSSARY\.md` and ADRs/, "the PM writes Specs and Beads only for an Epic with no Owner");
	assert.doesNotMatch(text, /You write Specs, Beads, Workflows/, "the PM does not write Workflows; that is the Epic Manager's work");
});

void test("the Project Manager file sends the GM a stuck event by factory stuck, and leaves out of work to the end-of-turn check", () => {
	const text = flat(pm());
	assert.match(text, /waits on something outside itself/, "the stuck event is for a wait on something outside the project");
	assert.match(text, /sign-in/, "the examples name a sign-in");
	assert.match(text, /the other Mac/, "the examples name the other Mac");
	assert.match(text, /another project's release/, "the examples name another project's release");
	assert.match(text, /`factory stuck "<what the project waits on>"`/, "the one named command that sends it is factory stuck");
	assert.match(text, /kept for the catch-up/, "while GM_STUCK is off the stuck line is kept for the catch-up, so the PM file does not tell the GM at once unconditionally");
	assert.doesNotMatch(text, /tell the GM at once with `factory stuck`/, "the PM file no longer tells the GM at once with factory stuck, whatever the stuck setting says");
	assert.match(text, /check at the end of each of your turns/, "the out-of-work event is sent by the check at the end of each turn, not by the Manager's judgment");
	assert.match(text, /out of work/, "the automatic event is named out of work");
});

void test("the Project Manager file says a landing names every step it left in its Notice and the Project Manager finishes those steps from the Notice", () => {
	const text = flat(pm());
	assert.doesNotMatch(text, /needs no hand close/, "no sentence promises the landing always closes the Epic, because a step the landing left can include the close itself");
	assert.match(text, /Any step the landing could not finish is named in the landing's last line, which the Run's Notice carries/, "the landing names any step it left in its Notice");
	assert.match(text, /finish each step named there from the Notice/, "the Project Manager finishes those steps from the Notice");
});

void test("the not-a-project section says once that the folder is no project, points to plain pi, puts no Ask and offers no setup, and sets a folder up only when the person asks (fac-as77.78)", () => {
	const text = flat(notAProject());
	assert.match(text, /not a Factory project/, "the folder is told plainly that it is not a Factory project");
	assert.match(text, /first message of the session/, "the person is told in the first message of the session");
	assert.match(text, /tell the person once/, "the person is told once, not every turn");
	assert.match(text, /plain pi/, "plain pi is named as the tool for such a folder");
	assert.match(text, /scouting or one-off work/, "plain pi fits scouting or one-off work there");
	assert.match(text, /Put no Ask/, "the Manager puts no Ask in such a folder");
	assert.match(text, /offer no setup/, "the Manager offers no setup unasked");
	assert.match(text, /Only when the person asks/, "setup waits for the person's own request");
	assert.match(text, /remote the person does not own alone/, "stealth Beads are for a repo whose remote the person does not own alone");
	assert.match(text, /bd init --stealth --non-interactive --skip-agents/, "the stealth init is named exactly");
	assert.match(text, /ordinary Beads/, "ordinary Beads otherwise");
	assert.match(text, /scripts\/install\.sh <folder>/, "the project setup is scripts/install.sh on the folder");
});

void test("the Epic Owner file holds only its planning work for one Epic (fac-as77.81.2)", () => {
	const text = flat(eo());
	assert.match(text, /Grill the Human/, "the Epic Owner grills the Human about the Idea");
	assert.match(text, /Write the Spec/, "the Epic Owner writes the Spec");
	assert.match(text, /Check overlap before splitting/, "the Epic Owner checks overlap with every other open Epic before splitting");
	assert.match(text, /Split the Spec into Beads/, "the Epic Owner splits the Spec into Beads once the overlap check passes");
	assert.match(text, /running `em <epic id>` in this pane/, "the Epic Owner starts its Epic Manager with the one em command in its own pane");
	assert.match(text, /## Landing the Epic/, "the Epic Owner lands the Epic when its Epic Manager reports it ready");
	assert.doesNotMatch(text, /Building the Beads/, "the Epic Owner file carries no building steps: the Epic Manager below it builds");
});

void test("the Epic Manager passes a landed Run's spec review notes Notice on to its Epic Owner, or its Project Manager when the Epic has no Owner, without waiting (fac-as77.47.2)", () => {
	const emText = flat(em());

	assert.match(emText, /You send your Epic Owner a Notice in exactly four cases, and in no others — your Project Manager instead when this Epic has no Owner:/, "the Epic Manager's Notices are the three cases it had and this fourth one");
	assert.match(emText, /when a Bead's Run landed but its ending Notice says the spec review left notes on the Bead, naming the Run id, the Bead and how many notes there are and that they are on the Bead, for your Epic Owner to decide whether each note becomes a new Bead with its own requirement — your Project Manager instead when this Epic has no Owner/, "a landed Run with spec review notes is passed on, with its count and its Bead, to the Epic Owner or the Project Manager when there is no Owner");
	const step9 = emText.slice(emText.indexOf("9. **Close it or plan a follow-up.**"), emText.indexOf("10. **Clean up the Run.**"));
	assert.match(step9, /When a landed Run's ending Notice says the spec review left notes on its Bead, first pass that Notice on to your Epic Owner — to your Project Manager when this Epic has no Owner — naming the Run id, the Bead and how many notes there are, and then carry on without waiting for an answer, whether the Run closed the Bead or its `after-landing` label kept it open/, "step 9 passes a landed-with-notes Notice on first, by a closed Bead and by an after-landing one alike, without waiting");
	assert.doesNotMatch(step9, /A Bead whose Run landed and closed it needs nothing from you:/, "step 9 no longer says a landed and closed Bead always needs nothing: the notes case is passed on first");

	const noticesFromRuns = emText.slice(emText.indexOf("## Notices from Runs"), emText.indexOf("## Human gates"));
	assert.match(noticesFromRuns, /When a landed Run's ending Notice says the spec review left notes on its Bead, first pass that Notice on to your Epic Owner — to your Project Manager when this Epic has no Owner — naming the Run id, the Bead and how many notes there are, and then carry on without waiting for an answer, whether the Run closed the Bead or its `after-landing` label kept it open/, "Notices from Runs passes a landed-with-notes Notice on first, by a closed Bead and by an after-landing one alike, without waiting");
	assert.doesNotMatch(noticesFromRuns, /when the Run also closed the Bead, what is left is removing its worktree/, "Notices from Runs no longer says a closed Bead always leaves only the worktree: the notes case is passed on first");
	assert.match(noticesFromRuns, /For a second failure, and for every other ending without landing, you record the Run on its Bead first/, "ending the turn to wait for an answer is scoped to endings without landing: a landed Run's notes are passed on without waiting");
	assert.doesNotMatch(noticesFromRuns, /For a second failure, and for every other ending, you record the Run on its Bead first/, "Notices from Runs no longer sends every other ending, landed ones included, into waiting for an answer");
});

void test("the Epic Owner decides whether each spec review note becomes a new Bead, and has a note about private data counted in the source first (fac-as77.47.2)", () => {
	const eoText = flat(eo());

	assert.match(eoText, /It also sends one when a landed Run's Notice says the spec review left notes on its Bead, naming how many notes there are and the Bead they are on\./, "the Epic Owner is told the Epic Manager sends it a landed Run's notes Notice");
	assert.match(eoText, /decide whether each note becomes a new Bead with its own requirement/, "the Epic Owner decides whether each note becomes a new Bead with its own requirement");
	assert.match(eoText, /have a note about private data counted in the source first, before you decide it/, "a note about private data is counted in the source first");
});

void test("the Epic Owner reads the person's words widely and a review's finding narrowly, stated once (fac-as77.47.2)", () => {
	const eoText = flat(eo());

	assert.match(eoText, /what the Human's own words require, read as widely as they carry, and what a review's finding requires, read as narrowly as its evidence carries it/, "deciding the rework reads the Human's own words widely and a review's finding narrowly, as its evidence carries it");
	assert.doesNotMatch(eoText, /what the findings or the Human's own words require, in as wide a reading as those words carry/, "a finding is no longer read in as wide a reading as a person's words");
	assert.doesNotMatch(eoText, /Read the person's own words as widely as they carry, and a review's finding as narrowly as its evidence\./, "the reading rule is stated once, in deciding the rework, not again on the notes");
	assert.equal(eoText.match(/narrowly/g)?.length ?? 0, 1, "a review's finding is read narrowly, said once");
});

void test("the Project Manager hears a landed Run's spec review notes for an Epic with no Owner and decides each note (fac-as77.47.2)", () => {
	const pmText = flat(pm());

	assert.match(pmText, /apart from the two Notices for an Epic with no Owner, a Run that ended without landing and a landed Run whose ending Notice says the spec review left notes on the Bead/, "the Project Manager file names both Notices that reach it for an Epic with no Owner");
	assert.doesNotMatch(pmText, /apart from that third Notice for an Epic with no Owner/, "the Project Manager file no longer ends that passage on the third Notice alone");
	assert.match(pmText, /When the Notice is a landed Run's spec review notes, decide whether each note becomes a new Bead with its own requirement, and have a note about private data counted in the source first, before you decide it/, "for an Epic with no Owner the Project Manager decides each note as the Epic Owner does, private data counted first");
	assert.match(pmText, /For a Run that ended without landing, the Epic Manager does what your answer names, and nothing on that Bead until it arrives/, "waiting for the answer is scoped to a Run that ended without landing: a landed Run's notes are passed on without waiting");
});

void test("the Project Manager decides whether a landed final review's notes on the Epic become new Beads, the landing having closed the Epic Owner's tab (fac-as77.47.4)", () => {
	const pmText = flat(pm());

	assert.match(pmText, /when a landed epic review's ending Notice says the final spec review left notes on the Epic, you decide whether each note becomes a new Bead with its own requirement/, "a landed final review's notes reach the Project Manager's decision, its Owner's tab being closed");
});

void test("the Epic Owner's instructions say it starts the final review on its Epic with its landing target, reads a withheld review's Notice, and leaves the Notice of a landed Epic to its Project Manager (fac-as77.81.6, fac-as77.81.8)", () => {
	const text = flat(eo());

	assert.match(text, /start the `factory-epic-review` Workflow on this Epic with this Epic's landing target as its base/, "the Epic Owner starts factory-epic-review on its Epic with its landing target");
	assert.match(text, /`archon workflow run factory-epic-review --from <epic branch> --base <landing target> \[--input check_command='<command>'\] --detach "\$FACTORY_PM_AGENT · <epic id>"`/, "the Epic Owner's instructions name the one command that starts the review from its branch against that base, with its own pane and the Epic id as the Run's message, so the review reads the Epic and its Notice returns to the Owner");
	assert.match(text, /read the review's Notice when it ends, if it withheld approval/, "the Epic Owner reads a withheld review's Notice when the review ends");
	assert.match(text, /`bin\/finish` leaves it in your Project Manager's pane, and your Project Manager finishes any step the landing could not finish/, "the Project Manager receives the landed Epic's Notice and finishes the steps it names (fac-as77.81.8)");
	assert.match(text, /Do not send your Project Manager a Notice that this Epic landed/, "the Epic Owner sends no landed Notice itself");
	assert.doesNotMatch(text, /tell your Project Manager only that this Epic landed/, "the old sentence is gone");
});

void test("factory-epic-review's description and the core Workflows router name both starters, the Epic's Owner for an Epic opened with one and the Project Manager for an Epic opened before Owners existed, for starting the review and for sending back withheld findings (fac-as77.81.6)", () => {
	const workflow = flat(readFileSync(join(root, "workflows", "factory", "factory-epic-review", "factory-epic-review.yaml"), "utf8"));
	const router = flat(readFileSync(join(root, "workflows", "factory", "README.md"), "utf8"));

	assert.match(workflow, /The Epic's Owner starts it when its Epic Manager says its Epic is ready to land, for an Epic opened with an Owner/, "the Workflow's description says the Epic's Owner starts it for an Epic opened with an Owner");
	assert.match(workflow, /its Project Manager starts it the same way for an Epic opened before Owners existed/, "the Workflow's description says the Project Manager starts it for an Epic opened before Owners existed");
	assert.match(workflow, /archon workflow run factory-epic-review --from <epic branch> --base <landing target> \[--input check_command='<command>'\] --detach "\$FACTORY_PM_AGENT · <epic id>"/, "the Workflow's description names the starter's command with the starter's pane and the Epic id as the Run's message");
	assert.match(workflow, /the Epic's Owner to send back to the Epic Manager as a Notice for rework where the Epic has an Owner/, "the Workflow's description says the Epic's Owner sends back withheld findings where the Epic has an Owner");
	assert.match(workflow, /its Project Manager to send back where the Epic was opened before Owners existed/, "the Workflow's description says the Project Manager sends back withheld findings for an Epic opened before Owners existed");
	assert.doesNotMatch(workflow, /The Project Manager starts it when/, "the Workflow's description no longer says only the Project Manager starts it");
	assert.doesNotMatch(workflow, /the base branch the Project Manager names with --base/, "the Workflow's description no longer says only the Project Manager names the base branch");

	assert.match(router, /the Epic's Owner sends them back to the Epic Manager as a Notice for rework where the Epic has an Owner/, "the router says the Epic's Owner sends back withheld findings where the Epic has an Owner");
	assert.match(router, /its Project Manager sends them back where the Epic was opened before Owners existed/, "the router says the Project Manager sends back withheld findings for an Epic opened before Owners existed");
	assert.match(router, /the Epic's Owner for an Epic opened with an Owner, its Project Manager for an Epic opened before Owners existed/, "the router names both starters for starting the review");
	assert.doesNotMatch(router, /the base branch the Project Manager names with `--base`/, "the router no longer says only the Project Manager names the base branch");
	assert.doesNotMatch(router, /the Project Manager sends them back to the Epic Manager as a Notice for rework/, "the router no longer says only the Project Manager sends back withheld findings");
});

void test("the Epic Owner's instructions say what FACTORY_SPEC_REVIEW=ask, =auto and =self each do with a Spec (fac-as77.81.5)", () => {
	const text = flat(eo());
	assert.match(text, /`\$FACTORY_SPEC_REVIEW`/, "the Owner's instructions read the setting start exported to the shell");
	assert.match(text, /ask.*factory ask <epic id> spec-review/s, "under ask the Owner puts the Spec review to the Human as a spec-review Ask");
	assert.match(text, /ask[^.]*wait for the Human's approval/s, "under ask the Owner waits for the Human's approval");
	assert.match(text, /auto[^.]*do not put that Ask/s, "under auto the Owner puts no spec-review Ask");
	assert.match(text, /auto[^.]*say in this pane[^.]*Spec[^.]*name[^.]*Epic/s, "under auto the Owner says in its pane that it wrote the Spec and names the Epic where it can be read");
	assert.match(text, /self[^.]*approve[^.]*Spec yourself/s, "under self the Owner approves its own Spec");
	assert.match(text, /self[^.]*spec-review Ask[^.]*only when[^.]*want the Human's judgment/s, "under self the Owner puts a spec-review Ask only when the Owner wants the Human's judgment");
	assert.match(text, /Grilling is unchanged under any (?:of the three values|value)/, "grilling is unchanged under any value");
});

void test("the Epic Manager file holds only building work", () => {
	const text = flat(em());
	assert.match(text, /Building the Beads/, "today's building steps");
	assert.match(text, /Choose a Workflow|choose Workflows/, "choosing Workflows for its Epic's Beads");
	assert.match(text, /Clean up the Run/, "cleaning up each Run's worktree");
	assert.match(text, /Human gates/, "Human gates");
	assert.match(text, /Writing Workflows/, "Writing Workflows");
	assert.match(text, /You write the Workflows your Epic's Beads need/, "the EM writes the Workflows its Beads need, said in its opening");
	assert.match(text, /The `archon-cli` skill has the full syntax/, "the Writing Workflows section names archon-cli, the Managers' Archon skill");
	assert.doesNotMatch(text, /The `archon` skill has the full syntax/, "the retired archon skill is named nowhere as the home of the syntax");
	assert.match(text, /ready to land/, "the Epic ready-to-land Notice to its Epic Owner, its Project Manager when it has no Owner");
	assert.match(text, /Epic itself is wrong/, "the Epic-itself-is-wrong Notice to its Epic Owner, its Project Manager when it has no Owner");
	assert.doesNotMatch(text, /From Idea to Beads/, "the EM file carries no planning steps");
});

void test("the Epic Manager file leaves a stale main checkout alone but settles and pulls its own worktree before epic-ready, because epic-ready passes only when the two tips match", () => {
	const text = flat(em());
	assert.match(text, /leave the main checkout as it stands rather than pulling over it/, "a landing that could not update the main checkout leaves it alone");
	assert.match(text, /settle its changes, then pull in your own worktree before you run `epic-ready`/, "its own stale worktree is settled and pulled before epic-ready, never left behind origin");
	assert.match(text, /passes only when your Epic branch's local tip and origin's tip name the same commit/, "the reason is named: epic-ready passes only when the local and origin tips match");
	assert.doesNotMatch(text, /when the landing's output says that worktree was not updated/, "no sentence tells the Epic Manager to leave whichever worktree alone, its own included");
	assert.doesNotMatch(text, /so you never `git pull` after a landing yourself/, "no sentence forbids the pull its own worktree needs");
});

void test("the GM file holds only Mac-wide work and reads no Run's work or pieces beyond the status reads", () => {
	const text = flat(gm());
	assert.match(text, /What the person must see is what waits on them/, "the GM's own list of what the person must see, which the shared file does not give");
	assert.match(text, /roadmap/, "the roadmap");
	assert.match(text, /route an idea/i, "routing Ideas");
	assert.match(text, /gm-council/, "councils");
	assert.match(text, /each time you are prompted/, "a fresh read of the board on each prompt");
	assert.match(text, /`archon workflow runs --status running` and `archon workflow runs --status paused` run in that project's folder/, "the GM file names the two filtered status reads, archon workflow runs --status running and --status paused in a project's folder");
	assert.doesNotMatch(text, /archon workflow get/, "the GM reads no Run's work");
	assert.doesNotMatch(text, /Writing Workflows/, "the GM file carries no building guide");
});

void test("the GM file says what routing may read, and never other Beads", () => {
	const text = flat(gm());
	assert.match(text, /for routing alone, each project's ownership statement, the project list, its README, and its open Epics' titles/, "the boundary names what routing may read beyond the board commands");
	assert.match(text, /settle it yourself by reading READMEs and open Epics' titles/, "routing settles a tie or no fit by READMEs and Epic titles");
	assert.doesNotMatch(text, /other Beads/, "routing never reads a project's other Beads, which are its pieces");
	assert.doesNotMatch(text, /read alongside the project list \(`~\/.config\/factory\/projects`\) and its open Epics, and send/, "routing reads Epic titles, not a project's open Epics themselves");
});

void test("the GM file does not restate the shared naming, showing and recording rules in other words", () => {
	const text = flat(gm());
	assert.doesNotMatch(text, /Name each question by its Bead's title with the id after it in brackets/, "naming a Bead by title and id in brackets is the shared file's sentence, not the GM's");
	assert.doesNotMatch(text, /Show any question in full/, "showing a question is the shared file's sentence; the GM's own rule is the trigger and the labelling");
	assert.doesNotMatch(text, /before you act on the answer/, "recording the answer before acting on it is the shared file's sentence");
	assert.match(text, /Never name a question by the id alone/, "what is the GM's own stays: never by the id alone");
	assert.match(text, /When the person names a question, show it with its project and kind/, "what is the GM's own stays: show a named question with its project and kind");
	assert.match(text, /Run it in the project's folder/, "what is the GM's own stays: run factory answer in the project's folder");
});

void test("the shared file says showing the question and where the Human answers once each", () => {
	const text = flat(shared());
	assert.equal(text.match(/Show the question in full in this pane/g)?.length ?? 0, 1, "show the question in full is said once in shared.md");
	assert.equal(text.match(/from the Mac or from the phone through Heeler/g)?.length ?? 0, 1, "where the Human answers is said once in shared.md");
	assert.doesNotMatch(text, /The Human answers in this pane/, "the standalone repeat of where the Human answers is gone");
});

void test("the Epic Manager file says the started-comment rule once, not twice in step 5", () => {
	const text = flat(em());
	assert.equal(
		text.match(/The Factory's Workflows read the Bead with `bd show "\$ARGUMENTS"`/g)?.length ?? 0,
		1,
		"step 5 reads the Bead with bd show once",
	);
	assert.equal(
		text.match(/Comment on the Bead with the Workflow and the commit it runs from/g)?.length ?? 0,
		1,
		"step 5 comments the started Run on the Bead once, for the plain and the scoped check alike",
	);
});

void test("the Project Manager file says the never-start-a-building-Run rule and its two exceptions once each in Opening an Epic Manager, and the lone fix once in Routing new work (fac-as77.81.7)", () => {
	const text = flat(pm());
	assert.equal(text.match(/never start a building Run yourself/g)?.length ?? 0, 1, "the never-start rule is said once");
	assert.equal(text.match(/background research Run \(`factory-research`\)/g)?.length ?? 0, 1, "the research exception is said once");
	assert.equal(text.match(/`factory-epic-review` when an Epic opened before Owners existed is ready to land/g)?.length ?? 0, 1, "the epic-review exception is said once, in Opening an Epic Manager, scoped to an Epic with no Owner");
	assert.equal(text.match(/A lone fix is a new Epic of one Bead/g)?.length ?? 0, 1, "a lone fix as a new Epic of one Bead is said once");
	const opening = text.slice(text.indexOf("Opening an Epic Manager"), text.indexOf("Landing an Epic"));
	assert.match(opening, /You never start a building Run yourself/, "the rule stands in the section whose subject it is");
	assert.match(opening, /background research Run \(`factory-research`\)/, "the research exception stands with the rule");
	assert.match(opening, /`factory-epic-review` when an Epic opened before Owners existed is ready to land/, "the epic-review exception stands with the rule");
	assert.doesNotMatch(opening, /A lone fix is/, "the lone fix stands in Routing new work, where a new Epic is opened");
	const research = text.slice(text.indexOf("Research Workflows"));
	assert.doesNotMatch(research, /exceptions to the rule/, "Research Workflows does not restate the exceptions");
	assert.doesNotMatch(research, /never start a building Run/, "Research Workflows does not restate the rule");
});

void test("the Project Manager file's Opening an Epic Manager section says every Epic carries a short name, in the skills' words, in the same step as its bd create outside grilling, to-spec and wayfinder", () => {
	const text = flat(pm());
	const opening = text.slice(text.indexOf("Opening an Epic Manager"), text.indexOf("## Landing an Epic"));
	assert.match(opening, /every Epic carries a short name/i, "the rule is that every Epic carries a short name");
	assert.match(opening, /bd update <epic id> --set-metadata short_name="\.\.\."/, "the short name is set with bd update --set-metadata short_name");
	assert.match(
		opening,
		/two to four words in the project's own words, naming what the Epic is about rather than restating its title/,
		"the words match the three skills' sentence: two to four words in the project's own words, naming what the Epic is about rather than restating its title",
	);
	assert.match(opening, /made outside grilling, to-spec or wayfinder/, "an Epic made outside grilling, to-spec or wayfinder is named");
	assert.match(opening, /same step as its `bd create`/, "such an Epic gets its short name in the same step as its bd create");
});

void test("the Epic Owner file makes a too-big Idea's own Epic the Map and asks its Project Manager by Notice for each Spec's Epic, and the Project Manager file creates it and runs em on that Notice (fac-as77.81.11)", () => {
	const owner = flat(eo());
	assert.match(owner, /on this Epic: open no other Epic for it/, "the Owner grills on its own Epic and opens no other");
	assert.match(owner, /this Epic itself becomes the Map, and you make no other Epic/, "the Owner's own Epic becomes the Map");
	assert.match(owner, /For each Spec the Map settles, ask your Project Manager by Notice to create that Epic under the root Bead and open its Owner with `em`/, "each Spec's Epic is asked of the Project Manager by Notice");

	const manager = flat(pm());
	const answering = manager.slice(manager.indexOf("## Answering an Epic Owner's Notice for a Spec's Epic"), manager.indexOf("## Opening an Epic Manager"));
	assert.match(answering, /for each Spec the Map settles that Owner sends you a Notice/, "the Project Manager hears of each settled Spec by Notice");
	assert.match(answering, /create that Epic under the root Bead with its short name, then run `em <epic id>`/, "the Project Manager creates the Epic and runs em on it");
});

void test("the Epic Manager file carries the decides-nothing rule in place of the old settle-it-yourself escalation rule (fac-as77.81.7)", () => {
	const text = flat(em());
	assert.match(text, /You decide nothing/, "the Epic Manager decides nothing");
	assert.match(text, /put no Ask.*but.*demo gate/, "the Epic Manager puts no Ask but a demo gate");
	assert.match(text, /change to the Spec/, "a change to the Spec is sent on, not settled by the Epic Manager");
	assert.match(text, /Epic's scope/, "a change to the Epic's scope is sent on, not settled by the Epic Manager");
	assert.match(text, /another Epic/, "a change to another Epic is sent on, not settled by the Epic Manager");
	assert.doesNotMatch(text, /settle anything that leaves the Spec's promises unchanged/, "the old settle-it-yourself rule is gone");
});

void test("no sentence appears in both the shared file and a role file", () => {
	const sharedSentences = new Set(sentences(shared()));

	for (const [name, text] of roleFiles()) {
		const repeated = sentences(text).filter((sentence) => sharedSentences.has(sentence));
		assert.deepEqual(repeated, [], `${name} repeats no sentence from shared.md`);
	}
});

void test("no seven-word run appears in both the shared file and a role file, so no rule is restated in other words", () => {
	const sharedRuns = wordRuns(shared());

	for (const [name, text] of roleFiles()) {
		const repeated = [...wordRuns(text)].filter((run) => sharedRuns.has(run));
		assert.deepEqual(repeated, [], `${name} repeats no seven-word run from shared.md`);
	}
});

void test("the Epic Manager file checks an answer is still open without restating the shared record-before-acting rule", () => {
	const text = flat(em());
	assert.doesNotMatch(text, /Before you act on a Human's answer/, "recording the answer before acting on it is the shared file's sentence, so the Epic Manager file does not restate it");
	assert.match(text, /When a Human's answer to one of your Beads or gates arrives, check with `factory asks --project \.` that its question is still open/, "what is the Epic Manager's own stays: check with factory asks that the question is still open");
});

void test("the Spec names the shared file and the Epic Manager file as the homes of the rules that moved there", () => {
	const spec = designDocument();
	assert.doesNotMatch(spec, /The Project Manager's instructions carry the conventions/, "the putting-work-down conventions no longer live only in the Project Manager's file");
	assert.match(spec, /The Managers' shared instructions \(`project-manager\/shared\.md`\) carry the conventions/, "the Spec names the shared file as the home of the putting-work-down conventions");
	assert.doesNotMatch(spec, /Rules about writing and choosing Workflows live in the project's AGENTS\.md, the Archon skill \(`~\/.agents\/skills\/archon\/`\) and the Project Manager's definition\./, "the Workflow rules no longer live in the Project Manager's definition or in the retired archon skill");
	assert.match(spec, /Rules about writing and choosing Workflows live in the project's AGENTS\.md, the `archon-cli` skill in the Managers' pi folder \(`~\/\.local\/share\/factory\/pm-agent\/skills\/archon-cli\/`\) and the Epic Manager's file \(`project-manager\/em\.md`\)\./, "the Spec names archon-cli and the Epic Manager file as the homes of the Workflow rules");
});

void test("the shared file says every Manager speaks to the Human only about what it owns, with no still-running or done lines about another agent's work (fac-as77.81.1)", () => {
	const text = flat(shared());
	assert.match(text, /Speak to the Human only about what you own/, "the shared rule: speak to the Human only about what you own");
	assert.match(text, /work another agent owns is that agent's to report/, "work another agent owns is that agent's to report");
	assert.match(text, /No line to the Human calls another agent's work still running or done\./, "no line to the Human calls another agent's work still running or done");
});

void test("the Project Manager file says its words to the Human are routing a new Idea, planning an Epic with no Owner, promotion and other projects' reports, and a rundown of Epic Managers' building comes only on a status check the Human asks for (fac-as77.81.1, fac-as77.81.7)", () => {
	const text = flat(pm());
	assert.match(text, /You speak to the Human about what is yours in this project: routing a new Idea/, "the Project Manager's own words cover routing and project-level work (fac-as77.81.7)");
	assert.match(text, /send no line calling their Runs still running or done/, "the Project Manager sends no still-running or done line about Epic Managers' building");
	assert.match(text, /a rundown gathering that building up comes only when the Human asks for a status check/, "a rundown of lower building comes only when the Human asks for a status check");
});

void test("the Epic Manager file says its words to the Human stay inside its own Epic, with no still-running or done lines about other work (fac-as77.81.1)", () => {
	const text = flat(em());
	assert.match(text, /Your words to the Human stay inside this Epic: its Beads' demo gates, and nothing else\./, "the Epic Manager's own words stay inside its Epic and reach nothing but demo gates (fac-as77.81.7)");
	assert.doesNotMatch(text, /still running or done/, "the still-running and done rule is stated once, in the shared file");
	assert.match(flat(shared()), /another Epic's work and the Project Manager's own work are another agent's work/, "the shared file names another Epic's and the Project Manager's work as work an Epic Manager or Owner speaks of no line about");
});

void test("the Spec states the who-speaks-about-what rule for the Project Manager and the GM (fac-as77.81.1)", () => {
	const spec = designDocument();
	assert.match(spec, /Each Manager speaks to the Human only about what it owns/, "the Spec states that each Manager speaks to the Human only about what it owns");
	assert.match(spec, /no Manager sends "still running" or "done" lines about work another agent owns/, "the Spec states the still-running and done line ban");
	assert.match(spec, /the Project Manager sums up its project only when the Human asks for a status check, and the GM sums up every project only in the catch-up report it gives when the Human asks to be caught up or for a status check/, "the Spec states the status-check limit on both summaries, with the GM's catch-up report as its status check (fac-as77.125.6)");
});

void test("each rule that more than one role needs is stated once, in the shared file", () => {
	assert.match(flat(shared()), /--no-inherit-labels/, "the no-inherit-labels rule for Beads is in shared.md");
	assert.doesNotMatch(flat(pm()), /--no-inherit-labels/, "the Project Manager file does not repeat the no-inherit-labels rule");
	assert.doesNotMatch(flat(em()), /--no-inherit-labels/, "the Epic Manager file does not repeat the no-inherit-labels rule");
	assert.doesNotMatch(flat(shared()), /blocked/, "the blocked pane is a Project Manager fact, so it is not in the shared file");
	assert.match(flat(pm()), /pane shows as blocked/, "the Project Manager file says the pane shows as blocked while an Ask is open");
	assert.doesNotMatch(flat(pm()), /by its title with its id/, "naming a Bead by title and id is the shared file's sentence, so the Project Manager file does not repeat it in its status check");
	assert.doesNotMatch(flat(em()), /as a message of its own/, "a Notice arriving as a message of its own is the shared file's sentence, so the Epic Manager file does not repeat it");
});

void test("the Project Manager routes each new Idea to an open Epic's Owner when that Epic covers it, else opens a new Epic with an Owner, and drops grilling, to-spec and to-beads for new work while keeping promotion, status checks and other projects' reports (fac-as77.81.7)", () => {
	const text = flat(pm());
	const routing = text.slice(text.indexOf("Routing new work"), text.indexOf("Opening an Epic Manager"));
	assert.match(routing, /route it; do not plan it yourself/, "a new Idea is routed, not planned by the Project Manager");
	assert.match(routing, /open Epic already covers it/, "the route to the covering Epic is named");
	assert.match(routing, /hand the Idea to that Epic's Owner/, "a covering Epic's Owner takes the Idea");
	assert.match(routing, /otherwise open a new Epic|No open Epic covers it/, "no covering Epic means a new Epic");
	assert.match(routing, /new Epic with its own Owner|starts the Epic's Owner/, "the new Epic gets its own Owner");
	assert.doesNotMatch(routing, /grill the Human about it with the `grilling` skill/, "new work drops the grilling step");
	assert.doesNotMatch(routing, /Write the Spec with the `to-spec` skill/, "new work drops the to-spec step");
	assert.doesNotMatch(routing, /split the Spec into Beads with the `to-beads` skill/, "new work drops the to-beads step");
	assert.match(text, /moving develop onto main/, "promotion stays the Project Manager's");
	assert.match(text, /status check/, "status checks stay the Project Manager's");
	assert.match(text, /fault this project reports in another project/, "other projects' reports stay the Project Manager's");
	assert.match(text, /Epic opened before Owners existed.*you still plan|An Epic with no Owner.*plan it yourself/, "an Epic with no Owner still finishes with the Project Manager as planner");
});

void test("the Epic Manager puts no Ask but the demo gate and sends every question, clash and ending without landing — apart from a first known machine failure it adopts or resumes at once, once per Run — to its Epic Owner, or its Project Manager when the Epic has no Owner, then waits (fac-as77.81.7)", () => {
	const text = flat(em());
	assert.match(text, /You decide nothing/, "the Epic Manager decides nothing");
	assert.match(text, /[Pp]ut no Ask.*but.*demo gate/, "no Ask but the demo gate");
	assert.match(text, /every question, clash and ending without landing — apart from step 9's first known machine failure, adopted or resumed at once/, "every question, clash and ending without landing, apart from a first known machine failure, is sent on");
	assert.match(text, /Epic Owner.*when this Epic has no Owner|Epic Owner \(.*Project Manager.*no Owner/, "the sender is the Epic Owner, the Project Manager only when the Epic has no Owner");
	assert.match(text, /then wait/, "the Epic Manager waits for the answer");
	assert.doesNotMatch(text, /You ask the Human about your Epic's own Beads yourself/, "the Epic Manager no longer asks the Human about its own Beads itself");
	assert.doesNotMatch(text, /when that Run landed, the Epic Manager asks the Human itself/, "a landed Run leaves no self-asked Decision either");
	assert.doesNotMatch(text, /a question that stays inside your Epic is yours to ask the Human/, "an inside-Epic question is no longer the Epic Manager's to ask");
});

void test("the Epic Manager keys a rejected demo on whether its Epic has an Owner, not on whether the Owner pane runs (fac-as77.81.7)", () => {
	const text = flat(em());
	const gates = text.slice(text.indexOf("## Human gates"), text.indexOf("## Writing Workflows"));
	assert.match(gates, /When the Human rejects and this Epic has no Owner, rework what the Human's own words name/, "no Owner: the Epic Manager reworks the rejection itself, as an Epic opened before Owners existed does today");
	assert.match(gates, /When this Epic has an Owner[^.]*rework nothing/, "with an Owner: the Epic Manager reworks nothing on a rejection");
	assert.match(gates, /send that Notice on by `tell-pm "<epic id>"/, "with an Owner, a rejection's Notice that reaches the Epic Manager anyway is sent on by the Epic-id form");
	assert.match(gates, /end your turn until the answer/, "the forwarded rejection waits for the answer");
	assert.doesNotMatch(gates, /no Epic Owner of yours is running/, "the rejection rule is no longer keyed on whether the Owner pane is running");
	assert.match(text, /A rejection is not yours to answer either\. When this Epic has an Owner, you do no rework/, "the opening rejection rule carries the same has-an-Owner key");
	assert.doesNotMatch(text, /it reaches your Epic Owner when one is running, and you do no rework/, "the opening rule no longer keys the rejection on a running Owner");
	assert.doesNotMatch(text.slice(text.indexOf("## Escalation")), /what follows a rejected demo/, "Escalation no longer sends what follows a rejected demo to the Project Manager when the Epic has no Owner");
});

void test("the Project Manager file says a Notice about an Epic with an Owner reaches it only when the Owner's pane was not running, that it then brings the Owner back and sends the Notice on to the Owner and decides nothing on that Epic (fac-as77.81.7, fac-as77.154.2)", () => {
	const text = flat(pm());
	assert.doesNotMatch(text, /You hear from an Epic Manager directly only when its Epic has no Owner/, "the Project Manager no longer hears from an Epic Manager only when its Epic has no Owner: the fallback Notice reaches it while an Owner's pane is down");
	assert.match(text, /A Notice about an Epic that has an Owner reaches you only when that Owner's pane was not running/, "the fallback is named: a Notice about an Epic with an Owner reaches the Project Manager only when the Owner's pane was not running");
	assert.match(text, /[Dd]ecide nothing on that Epic yourself/, "the Project Manager decides nothing on an Epic with an Owner whose Notice reached it in the fallback");
	assert.match(text, /bring its Owner back with `em <epic id>`/, "the Project Manager brings the Owner back with em <epic id>");
	assert.match(text, /reads the `epic-owner` label/, "em <epic id> reads the epic-owner label to restart the Owner");
	assert.match(text, /standing worktree/, "the restarted Owner stands on that Epic's standing worktree");
	assert.match(text, /Epic Manager's tab/, "the Owner comes back in its Epic Manager's tab, not a new tab");
	assert.match(text, /Owner's own last session/, "the restarted Owner resumes its own last session where one exists");
	assert.match(text, /send the Notice on to its Owner/, "the Project Manager sends the Notice on to the Owner once it runs again");
	assert.match(text, /pm-pane "<main checkout folder>" "<epic id>" eo/, "the forwarded Notice goes to the Owner's eo pane, the form that reaches an Owner from the Project Manager's pane");
	assert.match(text, /For an Epic with no Owner, on that Notice you decide/, "deciding what happens next stays scoped to an Epic with no Owner");
	assert.doesNotMatch(text, /For an Epic with an Owner, on that Notice you decide/, "the Project Manager decides no rework for an Epic with an Owner");

	assert.match(flat(gm()), /while its Owner's pane is down reaches/, "the GM file's account of an Epic Manager's reports carries the same fallback");
});

void test("the shared file gives the pm role routing new work and planning only an Epic with no Owner, and the node prompts leave closing a Bead to the Run or its Epic Manager (fac-as77.81.7)", () => {
	const sharedText = flat(shared());
	assert.match(sharedText, /`pm`: the Project Manager, which routes new work, plans only an Epic with no Owner and opens its Epics/, "the shared file's pm role routes new work and plans only an Epic with no Owner");
	assert.doesNotMatch(sharedText, /plans the project and opens its Epics/, "the shared file no longer says the Project Manager plans the project");

	for (const name of ["work.md", "task.md"]) {
		const prompt = flat(readFileSync(join(root, "prompts", name), "utf8"));
		assert.doesNotMatch(prompt, /the Project Manager closes it/, `prompts/${name} no longer leaves closing the Bead to the Project Manager`);
		assert.match(prompt, /the Run or its Epic Manager closes it/, `prompts/${name} leaves closing the Bead to the Run or its Epic Manager`);
	}
});

void test("no swept document leaves after-landing steps or the Workflow router to the Project Manager (fac-as77.81.7)", () => {
	for (const path of ["workflows/factory/factory-build/factory-build.yaml", "workflows/factory/factory-build-gated/factory-build-gated.yaml", "workflows/factory/NODES.md", "workflows/factory/README.md"]) {
		const doc = flat(readFileSync(join(root, path), "utf8"));
		assert.match(doc, /Epic Manager has steps after|steps the Epic Manager has after/, `${path} leaves after-landing steps to the Epic Manager`);
		assert.doesNotMatch(doc, /Project Manager has steps after|steps the Project Manager has after/, `${path} no longer leaves after-landing steps to the Project Manager`);
	}

	const agents = flat(readFileSync(join(root, "AGENTS.md"), "utf8"));
	assert.match(agents, /an Epic Manager reads that one to pick a Workflow/, "AGENTS.md says the Epic Manager reads the Workflow router");
	assert.doesNotMatch(agents, /a Project Manager reads that one to pick a Workflow/, "AGENTS.md no longer gives the router to the Project Manager");
});

void test("the Epic Owner settles clashes with another Owner between them and puts a clash to the Human as a Decision only when they cannot agree, and decides rework after a rejected demo or an ending without landing (fac-as77.81.7)", () => {
	const text = flat(eo());
	assert.match(text, /Clashes with another Epic Owner/, "the Epic Owner's file has its clash rule");
	assert.match(text, /settle.*directly with that Epic's Owner|settle it between/, "a clash is settled between the two Owners");
	assert.match(text, /[Pp]ut.*Human as a Decision only when.*cannot agree/, "only a clash the Owners cannot agree on reaches the Human, as a Decision");
	assert.match(text, /rejected demo/, "a rejected demo is covered");
	assert.match(text, /ended without landing/, "an ending without landing is covered");
	assert.match(text, /decide.*rework|rework.*decide/i, "the Epic Owner decides the rework");
	assert.match(text, /name.*next step.*Epic Manager|next step.*by Notice/, "the Epic Owner names the next step to its Epic Manager");
});

void test("GLOSSARY.md describes the four roles and the spec describes them too, with no sentence leaving a question from an Epic with an Owner to its Project Manager (fac-as77.81.7)", () => {
	assert.match(glossaryEntry("Epic Owner"), /answers its Epic Manager|decides.*rework/, "the Epic Owner entry gives the Owner the Epic Manager's questions and the rework");
	assert.match(glossaryEntry("Epic Owner"), /`eo` role's Chain/, "the Epic Owner entry puts the Owner on its own eo role's Chain");
	assert.doesNotMatch(glossaryEntry("Epic Owner"), /`pm` role's Chain/, "the Epic Owner entry no longer puts the Owner on the pm role's Chain");
	assert.match(glossaryEntry("Project Manager"), /routes each new Idea/, "the Project Manager entry routes new Ideas");
	assert.match(glossaryEntry("Project Manager"), /promotion|moving develop onto main/, "the Project Manager entry keeps promotion");
	assert.match(glossaryEntry("EM (Epic Manager)"), /decides nothing/, "the Epic Manager entry says it decides nothing");
	assert.match(glossaryEntry("EM (Epic Manager)"), /Epic Owner/, "the Epic Manager entry names its Epic Owner");
	assert.doesNotMatch(glossaryEntry("EM (Epic Manager)"), /asks its Project Manager what to do rather than deciding alone/, "the Epic Manager entry no longer sends its deferred child to the Project Manager unqualified");
	assert.match(glossaryEntry("GM"), /status check/, "the GM entry keeps the status-check limit on its summary");
	assert.match(glossaryEntry("Ask"), /Manager that owns/, "the Ask entry gives the answer to the Manager that owns the question");
	assert.doesNotMatch(glossaryEntry("Ask"), /answered until its Project Manager has acted/, "the Ask entry no longer makes every answer wait on the Project Manager");
	assert.doesNotMatch(glossaryEntry("Notice"), /a Run's one-line report to its Project Manager/, "the Notice entry no longer makes the Project Manager every Run's reader");
	assert.match(glossaryEntry("Epic"), /Epic Owner/, "the Epic entry names the Epic Owner a new Epic gets");

	const spec = designDocument();
	assert.match(spec, /[Ff]our Manager roles|[Ff]our roles/, "the spec describes the four roles");
	assert.match(spec, /Project Manager routes each new Idea/, "the spec gives routing to the Project Manager");
	assert.match(spec, /Epic Owner grills/, "the spec gives grilling to the Epic Owner");
	assert.match(spec, /Epic Manager decides nothing/, "the spec says the Epic Manager decides nothing");
	assert.doesNotMatch(spec, /sends its Project Manager one Notice with the Run id/, "the spec no longer sends an unlanded Run's facts to the Project Manager unqualified");
	assert.doesNotMatch(spec, /until the Project Manager's answer Notice arrives/, "the spec no longer waits on the Project Manager's answer unqualified");
	assert.doesNotMatch(spec, /asking its Project Manager about a deferred/, "the spec no longer asks the Project Manager about a deferred child unqualified");
});

void test("the GM file describes the quiet GM: the kept store, the catch-up report as status check and dispatch as core duty (fac-as77.125.6, fac-as77.154.2)", () => {
	const gmText = flat(gm());

	assert.match(gmText, /kept-for-catch-up store/, "the GM file names the kept-for-catch-up store");
	assert.match(gmText, /that report is the status check/, "the GM file makes the catch-up report the status check");
	assert.match(gmText, /[Dd]ispatch is a core duty/, "the GM file makes dispatch a core duty");
	assert.match(gmText, /at or above the priority floor/, "the GM file dispatches projects at or above the priority floor");
	assert.match(gmText, /not already in motion/, "the GM file dispatches only projects not already in motion");
	assert.match(gmText, /without asking each time/, "the GM file's dispatch asks nothing each time");
	assert.doesNotMatch(gmText, /are handed to it with the Human's next message, emptied as they are handed over, never delivered as Notices and never waking it/, "the GM file no longer hands work reaching main and requests over with the next message unconditionally");
	assert.doesNotMatch(gmText, /sets Managers going in that order on the Human's word/, "the GM file no longer waits for the Human's word for each dispatch");
});

void test("the Spec describes the quiet GM: the kept store, the one catch-up report and dispatch as core duty (fac-as77.125.6)", () => {
	const spec = designDocument();
	assert.match(spec, /kept-for-catch-up store/, "the Spec names the kept-for-catch-up store");
	assert.match(spec, /gm\.kept/, "the Spec names gm.kept beside the GM's Notice file");
	assert.match(spec, /gm-catchup/, "the Spec names bin/gm-catchup, which empties the kept store on a catch-up");
	assert.match(spec, /one catch-up report/, "the Spec gives one catch-up report when the person asks");
	assert.match(spec, /dispatch is core|Dispatch is core|core duty with no setting/, "the Spec makes dispatch core duty with no setting");
	assert.match(spec, /GM_NEW_QUESTION/, "the Spec names the shipped Profile's GM news keys");
	assert.match(spec, /Q7.*deferred|deferred.*Q7/, "the Spec records Q7 deferred where the on values are described");
	assert.match(spec, /not promised/, "the Spec promises no exactly-as-today behaviour for an on value");
	assert.doesNotMatch(spec, /delivers each real-time project event between the person's messages to the GM/, "the Spec no longer delivers every real-time project event to the GM between messages");
	assert.doesNotMatch(spec, /so the GM hears of a new question between the person's messages/, "the Spec no longer wakes the GM for every new question");
	assert.doesNotMatch(spec, /handed to it with the person's next message and emptied as they are handed over, never as Notices/, "the Spec no longer hands landings and requests over with the next message unconditionally");
});

/** The lines under one of map/paths.txt's two-space section headers, up to the next one. */
const mapSection = (name: string): Array<string> => {
	const lines = readFileSync(join(root, "map", "paths.txt"), "utf8").split("\n");
	const start = lines.findIndex((line) => line.startsWith(`  ${name} `));
	assert.ok(start >= 0, `map/paths.txt has the ${name} section`);
	const end = lines.findIndex((line, at) => at > start && /^ {2}\S/.test(line));

	return lines.slice(start + 1, end < 0 ? undefined : end);
};

void test("map/paths.txt lists bin/gm-catchup in the source bin/ section and gm-catchup.test.ts in the tests/ section (fac-as77.125.6)", () => {
	assert.ok(
		mapSection("bin/").some((line) => /^ {4}gm-catchup\s+—/.test(line)),
		"the source bin/ section lists gm-catchup, where report-pm and tell-pm stand",
	);
	assert.ok(
		mapSection("tests/").some((line) => /^ {4}gm-catchup\.test\.ts\s+—/.test(line)),
		"the tests/ section lists gm-catchup.test.ts",
	);
});

void test("map/paths.txt's tell-pm entry names --kept and that it is refused with --accumulated (fac-as77.125.6)", () => {
	const entry = mapSection("bin/").find((line) => /^ {4}tell-pm\s+—/.test(line));
	assert.ok(entry, "the source bin/ section lists tell-pm");
	assert.match(entry, /--kept/, "the tell-pm entry names --kept, which keeps a line in gm.kept for the catch-up");
	assert.match(entry, /--kept.*refused with --accumulated/, "the tell-pm entry says --kept is refused with --accumulated");
});

void test("map/paths.txt's tell-pm.test.ts entry names --kept and its refusal with --accumulated (fac-as77.125.6)", () => {
	const entry = mapSection("tests/").find((line) => /^ {4}tell-pm\.test\.ts\s+—/.test(line));
	assert.ok(entry, "the tests/ section lists tell-pm.test.ts");
	assert.match(entry, /--kept/, "the tell-pm.test.ts entry names --kept");
	assert.match(entry, /refusing --kept with --accumulated/, "the tell-pm.test.ts entry says --kept is refused with --accumulated");
});

void test("map/paths.txt's factory.test.ts entry states both routes for a new question and for stuck (fac-as77.125.6)", () => {
	const lines = readFileSync(join(root, "map", "paths.txt"), "utf8").split("\n");
	const entry = lines.find((line) => /^ {4}factory\.test\.ts\s+—/.test(line));
	assert.ok(entry, "the tests/ section lists factory.test.ts");
	assert.match(entry, /factory ask[^;]*GM_NEW_QUESTION[^;]*gm\.kept/, "the factory.test.ts entry says where GM_NEW_QUESTION sends a new question's line while off");
	assert.match(entry, /factory ask[^;]*GM's Notice file/, "the factory.test.ts entry says where GM_NEW_QUESTION sends a new question's line while on");
	assert.match(entry, /factory stuck[^;]*GM_STUCK/, "the factory.test.ts entry says GM_STUCK sends a stuck line");
	assert.doesNotMatch(entry, /writes one line naming the project and the new question to the GM's Notice file/, "the factory.test.ts entry no longer sends every new question's line to the GM's Notice file");
});

void test("the GM launcher's comments name the settings that send landings and requests to gm.accumulated (fac-as77.125.6)", () => {
	const gmLauncher = readFileSync(join(root, "project-manager", "gm"), "utf8");
	const opening = gmLauncher.slice(0, gmLauncher.indexOf("readlink -f"));
	assert.match(opening, /GM_REACHING_MAIN/, "project-manager/gm's opening comment names GM_REACHING_MAIN for work reaching main");
	assert.match(opening, /GM_PM_REQUEST/, "project-manager/gm's opening comment names GM_PM_REQUEST for requests between Project Managers");
	const accumulatedExport = gmLauncher.indexOf("FACTORY_ACCUMULATED_FILE=$HOME");
	assert.ok(accumulatedExport >= 0, "project-manager/gm exports FACTORY_ACCUMULATED_FILE");
	const exportComment = gmLauncher.slice(Math.max(0, accumulatedExport - 600), accumulatedExport);
	assert.match(exportComment, /GM_REACHING_MAIN/, "project-manager/gm's accumulated-file comment names GM_REACHING_MAIN");
	assert.match(exportComment, /GM_PM_REQUEST/, "project-manager/gm's accumulated-file comment names GM_PM_REQUEST");
	assert.doesNotMatch(opening, /Its accumulated events \(work reaching main, requests between Project Managers\) wait/, "project-manager/gm no longer waits every landing and request in gm.accumulated");

});

void test("the Notices extension's comment names the settings that send landings and requests to gm.accumulated (fac-as77.125.6)", () => {
	const notices = readFileSync(join(root, "project-manager", "notices.ts"), "utf8");
	const accumulatedStart = notices.indexOf("The GM's accumulated events lie");
	assert.ok(accumulatedStart >= 0, "project-manager/notices.ts describes the GM's accumulated events");
	const accumulatedComment = notices.slice(accumulatedStart, accumulatedStart + 1600);
	assert.match(accumulatedComment, /GM_REACHING_MAIN/, "project-manager/notices.ts names GM_REACHING_MAIN for work reaching main in gm.accumulated");
	assert.match(accumulatedComment, /GM_PM_REQUEST/, "project-manager/notices.ts names GM_PM_REQUEST for requests between Project Managers in gm.accumulated");
	assert.doesNotMatch(accumulatedComment, /work reaching main and requests between Project Managers, kept by bin\/factory and\s+bin\/report-pm through bin\/tell-pm --accumulated \(fac-as77\.31\.5\)/, "project-manager/notices.ts no longer keeps every landing and request in gm.accumulated");

});

void test("bin/factory's comments name the settings that route a new question and a work-reached-main line (fac-as77.125.6)", () => {
	const factory = readFileSync(join(root, "bin", "factory"), "utf8");
	const askCall = factory.indexOf("\n    kept_for_catchup = tell_gm_of_new_ask(record)");
	assert.ok(askCall >= 0, "bin/factory tells the GM of a new Ask at its call site");
	const askComment = factory.slice(Math.max(0, askCall - 600), askCall);
	assert.match(askComment, /GM_NEW_QUESTION/, "bin/factory's call-site comment names GM_NEW_QUESTION");
	assert.match(askComment, /gm\.kept|kept-for-catch-up/, "bin/factory's call-site comment names the kept store the line waits in while the setting is off");
	assert.doesNotMatch(factory, /The GM hears of the new question at once/, "bin/factory no longer hears of every new question at once");
	const factoryFlat = factory.replaceAll(/\s+/g, " ");
	assert.match(factoryFlat, /still leaves the GM its work-reached-main line where the landing is on main/, "bin/factory's module docstring leaves the GM its work-reached-main line where the landing is on main");
	assert.match(factoryFlat, /goes in `gm\.accumulated` while `GM_REACHING_MAIN` is on and in the kept store while it is off/, "bin/factory's module docstring names both stores for the work-reached-main line");
	assert.doesNotMatch(factory, /tells the GM the work reached main where the landing is on main/, "bin/factory's module docstring no longer tells the GM of every landing on main");
});

void test("the glossary's Ask entry says an Ask is done once its Manager runs factory acted, and the shared file carries the acted-on comment, --close, --all and the close notice where a Manager reads them (fac-as77.126.3, fac-as77.154.2)", () => {
	const entry = glossaryEntry("Ask");

	assert.match(entry, /open while its Bead carries `waiting-on-human`, answered once `factory answer` swaps that label for `answered`, and done once[^.]*runs `factory acted <bead id>`/, "the Ask entry states the one lifecycle, ending with factory acted");
	const sharedText = flat(shared());
	assert.match(sharedText, /`factory acted <bead id>`[^.]*`Acted on <the answer's date>'s answer, <now>` comment/, "the shared file describes the acted-on comment factory acted writes");
	assert.match(sharedText, /Add `--close "<reason>"`/, "the shared file names --close on factory acted");
	assert.match(sharedText, /`--all` when/, "the shared file names --all on factory acted");
	assert.match(sharedText, /close the Bead with `bd close`[^.]*names `factory acted <bead id>`/, "the shared file describes the close notice a Manager meets in its own pane");
});

void test("map/paths.txt describes factory acted with its acted-on comment, --close and --all, and the close notice (fac-as77.126.3)", () => {
	const lines = readFileSync(join(root, "map/paths.txt"), "utf8").split("\n");

	const factoryEntry = pathsEntryFor(lines, "factory  — Puts an Ask");
	assert.match(factoryEntry, /factory acted \[--all\] <bead id>/, "the map's factory entry names factory acted with --all");
	assert.match(factoryEntry, /Acted on/, "the map's factory entry describes the acted-on comment");
	assert.match(factoryEntry, /--close/, "the map's factory entry names --close");
	const reminderEntry = pathsEntryFor(lines, "ask-reminder.ts  —");
	assert.match(reminderEntry, /factory acted <bead id>/, "the map's ask-reminder entry describes the close notice naming factory acted");
	assert.doesNotMatch(factoryEntry, /bd label remove/, "the map's factory entry sends no Manager to remove the answered label by hand");
});

void test("the Epic Manager adopts or resumes a Run that failed for a known machine reason at once, once per Run, without asking its Epic Owner or its Project Manager, and sends a second failure and every other ending on as before (fac-as77.104.6)", () => {
	const text = flat(em());
	assert.match(text, /A first failure for a known machine reason is the exception, and yours to act on at once/, "a first known machine failure is the Epic Manager's to act on at once");
	assert.match(text, /adopt or resume it at once, once per Run, without asking your Epic Owner — your Project Manager when this Epic has no Owner/, "it is adopted or resumed at once, once per Run, without asking its Epic Owner, its Project Manager when the Epic has no Owner");
	assert.match(text, /with the Run's own recorded inputs: the same Workflow message and the same `check_command` the Bead records/, "the adoption or resume uses the Run's own recorded inputs");
	assert.match(text, /Resume it with `archon workflow resume <run id> --detach` when the failed node is past the work node — a check that died waiting for a slot, or a provider timeout in a later node — since a resume skips the completed nodes and keeps the Run's inputs/, "a resume is named for a failure past the work node, which skips the completed nodes");
	assert.match(text, /adopt it with the adopting command below when the failed node is the work node itself — a work node that timed out after committing, or a provider timeout while it worked — since adoption starts a new pass on that branch with the work agent told it is a second pass/, "an adoption is named for a failure in the work node itself, which starts a new pass on that branch");
	assert.match(text, /Tell each reason from the Run's record, with `archon workflow get <run id>` and its logs/, "each reason is told from the Run's record");
	assert.match(text, /a work node that timed out after committing — the work node timed out with its work committed on the Run's branch, which differs from its base/, "a work node timed out after committing is told by the timeout with the work committed on a branch differing from its base");
	assert.match(text, /a check that died waiting for a full-check slot — the `full-check-events` in the Run's artifacts hold a `waiting` line and an `ended` line stopped while waiting, and the check's last line says it stopped while waiting for a slot/, "a check that died waiting for a slot is told by its full-check-events and its last line");
	assert.match(text, /a provider timeout — the failed node's record names a provider timeout/, "a provider timeout is told by the failed node's record naming it");
	assert.match(text, /Every other ending still goes to your Epic Owner first — your Project Manager when this Epic has no Owner — such as a review that withheld approval or a landing that was refused/, "every other ending still goes to its Epic Owner first, its Project Manager when the Epic has no Owner");
	assert.match(text, /A pass your Epic Owner named — your Project Manager when this Epic has no Owner — counts as a new Run for this rule, so its first failure for a known machine reason is adopted or resumed at once/, "a pass its Epic Owner named counts as a new Run, so its first known machine failure is adopted or resumed at once");
	assert.match(text, /A pass you started for a known machine failure does not count as a new Run: its ending is that Run's second failure/, "a pass started for a known machine failure does not count as a new Run, so its ending is that Run's second failure");
	assert.match(text, /A second failure of that Run, the adopted or resumed pass ending without landing again for a machine reason or any other, goes to your Epic Owner the same way/, "a second failure of that Run goes to its Epic Owner, its Project Manager when the Epic has no Owner");
	assert.match(text, /that second pass is a new Run like any other, so if it too ends without landing apart from a first known machine failure, which the paragraph above adopts or resumes at once, an Epic Manager records it and sends its Epic Owner one Notice again/, "an adopted second pass that ends without landing sends its Epic Owner one Notice again, apart from a first known machine failure, which is adopted or resumed at once");
	assert.doesNotMatch(text, /what to do after a Run ended without landing — to your Epic Owner by Notice, to your Project Manager when this Epic has no Owner, then wait/, "the opening no longer sends every ending without landing to its Epic Owner unqualified");
});

void test("map/paths.txt describes the Epic Manager file and this test with the known-machine-failure exception, not the unqualified rule (fac-as77.104.6)", () => {
	const lines = readFileSync(join(root, "map", "paths.txt"), "utf8").split("\n");

	assert.match(pathsEntryFor(lines, "eo.md  —"), /deciding rework after a rejected demo or an ending without landing its Epic Manager sends it/, "the Epic Owner map entry decides rework only after an ending without landing its Epic Manager sends it");

	const entries: Array<[string, string]> = [
		["manager-instructions.test.ts", pathsEntryFor(lines, "manager-instructions.test.ts  —")],
		["em.md", pathsEntryFor(lines, "em.md  —")],
	];

	for (const [heading, entryText] of entries) {
		assert.match(entryText, /apart from a first known machine failure/, `${heading} map entry carries the known-machine-failure exception`);
		assert.match(entryText, /adopts or resumes at once, once per Run/, `${heading} map entry says the failure is adopted or resumed at once, once per Run`);
		assert.match(entryText, /fac-as77\.104\.6/, `${heading} map entry names fac-as77.104.6`);
		assert.doesNotMatch(entryText, /ending without landing to its Epic Owner, its Project Manager when the Epic has no Owner(, then waits)?[;)]/, `${heading} map entry no longer sends every ending without landing on unqualified`);
	}

	const emEntry = pathsEntryFor(lines, "em.md  —");
	assert.match(emEntry, /the four Notices it sends/, "the Epic Manager map entry counts the four Notices it sends");
	assert.doesNotMatch(emEntry, /the three Notices it sends/, "the Epic Manager map entry no longer counts three Notices");
});

void test("the Epic Owner, Epic Manager, Project Manager, GM, Spec and glossary carry the same known-machine-failure exception, so no document still sends every ending without landing to its Epic Owner or Project Manager unqualified (fac-as77.104.6)", () => {
	const epicOwner = flat(eo());
	assert.match(epicOwner, /apart from a first failure for a known machine reason \(a work node that timed out after committing, a check that died waiting for a full-check slot, a provider timeout\), which it adopts or resumes at once without asking you, once per Run/, "the Epic Owner hears nothing of a first known machine failure, which its Epic Manager adopts or resumes at once");
	assert.match(epicOwner, /A second failure of that Run comes to you the same way/, "a second failure of that Run goes to its Epic Owner");

	const projectManager = flat(pm());
	assert.match(projectManager, /apart from a first failure for a known machine reason, which it adopts or resumes at once, once per Run, without asking its Epic Owner or you/, "the Project Manager file carries the exception for an Epic with no Owner");
	assert.match(projectManager, /when a Bead's Run ended without landing apart from a first known machine failure its Epic Manager adopts or resumes at once, once per Run — a second failure of that Run is this case — or when a Bead's Run landed but its ending Notice says the spec review left notes on the Bead/, "the Project Manager still hears of a second failure, and of every other ending, for an Epic with no Owner");

	assert.match(flat(gm()), /apart from a first known machine failure it adopts or resumes at once, once per Run, without asking its Owner — a second failure of that Run reports back to its Owner the same way/, "the GM file carries the same exception");

	const spec = designDocument();
	assert.match(spec, /apart from a first failure for a known machine reason, which it adopts or resumes at once, once per Run, without asking either/, "the Spec's Epic Manager entry carries the exception");
	assert.match(spec, /a check that died waiting for a full-check slot/, "the Spec names how a check that died waiting for a slot is told");
	assert.doesNotMatch(spec, /When a Bead's Run ends without landing, the Epic Manager records the Run on its Bead, sends its Epic Owner one Notice with the Run id, the Bead, the Workflow, the node where the Run ended, the withheld findings or the failing check, and the branch and worktree state — its Project Manager instead when its Epic has no Owner — and ends its turn, then waits\./, "the Spec no longer sends every ending without landing to its Epic Owner unqualified");

	assert.match(glossaryEntry("EM (Epic Manager)"), /apart from a first known machine failure, which it adopts or resumes itself/, "the glossary's Epic Manager entry carries the known-machine-failure exception");
	assert.match(flat(em()), /adopt or resume it at once, once per Run, without asking your Epic Owner/, "the Epic Manager file carries the same exception the glossary entry states");
});

void test("the Spec excepts a landed Run with spec review notes from needing nothing and from leaving only cleanup, as em.md step 9 does (fac-as77.47.2)", () => {
	const spec = flat(readFileSync(join(root, "2026-10-16-factory-stack.md"), "utf8"));
	assert.match(spec, /a Notice for a Run whose ending its Bead already records needs nothing \(`fac-c94`\) — except a landed Run whose Notice says the spec review left notes on its Bead, which the Epic Manager passes on to its Epic Owner first, to its Project Manager when the Epic has no Owner/, "the Spec excepts a landed Run with notes from a Notice needing nothing, and has the Epic Manager pass it on first");
	assert.match(spec, /except that when the landed Run's ending Notice says the spec review left notes on its Bead, the Epic Manager first passes that Notice on to its Epic Owner — to its Project Manager when the Epic has no Owner — and then carries on without waiting for an answer, whether the Run closed the Bead or its `after-landing` label kept it open/, "the Spec's landed Run sentence excepts a landing with notes, in step 9's words");
	assert.doesNotMatch(spec, /ending its Bead already records needs nothing \(`fac-c94`\)\./, "the Spec no longer says such a Notice needs nothing without the notes exception");
	assert.doesNotMatch(spec, /with only the Run's worktree to remove and the next ready Bead to take\./, "the Spec no longer says a landed Run leaves only cleanup and the next ready Bead without the notes exception");
});

void test("every Manager file that starts or resumes a Run says what a queued start does at the Mac's building cap (fac-as77.105.1)", () => {
	const files: Array<[string, string]> = [
		["instructions.md (Project Manager)", pm()],
		["eo.md (Epic Owner)", eo()],
		["em.md (Epic Manager)", em()],
	];

	for (const [name, text] of files) {
		const flatText = flat(text);
		assert.match(flatText, /MAX_RUNS/, `${name} names the Profile's MAX_RUNS cap`);
		assert.match(flatText, /naming the Run id/, `${name} says the holder names the Run id once a queued start begins`);
		assert.match(flatText, /queued/, `${name} says a start at the cap is queued`);
		assert.match(flatText, /detached holder/, `${name} says a detached holder starts it by itself`);
		assert.match(flatText, /slot lock/, `${name} says the holder runs the call under a slot lock`);
		assert.match(flatText, /returns/, `${name} says what the call returns`);
		assert.match(flatText, /names the holder's log/, `${name} says the line names the holder's log`);
		assert.match(flatText, /removes once Archon accepted the call/, `${name} says the holder removes its log once Archon accepted the call`);
		assert.match(flatText, /keeps only when Archon refused it/, `${name} says the log stays only when Archon refused it`);
		assert.match(flatText, /Notice .* names/, `${name} says a Notice names the refusal and the log`);
	}
});

void test("the shared file teaches a Manager to size a call before absorbing it, states that a file or diff opened reaches it whole and other output is capped at 16KB, queries a stored result by matched lines, and sends judgement over a whole oversized result to a Scout (fac-as77.130.3, fac-as77.154.1)", () => {
	const text = flat(shared());
	assert.match(text, /Before a call whose output may exceed the 16KB tool-result cap, size it cheaply first/, "a Manager sizes a call cheaply before running it when its output may exceed the 16KB cap");
	assert.match(text, /a byte count, a line count, or a diff summary/, "sizing cheaply means a byte count, a line count, or a diff summary");
	assert.match(text, /A file or diff you open reaches you whole, up to pi's own 50KB limit/, "a file or diff a Manager opens reaches it whole up to pi's own 50KB limit");
	assert.match(text, /Any other tool result over 16KB is stored whole/, "any other result over 16KB is stored whole");
	assert.match(text, /preview inside 16KB/, "other output over the cap arrives as a preview inside 16KB");
	assert.match(text, /Opening the stored file brings it whole, up to 50KB/, "opening a stored file brings it whole up to 50KB");
	assert.doesNotMatch(text, /reading the whole file back in/, "the shared file no longer advises against reading a stored file back in whole");
	assert.match(text, /query the stored file by matched lines, counts, and first or last lines/, "specific lines are queried from the stored file by matched lines, counts, and first or last lines");
	assert.match(text, /When judgement over a whole oversized result is needed/, "judgement over a whole oversized result is named as its own case");
	assert.match(text, /delegate that reading to a Scout with a stated question and the report shape you need/, "that reading is delegated to a Scout given a stated question and report shape");
	assert.match(text, /a synthesis over the whole result belongs to a Scout/, "a synthesis over the whole result belongs to a Scout, not to reading the whole result in the Manager's own context");
});

void test("the shared file states the bd prime memory shape, its stopgap cap, and consolidation upkeep (fac-as77.130.3)", () => {
	const text = flat(shared());
	assert.match(text, /at session start.*capped always-on core of standing rules in full plus the keys of every other memory as an index/s, "at session start bd prime injects a capped always-on core of standing rules in full plus the keys of every other memory as an index");
	assert.match(text, /after a compaction.*workflow text only.*no memories/s, "after a compaction bd prime injects the workflow text only and no memories");
	assert.match(text, /recall.*in full.*`bd memories <keyword>`/, "full memory text is recalled with bd memories <keyword>");
	assert.match(text, /20,000 memory characters/, "the stopgap cap is stated as 20,000 memory characters");
	assert.match(text, /until the tiered selection lands upstream/, "the stopgap cap holds until the tiered selection lands upstream");
	assert.match(text, /merge duplicates/, "consolidation upkeep merges duplicates");
	assert.match(text, /supersede replaced lessons in place under their existing key/, "consolidation supersedes replaced lessons in place under their existing key");
	assert.match(text, /forget spent dated one-off notes/, "consolidation forgets spent dated one-off notes");
});

void test("the GM file states the shipped defaults for the four kinds of news, so a Profile naming none still routes each kind (fac-as77.154.2)", () => {
	const text = flat(gm());
	assert.match(text, /The first three ship off and requests ship on/, "the GM file states the first three kinds ship off and requests ship on");
	assert.match(text, /a Profile naming none of the keys gets those shipped defaults/, "the GM file states a Profile naming none of the keys gets the shipped defaults");
});

void test("the glossary's opening line says each entry is two or three sentences and detail goes in the design document (fac-as77.154.2)", () => {
	const glossary = readFileSync(join(root, "GLOSSARY.md"), "utf8");
	const opening = glossary.split("\n").find((line) => line !== "" && !line.startsWith("#"));
	assert.ok(opening, "the glossary has an opening line");
	assert.match(opening, /two or three sentences/, "the opening line says each entry is two or three sentences");
	assert.match(opening, /design document/, "the opening line names the design document as the place for detail");
});

void test("the glossary keeps its list of words the Factory does not use (fac-as77.154.2)", () => {
	const glossary = readFileSync(join(root, "GLOSSARY.md"), "utf8");
	assert.match(glossary, /^## Words this Factory does not use$/m, "the glossary keeps its list of words the Factory does not use");
});

void test("the design document states the live page's data moves no project until the person taps (fac-as77.154.2)", () => {
	assert.match(designDocument(), /Building the data sends nothing and starts nothing; a project moves only when the person taps/, "the Spec says building the live page's data sends and starts nothing and a project moves only on a tap");
});

void test("the design document states the shared install: the helper, where installs stand and what rekeying removes (fac-as77.154.2)", () => {
	assert.match(designDocument(), /`bin\/shared-deps`/, "the Spec describes bin/shared-deps, the shared-install helper");
	assert.match(designDocument(), /git common directory/, "the Spec says a shared install stands under the git common directory");
	assert.match(designDocument(), /never the install it pointed at/, "the Spec says rekeying removes the link, never the install it pointed at");
});

void test("the design document states the labels that record an epic review's approval and an Epic landed on develop (fac-as77.154.2)", () => {
	assert.match(designDocument(), /carried-on-develop/, "the Spec names the carried-on-develop label for an Epic landed on develop");
	assert.match(designDocument(), /epic-review-approved:<head>/, "the Spec names the epic-review-approved label recording the approved head");
	assert.match(designDocument(), /epic-review-approved-on:<base branch>:<head>/, "the Spec names the approval label recording the base judged");
	assert.match(designDocument(), /The epic review's approval is recorded as the `epic-review-approved:<head>` label/, "the Spec names the epic review as the subject whose approval the label records (fac-as77.154.2)");
	assert.doesNotMatch(designDocument(), /Its approval is recorded as the `epic-review-approved:<head>` label/, "the Spec no longer leaves Its approval to read as the promotion's (fac-as77.154.2)");
});

void test("the design document states what factory land refuses (fac-as77.154.2)", () => {
	assert.match(designDocument(), /review has not approved this head/, "the Spec gives the refusal sentence for a head no review approved");
	assert.match(designDocument(), /refuses an Epic with an open Ask on itself or a Bead under it/, "the Spec says factory land refuses an Epic with an open Ask on itself or a Bead under it");
});

void test("the design document states the Run queue: its folder, its dead entries, its priority fallback and a resumed Run's Bead (fac-as77.154.2)", () => {
	assert.match(designDocument(), /~\/.local\/share\/factory\/run-queue/, "the Spec names the run queue folder");
	assert.match(designDocument(), /queue entry whose holder has died is removed by the next holder/, "the Spec says a dead holder's queue entry is removed by the next holder");
	assert.match(designDocument(), /counts as P2/, "the Spec says a Bead bd cannot answer for counts as P2 in the run queue");
	assert.match(designDocument(), /resumed Run's Bead is read from the message it was started with/, "the Spec says a resumed Run's Bead is read from its starting message");
});

void test("the design document states why a gate answer needs no Run slot (fac-as77.154.2)", () => {
	assert.match(designDocument(), /an answer is never queued, because what follows a gate is the landing, whose check already holds a full-check slot/, "the Spec says a gate answer needs no Run slot because the landing's check holds a full-check slot (fac-as77.154.2)");
});

void test("the design document states why the word is Ask (fac-as77.154.2)", () => {
	assert.match(designDocument(), /The word is Ask, not inbox/, "the Spec says the word is Ask, not inbox");
});

void test("the design document states which Asks factory asks lists (fac-as77.154.2)", () => {
	assert.match(designDocument(), /lists every Ask on the Mac, whatever its Bead's status, so archon-bar, Heeler and the pane show the same ones/, "the Spec says factory asks lists every Ask whatever its Bead's status, so every screen shows the same ones (fac-as77.154.2)");
});

void test("the design document states the GM's grants and their Decided list (fac-as77.154.2)", () => {
	assert.match(designDocument(), /Decided list beside.*grants.*with what, when, why and the undo/, "the Spec describes the Decided list beside the grants");
});

void test("the design document states that no setting turns off the GM's catch-up report (fac-as77.154.2)", () => {
	assert.match(designDocument(), /with no setting able to turn that report off/, "the Spec says no setting turns the GM's catch-up report off (fac-as77.154.2)");
});

void test("the design document states the priority floor and the report held below it (fac-as77.154.2)", () => {
	assert.match(designDocument(), /`<pane>\.held`/, "the Spec names the held Notice file beside a pane's Notice file");
	assert.match(designDocument(), /What the person types, the person's answers and the ending of a Run already started still reach a Manager below the floor/, "the Spec says what still reaches a Manager below the priority floor (fac-as77.154.2)");
	assert.match(designDocument(), /The floor covers whole projects, never single Beads/, "the Spec says the floor covers whole projects, never single Beads (fac-as77.154.2)");
});

void test("the design document states why a landing branch follows another and what a project naming none gets (fac-as77.154.2)", () => {
	assert.match(designDocument(), /so a landing branch can follow a shared branch nobody here may move, and every Epic begins from current work/, "the Spec says why a followed branch exists: every Epic begins from current work, and a landing branch can follow a shared branch nobody here may move (fac-as77.154.2)");
	assert.match(designDocument(), /A project that names no followed branch cuts its Epics exactly as it did before/, "the Spec says a project naming no followed branch cuts its Epics exactly as before (fac-as77.154.2)");
});

void test("the design document states what the peer link needs (fac-as77.154.2)", () => {
	assert.match(designDocument(), /not the same Factory version on both Macs, and nothing is sent when the peer Mac is not ready/, "the Spec says the peer link needs no common Factory version and sends nothing when the peer is not ready (fac-as77.154.2)");
});

void test("the design document states where an Epic Manager runs for an Epic with no Owner (fac-as77.154.2)", () => {
	assert.match(designDocument(), /for an Epic opened before Owners existed it runs in its own tab beside the project's Project Manager/, "the Spec says where an Epic Manager runs for an Epic opened before Owners existed (fac-as77.154.2)");
});
