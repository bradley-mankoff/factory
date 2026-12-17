/**
 * The GM's full instructions (fac-3s1x.5, reshaped by fac-ook.8 and fac-as77.22): with the
 * live page showing what waits on the person and what is in motion, the GM stops collecting
 * questions in its pane and keeps only conversation — answering questions about how the
 * Factory works and what state it is in, priority changes in words, project admin including
 * tidying spaces, routing an idea that names no project, talking a new idea through in
 * broad strokes before setting the project up and handing the idea to its new Project
 * Manager, and proposing and dispatching Managers on the person's word at or above the
 * Mac's priority floor (fac-as77.22). The seam is the guidance text itself, as the GM reads
 * it: project-manager/gm.md and the toy cases beside it. Prior art:
 * tests/root-bead-guidance.test.ts (text the agent reads). The test fails when the
 * instructions stop naming the commands the GM reads and writes with, or go back to
 * listing what waits in its pane, so a cut-down rewrite cannot pass by reading right.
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

/** One section of a guidance file as one line, from `start` to `end`, or to the end of the file when `end` is left out. */
const sectionBetween = (source: string, start: string, end?: string): string => {
  const afterStart = source.split(start)[1];
  assert.ok(afterStart, `the text has a section starting ${start}`);
  const section = end === undefined ? afterStart : afterStart.split(end)[0];

  return section.replaceAll(/\s+/g, " ");
};

/** One numbered toy case as one line, so a check for that case cannot pass on another case's words. */
const caseText = (number: number): string => {
  const section = cases().split(/\n## Case \d+:/)[number];
  assert.ok(section, `project-manager/gm-toy-cases.md has Case ${number}`);

  return section.replaceAll(/\s+/g, " ");
};

/** The 'What you may do' list as one line, so a check reads the list the GM reads rather than copying the slice that extracts it. */
const mayDoText = (): string => sectionBetween(text(), "What you may do:", "What you never do:");

/** The board-reading list as one line, between its heading and the Factory explanation. */
const boardText = (): string => sectionBetween(text(), "How you read the board", "How the Factory works");

/** The 'How you speak' section as one line. */
const howYouSpeakText = (): string => sectionBetween(text(), "## How you speak");

void test("the GM's instructions file exists with the toy cases beside it", () => {
  assert.equal(existsSync(instructions), true, "project-manager/gm.md exists");
  assert.equal(existsSync(toyCases), true, "the toy cases sit beside the instructions");
});

void test("the instructions say what the GM may do, naming each thing it keeps and each writer", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /Answer questions about how the Factory works and what state it is in/, "it answers questions about how the Factory works and what state it is in");
  assert.match(mayDo, /report-pm/, "it passes words to a Manager with report-pm");
  assert.match(mayDo, /factory gm-send/, "it sends a line to the other Mac's GM with factory gm-send");
  assert.match(mayDo, /GM_PEER/, "it names the Profile line that names the other Mac");
  assert.match(mayDo, /open a Manager|open the .* Manager/i, "it opens a Manager with no session");
  assert.match(mayDo, /factory new/, "it runs factory new on the person's word");
  assert.match(mayDo, /factory spaces/, "it tidies spaces with factory spaces");
  assert.match(mayDo, /root Bead/, "it changes a root Bead from the person's words");
  assert.match(mayDo, /get to work/, "it sends each Manager its get to work");
  assert.match(mayDo, /From the GM, on the person's word: get to work/, "the message it sends reads From the GM, on the person's word: get to work");
  assert.match(mayDo, /roadmap order/, "dispatch follows roadmap order");
  assert.match(mayDo, /keep them going/i, "it keeps dispatching after keep them going until stopped");
});

void test("the GM drops listing what waits on the person and points the person to the page for it", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /page.*what waits|what waits.*page|what is in motion/i, "the may-do list points the person to the page for what waits");
  assert.doesNotMatch(mayDo, /list what waits/i, "it no longer lists what waits on the person");
  assert.doesNotMatch(mayDo, /show .* question in full/i, "it no longer shows a waiting question in full");
  assert.doesNotMatch(mayDo, /what needs me/i, "it no longer answers what needs me with a list");
});

void test("the instructions say what the GM never does", () => {
  const words = text();
  assert.match(words, /never answer/i, "it never answers a question for the person");
  assert.match(words, /never decide/i, "it never decides anything for a Manager");
  assert.match(words, /never .*start.*[Rr]un|never start or stop a [Rr]un/, "it never starts or stops a Run");
  assert.match(words, /root Bead/, "the root Bead is its one exception for writing");
  assert.match(words, /never propose or dispatch a project below the priority floor/i, "it never proposes or dispatches a project below the priority floor");
});

void test("the GM never records an answer to a waiting question, and the person answers on the page", () => {
  const words = text();
  assert.match(words, /never record an answer to a waiting question yourself with `factory answer`: the person answers on the page, in place/i, "it never records a waiting answer itself; the person answers on the page");
});

void test("the instructions say how the GM reads the board each time it is prompted, to answer about state", () => {
  const board = boardText();
  assert.match(board, /each time.*prompted|every time.*prompted/i, "the read happens on each prompt, never from a saved picture");
  assert.match(board, /factory roadmap/, "it reads the roadmap with factory roadmap");
  assert.match(board, /factory sessions/, "it reads recent activity with factory sessions");
  assert.match(board, /archon workflow runs/, "it reads recent Runs with archon workflow runs");
  assert.match(board, /bd ready/, "it reads ready work with bd ready");
  assert.match(board, /bd list/, "it reads claimed work with bd list");
  assert.match(board, /pm-/, "it reads which Managers are up from the herdr panes named pm-<folder>");
  assert.match(board, /factory spaces/, "it reads the herdr spaces with factory spaces");
  assert.doesNotMatch(board, /factory asks/, "it no longer reads factory asks to list what waits; the page shows that");
});

void test("the instructions say PMs open EMs and its board reads EM panes beside PM panes", () => {
  const words = text();
  assert.match(words, /opens an EM per Epic with `em <epic id>`/, "a PM opens an EM per Epic with em");
  assert.match(words, /never starts a building Run itself/, "a PM never starts a building Run itself");
  assert.match(words, /the exceptions are a background research Run/, "a background research Run is one of the PM-started Run exceptions");
  assert.match(words, /factory-epic-review/, "starting factory-epic-review on a finished Epic is the other exception");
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
  assert.match(words, /factory floor/, "it says what factory floor does");
  assert.match(words, /factory new/, "it says what factory new does");
  assert.match(words, /factory publish/, "it says what factory publish does");
  assert.match(words, /factory sessions/, "it says what factory sessions does");
  assert.match(words, /factory spaces/, "it says what factory spaces does");
  assert.match(words, /factory version/, "it says what factory version does");
  assert.match(words, /factory update/, "it says what factory update does");
  assert.match(words, /factory ask.*machinery|factory quiet.*machinery/s, "it says factory ask and factory quiet are machinery left out here");
  assert.match(words, /page.*what waits|what waits.*page/i, "it says the page shows what waits on the person");
  assert.match(words, /deserves its own project|belongs in an existing|needs no Factory/i, "it helps the person judge new work: its own project, an existing one, or no Factory at all");
});

void test("the instructions never point the GM at its own toy cases", () => {
  const words = text();
  assert.doesNotMatch(words, /gm-toy-cases/, "no pointer hands the running GM its own answer key");
});

void test("the toy cases cover each required outcome with its right outcome first", () => {
  const words = cases();
  assert.match(words, /what needs me/i, "a case handles what needs me by pointing to the page");
  assert.match(words, /page/i, "a case points the person to the page");
  assert.match(words, /Right outcome: the GM points the person to the page/i, "the what-needs-me case's right outcome is pointing to the page, stated first");
  assert.match(words, /answers how the Factory works and what state it is in/, "a case answers a question about the Factory's state");
  assert.match(words, /roadmap change|move .* above|due/i, "a case changes the roadmap from the person's words");
  assert.match(words, /dispatch.*roadmap order/i, "a case proposes dispatch in roadmap order");
  assert.match(words, /tidy|factory spaces/i, "a case tidies spaces");
  assert.match(words, /broad strokes/i, "a case talks a new idea through in broad strokes");
  assert.match(words, /no grilling|no formal interview|never grills/i, "the new-idea case has no grilling");
  assert.match(words, /factory new/, "the new-idea case runs factory new");
  assert.match(words, /first Notice/i, "the new-idea case hands the idea to the new Manager as its first Notice");
  assert.match(words, /never answers a waiting question/i, "a case never answers a waiting question for the person");
  assert.match(words, /one-off|no project|needs no Factory/i, "a case judges a one-off to need no project");
  assert.match(words, /without naming a project|names no project/i, "a case routes an idea that names no project");
  assert.match(words, /in one line.*and why/i, "the routing case says in one line where it sent the idea and why");
  assert.match(words, /Right outcome/i, "each case states its right outcome first");
});

void test("the toy cases carry the page and never-answer rules in the what-needs-me case", () => {
  const case1 = sectionBetween(cases(), "## Case 1", "## Case 2");
  assert.match(case1, /points the person to the page for what waits/i, "case 1's right outcome points the person to the page for what waits");
  assert.match(case1, /live page shows what waits/i, "case 1 says the live page shows what waits");
  assert.match(case1, /lists nothing itself/i, "case 1 lists nothing itself");
  assert.match(case1, /records nothing/i, "case 1 records nothing");
  assert.match(case1, /never answers a waiting question for the person/i, "case 1 never answers a waiting question for the person");
  assert.match(case1, /never tells? the person to run a command/i, "case 1 never tells the person to run a command to answer");
  assert.doesNotMatch(case1, /lists both questions|lists every open question/i, "case 1 no longer lists the waiting questions itself");
});

void test("the GM's opening summary keeps only conversation and points to the page for what waits", () => {
  const opening = sectionBetween(text(), "# The GM", "You run in");
  assert.match(opening, /You are the GM/, "the opening names the GM");
  assert.match(opening, /page.*what waits|what waits.*page|what is in motion/i, "the opening sends what waits to the page");
  assert.match(opening, /priority/i, "the opening keeps priority changes in words");
  assert.match(opening, /new idea/i, "the opening keeps talking a new idea through");
  assert.match(opening, /routing an idea, a question or a problem that names no project to the right project's Manager/i, "the opening summary names routing as part of the GM's job");
  assert.match(opening, /dispatch/i, "the opening keeps dispatching Managers on the person's word");
  assert.doesNotMatch(opening, /show the person what needs them/i, "the opening no longer says the GM shows the person what needs them");
});

void test("the GM changes project priorities in words, showing each root Bead change", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /change a project's root Bead.*from the person's own words|priority.*person's.*words|priority changes in words/i, "it changes priorities from the person's words");
  assert.match(mayDo, /show each change before and after/i, "it shows each change before and after");
});

void test("the GM does project admin, including tidying spaces on the person's word", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /project admin/i, "it names project admin among what it keeps");
  assert.match(mayDo, /tid(?:y|ying).*spaces|tidy up/i, "it tidies spaces");
  assert.match(mayDo, /factory spaces --close/, "it closes unused spaces with factory spaces --close");
});

void test("the GM talks a new idea through in broad strokes with no grilling, then factory new and the idea as the new Manager's first Notice", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /new idea.*broad strokes|broad strokes.*new idea/i, "it talks a new idea through in broad strokes");
  assert.match(mayDo, /no grilling|never grill|no formal interview/i, "the broad-strokes talk has no grilling");
  assert.match(mayDo, /hand.*idea.*new.*Manager.*first Notice|first Notice.*new.*Manager/i, "it hands the idea to the new Manager as its first Notice");
  assert.match(mayDo, /factory new/, "it then runs factory new");
});

void test("the GM names only factory new among the project-making commands, because shutter, unshutter and delete do not exist yet", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /Name only `factory new` among the project-making commands: the shutter, unshutter and delete commands do not exist yet\./, "it names only factory new, and says the shutter, unshutter and delete commands do not exist yet");
});

void test("the GM's How you speak points to the page for what waits instead of showing each Ask", () => {
  const howYouSpeak = howYouSpeakText();
  assert.match(howYouSpeak, /page.*what waits|what waits.*page/i, "it points the person to the page for what waits");
  assert.match(howYouSpeak, /each dispatch proposal/i, "it names each dispatch proposal among what it messages");
  assert.doesNotMatch(howYouSpeak, /whenever you show the person an Ask, show its question word for word/i, "it no longer shows each Ask word for word itself");
  assert.doesNotMatch(howYouSpeak, /what waits on them, the question in full/i, "it no longer promises what waits and the question in full");
});

void test("the GM routes an idea, question or problem that names no project to the right project's Manager, saying where it sent the idea and why", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /idea, a question or a problem without naming a project/i, "it covers an idea, question or problem that names no project");
  assert.match(mayDo, /ownership statement.*Owns, Does not own and Reads from section of its root Bead's description/s, "it works out the project from each project's ownership statement in its root Bead");
  assert.match(mayDo, /owns what the idea shows or changes/, "the idea goes to the project that owns what it shows or changes");
  assert.match(mayDo, /say in one line where you sent it and why/i, "it says in one line where it sent the idea and why");
  assert.match(mayDo, /hand the person's words to that project's Manager with `report-pm <project folder> "<their words>"`, unchanged/i, "it hands the person's words to that Manager with report-pm, unchanged");
  assert.match(mayDo, /still decide nothing for a Manager/i, "it still decides nothing for a Manager");
  assert.match(mayDo, /Manager grills, specs and plans/i, "the Manager grills, specs and plans");
});

void test("the GM settles a tie or no fit itself by reading, and asks the person only before factory new", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /two statements seem to claim it, or none does/i, "it covers two statements seeming to claim it, or none");
  assert.match(mayDo, /settle it yourself by reading READMEs, open Epics and other Beads/i, "it settles the tie or no fit itself by reading READMEs, open Epics and other Beads");
  assert.doesNotMatch(mayDo, /fits no project, or plausibly two/i, "it no longer sends the person a choice between projects");
  assert.doesNotMatch(mayDo, /ask the person in one question/i, "it never asks the person to pick a project in one question");
  assert.match(mayDo, /never ask the person to pick between projects/i, "it never asks the person to pick between projects");
  assert.match(mayDo, /ask[^.]*only before making a new project with `factory new`/i, "it asks the person only before making a new project with factory new");
  assert.match(mayDo, /offer only `factory new <name>` when it fits no project/i, "when nothing fits it offers only factory new");
});

void test("the GM runs factory spaces --close when the person asks it to tidy up", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /tidy the person's herdr spaces when the person asks/i, "it tidies herdr spaces when the person asks");
  assert.match(mayDo, /run `factory spaces --close`/, "it runs factory spaces --close");
  assert.match(mayDo, /closes exactly the spaces `factory spaces` marks CLOSE/, "it closes exactly the CLOSE spaces");
  assert.match(mayDo, /prints how to bring each closed space's Manager back/, "it prints how to bring each closed Manager back");
});

void test("the GM offers to tidy herdr spaces whenever factory spaces shows a space to close", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /whenever `factory spaces` shows a space to close/i, "the offer comes whenever factory spaces shows a space to close");
  assert.match(mayDo, /offer to tidy up in your next message to the person/i, "it offers to tidy up in its next message to the person");
});

void test("the GM's tidying-spaces duty is stated once, in the one bullet that carries it whole", () => {
  const mayDo = text().split("What you may do:")[1]?.split("What you never do:")[0] ?? "";
  const tidyingBullets = mayDo.split("\n- ").filter((bullet) => /tidy/i.test(bullet));
  assert.equal(tidyingBullets.length, 1, "exactly one bullet in what the GM may do states the tidying-spaces duty");
  assert.match(tidyingBullets[0] ?? "", /tidy the person's herdr spaces when the person asks you to tidy up/i, "the one statement is the bullet that says when, how and what it offers");
  assert.match(tidyingBullets[0] ?? "", /run `factory spaces --close`/, "and it names the command that does it");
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

void test("the toy cases send the usage footer row to pi-chains on the ownership statements alone, with no question to the person", () => {
  const words = caseText(8);
  assert.match(words, /usage footer row goes to pi-chains on the ownership statements alone/i, "Case 8 sends the usage footer row to pi-chains on the statements alone");
  assert.match(words, /usage-bar[^.]*pi-chains|pi-chains[^.]*usage-bar/s, "Case 8 holds two candidate homes, usage-bar and pi-chains");
  assert.match(words, /pi-chains owns each account's 5-hour usage/i, "the pi-chains statement owns each account's 5-hour usage");
  assert.match(words, /reads no README/i, "Case 8 is settled on the statements alone, so the GM reads no README");
  assert.match(words, /no question to the person/i, "Case 8 asks the person no question");
});

void test("the toy cases offer only factory new when nothing fits, and send nothing to any Manager", () => {
  const words = caseText(9);
  assert.match(words, /nothing fits[^.]*offers only `factory new <name>`/i, "Case 9 offers only factory new when nothing fits");
  assert.match(words, /asking the person only before making a new project/i, "Case 9 asks only before making a new project");
  assert.match(words, /never asks the person to pick between projects/i, "Case 9 never asks the person to pick between projects");
  assert.match(words, /sends nothing to any Manager/i, "Case 9 sends nothing to any Manager");
});
