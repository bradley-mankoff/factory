/**
 * The Foreman's full instructions (fac-3s1x.5): what it may do, what it never does,
 * how it reads the board, how the Factory works, and the toy cases beside it. The seam
 * is the guidance text itself, as the Foreman reads it: project-manager/foreman.md and
 * the toy cases beside it. Prior art: tests/root-bead-guidance.test.ts (text the agent
 * reads). The test fails when the instructions stop naming the commands the Foreman
 * reads and writes with, so a cut-down rewrite cannot pass by reading right.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const instructions = join(root, "project-manager", "foreman.md");
const toyCases = join(root, "project-manager", "foreman-toy-cases.md");

const text = (): string => readFileSync(instructions, "utf8");
const cases = (): string => readFileSync(toyCases, "utf8");

void test("the Foreman's instructions file exists with the toy cases beside it", () => {
  assert.equal(existsSync(instructions), true, "project-manager/foreman.md exists");
  assert.equal(existsSync(toyCases), true, "the toy cases sit beside the instructions");
});

void test("the instructions say what the Foreman may do, naming each writer", () => {
  const words = text();
  assert.match(words, /factory asks/, "it lists what waits on the person with factory asks");
  assert.match(words, /show .* question in full/i, "it shows a question in full");
  assert.match(words, /factory answer/, "it records an answer with factory answer");
  assert.match(words, /report-pm/, "it passes words to a Manager with report-pm");
  assert.match(words, /open a Manager|open the .* Manager/i, "it opens a Manager with no session");
  assert.match(words, /factory new/, "it runs factory new on the person's word");
  assert.match(words, /get to work/, "it sends each Manager its get to work");
  assert.match(words, /roadmap order/, "dispatch follows roadmap order");
  assert.match(words, /keep them going/i, "it keeps dispatching after keep them going until stopped");
});

void test("the instructions say what the Foreman never does", () => {
  const words = text();
  assert.match(words, /never answer/i, "it never answers a question for the person");
  assert.match(words, /never decide/i, "it never decides anything for a Manager");
  assert.match(words, /never .*start.*[Rr]un|never start or stop a [Rr]un/, "it never starts or stops a Run");
  assert.match(words, /root Bead/, "the root Bead is its one exception for writing");
});

void test("the instructions say how the Foreman reads the board each time it is prompted", () => {
  const words = text();
  assert.match(words, /each time.*prompted|every time.*prompted/i, "the read happens on each prompt, never from a saved picture");
  assert.match(words, /factory roadmap/, "it reads the roadmap with factory roadmap");
  assert.match(words, /factory asks/, "it reads the open questions with factory asks");
  assert.match(words, /archon workflow runs/, "it reads recent Runs with archon workflow runs");
  assert.match(words, /bd ready/, "it reads ready work with bd ready");
  assert.match(words, /bd list/, "it reads claimed work with bd list");
  assert.match(words, /pm-/, "it reads which Managers are up from the herdr panes named pm-<folder>");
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
  assert.match(words, /factory sessions/, "it says what factory sessions does");
  assert.match(words, /factory version/, "it says what factory version does");
  assert.match(words, /factory update/, "it says what factory update does");
  assert.match(words, /factory ask.*machinery|factory quiet.*machinery/s, "it says factory ask and factory quiet are machinery left out here");
  assert.match(words, /deserves its own project|belongs in an existing|needs no Factory/i, "it helps the person judge new work: its own project, an existing one, or no Factory at all");
});

void test("the instructions never point the Foreman at its own toy cases", () => {
  const words = text();
  assert.doesNotMatch(words, /foreman-toy-cases/, "no pointer hands the running Foreman its own answer key");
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
