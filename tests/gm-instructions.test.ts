/**
 * The GM's full instructions (fac-3s1x.5, reshaped by fac-ook.8): with the live
 * page showing what waits on the person and what is in motion, the GM stops
 * collecting questions and keeps only conversation — answering questions about
 * how the Factory works and what state it is in, priority changes in words,
 * project admin including tidying spaces, and talking a new idea through in
 * broad strokes before setting the project up and handing the idea to its new
 * Project Manager. The seam is the guidance text itself, as the GM reads it:
 * project-manager/gm.md and the toy cases beside it. Prior art:
 * tests/root-bead-guidance.test.ts (text the agent reads). The test fails when
 * the instructions stop naming the commands the GM reads and writes with, or
 * go back to listing what waits, so a cut-down rewrite cannot pass by reading
 * right.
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

void test("the instructions say what the GM may do, naming each thing it keeps", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /Answer questions about how the Factory works and what state it is in/, "it answers questions about how the Factory works and what state it is in");
  assert.match(mayDo, /report-pm/, "it passes words to a Manager with report-pm");
  assert.match(mayDo, /open a Manager|open the .* Manager/i, "it opens a Manager with no session");
  assert.match(mayDo, /factory new/, "it runs factory new on the person's word");
  assert.match(mayDo, /factory spaces/, "it tidies spaces with factory spaces");
  assert.match(mayDo, /root Bead/, "it changes a root Bead from the person's words");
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
});

void test("the GM never records an answer to a waiting question, and the person answers on the page", () => {
  const words = text();
  assert.match(words, /never record an answer to a waiting question yourself with `factory answer`: the person answers on the page, in place/i, "it never records a waiting answer itself; the person answers on the page");
});

void test("the instructions say how the GM reads the board each time it is prompted, to answer about state", () => {
  const board = boardText();
  assert.match(board, /each time.*prompted|every time.*prompted/i, "the read happens on each prompt, never from a saved picture");
  assert.match(board, /factory roadmap/, "it reads the roadmap with factory roadmap");
  assert.match(board, /archon workflow runs/, "it reads recent Runs with archon workflow runs");
  assert.match(board, /bd ready/, "it reads ready work with bd ready");
  assert.match(board, /bd list/, "it reads claimed work with bd list");
  assert.match(board, /pm-/, "it reads which Managers are up from the herdr panes named pm-<folder>");
  assert.doesNotMatch(board, /factory asks/, "it no longer reads factory asks to list what waits; the page shows that");
});

void test("the instructions say PMs open EMs and its board reads EM panes beside PM panes", () => {
  const words = text();
  assert.match(words, /opens an EM per Epic with `em <epic id>`/, "a PM opens an EM per Epic with em");
  assert.match(words, /never starts a building Run itself/, "a PM never starts a building Run itself");
  assert.match(words, /the one exception is a background research Run/, "the one exception is a background research Run");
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
  assert.match(words, /factory new/, "it says what factory new does");
  assert.match(words, /factory publish/, "it says what factory publish does");
  assert.match(words, /factory sessions/, "it says what factory sessions does");
  assert.match(words, /factory version/, "it says what factory version does");
  assert.match(words, /factory update/, "it says what factory update does");
  assert.match(words, /factory spaces/, "it says what factory spaces does");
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
  assert.match(words, /tidy|factory spaces/i, "a case tidies spaces");
  assert.match(words, /broad strokes/i, "a case talks a new idea through in broad strokes");
  assert.match(words, /no grilling|no formal interview|never grills/i, "the new-idea case has no grilling");
  assert.match(words, /factory new/, "the new-idea case runs factory new");
  assert.match(words, /first Notice/i, "the new-idea case hands the idea to the new Manager as its first Notice");
  assert.match(words, /never answers a waiting question/i, "a case never answers a waiting question for the person");
  assert.match(words, /one-off|no project|needs no Factory/i, "a case judges a one-off to need no project");
  assert.match(words, /without naming a project|names no project/i, "a case routes an idea that names no project");
  assert.match(words, /which project.*why in one line|why in one line/i, "the routing case says which project it chose and why in one line");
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

void test("the GM routes an idea, question or problem that names no project to the right project's Manager, saying which project and why", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /route an idea, a question or a problem without naming a project/i, "it covers an idea, question or problem that names no project");
  assert.match(mayDo, /which project it belongs to from the project list \(`~\/.config\/factory\/projects`\), each project's root Bead and its open Epics/, "it works out the project from the project list, each root Bead and the open Epics");
  assert.match(mayDo, /say which project you chose and why in one line/i, "it says which project it chose and why in one line");
  assert.match(mayDo, /hand the person's words to that project's Manager with `report-pm <project folder> "<their words>"`, unchanged/i, "it hands the person's words to that Manager with report-pm, unchanged");
  assert.match(mayDo, /still decide nothing for a Manager/i, "it still decides nothing for a Manager");
  assert.match(mayDo, /Manager grills, specs and plans/i, "the Manager grills, specs and plans");
});

void test("the GM asks in one question when an idea fits no project or plausibly two, and offers factory new when it fits none", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /fits no project, or plausibly two/i, "it covers fitting no project, or plausibly two");
  assert.match(mayDo, /ask the person in one question with your recommendation/i, "it asks the person in one question with its recommendation");
  assert.match(mayDo, /framed so one word answers it/i, "the question is framed so one word answers it");
  assert.match(mayDo, /offer `factory new <name>` when it fits no project at all/i, "it offers factory new when it fits no project at all");
});

void test("the GM names only factory new among the project-making commands, because shutter, unshutter and delete do not exist yet", () => {
  const mayDo = mayDoText();
  assert.match(mayDo, /Name only `factory new` among the project-making commands: the shutter, unshutter and delete commands do not exist yet\./, "it names only factory new, and says the shutter, unshutter and delete commands do not exist yet");
});

void test("the GM's example of a Notice repeats the person's own words, not a get-to-work dispatch", () => {
  const howYouSpeak = howYouSpeakText();
  assert.match(howYouSpeak, /From the GM, on the person's word:/, "its example Notice says it carries the person's word");
  assert.doesNotMatch(howYouSpeak, /get to work/i, "its example is no longer a get-to-work dispatch, now that the GM does not dispatch");
});

void test("the GM's How you speak points to the page for what waits instead of showing each Ask", () => {
  const howYouSpeak = howYouSpeakText();
  assert.match(howYouSpeak, /page.*what waits|what waits.*page/i, "it points the person to the page for what waits");
  assert.doesNotMatch(howYouSpeak, /whenever you show the person an Ask, show its question word for word/i, "it no longer shows each Ask word for word itself");
  assert.doesNotMatch(howYouSpeak, /what waits on them, the question in full/i, "it no longer promises what waits and the question in full");
});
