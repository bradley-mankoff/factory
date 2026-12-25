/**
 * The README's first screen tells a stranger what sets the Factory apart, how it
 * fits together, and how to start (fac-mre8.18). The seam is the README itself as
 * GitHub shows it to a stranger: what a person reads top to bottom, in order,
 * without following any link. The expected words and times are the Human's settled
 * ones (fac-mre8.12, Q58, Q59, Q65, Q70), written here as literals.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const readme = readFileSync(join(root, "README.md"), "utf8");

/** Where a marker sits in the README, failing the test when it is absent. */
const at = (marker: string): number => {
	const index = readme.indexOf(marker);
	assert.ok(index >= 0, `the README names ${marker}`);

	return index;
};

/** The one Mermaid diagram, from its opening fence to the fence that closes it. */
const diagram = readme.slice(at("```mermaid"), readme.indexOf("```", at("```mermaid") + 3));

void test("the README opens with what sets the Factory apart, in the Human's four points", () => {
	const firstScreen = readme.slice(0, at("```mermaid"));
	assert.match(firstScreen, /several ways in/i, "the first point is several ways in");
	assert.match(firstScreen, /\bGM\b/, "the first point names the GM");
	assert.match(firstScreen, /\bPM\b/, "the first point names a PM per project");
	assert.match(firstScreen, /\bEM\b/, "the first point names an EM per Epic");
	assert.match(firstScreen, /customiz/i, "a point says the Factory is customizable");
	assert.match(firstScreen, /scales with intelligence/i, "a point says it scales with intelligence");
	assert.match(firstScreen, /agents write their own Archon Workflows/i, "the scaling point says agents write their own Workflows");
	assert.match(firstScreen, /lean but structured/i, "a point says lean but structured");
	assert.match(firstScreen, /predictable and consistent/i, "that point says predictable and consistent");
});

void test("one Mermaid diagram shows both the nesting of the tools and the chain of agents", () => {
	for (const word of ["Terminal", "herdr", "pi", "Beads", "Archon"]) {
		assert.match(diagram, new RegExp(word, "i"), `the diagram names ${word}`);
	}

	for (const word of ["GM", "PM", "EO", "EM", "Run", "Notice", "Human"]) {
		assert.match(diagram, new RegExp(`\\b${word}\\b`), `the diagram names ${word}`);
	}
});

void test("the first screen runs in order: apart, diagram, what you need, the one command, what happens next, factory new", () => {
	const order = [
		at("Several ways in"),
		at("```mermaid"),
		at("## What you need"),
		at("curl -fsSL https://raw.githubusercontent.com/bradley-mankoff/factory/main/scripts/install-command | sh"),
		at("15 to 35 minutes"),
		at("factory new <name>"),
	];

	for (let i = 1; i < order.length; i++) {
		assert.ok(order[i] > order[i - 1], `first-screen item ${i} comes after item ${i - 1}`);
	}
});

void test("what you need names a model provider, the Mac it was tested on, and Homebrew", () => {
	const neededSection = readme.slice(at("## What you need"), at("## Install"));
	assert.match(neededSection, /at least one model provider/i, "it says a person needs at least one model provider");
	assert.match(neededSection, /anything pi accepts/i, "it says anything pi accepts works");
	assert.match(neededSection, /Claude bridge/i, "it names the Claude bridge for a Claude subscription");
	assert.match(neededSection, /Apple-silicon/i, "it names an Apple-silicon Mac");
	assert.match(neededSection, /macOS 26/, "it names macOS 26");
	assert.match(neededSection, /untested/i, "anything else is called untested");
	assert.match(neededSection, /Homebrew/, "it names Homebrew");
});

void test("what happens next says how long Homebrew, the install and the guided setup take", () => {
	const installSection = readme.slice(at("## Install"), at("## Set up a project"));
	assert.match(installSection, /Homebrew first/i, "it says Homebrew comes first when missing");
	assert.match(installSection, /15 to 35 minutes/, "it times Homebrew on a blank Mac");
	assert.match(installSection, /about 20 minutes/, "it times the install at about 20 minutes");
	assert.match(installSection, /guided setup/i, "it names the short guided setup");
});

void test("questions reach the Human directly from the Owner, EM and PM that asked, and the page shows them without forwarding questions up a tier", () => {
	assert.match(diagram, /EO\s*-->\|"questions to the Human in its own pane"\| Human/, "the diagram shows an Epic Owner asking the Human directly");
	assert.match(diagram, /EM\s*-->\|"demo gates to the Human in its own pane"\| Human/, "the diagram shows an EM showing the Human only demo gates, directly");
	assert.doesNotMatch(diagram, /EM\s*-->\|"questions to the Human/, "the diagram no longer shows an EM asking the Human general questions");
	assert.match(diagram, /PM\s*-->\|"questions to the Human in its own pane"\| Human/, "the diagram shows a PM asking the Human directly");
	assert.doesNotMatch(diagram, /reads every open question/, "the diagram no longer shows the GM reading every open question; the page shows them");
	assert.match(diagram, /EM\s*-->\|"Epic ready to land, Epic wrong or a question or clash, or Run ended without landing"\| EO/, "the diagram shows an EM telling its Epic Owner when its Epic is ready to land, when its Epic is wrong or leaves a question or clash, or when a Run ended without landing");
	assert.doesNotMatch(diagram, /questions up/, "the diagram draws no questions travelling up a tier");
	assert.match(readme, /live page shows every open question/, "the prose says the live page shows every open question");
	assert.match(readme, /GM is not woken for each new question/, "the prose says the GM is not woken for each new question by default (fac-as77.125.6)");
	assert.match(readme, /waits quietly in its kept store for the one catch-up report/, "the prose says a new question's line waits in the kept store for the catch-up report");
	assert.doesNotMatch(readme, /GM hears of each new question as a one-line event/, "the prose no longer wakes the GM for each new question");
	assert.doesNotMatch(readme, /keeps only conversation/, "the prose no longer keeps the GM to conversation only");
	assert.doesNotMatch(readme, /GM gathers every open question/i, "the prose no longer says the GM gathers every open question");
	assert.doesNotMatch(readme, /Talk to the GM to see everything that waits on you/i, "the opening no longer sends the person to the GM for everything that waits");
	assert.match(readme, /shows it in full in its own pane/, "whoever asks shows the question in full in its own pane");
	assert.match(readme, /an Epic Owner for its Epic's planning, an EM only for a demo gate, or a PM for routing or promotion/, "the prose names who asks the Human what: an Epic Owner its planning, an EM only a demo gate, a PM routing or promotion");
	assert.match(readme, /A question is never forwarded from one tier to the next/, "the prose says no question is forwarded up a tier to be answered instead");
	assert.match(readme, /an EM tells its Epic Owner only when its Epic is ready to land, when the Epic itself is wrong or leaves a question or clash it cannot decide, or when a Bead's Run ended without landing, or when a Bead's Run landed with spec review notes on the Bead — its PM instead for an Epic opened before Owners existed/, "the prose names the four cases an EM tells its Epic Owner in, the fourth being a landed Run with spec review notes, and its PM instead for an Epic with no Owner");
	assert.doesNotMatch(readme, /or when a Bead's Run ended without landing — its PM instead for an Epic opened before Owners existed/, "the prose no longer ends the cases at a Run that ended without landing");
	assert.doesNotMatch(readme, /an EM tells its PM only when/, "the prose no longer sends an EM's reports to its PM as the ordinary case");
	assert.doesNotMatch(readme, /only when its Epic is ready to land\./, "the old ready-to-land-only wording is gone");
	assert.doesNotMatch(readme, /answers come back down/i, "the README does not claim answers pass back down through the GM");
	assert.doesNotMatch(readme, /Questions travel up/i, "the README does not route questions up EM, PM, GM");
});

void test("the README says an answered Ask is done once its Manager runs factory acted, which writes the acted-on comment, with --close and --all, and names the close notice (fac-as77.126.3)", () => {
	assert.match(readme, /marks it acted on with `factory acted <bead id>`/, "the README's questions prose names factory acted as the step that finishes an answered Ask");
	assert.match(readme, /`Acted on/, "the README describes the acted-on comment");
	assert.match(readme, /--close/, "the README names --close on factory acted");
	assert.match(readme, /--all/, "the README names --all on factory acted");
	assert.match(readme, /adds a line naming `factory acted <bead id>` to a Manager's own close of a Bead still carrying an answered Ask/, "the README describes the close notice where a Manager meets it");
});

void test("the README counts thirteen pi extensions and names the triage agent's, the tool-result cap's and the tool-less Ember placeholder's, and the Run folder's README lists its files", () => {
	assert.match(readme, /thirteen pi extensions of its own/, "the README counts thirteen extensions, including project-manager/tool-result-cap.ts and project-manager/tool-less-ember.ts");
	assert.match(readme, /pi-agent\/triage-tools\.ts/, "the README names pi-agent/triage-tools.ts among the Factory's extensions");
	assert.match(readme, /project-manager\/tool-result-cap\.ts/, "the README names project-manager/tool-result-cap.ts among the Factory's extensions");
	assert.match(readme, /project-manager\/tool-less-ember\.ts/, "the README names project-manager/tool-less-ember.ts among the Factory's extensions");
	assert.doesNotMatch(readme, /\btwelve pi extensions\b/, "the README no longer leaves the tool-less Ember extension uncounted");
	const piAgentReadme = readFileSync(join(root, "pi-agent", "README.md"), "utf8");
	assert.match(piAgentReadme, /`triage-tools\.ts`/, "pi-agent/README.md lists triage-tools.ts in its file list");
	assert.match(piAgentReadme, /`agents\/triage\.md`/, "pi-agent/README.md lists agents/triage.md in its file list");
});

void test("the moved run-folder list keeps its original wording", () => {
	assert.match(readme, /pi-chains, pi-flows and pi-bash-timeout in the Factory's Run pi folder/, "the moved paragraph keeps 'and' before pi-bash-timeout");
});

void test("the design detail sits below the first screen under its own heading, and no line count is claimed under 5,000", () => {
	const builtHeadingIndex = readme.indexOf("## How the Factory is built");
	assert.ok(builtHeadingIndex > at("factory new <name>"), "the built heading sits below your first project");
	assert.ok(readme.indexOf("project-manager/status-check.ts", builtHeadingIndex) >= 0, "the extensions detail sits under that heading");
	assert.doesNotMatch(readme, /under 5,?000/i, "the README claims no count under 5,000 lines");
	assert.doesNotMatch(readme, /fewer than 5,?000/i, "the README claims no count under 5,000 lines");
});
