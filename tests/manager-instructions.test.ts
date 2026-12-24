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

void test("the Epic Owner's instructions say it starts the final review on its Epic with its landing target, reads a withheld review's Notice, and leaves the Notice of a landed Epic to its Project Manager (fac-as77.81.6, fac-as77.81.8)", () => {
	const text = flat(eo());

	assert.match(text, /start the `factory-epic-review` Workflow on this Epic with this Epic's landing target as its base/, "the Epic Owner starts factory-epic-review on its Epic with its landing target");
	assert.match(text, /`archon workflow run factory-epic-review --from <epic branch> --base <landing target> \[--input check_command='<command>'\] --detach "\$FACTORY_PM_AGENT · <epic id>"`/, "the Epic Owner's instructions name the one command that starts the review from its branch against that base, with its own pane and the Epic id as the Run's message, so the review reads the Epic and its Notice returns to the Owner");
	assert.match(text, /read the review's Notice when it ends, if it withheld approval/, "the Epic Owner reads a withheld review's Notice when the review ends");
	assert.match(text, /`bin\/finish` leaves it in your Project Manager's pane, and your Project Manager finishes any step the landing could not finish/, "the Project Manager receives the landed Epic's Notice and finishes the steps it names (fac-as77.81.8)");
	assert.match(text, /Do not send your Project Manager a Notice that this Epic landed/, "the Epic Owner sends no landed Notice itself");
	assert.doesNotMatch(text, /tell your Project Manager only that this Epic landed/, "the old sentence is gone");
});

void test("the Project Manager and Epic Owner instructions say what happens when factory land starts the resolver instead of landing the Epic (fac-as77.92.2)", () => {
	const projectManager = flat(pm());
	const owner = flat(eo());

	assert.match(projectManager, /hears from it only when it withholds approval or when it lands nothing because `factory land` started the `factory-resolver` Workflow/, "the Project Manager file no longer says an Epic Owner hears from a review only on a withheld approval: a review that lands nothing because the resolver started also reaches the Owner");
	assert.match(projectManager, /you hear of that Owner's Epic only that it landed, from the epic review's own Notice or from a resolver's Notice that lands it, apart from the resolver's own Notices, which reach you on every ending/, "the Project Manager file names the resolver's Notices among what reaches it about an Epic with an Owner");
	assert.match(projectManager, /start no fresh epic review and merge nothing by hand, and wait for the resolver's Notice/, "the Project Manager waits for the resolver when factory land starts it instead of restarting the review or merging by hand");
	assert.match(projectManager, /`bin\/finish` leaves every `factory-resolver` Notice in your pane/, "the Project Manager file says every resolver Notice reaches the Project Manager");
	assert.match(projectManager, /When it landed the Epic, finish each step its landing line names/, "the Project Manager finishes the steps a landing through the resolver names, as for a landed epic review");
	assert.match(projectManager, /When it put one decision Ask on the Epic because the two changes want opposite behaviour, leave the Ask to wait for the Human's answer through the GM and start nothing/, "a decision Ask from the resolver waits on the Human and starts nothing");
	assert.match(projectManager, /Once the Human has answered it, run `factory land <epic id> --onto <destination>` again/, "once the Human answers the resolver's decision Ask, factory land runs again on that Epic so the fresh resolver settles the clash the way the person answered");
	assert.match(projectManager, /When its review withheld approval, the findings stand on the Epic and no branch has moved: send the findings to the Epic's Owner as a Notice for rework where it has one/, "a withheld resolver's findings, which stand on the Epic, go to the Epic's Owner for rework where the Epic has one");
	assert.match(projectManager, /When it failed any other way, read the failure from its Notice and the Run the Notice names/, "a resolver that failed any other way is read from its Notice and Run, the record that ending leaves");
	assert.match(projectManager, /only some failures also leave a comment on the Epic/, "the Project Manager file does not send it to findings on the Epic for every failure");
	assert.match(projectManager, /no branch has moved unless the failure came after `approve-epic` put the resolution on the Epic branch/, "the Project Manager file names the exception where a failure after the approval moved leaves the Epic branch at the resolved head");
	assert.doesNotMatch(projectManager, /the findings or the failure stand on the Epic and both branches stand as they were/, "the Project Manager file no longer claims every failure's findings stand on the Epic with both branches unmoved");
	assert.match(owner, /read the review's Notice when it ends, if it withheld approval or if it landed nothing because `factory land` started the `factory-resolver` Workflow/, "the Epic Owner reads a review's Notice when the resolver started as well as when it withheld approval");
	assert.match(owner, /start no fresh review and merge nothing by hand/, "the Epic Owner waits for the resolver instead of restarting the review or merging by hand");
	assert.match(owner, /A resolver's own Notice never reaches you: `bin\/finish` leaves every `factory-resolver` Notice in your Project Manager's pane/, "the Epic Owner file says no resolver Notice reaches it, on any ending");
	assert.match(owner, /When your Project Manager sends you a resolver's withheld findings from the Epic, send them to your Epic Manager as a Notice for rework/, "the Epic Owner sends a withheld resolution's findings to its Epic Manager for rework");
	assert.match(owner, /When your Project Manager sends you a resolver failure that is not withheld findings on the Epic, read the failure from the Notice and Run your Project Manager sends you, not from the Epic/, "the Epic Owner reads a resolver failure that left no withheld findings from the Notice and Run, not from the Epic");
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

void test("the Project Manager file says a Notice about an Epic with an Owner reaches it only when the Owner's pane was not running, that it then brings the Owner back and sends the Notice on to the Owner and decides nothing on that Epic, and the glossary's Project Manager entry agrees (fac-as77.81.7)", () => {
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

	const glossary = flat(readFileSync(join(root, "GLOSSARY.md"), "utf8"));
	const pmStart = glossary.indexOf("- **Project Manager**");
	assert.ok(pmStart >= 0, "GLOSSARY.md has a Project Manager entry");
	const pmNext = glossary.indexOf("- **", pmStart + 1);
	const pmEntry = glossary.slice(pmStart, pmNext < 0 ? undefined : pmNext);
	assert.match(pmEntry, /Owner's pane was not running/, "the glossary's Project Manager entry names the fallback");
	assert.match(pmEntry, /decide nothing|decides nothing/, "the glossary's Project Manager entry says it decides nothing on that Epic");
	assert.match(pmEntry, /Epic Manager's tab/, "the glossary's Project Manager entry says the Owner comes back in its Epic Manager's tab");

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
	const glossary = flat(readFileSync(join(root, "GLOSSARY.md"), "utf8"));

	const entry = (name: string): string => {
		const start = glossary.indexOf(`- **${name}**`);

		assert.ok(start >= 0, `GLOSSARY.md has a ${name} entry`);

		const next = glossary.indexOf("- **", start + 1);

		return glossary.slice(start, next < 0 ? undefined : next);
	};

	assert.match(entry("Epic Owner"), /answers its Epic Manager|decides.*rework/, "the Epic Owner entry gives the Owner the Epic Manager's questions and the rework");
	assert.match(entry("Epic Owner"), /`eo` role's Chain/, "the Epic Owner entry puts the Owner on its own eo role's Chain");
	assert.doesNotMatch(entry("Epic Owner"), /`pm` role's Chain/, "the Epic Owner entry no longer puts the Owner on the pm role's Chain");
	assert.match(entry("Project Manager"), /routes each new Idea/, "the Project Manager entry routes new Ideas");
	assert.match(entry("Project Manager"), /promotion|moving develop onto main/, "the Project Manager entry keeps promotion");
	assert.match(entry("EM (Epic Manager)"), /decides nothing/, "the Epic Manager entry says it decides nothing");
	assert.match(entry("EM (Epic Manager)"), /Epic Owner/, "the Epic Manager entry names its Epic Owner");
	assert.doesNotMatch(entry("EM (Epic Manager)"), /asks its Project Manager what to do rather than deciding alone/, "the Epic Manager entry no longer sends its deferred child to the Project Manager unqualified");
	assert.match(entry("GM"), /status check/, "the GM entry keeps the status-check limit on its summary");
	assert.match(entry("Ask"), /Manager that owns/, "the Ask entry gives the answer to the Manager that owns the question");
	assert.doesNotMatch(entry("Ask"), /answered until its Project Manager has acted/, "the Ask entry no longer makes every answer wait on the Project Manager");
	assert.doesNotMatch(entry("Notice"), /a Run's one-line report to its Project Manager/, "the Notice entry no longer makes the Project Manager every Run's reader");
	assert.match(entry("Epic"), /Epic Owner/, "the Epic entry names the Epic Owner a new Epic gets");

	const spec = flat(readFileSync(join(root, "2026-10-16-factory-stack.md"), "utf8"));
	assert.match(spec, /[Ff]our Manager roles|[Ff]our roles/, "the spec describes the four roles");
	assert.match(spec, /Project Manager routes each new Idea/, "the spec gives routing to the Project Manager");
	assert.match(spec, /Epic Owner grills/, "the spec gives grilling to the Epic Owner");
	assert.match(spec, /Epic Manager decides nothing/, "the spec says the Epic Manager decides nothing");
	assert.doesNotMatch(spec, /sends its Project Manager one Notice with the Run id/, "the spec no longer sends an unlanded Run's facts to the Project Manager unqualified");
	assert.doesNotMatch(spec, /until the Project Manager's answer Notice arrives/, "the spec no longer waits on the Project Manager's answer unqualified");
	assert.doesNotMatch(spec, /asking its Project Manager about a deferred/, "the spec no longer asks the Project Manager about a deferred child unqualified");
});

void test("the glossary's Ask entry says an Ask is done once its Manager runs factory acted, with the acted-on comment, --close and --all, and the close notice (fac-as77.126.3)", () => {
	const text = flat(readFileSync(join(root, "GLOSSARY.md"), "utf8"));
	const start = text.indexOf("- **Ask**");
	assert.ok(start >= 0, "GLOSSARY.md has an Ask entry");

	const next = text.indexOf("- **", start + 1);
	assert.ok(next > start, "another glossary entry follows the Ask entry");
	const entry = text.slice(start, next);

	assert.match(entry, /open while its Bead carries `waiting-on-human`, answered once `factory answer` swaps that label for `answered`, and done once[^.]*runs `factory acted <bead id>`/, "the Ask entry states the one lifecycle, ending with factory acted");
	assert.match(entry, /`factory acted`[^.]*`Acted on <the answer's date>'s answer, <now>` comment/, "the Ask entry describes the acted-on comment factory acted writes");
	assert.match(entry, /--close/, "the Ask entry names --close on factory acted");
	assert.match(entry, /--all/, "the Ask entry names --all on factory acted");
	assert.match(entry, /closes the Bead with `bd close`[^.]*line naming `factory acted <bead id>`/, "the Ask entry describes the close notice a Manager meets in its own pane");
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
});

void test("the Epic Owner, Project Manager, GM, Spec and glossary carry the same known-machine-failure exception, so no document still sends every ending without landing to its Epic Owner or Project Manager unqualified (fac-as77.104.6)", () => {
	const epicOwner = flat(eo());
	assert.match(epicOwner, /apart from a first failure for a known machine reason \(a work node that timed out after committing, a check that died waiting for a full-check slot, a provider timeout\), which it adopts or resumes at once without asking you, once per Run/, "the Epic Owner hears nothing of a first known machine failure, which its Epic Manager adopts or resumes at once");
	assert.match(epicOwner, /A second failure of that Run comes to you the same way/, "a second failure of that Run goes to its Epic Owner");

	const projectManager = flat(pm());
	assert.match(projectManager, /apart from a first failure for a known machine reason, which it adopts or resumes at once, once per Run, without asking its Epic Owner or you/, "the Project Manager file carries the exception for an Epic with no Owner");
	assert.match(projectManager, /or when a Bead's Run ended without landing apart from a first known machine failure its Epic Manager adopts or resumes at once, once per Run — a second failure of that Run is this case/, "the Project Manager still hears of a second failure, and of every other ending, for an Epic with no Owner");

	assert.match(flat(gm()), /apart from a first known machine failure it adopts or resumes at once, once per Run, without asking its Owner — a second failure of that Run reports back to its Owner the same way/, "the GM file carries the same exception");

	const spec = flat(readFileSync(join(root, "2026-10-16-factory-stack.md"), "utf8"));
	assert.match(spec, /apart from a first failure for a known machine reason, which it adopts or resumes at once, once per Run, without asking either/, "the Spec's Epic Manager entry carries the exception");
	assert.match(spec, /a check that died waiting for a full-check slot/, "the Spec names how a check that died waiting for a slot is told");
	assert.doesNotMatch(spec, /When a Bead's Run ends without landing, the Epic Manager records the Run on its Bead, sends its Epic Owner one Notice with the Run id, the Bead, the Workflow, the node where the Run ended, the withheld findings or the failing check, and the branch and worktree state — its Project Manager instead when its Epic has no Owner — and ends its turn, then waits\./, "the Spec no longer sends every ending without landing to its Epic Owner unqualified");

	assert.match(flat(readFileSync(join(root, "GLOSSARY.md"), "utf8")), /apart from a first failure for a known machine reason, which it adopts or resumes at once, once per Run, without asking either/, "the glossary's Epic Manager entry carries the same exception");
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

void test("the shared file teaches a Manager to size a call before absorbing it, query a stored result by matched lines, and send judgement over a whole oversized result to a Scout (fac-as77.130.3)", () => {
	const text = flat(shared());
	assert.match(text, /Before a call whose output may exceed the 4KB tool-result cap, size it cheaply first/, "a Manager sizes a call cheaply before running it when its output may exceed 4KB");
	assert.match(text, /a byte count, a line count, or a diff summary/, "sizing cheaply means a byte count, a line count, or a diff summary");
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
