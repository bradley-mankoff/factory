/**
 * The GM's full instructions (fac-3s1x.5, reshaped by fac-ook.8, fac-as77.22 and
 * fac-as77.125.5): with the live page showing what waits on the person and what is in
 * motion, the GM stops collecting questions in its pane and keeps only conversation —
 * answering questions about how the Factory works and what state it is in, catching the
 * person up in one report from a fresh board read plus the gm-catchup take, priority
 * changes in words, dispatch as a core duty with no setting of its own for active projects
 * at or above the priority floor, within the project limit `factory motion` counts, and
 * under the Run cap's queue, project admin
 * including tidying spaces, routing an idea that names no project, and talking a new idea
 * through in broad strokes before setting the project up and handing the idea to its new
 * Project Manager. The seam is the guidance text itself, as the GM reads it:
 * project-manager/gm.md and the toy cases beside it. Prior art:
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

/** The 'Task boundary' paragraph as one line, where what the GM may read is bounded. */
const taskBoundaryText = (): string => sectionBetween(text(), "## Task boundary", "What you may do:");

/** The 'What you never do' list as one line. */
const neverText = (): string => sectionBetween(text(), "What you never do:", "## How you read the board");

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
});

void test("the GM drops listing what waits on the person and points the person to the page for it", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /page.*what waits|what waits.*page|what is in motion/i, "the may-do list points the person to the page for what waits");
  assert.doesNotMatch(mayDo, /list what waits/i, "it no longer lists what waits on the person");
  assert.doesNotMatch(mayDo, /show .* question in full/i, "it no longer shows a waiting question in full");
  assert.doesNotMatch(mayDo, /what needs me/i, "it no longer answers what needs me with a list");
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

void test("on an out-of-work Notice the GM runs the dispatch sweep in roadmap order", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /out of work/, "a Notice saying a project is out of work has its own answer");
  assert.match(mayDo, /nothing ready and nothing building/, "the event means nothing ready and nothing building there");
  assert.match(mayDo, /out of work[^.]*dispatch[^.]*in roadmap order/is, "an out-of-work Notice wakes the dispatch sweep in roadmap order");
  assert.match(mayDo, /When a Notice says a project is out of work[^.]*each active project at or above the priority floor/is, "the out-of-work sweep takes active projects at or above the floor");
  assert.match(mayDo, /When a Notice says a project is out of work[^.]*passing paused and retired projects over untouched/is, "the out-of-work sweep passes paused and retired projects over untouched");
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

void test("the GM file states the Ask lifecycle ending with factory acted and lists factory acted as machinery (fac-as77.126.3)", () => {
  const words = text();
  assert.match(words, /An Ask stays open while its Bead carries `waiting-on-human`; `factory answer` marks it answered by swapping that label for `answered`; it is done when the Manager that owns the question runs `factory acted`/, "it states the one lifecycle: open while waiting-on-human, answered by factory answer's swap, done by factory acted");
  assert.doesNotMatch(words, /An Ask is open until the person answers and done once its Manager has acted on the answer/, "the old lifecycle sentence that omitted the answered state and factory acted is gone");
  assert.match(words, /`factory ask`, `factory acted`, `factory out-of-work`.*machinery/s, "factory acted is listed as machinery beside factory ask and factory out-of-work");
});

void test("the instructions say what the GM never does", () => {
  const words = text();
  assert.match(words, /never answer/i, "it never answers a question for the person");
  assert.match(words, /never decide/i, "it never decides anything for a Manager");
  assert.match(words, /never .*start.*[Rr]un|never start or stop a [Rr]un/, "it never starts or stops a Run");
  assert.match(words, /root Bead/, "the root Bead is its one exception for writing");
  assert.match(words, /never dispatch a project below the priority floor/i, "it never dispatches a project below the priority floor");
  const never = neverText();
  assert.match(never, /never dispatch a paused or retired project/i, "it never dispatches a paused or retired project");
  assert.match(never, /sweep takes active projects only/i, "the never list says the sweep takes active projects only");
  assert.match(never, /passing paused and retired projects over untouched/i, "paused and retired projects are passed over untouched");
});

void test("the GM never records an answer to a waiting question, and the person answers on the page", () => {
  const words = text();
  assert.match(words, /never record an answer to a waiting question yourself on the person's behalf: the person answers on the page in place/i, "it never records a waiting answer itself on the person's behalf; the person answers on the page or in this conversation");
});

void test("the instructions say how the GM reads the board each time it is prompted", () => {
  const board = boardText();
  assert.match(board, /each time.*prompted|every time.*prompted/i, "the read happens on each prompt, never from a saved picture");
  assert.match(board, /factory roadmap/, "it reads the roadmap with factory roadmap");
  assert.match(board, /factory asks/, "it reads the open questions with factory asks");
  assert.match(board, /`factory motion`/, "it reads the places held with factory motion");
  assert.match(board, /holding a place under the Mac's project limit and why, how many that is, the limit and how many places are free/i, "factory motion names each holder and why, the count, the limit and the free places");
  assert.match(board, /read fresh before each dispatch sweep/i, "factory motion is read fresh before each dispatch sweep");
  assert.match(board, /live page's rule — an Epic Manager up, or a Run running or paused, whoever started it/i, "in motion by the live page's rule, whoever started each project");
  assert.match(board, /kept from counting for the wrong project/i, "Runs listed for an unregistered folder are kept from counting for the wrong project");
  assert.doesNotMatch(board, /`archon workflow runs --status running`/i, "motion by hand from filtered Run reads in each folder is gone: factory motion reads it");
  assert.doesNotMatch(board, /archon workflow get/i, "the board read never reads a Run's work with archon workflow get");
  assert.doesNotMatch(board, /bd ready/, "it reads no project's ready pieces");
  assert.match(board, /pm-/, "it reads which Managers are up from the herdr panes named pm-<folder>");
  assert.match(board, /factory spaces/, "it reads the herdr spaces with factory spaces");
});

void test("the Task boundary allows the factory motion read for dispatch and excepts the dispatch sweep from asking", () => {
  const boundary = taskBoundaryText();
  assert.match(boundary, /`factory motion`, run fresh before each dispatch sweep/i, "the Task boundary allows factory motion, run fresh before each dispatch sweep");
  assert.match(boundary, /only to tell which projects already hold a place under the project limit/i, "that one read is only to tell the places held, the count, the limit and the free places");
  assert.doesNotMatch(boundary, /archon workflow runs --status/i, "working motion out by hand from filtered Run reads is no longer allowed: factory motion reads it");
  assert.doesNotMatch(boundary, /never a Run or a project's pieces/i, "the old absolute never-a-Run rule is gone");
  assert.match(boundary, /except under a grant below or in the dispatch sweep, which you run without asking each time/i, "the dispatch sweep is excepted from laying out what waits for the person's decision");
  assert.match(boundary, /otherwise you lay out what waits and what you propose, and the person decides/i, "outside the sweep and the grants, the person still decides");
});

void test("the instructions say PMs plan and EMs build", () => {
  const words = text();
  assert.match(words, /opens each Epic with `em <epic id>`/, "a PM opens each Epic with em <epic id>");
  assert.match(words, /routes new work in the project/, "a PM routes new work in its project (fac-as77.81.7)");
  assert.match(words, /Epic Manager builds it/, "an Epic Manager builds its one Epic");
  assert.doesNotMatch(words, /never starts a building Run itself/, "the GM file carries no building rule of the PM's own");
});

void test("its board reads PM, Epic Owner and EM panes, an owned Epic's Owner and Epic Manager in one tab (fac-as77.81.7)", () => {
  const words = boardText();
  assert.match(words, /Epic Manager panes named `em-\*`/, "its board reads the EM panes named em-*");
  assert.match(words, /Epic Owner panes named `eo-\*`/, "its board reads the Epic Owner panes named eo-*");
  assert.match(words, /pm-<folder>/, "its board still reads the PM panes named pm-<folder>");
  assert.match(words, /below it in that same tab/, "an Epic with an Owner puts its Epic Manager below its Owner in the one tab");
  assert.doesNotMatch(words, /each Epic Manager its own `em-\*` pane beside its project's PM pane/, "an owned Epic's Epic Manager is no longer described as beside the PM pane");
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
  assert.doesNotMatch(words, /factory sessions/, "it reads no Run activity: factory sessions is left out with the Runs");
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
  assert.match(words, /dispatch.*roadmap order/i, "a case dispatches in roadmap order");
  assert.match(words, /catch[- ]up in any words.*one report|catch[- ]up.*one report/is, "a case covers the catch-up report");
  assert.match(words, /dispatch is a core duty|dispatch.*core duty/i, "a case covers dispatch as a core duty");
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
  assert.match(opening, /catch.*up.*one report|catch[- ]up/i, "the opening names catching the person up as part of the GM's job");
  assert.match(opening, /dispatch/i, "the opening keeps dispatching Managers");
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
  assert.match(howYouSpeak, /each project you set going/i, "it names each project it sets going among what it messages");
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
  assert.match(mayDo, /Epic Owner grills, specs and plans/i, "the Epic Owner grills, specs and plans (fac-as77.81.7)");
});

void test("the GM settles a tie or no fit itself by reading, and asks the person only before factory new", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /two statements seem to claim it, or none does/i, "it covers two statements seeming to claim it, or none");
  assert.match(mayDo, /settle it yourself by reading READMEs and open Epics' titles/i, "it settles the tie or no fit itself by reading READMEs and open Epics' titles");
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

void test("a catch-up in any words and a status check are one report from a fresh board read and the gm-catchup take", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /catch the person up when they ask in any words/i, "it catches the person up on any words");
  assert.match(mayDo, /"catch me up".*"what did I miss".*"status check"/is, "it names the catch-up and status check phrases as one ask");
  assert.match(mayDo, /one report[^.]*that report is the status check|one report.*status check/is, "a catch-up and a status check are one report");
  assert.match(mayDo, /read the board fresh/i, "the catch-up starts from a fresh board read");
  assert.match(mayDo, /`~\/\.local\/share\/factory\/bin\/gm-catchup`/, "it takes the kept lines with gm-catchup by its full path, since the bare name is on no PATH");
  const takeDescription = sectionBetween(text(), "The catch-up take,", "`factory ask`");
  assert.match(takeDescription, /`~\/\.local\/share\/factory\/bin\/gm-catchup`/, "the command description names gm-catchup by its full path");
  assert.doesNotMatch(text(), /`gm-catchup`/, "no bare gm-catchup remains for the GM to run and miss");
  assert.match(mayDo, /lines kept for the catch-up since the last catch-up/i, "the take covers the lines kept since the last catch-up");
  assert.match(mayDo, /empty the kept store/i, "the take empties the kept store");
  assert.match(mayDo, /one line per kept thing since the last catch-up/i, "the report gives one line per kept thing");
  assert.match(mayDo, /each question still waiting on the person as one line/i, "each waiting question gets one line");
  assert.match(mayDo, /project, kind and title and a pointer to the live page/i, "each waiting question line names its project, kind, title and the live page");
  assert.match(mayDo, /a question's full text only when the person names it/i, "a question's full text comes only when the person names it");
  assert.match(mayDo, /ordinary message neither empties the kept store nor earns that rundown/i, "an ordinary message neither empties the kept store nor earns the rundown");
});

void test("catch-up is core GM work with no switch in words or by hand", () => {
  const mayDo = mayDoText();
  const words = text();
  assert.match(mayDo, /catch-up is core GM work/i, "catch-up is core GM work");
  assert.match(mayDo, /no switch/i, "catch-up has no switch");
  assert.match(mayDo, /no setting, and nothing the person says or changes by hand, turns it off/i, "neither words nor a hand edit turns catch-up off");
  assert.doesNotMatch(words, /(?:turn|switch|set)\s+(?:the\s+)?catch[- ]up(?:\s+report)?\s+(?:on|off)\b/i, "no sentence offers turning catch-up on or off");
  assert.doesNotMatch(words, /catch[- ]up\s+(?:setting|switch)\b/i, "no sentence gives catch-up a setting or switch");
  assert.doesNotMatch(words, /(?:ask|tell)\s+(?:the GM|it)\s+to\s+(?:turn|switch|set)[^.]*catch[- ]up/i, "no sentence tells the GM to change a catch-up setting");
});

void test("dispatch is a core duty with no setting of its own, bounded by the floor, the project limit in motion and the Run cap's queue", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /dispatch is a core duty with no setting/i, "dispatch is a core duty with no setting");
  assert.match(mayDo, /whenever you are awake/i, "dispatch happens whenever the GM is awake");
  assert.match(mayDo, /Notice that a project is out of work wakes you[^.]*run the dispatch sweep/is, "an out-of-work wake runs the dispatch sweep");
  assert.match(mayDo, /at or above the priority floor/i, "the floor bounds dispatch");
  assert.match(mayDo, /at most the free places, to eligible projects in roadmap order that do not already hold a place/i, "dispatch sets going at most the free places, in roadmap order, to projects holding no place");
  assert.match(mayDo, /marks each project at or above it, paused and retired projects included/i, "the roadmap floor mark is said to include paused and retired projects, so it alone does not settle dispatch");
  assert.match(mayDo, /pass paused and retired projects over untouched/i, "the sweep passes paused and retired projects over untouched");
  assert.match(mayDo, /one of its Epic Managers is up, or one of its Runs is running or paused/i, "it says what being in motion means");
  assert.match(mayDo, /Before each sweep, for whatever reason it runs, run `factory motion` fresh/i, "the sweep runs factory motion fresh before each dispatch");
  assert.match(mayDo, /whoever started each project/i, "in motion counts whoever started each project, including a Run paused at a Human gate");
  assert.match(mayDo, /Project Manager or an Epic Owner is working holds a place besides/i, "a working Project Manager or Epic Owner holds a place though nothing is in motion yet");
  assert.doesNotMatch(mayDo, /`archon workflow runs --status running`/i, "the sweep no longer works motion out by hand from panes and Run lists in each folder");
  assert.match(mayDo, /whose Manager is not already going on that work/i, "dispatch skips a Manager already going on that work");
  assert.match(mayDo, /without asking each time/i, "dispatch asks the person no permission each time");
  assert.match(mayDo, /Run cap through the Run queue/i, "dispatch honours the Run cap through its queue");
  assert.match(mayDo, /queues at the cap is still a dispatched start/i, "a queued start at the cap still counts as dispatched");
  assert.match(mayDo, /never overruns the cap/i, "the sweep never overruns the Run cap");
  assert.match(mayDo, /stops for the rest of the conversation when the person says to stop dispatching/i, "a spoken stop halts the sweep for the conversation");
  assert.match(mayDo, /spoken instruction, not a setting/i, "the spoken stop is an instruction, not a setting");
});

void test("the GM runs factory motion before every sweep and sends get to work to at most the free places", () => {
  const mayDo = mayDoText();
  const words = text();
  assert.match(mayDo, /run `factory motion` fresh — never from a picture an earlier turn saved/i, "each sweep reads factory motion fresh, with no stored picture");
  assert.match(mayDo, /at most the free places/i, "dispatch sends get to work to at most the free places");
  assert.match(mayDo, /highest on the roadmap first/i, "the free places go to the highest projects on the roadmap first");
  assert.match(mayDo, /no free place, or when `factory motion` fails, send none and wait quietly/i, "with no free place, or a failed factory motion, the GM sends none");
  assert.match(mayDo, /no Ask, no Notice and no report/i, "a full limit raises no Ask, Notice or report");
  assert.match(mayDo, /directly asks you, in words, to set one named project going, do so whatever the count/i, "a project the person names in words is set going whatever the count");
  assert.match(mayDo, /three bounds stay independent/i, "the floor, the project limit and the Run cap stay independent bounds");
  assert.match(mayDo, /Lowering the limit stops nothing already going/i, "lowering the limit stops nothing");
  assert.match(mayDo, /raised limit counts at your next reading/i, "a raised limit counts at the next sweep");
  assert.match(mayDo, /never change the limit yourself/i, "the GM never changes the project limit: it is the person's Profile line");
  assert.match(words, /never dispatch a new project when `factory motion` names no free place or cannot be read/i, "the never list holds the GM at a full or unreadable limit");
});

void test("the toy cases carry the project limit: at the limit the GM dispatches nothing and waits quietly", () => {
  const case13 = caseText(13);
  assert.match(case13, /four projects already hold a place/i, "Case 13 starts with the limit full");
  assert.match(case13, /no place is free/i, "factory motion names no free place");
  assert.match(case13, /sends health-chat's Manager no get to work message/i, "the GM dispatches no new project at the limit");
  assert.match(case13, /raises no Ask, Notice or report/i, "waiting at the limit raises nothing");
  assert.match(case13, /set health-chat going.*whatever the count/i, "a project the person names in words goes over the limit");
});

void test("the old dispatch gates are gone: no person's yes and no keep them going", () => {
  const words = text();
  const mayDo = mayDoText();
  assert.doesNotMatch(mayDo, /on the person's yes/i, "dispatch no longer waits on the person's yes");
  assert.doesNotMatch(words, /keep them going/i, "the keep-them-going condition is gone");
  assert.doesNotMatch(mayDo, /propose which Managers to set going/i, "the instructions no longer propose dispatch");
  assert.doesNotMatch(words, /dispatch proposals/i, "dispatch proposals are gone");
});

void test("dispatch is excused when the person is not using a GM, naming live page dispatch and floor changes, never a fault", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /duty is excused when the person is not using a GM/i, "the duty is excused when the person is not using a GM");
  assert.match(mayDo, /dispatch projects and change the floor from the live page themselves/i, "the example names live page dispatch and floor changes");
  assert.match(mayDo, /that silence is never a fault/i, "the excused silence is never called a fault");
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

void test("Case 4 passes over a paused project at the floor, though the floor mark counts it at or above", () => {
  const words = caseText(4);
  assert.match(words, /archive \(P2\)/i, "Case 4 has a paused project, archive, at P2");
  assert.match(words, /root Bead is deferred, so archive is paused/i, "archive is paused because its root Bead is deferred");
  assert.match(words, /only active projects at or above/i, "Case 4's outcome takes active projects only");
  assert.match(words, /not archive, which it passes over untouched because archive is paused/i, "Case 4 does not dispatch the paused project");
  assert.match(words, /even though the roadmap's floor mark counts it at or above the floor/i, "the floor mark alone would have included the paused project");
});

void test("Case 4 dispatches an unregistered project at the floor, though factory motion is shown every project's Runs for its folder", () => {
  const words = caseText(4);
  assert.match(words, /errands \(P2\)/i, "Case 4 has an unregistered project, errands, at the P2 floor");
  assert.match(words, /Archon has not registered errands/i, "errands is not registered with Archon");
  assert.match(words, /`factory motion` keeps those from counting for the wrong project/i, "factory motion keeps news's Run, listed for errands' unregistered folder, from counting for errands");
  assert.match(words, /errands holds no place/i, "the other project's Runs do not put errands in motion or hold it a place");
  assert.match(words, /an Epic Manager up for errands would still hold one/i, "an Epic Manager up would still put errands in motion");
  assert.match(words, /Two places are free under the limit of four/i, "the two dispatched projects take the free places");
  assert.match(words, /dispatches money and errands/i, "Case 4 dispatches errands as well as money");
});

void test("the toy cases read only the board the GM reads, so the answer key matches the instructions", () => {
  const words = cases();
  assert.match(caseText(4), /`factory motion` fresh before the sweep/i, "Case 4 runs factory motion fresh before the sweep, the read the Task boundary allows");
  assert.doesNotMatch(words, /archon workflow runs --status/, "no case has the GM work motion out by hand from filtered Run reads: factory motion reads it");

  assert.doesNotMatch(words, /bd ready|bd list/, "no case has the GM read a project's pieces, which gm.md forbids");
  assert.doesNotMatch(words, /what it would build/, "no case has the GM propose by what a project would build");
  assert.doesNotMatch(words, /other Beads/, "no case has the GM settle routing by reading a project's other Beads");
  assert.match(caseText(9), /settles it itself by reading READMEs and open Epics' titles/i, "Case 9 settles with READMEs and Epic titles alone");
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
  assert.match(mayDo, /spec-review Ask is a new question under `GM_NEW_QUESTION`, with no carve-out for the grant/, "a spec-review Ask is a new question under GM_NEW_QUESTION, with no carve-out for the grant");
  assert.match(mayDo, /a Notice brings it to you only while `GM_NEW_QUESTION` is on/, "a Notice brings a spec-review Ask only while GM_NEW_QUESTION is on");
  assert.match(mayDo, /while that setting is off[^.]*next wake's fresh `factory asks` read/, "while GM_NEW_QUESTION is off the GM finds a spec-review Ask on its next wake's fresh factory asks read");
  assert.match(mayDo, /a grant approval under spec approval may wait until then/, "while GM_NEW_QUESTION is off a grant approval under spec approval may wait until the next wake");
  assert.match(mayDo, /still sees the Ask in the asking pane and on the live page/, "while GM_NEW_QUESTION is off the person still sees the Ask in the asking pane and on the live page");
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
  const kept = caseText(10);
  assert.match(kept, /keeps every recorded answer/i, "Case 10's Spec keeps every recorded answer");
  assert.match(kept, /returns `pass`|checker passes|passes the Spec/i, "Case 10's fresh checker passes that Spec");
  assert.match(kept, /`factory answer --gm/, "Case 9 records the GM-marked approval");
  assert.match(kept, /reads no Spec itself|does not check the Spec itself|GM reads no Spec itself/i, "Case 10's GM checks nothing itself");
  assert.match(kept, /finds the Ask on a fresh `factory asks` read/, "Case 10's GM finds the Ask on a fresh factory asks read");
  assert.match(kept, /a Notice brings it to the GM only while `GM_NEW_QUESTION` is on/, "Case 10 says a Notice brings the Ask only while GM_NEW_QUESTION is on");
  assert.match(kept, /with that setting off[^.]*wakes nothing/, "Case 10 says the Ask wakes nothing while GM_NEW_QUESTION is off");
  assert.doesNotMatch(kept, /The Ask reaches the GM as a Notice/, "Case 10 no longer says the Ask reaches the GM as a Notice");

  const dropped = caseText(11);
  assert.match(dropped, /drops the recorded answer|drops a recorded answer/i, "Case 11's Spec drops a recorded answer");
  assert.match(dropped, /7am/, "Case 10 names the dropped answer: the 7am digest");
  assert.match(dropped, /read-aloud/, "Case 10 names the promise nobody asked about: the read-aloud button");
  assert.match(dropped, /`fail`.*missing answer.*unasked promise/s, "Case 11's checker fails naming the missing answer and the unasked promise");
  assert.match(dropped, /leaves the spec-review Ask open|leaves the Ask open/, "Case 10 leaves the Ask open for the person");
  assert.match(dropped, /`bd comments add <epic>/, "Case 10 comments the reasons on the Epic");
  assert.match(dropped, /records no answer/, "Case 10 records no answer");
  assert.doesNotMatch(dropped, /second checker|second comment/i, "Case 10 carries no dedup rule: nothing on the board marks a Spec already checked, so a revised Spec cannot be told from the failed one that way");
});

void test("the GM's How you speak says its words go to Mac-wide matters it owns, a rundown of every project is the catch-up report on a catch-up or status check, and no line calls a project's Runs still running or done (fac-as77.81.1, fac-as77.125.5)", () => {
  const howYouSpeak = howYouSpeakText();
  assert.match(howYouSpeak, /Your words go to the Mac-wide matters you own: the roadmap and its priorities, dispatch, routing, and project admin the person asked for\./, "the GM's own words cover the Mac-wide matters it owns");
  assert.match(howYouSpeak, /A rundown gathering every project's state is the catch-up report, given only when the person asks to be caught up in any words or for a status check/, "a rundown across projects is the catch-up report given on a catch-up or status check");
  assert.match(howYouSpeak, /send the person no line calling a project's Runs still running or done/, "the GM sends no still-running or done line about a project's Runs");
});

void test("when the person reverses a GM decision, the GM narrows that grant with the person's words", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /reverses a decision you made under a grant[^.]*narrow that grant with the person's words/s, "a reversal narrows the grant in the person's words");
});
