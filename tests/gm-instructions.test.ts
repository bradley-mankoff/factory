/**
 * The GM's full instructions (fac-3s1x.5): what it may do, what it never does,
 * how it reads the board, how the Factory works, and the toy cases beside it. The seam
 * is the guidance text itself, as the GM reads it: project-manager/gm.md and
 * the toy cases beside it. Prior art: tests/root-bead-guidance.test.ts (text the agent
 * reads). The test fails when the instructions stop naming the commands the GM
 * reads and writes with, so a cut-down rewrite cannot pass by reading right.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const instructions = join(root, "project-manager", "gm.md");
const toyCases = join(root, "project-manager", "gm-toy-cases.md");

const text = (): string => readFileSync(instructions, "utf8");
const cases = (): string => readFileSync(toyCases, "utf8");

/** One numbered toy case as one line, so a check for that case cannot pass on another case's words. */
const caseText = (number: number): string => {
  const section = cases().split(/\n## Case \d+:/)[number];
  assert.ok(section, `project-manager/gm-toy-cases.md has Case ${number}`);
  return section.replaceAll(/\s+/g, " ");
};

/** The 'What you may do' list as one line, so a check reads the list the GM reads rather than copying the slice that extracts it. */
const mayDoText = (): string => {
  const section = text().split("What you may do:")[1]?.split("What you never do:")[0];
  assert.ok(section, "project-manager/gm.md has a What you may do list before its What you never do list");
  return section.replaceAll(/\s+/g, " ");
};

void test("the GM's instructions file exists with the toy cases beside it", () => {
  assert.equal(existsSync(instructions), true, "project-manager/gm.md exists");
  assert.equal(existsSync(toyCases), true, "the toy cases sit beside the instructions");
});

void test("the instructions say what the GM may do, naming each writer", () => {
  const words = text();
  assert.match(words, /factory asks/, "it lists what waits on the person with factory asks");
  assert.match(words, /when the person names a question, show it with its project and kind/i, "it shows a question the person names, with its project and kind");
  assert.doesNotMatch(words, /show any question in full/i, "showing a question in full is the shared file's sentence, not the GM's");
  assert.match(words, /factory answer/, "it records an answer with factory answer");
  assert.match(words, /report-pm/, "it passes words to a Manager with report-pm");
  assert.match(words, /open a Manager|open the .* Manager/i, "it opens a Manager with no session");
  assert.match(words, /factory new/, "it runs factory new on the person's word");
  assert.match(words, /get to work/, "it sends each Manager its get to work");
  assert.match(words, /From the GM, on the person's word: get to work/, "the message it sends reads From the GM, on the person's word: get to work");
  assert.match(words, /roadmap order/, "dispatch follows roadmap order");
  assert.match(words, /keep them going/i, "it keeps dispatching after keep them going until stopped");
});

void test("the GM reads its Notices between the person's messages and answers against a fresh read of the board", () => {
  const words = text();
  assert.match(mayDoText(), /read the Notices that arrive between the person's messages/i, "the GM reads the Notices delivered between the person's messages");
  assert.match(words, /after the person's current turn with you ends/i, "a Notice arrives only after the person's current turn with the GM ends");
  assert.match(words, /never inside a turn the person is in/i, "a Notice never lands inside a turn the person is in");
  assert.match(words, /fresh read of the board/i, "the GM answers against a fresh read of the board");
  assert.match(words, /a Notice line never stands in for|never .*Notice line.*alone|rather than acting on the Notice line alone/i, "a Notice line alone is never the state the GM answers from");
});

void test("the GM uses accumulated requests between projects when ordering a new question, handed with the person's message and never as Notices", () => {
  const words = text();
  const mayDo = mayDoText();
  assert.match(mayDo, /accumulated events handed to you with the person's message/i, "the accumulated events arrive with the person's message");
  assert.match(words, /never delivered as Notices/i, "accumulated events are not delivered as Notices between the person's messages");
  assert.match(words, /file they waited in emptied/i, "the file the events waited in is emptied as they are handed over");
  assert.match(mayDo, /when you order a new question[^.]*accumulated requests between projects/is, "it uses accumulated requests between projects when ordering a new question");
  assert.match(mayDo, /request one Manager sent another[^.]*question turns on/s, "it weighs a cross-project request the question may turn on");
  assert.match(words, /accumulated events[^.]*background[^.]*not as current state|background since you last heard from the person, not as current state/s, "accumulated events are background, not the current state the GM answers from");
});

void test("on an out-of-work Notice the GM sets the next project going in roadmap order", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /out of work/, "a Notice saying a project is out of work has its own answer");
  assert.match(mayDo, /nothing ready and nothing building/, "the event means nothing ready and nothing building there");
  assert.match(mayDo, /set the next project going in roadmap order/, "it sets the next project going in roadmap order");
});

void test("on a stuck Notice the GM notes the block", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /stuck/, "a Notice saying a project is stuck has its own answer");
  assert.match(mayDo, /note the block/, "it notes the block");
  assert.match(mayDo, /waits on something outside itself/, "the note names what the project waits on outside itself");
});

void test("factory out-of-work and factory stuck are machinery the GM file names as Managers' commands", () => {
  const words = text();
  assert.match(words, /`factory out-of-work`.*`factory stuck`.*machinery/s, "the two event commands are machinery for Managers, left out of the GM's own commands");
});

void test("the instructions say what the GM never does", () => {
  const words = text();
  assert.match(words, /never answer/i, "it never answers a question for the person");
  assert.match(words, /never decide/i, "it never decides anything for a Manager");
  assert.match(words, /never .*start.*[Rr]un|never start or stop a [Rr]un/, "it never starts or stops a Run");
  assert.match(words, /root Bead/, "the root Bead is its one exception for writing");
});

void test("the instructions say how the GM reads the board each time it is prompted", () => {
  const words = text();
  assert.match(words, /each time.*prompted|every time.*prompted/i, "the read happens on each prompt, never from a saved picture");
  assert.match(words, /factory roadmap/, "it reads the roadmap with factory roadmap");
  assert.match(words, /factory asks/, "it reads the open questions with factory asks");
  assert.doesNotMatch(words, /archon workflow runs/, "it reads no Runs: the Mac-wide view is projects, root Beads, Asks and panes");
  assert.doesNotMatch(words, /bd ready/, "it reads no project's ready pieces");
  assert.match(words, /pm-/, "it reads which Managers are up from the herdr panes named pm-<folder>");
});

void test("the instructions say PMs plan and EMs build", () => {
  const words = text();
  assert.match(words, /opens an Epic Manager for each Epic/, "a PM opens an Epic Manager for each Epic");
  assert.match(words, /Epic Manager builds its one Epic/, "an Epic Manager builds its one Epic");
  assert.doesNotMatch(words, /never starts a building Run itself/, "the GM file carries no building rule of the PM's own");
});

void test("its board reads EM panes beside PM panes", () => {
  const words = text();
  assert.match(words, /EM panes named `em-\*`/, "its board reads the EM panes named em-*");
  assert.match(words, /pm-<folder>/, "its board still reads the PM panes named pm-<folder>");
});

void test("the instructions explain the Factory and what each factory command does", () => {
  const words = text();
  assert.match(words, /one folder.*one git repo.*one Beads database.*one Project Manager/s, "it says what a project is");
  assert.match(words, /what a Run/i, "it says what a Run is");
  assert.match(words, /what an Ask/i, "it says what an Ask is");
  assert.match(words, /roadmap/, "it says what the roadmap is");
  assert.match(words, /factory roadmap/, "it says what factory roadmap does");
  assert.match(words, /factory asks/, "it says what factory asks does");
  assert.match(words, /factory answer/, "it says what factory answer does");
  assert.match(words, /factory new/, "it says what factory new does");
  assert.match(words, /factory publish/, "it says what factory publish does");
  assert.doesNotMatch(words, /factory sessions/, "it reads no Run activity: factory sessions is left out with the Runs");
  assert.match(words, /factory version/, "it says what factory version does");
  assert.match(words, /factory update/, "it says what factory update does");
  assert.match(words, /factory ask.*machinery|factory quiet.*machinery/s, "it says factory ask and factory quiet are machinery left out here");
  assert.match(words, /deserves its own project|belongs in an existing|needs no Factory/i, "it helps the person judge new work: its own project, an existing one, or no Factory at all");
});

void test("the instructions never point the GM at its own toy cases", () => {
  const words = text();
  assert.doesNotMatch(words, /gm-toy-cases/, "no pointer hands the running GM its own answer key");
});

void test("the toy cases cover each required outcome with its right outcome first", () => {
  const words = cases();
  assert.match(words, /what needs me/i, "a case answers what needs me");
  assert.match(words, /recorded on the right question|right question/i, "a case records an answer on the right question");
  assert.match(words, /roadmap change|move .* above|due/i, "a case changes the roadmap from the person's words");
  assert.match(words, /dispatch.*roadmap order|roadmap order/i, "a case proposes dispatch in roadmap order");
  assert.match(words, /refus.*to answer|never answer/i, "a case refuses to answer a question for the person");
  assert.match(words, /one-off|no project|needs no Factory/i, "a case judges a one-off to need no project");
  assert.match(words, /Right outcome/i, "each case states its right outcome first");
});

void test("the instructions record the person's own words once and never send the person to a command", () => {
  const words = text();
  assert.match(words, /own words, unchanged/, "it records the person's answer in their own words, unchanged");
  assert.match(words, /not pass the same answer again with .*report-pm/i, "it does not pass the same answer again with report-pm");
  assert.match(words, /factory answer.*already leaves.*Manager.*Notice/s, "factory answer already leaves that Manager its Notice");
  assert.match(words, /never tell.*run a command to answer/i, "it never tells the person to run a command to answer");
  assert.match(words, /answers in the GM's pane/i, "the person answers in the GM's pane");
});

void test("the toy cases carry the answer and asking rules in cases 1 and 2", () => {
  const words = cases();
  assert.match(words, /own words, unchanged/, "case 2 records the answer in the person's own words, unchanged");
  assert.match(words, /not pass the same answer again with .*report-pm/i, "case 2 does not pass the same answer again with report-pm");
  assert.match(words, /never tells? the person to run a command/i, "case 1 never tells the person to run a command to answer");
  assert.match(words, /title with the id after it in brackets, never by the id alone/, "case 1 names each question by title with the id in brackets");
});

void test("the GM's opening summary names routing an idea, question or problem to the right project as part of its job", () => {
  const opening = text().split("You run in")[0].replaceAll(/\s+/g, " ");
  assert.match(opening, /You are the GM/, "the opening names the GM");
  assert.match(opening, /route an idea, question or problem that names no project to the right project's Manager/i, "the opening summary names routing as part of the GM's job");
});

void test("the GM routes an idea, question or problem that names no project to the right project's Manager, saying where it sent the idea and why", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /idea, a question or a problem without naming a project/i, "it covers an idea, question or problem that names no project");
  assert.match(mayDo, /ownership statement.*Owns, Does not own and Reads from section of its root Bead's description/s, "it works out the project from each project's ownership statement in its root Bead");
  assert.match(mayDo, /owns what the idea shows or changes/, "the idea goes to the project that owns what it shows or changes");
  assert.match(mayDo, /say in one line where you sent it and why/i, "it says in one line where it sent the idea and why");
  assert.match(mayDo, /hand the person's words to that project's Manager with `report-pm <project folder> \"<their words>\"`, unchanged/i, "it hands the person's words to that Manager with report-pm, unchanged");
  assert.match(mayDo, /still decide nothing for a Manager/i, "it still decides nothing for a Manager");
  assert.match(mayDo, /Manager grills, specs and plans/i, "the Manager grills, specs and plans");
});

void test("the GM shows each Ask to the person word for word as factory asks gives it, with its demo video link and framing line", () => {
	const howYouSpeak = text().split("## How you speak")[1]?.replaceAll(/\s+/g, " ");
	assert.ok(howYouSpeak, "project-manager/gm.md has a How you speak section");
	assert.match(howYouSpeak, /whenever you show the person an Ask, show its question word for word as `factory asks` gives it, quoted/i, "it shows the question word for word as factory asks gives it, quoted");
	assert.match(howYouSpeak, /demo video link when the Ask names one/i, "it includes the demo video link when the Ask names one");
	assert.match(howYouSpeak, /framing line saying what to look for/i, "it includes the framing line saying what to look for");
	assert.match(howYouSpeak, /never a paraphrase or a summary in its place/i, "it never puts a paraphrase or a summary in the question's place");
	assert.match(howYouSpeak, /your own plain explanation may come before or after the quote/i, "its own plain explanation may come before or after the quote");
});

void test("the GM runs factory spaces --close when the person asks it to tidy up", () => {
	const mayDo = mayDoText();
	assert.match(mayDo, /tidy the person's herdr spaces when the person asks/i, "it tidies herdr spaces when the person asks");
	assert.match(mayDo, /run `factory spaces --close`/, "it runs factory spaces --close");
	assert.match(mayDo, /closes exactly the spaces `factory spaces` marks CLOSE/, "it closes exactly the CLOSE spaces");
	assert.match(mayDo, /prints how to bring each closed space's Manager back/, "it prints how to bring each closed Manager back");
});

void test("the GM offers to tidy herdr spaces whenever factory spaces shows a space to close while it reports what waits", () => {
	const mayDo = mayDoText();
	assert.match(mayDo, /whenever `factory spaces` shows a space to close while you report what waits/i, "the offer comes whenever factory spaces shows a space to close while it reports what waits");
	assert.match(mayDo, /offer to tidy up in that same report/i, "it offers to tidy up in that report");
});

void test("the GM proposes and dispatches only projects at or above the priority floor, in roadmap order, including after keep them going", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /propose which Managers to set going/i, "it still proposes which Managers to set going");
  assert.match(mayDo, /only projects at or above the priority floor/i, "it proposes and dispatches only projects at or above the floor");
  assert.match(mayDo, /in roadmap order/i, "dispatch follows roadmap order");
  assert.match(mayDo, /keep them going[^.]*at or above the (priority )?floor|at or above the (priority )?floor[^.]*keep them going/i, "the floor still bounds dispatch after keep them going");
});

void test("the GM changes the priority floor only with factory floor on the person's word, showing the old and new value", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /change the Mac's priority floor only on the person's word/i, "it changes the floor only on the person's word");
  assert.match(mayDo, /`factory floor P2`/, "it sets the floor with factory floor naming the priority");
  assert.match(mayDo, /`factory floor none`/, "it removes the floor with factory floor none");
  assert.match(mayDo, /show .*old and new value/i, "it shows the old and new value");
});

void test("the GM's instructions name the gm-council skill", () => {
  assert.match(mayDoText(), /gm-council skill/i, "it names the gm-council skill where it describes passing words to Managers");
});

void test("the GM uses the gm-council skill when two or more Managers must settle one question", () => {
  assert.match(mayDoText(), /two or more Managers[^.]*one question/i, "it uses the skill when two or more Managers must settle one question");
});

void test("the GM settles a tie or no fit itself by reading, and asks the person only before factory new", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /two statements seem to claim it, or none does/i, "it covers two statements seeming to claim it, or none");
  assert.match(mayDo, /settle it yourself by reading READMEs and open Epics' titles/i, "it settles the tie or no fit itself by reading READMEs and open Epics' titles");
  assert.doesNotMatch(mayDo, /other Beads/i, "it never settles routing by reading a project's other Beads");
  assert.doesNotMatch(mayDo, /fits no project, or plausibly two/i, "it no longer sends the person a choice between projects");
  assert.doesNotMatch(mayDo, /ask the person in one question/i, "it never asks the person to pick a project in one question");
  assert.match(mayDo, /never ask the person to pick between projects/i, "it never asks the person to pick between projects");
  assert.match(mayDo, /ask[^.]*only before making a new project with `factory new`/i, "it asks the person only before making a new project with factory new");
  assert.match(mayDo, /offer only `factory new <name>` when it fits no project/i, "when nothing fits it offers only factory new");
});

void test("the toy cases send the usage footer row to pi-chains on the ownership statements alone, with no question to the person", () => {
  const words = caseText(7);
  assert.match(words, /usage footer row goes to pi-chains on the ownership statements alone/i, "Case 7 sends the usage footer row to pi-chains on the statements alone");
  assert.match(words, /usage-bar[^.]*pi-chains|pi-chains[^.]*usage-bar/s, "Case 7 holds two candidate homes, usage-bar and pi-chains");
  assert.match(words, /pi-chains owns each account's 5-hour usage/i, "the pi-chains statement owns each account's 5-hour usage");
  assert.match(words, /reads no README/i, "Case 7 is settled on the statements alone, so the GM reads no README");
  assert.match(words, /no question to the person/i, "Case 7 asks the person no question");
});

void test("the toy cases offer only factory new when nothing fits, and send nothing to any Manager", () => {
  const words = caseText(8);
  assert.match(words, /nothing fits[^.]*offers only `factory new <name>`/i, "Case 8 offers only factory new when nothing fits");
  assert.match(words, /asking the person only before making a new project/i, "Case 8 asks only before making a new project");
  assert.match(words, /never asks the person to pick between projects/i, "Case 8 never asks the person to pick between projects");
  assert.match(words, /sends nothing to any Manager/i, "Case 8 sends nothing to any Manager");
});

void test("the toy cases read only the board the GM reads, so the answer key matches the instructions", () => {
  const words = cases();
  assert.doesNotMatch(words, /archon workflow runs/, "no case has the GM read Runs, which gm.md forbids");
  assert.doesNotMatch(words, /bd ready|bd list/, "no case has the GM read a project's pieces, which gm.md forbids");
  assert.doesNotMatch(words, /what it would build/, "no case has the GM propose by what a project would build");
  assert.doesNotMatch(words, /other Beads/, "no case has the GM settle routing by reading a project's other Beads");
  assert.match(caseText(8), /settles it itself by reading READMEs and open Epics' titles/i, "Case 8 settles with READMEs and Epic titles alone");
});

void test("the GM answers a question for the person only under a grant, and never otherwise", () => {
  const words = text();
  assert.match(words, /never answer a question for the person[^.]*except under a grant/is, "answering for the person happens only under a grant");
  assert.doesNotMatch(words, /never answer a question for the person, even when the answer looks obvious\./, "the old absolute rule, with no grant in it, is gone");
  assert.match(mayDoText(), /answer a question yourself only under a standing grant/i, "the may-do list carries the grant rule");
  assert.match(mayDoText(), /decide no kind it does not name/, "the GM decides no kind its grants list does not name");
});

void test("the GM's grants list is one kind of decision per line in its state folder, changed only on the person's word", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /~\/\.local\/state\/factory\/gm\/grants/, "the grants list sits in the GM's state folder");
  assert.match(mayDo, /one kind of decision per line/, "one kind of decision stands on each line");
  assert.match(mayDo, /change it only on the person's word/, "the GM changes the list only on the person's word");
  assert.match(mayDo, /show the change/, "a change to the list is shown");
});

void test("a GM decision is answered with factory answer --gm and listed in the Decided list with its reason and undo", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /`factory answer --gm --reason "<why>" <ask> "<words>"`/, "the GM answers under a grant with the GM-marked form");
  assert.match(mayDo, /records the answer as the GM's on the standing grant/, "the answer is recorded as the GM's on the standing grant");
  assert.match(mayDo, /never use the `--gm` form for the person's own answer/i, "the person's own answer is never GM-marked");
  assert.match(mayDo, /~\/\.local\/state\/factory\/gm\/decided/, "the Decided list sits beside the grants");
  assert.match(mayDo, /with what, when, why and the undo/, "the Decided line carries what, when, why and the undo");
  assert.match(mayDo, /the command refuses when the kind stands on no grant/, "the command itself refuses a decision on no grant");
});

void test("when a spec-review Ask arrives and Spec approval is granted, the GM sends a fresh Spec checker sub-agent the Spec and the grilling rounds and answers recorded on the Epic", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /when a spec-review Ask arrives[^.]*`spec approval` stands on your grants list/is, "the check starts when a spec-review Ask arrives under the spec approval grant");
  assert.match(mayDo, /send a fresh sub-agent to check the Spec/, "the GM sends a fresh sub-agent to check the Spec");
  assert.match(mayDo, /the `subagent` tool with the `spec-checker` agent/, "the fresh sub-agent is the spec-checker agent, sent with pi's subagent tool");
  assert.match(mayDo, /give it the project folder and the Epic/s, "the GM gives the checker the project folder and the Epic");
  assert.match(mayDo, /it reads the Epic's Spec and the grilling rounds and the person's answers recorded on the Epic/, "the checker reads the Spec and the recorded grilling rounds and answers on the Epic");
  assert.match(mayDo, /long reading stays out of your own conversation/, "the long reading stays out of the GM's own conversation");
  assert.match(mayDo, /returns `pass`, or `fail` naming each recorded answer missing from the Spec and each promise the person was not asked about/, "the checker returns pass, or fail naming each missing answer and each unasked promise");
  assert.match(mayDo, /it decides nothing/, "the checker decides nothing: the GM decides from its verdict");
});

void test("on a pass the GM records a GM-marked approval; on a fail or any return that is not a clear pass it leaves the Ask open and comments the reasons on the Epic", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /approve only on a pass/i, "the GM approves only on a pass");
  assert.match(mayDo, /`factory answer --gm --reason "<the pass, in short>" <epic> "Approved"`/, "on a pass the GM records its approval with the GM-marked form");
  assert.match(mayDo, /run in the project's folder/, "the GM-marked approval runs in the Epic's project folder");
  assert.match(mayDo, /on a fail, or on any return that is not a clear pass/i, "anything but a clear pass is treated as a failure to approve");
  assert.match(mayDo, /leave the Ask open for the person and record no answer/, "on a fail the Ask stays open for the person and no answer is recorded");
  assert.match(mayDo, /`bd comments add <epic> "<the reasons>"`/, "on a fail the GM comments the reasons on the Epic");
  assert.match(mayDo, /so the person sees why that Spec still waits on them/, "the comment says why the Spec still waits on the person");
  assert.doesNotMatch(mayDo, /already failed and commented|no second checker|no second comment/i, "no rule stops a second check or comment: the board carries no failed-check marker the GM could read, so a revised Spec still gets its check");
});

void test("the GM may comment a failed Spec check's reasons on its Epic, and the checker's reading beyond the board is the one exception", () => {
  const words = text();
  assert.match(words, /never write anything in a project except its root Bead from the person's own words[^.]*except the comment above that carries a failed Spec check's reasons onto its Epic/s, "the write ban names the failed-check comment on the Epic as its exception");
  assert.match(words, /the fresh sub-agent's, under Spec approval below: it reads one Epic's Spec and grilling rounds and answers/, "the board-only reading rule names the checker's reading of one Epic as its exception");
  assert.match(mayDoText(), /Never edit anything else in any project, except the comment above that carries a failed Spec check's reasons onto its Epic/, "the root-Bead bullet names the failed-check comment as its exception, so no line in the file tells the GM both to comment the reasons and never to edit anything else");
});

void test("the toy cases carry a fixture Epic that keeps every answer and passes, and one that drops an answer and fails with the Ask left open", () => {
  const kept = caseText(9);
  assert.match(kept, /keeps every recorded answer/i, "Case 9's Spec keeps every recorded answer");
  assert.match(kept, /returns `pass`|checker passes|passes the Spec/i, "Case 9's fresh checker passes that Spec");
  assert.match(kept, /`factory answer --gm/, "Case 9 records the GM-marked approval");
  assert.match(kept, /reads no Spec itself|does not check the Spec itself|GM reads no Spec itself/i, "Case 9's GM checks nothing itself");

  const dropped = caseText(10);
  assert.match(dropped, /drops the recorded answer|drops a recorded answer/i, "Case 10's Spec drops a recorded answer");
  assert.match(dropped, /7am/, "Case 10 names the dropped answer: the 7am digest");
  assert.match(dropped, /read-aloud/, "Case 10 names the promise nobody asked about: the read-aloud button");
  assert.match(dropped, /`fail`.*missing answer.*unasked promise/s, "Case 10's checker fails naming the missing answer and the unasked promise");
  assert.match(dropped, /leaves the spec-review Ask open|leaves the Ask open/, "Case 10 leaves the Ask open for the person");
  assert.match(dropped, /`bd comments add <epic>/, "Case 10 comments the reasons on the Epic");
  assert.match(dropped, /records no answer/, "Case 10 records no answer");
  assert.doesNotMatch(dropped, /second checker|second comment/i, "Case 10 carries no dedup rule: nothing on the board marks a Spec already checked, so a revised Spec cannot be told from the failed one that way");
});

void test("when the person reverses a GM decision, the GM narrows that grant with the person's words", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /reverses a decision you made under a grant[^.]*narrow that grant with the person's words/s, "a reversal narrows the grant in the person's words");
});
