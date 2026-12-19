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
	assert.match(text, /From Idea to Beads/, "Ideas to Beads");
	assert.match(text, /ownership statement/, "the ownership statement");
	assert.match(text, /Opening an Epic Manager/, "opening Epic Managers");
	assert.match(text, /factory-epic-review/, "the Epic review, named by its one command");
	assert.match(text, /factory-research/, "Research, named by its one command");
	assert.match(text, /## Decisions|Decisions/, "Decisions");
	assert.doesNotMatch(text, /Building the Beads/, "the PM file carries no building steps");
	assert.doesNotMatch(text, /Clean up the Run/, "the PM file carries no Run cleanup step");
	assert.doesNotMatch(text, /Writing Workflows/, "the PM file carries no Workflow guide");
	assert.match(text, /You write Specs, Beads, the project's `GLOSSARY\.md` and its ADRs\./, "the PM writes Specs, Beads, the glossary and ADRs");
	assert.doesNotMatch(text, /You write Specs, Beads, Workflows/, "the PM does not write Workflows; that is the Epic Manager's work");
});

void test("the Project Manager file sends the GM a stuck event by factory stuck, and leaves out of work to the end-of-turn check", () => {
	const text = flat(pm());
	assert.match(text, /waits on something outside itself/, "the stuck event is for a wait on something outside the project");
	assert.match(text, /sign-in/, "the examples name a sign-in");
	assert.match(text, /the other Mac/, "the examples name the other Mac");
	assert.match(text, /another project's release/, "the examples name another project's release");
	assert.match(text, /`factory stuck "<what the project waits on>"`/, "the one named command that sends it is factory stuck");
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

void test("the Epic Owner's instructions say it starts the final review on its Epic with its landing target, reads its Notice, and tells its Project Manager only that the Epic landed (fac-as77.81.6)", () => {
	const text = flat(eo());

	assert.match(text, /start the `factory-epic-review` Workflow on this Epic with this Epic's landing target as its base/, "the Epic Owner starts factory-epic-review on its Epic with its landing target");
	assert.match(text, /`archon workflow run factory-epic-review --from <epic branch> --base <landing target> \[--input check_command='<command>'\] --detach "\$FACTORY_PM_AGENT · <epic id>"`/, "the Epic Owner's instructions name the one command that starts the review from its branch against that base, with its own pane and the Epic id as the Run's message, so the review reads the Epic and its Notice returns to the Owner");
	assert.match(text, /read the review's Notice when it ends/, "the Epic Owner reads the review's Notice when the review ends");
	assert.match(text, /tell your Project Manager only that this Epic landed/, "the Epic Owner tells its Project Manager only that the Epic landed");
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
	assert.match(text, /ready to land/, "the Epic ready-to-land Notice to its Project Manager");
	assert.match(text, /Epic itself is wrong/, "the Epic-itself-is-wrong Notice to its Project Manager");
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

void test("the GM file holds only Mac-wide work and reads no Runs or pieces", () => {
	const text = flat(gm());
	assert.match(text, /What the person must see is what waits on them/, "the GM's own list of what the person must see, which the shared file does not give");
	assert.match(text, /roadmap/, "the roadmap");
	assert.match(text, /route an idea/i, "routing Ideas");
	assert.match(text, /gm-council/, "councils");
	assert.match(text, /each time you are prompted/, "a fresh read of the board on each prompt");
	assert.doesNotMatch(text, /archon workflow runs/, "the GM reads no Runs");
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

void test("the Project Manager file says the never-start-a-building-Run rule, its two exceptions and the lone fix once each, in Opening an Epic Manager", () => {
	const text = flat(pm());
	assert.equal(text.match(/never start a building Run yourself/g)?.length ?? 0, 1, "the never-start rule is said once");
	assert.equal(text.match(/background research Run \(`factory-research`\)/g)?.length ?? 0, 1, "the research exception is said once");
	assert.equal(text.match(/`factory-epic-review` when an Epic is ready to land/g)?.length ?? 0, 1, "the epic-review exception is said once, in Opening an Epic Manager");
	assert.equal(text.match(/A lone fix is an Epic of one Bead/g)?.length ?? 0, 1, "a lone fix as an Epic of one Bead is said once");
	const opening = text.slice(text.indexOf("Opening an Epic Manager"), text.indexOf("Landing an Epic"));
	assert.match(opening, /You never start a building Run yourself/, "the rule stands in the section whose subject it is");
	assert.match(opening, /background research Run \(`factory-research`\)/, "the research exception stands with the rule");
	assert.match(opening, /`factory-epic-review` when an Epic is ready to land/, "the epic-review exception stands with the rule");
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

void test("the Epic Manager file carries the escalation rule", () => {
	const text = flat(em());
	assert.match(text, /settle anything that leaves the Spec's promises unchanged/i, "the escalation rule: settle what leaves the Spec's promises unchanged");
	assert.match(text, /escalate.*change to the Spec/i, "the escalation rule: escalate a change to the Spec");
	assert.match(text, /Epic's scope/, "the escalation rule: escalate a change to the Epic's scope");
	assert.match(text, /another Epic/, "the escalation rule: escalate a change to another Epic");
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
	const spec = flat(readFileSync(join(root, "2026-10-16-factory-stack.md"), "utf8"));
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

void test("the Project Manager file says its words to the Human are this project's planning, and a rundown of Epic Managers' building comes only on a status check the Human asks for (fac-as77.81.1)", () => {
	const text = flat(pm());
	assert.match(text, /You speak to the Human about this project's planning: its Ideas, Specs and Beads/, "the Project Manager's own words cover this project's planning");
	assert.match(text, /send no line calling their Runs still running or done/, "the Project Manager sends no still-running or done line about Epic Managers' building");
	assert.match(text, /a rundown gathering that building up comes only when the Human asks for a status check/, "a rundown of lower building comes only when the Human asks for a status check");
});

void test("the Epic Manager file says its words to the Human stay inside its own Epic, with no still-running or done lines about other work (fac-as77.81.1)", () => {
	const text = flat(em());
	assert.match(text, /Your words to the Human stay inside this Epic: its Beads' gates and the choices a landed Run leaves you\./, "the Epic Manager's own words stay inside its Epic");
	assert.match(text, /get no line from you calling it still running or done/, "the Epic Manager sends no still-running or done line about another Epic's or its Project Manager's work");
});

void test("the Spec states the who-speaks-about-what rule for the Project Manager and the GM (fac-as77.81.1)", () => {
	const spec = flat(readFileSync(join(root, "2026-10-16-factory-stack.md"), "utf8"));
	assert.match(spec, /Each Manager speaks to the Human only about what it owns/, "the Spec states that each Manager speaks to the Human only about what it owns");
	assert.match(spec, /no Manager sends "still running" or "done" lines about work another agent owns/, "the Spec states the still-running and done line ban");
	assert.match(spec, /the Project Manager sums up its project, and the GM every project, only when the Human asks for a status check/, "the Spec states the status-check limit on both summaries");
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
