/**
 * The Factory's own engineering skills (fac-6a7.5): tdd and codebase-design. The code-review
 * skill is retired (fac-0r6.3): review happens in Runs, whose prompts stay under prompts/ and
 * are checked where a Run's nodes read them (prompt-guidance.test.ts). Most tests' seam is
 * what a session loads, so they install the Factory on a temporary Mac and read the files
 * back where pi finds them, with the fuller files each one names. The front-matter test
 * reads the shipped SKILL.md files in the repo instead, in both the folders the Factory
 * ships skills in (fac-p3z): install copies each folder whole, so the repo's copy is the
 * file a session loads.
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, test } from "node:test";
import { makeMac, repoRoot, squashProfile } from "./fixtures/install-mac.ts";

/** The engineering skills the Factory ships, by the names pi loads them under. */
const skillNames = ["tdd", "codebase-design"];

/** One temporary Mac, installed once: every test below reads what install left there. */
const mac = makeMac({ profile: squashProfile });

before(() => {
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);
});

after(() => rmSync(dirname(mac.home), { recursive: true, force: true }));

/** One skill as the installed Factory holds it, which is what a session loads. */
const installedSkill = (name: string): string =>
	readFileSync(join(mac.home, ".local", "share", "factory", "skills", name, "SKILL.md"), "utf8");

/** Every absolute path under the Factory's root that a skill names, as this Mac reads it. */
const namedFactoryFiles = (text: string): Array<string> =>
	[...text.matchAll(/~\/\.local\/share\/factory\/[^\s`'"),]+/g)].map(([path]) =>
		join(mac.home, path.slice("~/".length)),
	);

/** Whether a folder holds an entry of that name. lstat does not follow a link, so a link
 * whose target is gone still counts: that is what an earlier install's code-review link
 * becomes once the skill leaves the repo, and the install must remove the entry itself.
 * throwIfNoEntry keeps every other error, such as an unreadable folder, from reading as
 * an absent entry. */
const holdsEntry = (folder: string, name: string): boolean =>
	lstatSync(join(folder, name), { throwIfNoEntry: false }) !== undefined;

/** The first line of a skill that contains the text, so a rule is checked where it is stated. */
const lineContaining = (text: string, needle: string): string => {
	const line = text.split("\n").find((each) => each.includes(needle));
	assert.ok(line, `a line of the skill contains ${needle}`);

	return line;
};

/** The part of a flattened skill between two step headings, so a step is checked where it stands and the split that finds it is written once. */
const sectionBetween = (flat: string, from: string, to: string): string | undefined =>
	flat.split(from)[1]?.split(to)[0];

/** A planning skill's short-name rule, checked the same way wherever the skill writes or opens an Epic: the `bd update` that sets it, the two-to-four-word length, and what the name is for. */
const assertSkillSetsShortName = (name: string, update: RegExp): void => {
	const text = installedSkill(name);
	const line = lineContaining(text, "--set-metadata short_name");
	assert.match(line, update, `${name} sets the short name with bd update --set-metadata`);
	assert.match(line, /two to four words/, `the short name ${name} asks for is two to four words`);
	assert.match(text.replaceAll(/\s+/g, " "), /naming what the Epic is about rather than restating its title/, `${name} says the short name names what the Epic is about rather than restating its title`);
};

void test("each engineering skill names only files that install puts in place", () => {
	for (const name of skillNames) {
		const named = namedFactoryFiles(installedSkill(name));
		assert.ok(named.length > 0, `${name} names a fuller file by absolute path`);

		for (const path of named) {assert.ok(existsSync(path), `${relative(mac.home, path)}, named by ${name}, is installed`);}
	}
});

void test("the gm-council helper ships beside the skill through the Managers' pi folder link", () => {
	const link = join(managerPiFolder, "skills", "gm-council");
	assert.ok(existsSync(join(link, "scripts", "watch-panes.py")), "the helper ships beside the skill through the link");
});

void test("the gm-council skill runs its helper from where install puts the skill", () => {
	assert.match(installedSkill("gm-council"), /~\/\.local\/share\/factory\/skills\/gm-council\/scripts\/watch-panes\.py/, "it runs the helper from where install puts the skill");
});

void test("the gm-council skill names no path in the GM's scratch skills folder", () => {
	assert.doesNotMatch(installedSkill("gm-council"), /\.local\/state\/factory\/gm\/skills\//, "no path names the GM's scratch skills folder");
});

void test("the gm-council skill keeps council folders outside every project", () => {
	assert.match(installedSkill("gm-council"), /~\/\.local\/state\/factory\/gm\/councils\//, "council folders stay under ~/.local/state/factory/gm/councils/");
});

void test("install leaves no code-review skill in ~/.agents/skills or the installed Factory", () => {
	assert.equal(holdsEntry(join(mac.home, ".agents", "skills"), "code-review"), false, "~/.agents/skills holds no code-review entry");
	assert.equal(holdsEntry(join(mac.home, ".local", "share", "factory", "skills"), "code-review"), false, "the installed Factory holds no code-review skill");
});

void test("install removes the code-review link an earlier install left in ~/.agents/skills", () => {
	const old = makeMac({ profile: squashProfile });

	try {
		const installed = join(old.home, ".local", "share", "factory", "skills", "code-review");
		mkdirSync(installed, { recursive: true });
		writeFileSync(join(installed, "SKILL.md"), "---\nname: code-review\n---\n");
		symlinkSync(installed, join(old.home, ".agents", "skills", "code-review"));
		assert.equal(holdsEntry(join(old.home, ".agents", "skills"), "code-review"), true, "the earlier install's link is in place before install runs");
		const result = old.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(holdsEntry(join(old.home, ".agents", "skills"), "code-review"), false, "the retired skill's link is gone");
	} finally {
		rmSync(dirname(old.home), { recursive: true, force: true });
	}
});

void test("install leaves a person's own code-review copy alone", () => {
	const own = makeMac({ profile: squashProfile });

	try {
		const copy = join(own.home, ".agents", "skills", "code-review", "SKILL.md");
		mkdirSync(dirname(copy), { recursive: true });
		writeFileSync(copy, "# the person's own code-review\n");
		const result = own.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(readFileSync(copy, "utf8"), "# the person's own code-review\n", "the person's own skill is left as it is");
	} finally {
		rmSync(dirname(own.home), { recursive: true, force: true });
	}
});

void test("install keeps both review prompts, which a Run's review nodes read", () => {
	for (const prompt of ["review_spec.md", "review_standards.md"]) {
		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "prompts", prompt)), `the installed Factory holds ${prompt}`);
	}
});

/** The planning skills that put questions to the Human (fac-3mz.6): grilling and to-spec
 * reach the Human through factory, on the Idea's Epic, so every round and every review is
 * an Ask that every screen can show. */
void test("the grilling skill opens the Idea's Epic before the first round", () => {
	const line = lineContaining(installedSkill("grilling"), "bd create --type=epic");
	assert.match(line, /before the first round/);
});

void test("the grilling skill opens a new Epic only when the caller was handed none, and has an Epic Owner grill on its own Epic (fac-as77.81.11)", () => {
	const text = installedSkill("grilling").replaceAll(/\s+/g, " ");
	assert.match(text, /An Epic Owner grills on its own Epic, and any caller handed an Epic grills on that Epic and opens no other/, "an Owner grills on its own Epic and a caller handed an Epic opens no other");
	assert.match(text, /Only when no Epic was handed over, as when a Project Manager plans an Epic with no Owner, open the Idea's Epic/, "a new Epic opens only when none was handed over");
	assert.ok(text.indexOf("An Epic Owner grills on its own Epic") < text.indexOf("bd create --type=epic"), "the Owner's own Epic is named before the command that opens a new one");
});

void test("the to-spec skill names the Epic grilling ran on, whether opened or handed over (fac-as77.81.11)", () => {
	const text = installedSkill("to-spec").replaceAll(/\s+/g, " ");
	assert.match(text, /the Epic grilling ran on, whether grilling opened it under the project's root Bead or the caller handed it over/, "step 3 names the Epic grilling ran on, opened or handed over");
	assert.doesNotMatch(text, /Grilling opened that Epic|the Epic the grilling opened/, "no sentence says grilling always opened the Epic");
});

void test("the Factory map describes to-spec as writing into the Epic grilling ran on (fac-as77.81.11)", () => {
	const line = readFileSync(join(repoRoot, "map", "paths.txt"), "utf8").split("\n").find((each) => /^\s+to-spec\//.test(each));
	assert.ok(line, "map/paths.txt lists the to-spec skill");
	assert.match(line, /Write a Spec into the Epic grilling ran on/, "the map names the Epic grilling ran on");
	assert.doesNotMatch(line, /grilling opened/, "the map no longer says grilling always opened the Epic");
});

void test("the grilling skill puts each round on the Epic with factory ask", () => {
	assert.match(lineContaining(installedSkill("grilling"), "factory ask"), /factory ask <epic id> grilling/);
});

void test("the grilling skill frames a round so one word answers it", () => {
	const line = lineContaining(installedSkill("grilling"), "one word answers it");
	assert.match(line, /yes/);
});

void test("the grilling skill records the round's answer with factory answer", () => {
	assert.match(lineContaining(installedSkill("grilling"), "factory answer"), /factory answer <epic id>/);
});

/** The grilling skill's rule on what a question may ask (fac-as77.94.1): a question is asked
 * only when its answer changes something the Human would notice, and is worded as those
 * consequences. The section between the two headings is where the rule stands. */
const grillingQuestionSection = (): string | undefined =>
	sectionBetween(installedSkill("grilling").replaceAll(/\s+/g, " "), "## What a question may ask", "## Reaching the Human");

void test("the grilling skill asks only what changes something the Human would notice, as each choice's consequence", () => {
	const section = grillingQuestionSection();
	assert.ok(section, "the grilling skill has a section on what a question may ask");
	assert.match(section, /Before asking, name for each choice what the Human would notice/, "it names what each choice would change before asking");
	assert.match(section, /A question with nothing noticeable on any side is not the Human's: decide it yourself/, "a question with nothing noticeable is the Manager's to decide, not ask");
	assert.match(section, /states each choice as its consequence: the delay, cost, risk, who must act, or what breaks/, "each choice is stated as its consequence");
	assert.match(section, /Name a technical part only where the Human meets it directly/, "a technical part is named only where the Human meets it");
	assert.match(section, /keep your recommendation/, "the recommendation stays on every question");
});

void test("the grilling skill explains a Factory term by what it does for the Human or leaves it out, Bead ids and Notice included", () => {
	const section = grillingQuestionSection();
	assert.ok(section, "the grilling skill has a section on what a question may ask");
	assert.match(section, /A Factory term in a question the Human sees is explained by what it does for the Human, in the same sentence, or left out/, "a Factory term is explained by what it does for the Human or left out");
	assert.match(section, /Bead ids, which never appear bare: leave the id out altogether/, "a Bead id is left out altogether, never carried bare");
	assert.match(section, /say what that piece of work does for the Human instead/, "other work is named by what it does for the Human instead of by its id");
	assert.match(section, /words such as Notice, Epic, Run and landing/, "words such as Notice are covered by the term rule");
});

void test("the grilling skill gives every choice, waiting included, its own delay, cost or risk", () => {
	const section = grillingQuestionSection();
	assert.ok(section, "the grilling skill has a section on what a question may ask");
	assert.match(section, /Every choice carries its own delay, cost or risk, waiting and doing nothing included/, "every choice, waiting included, gives its own delay, cost or risk");
	assert.match(section, /what the Human gets under it, and its own delay, cost or risk/, "each choice states what the Human gets and its own delay, cost or risk");
});

void test("the grilling skill asks one decision in each question", () => {
	const section = grillingQuestionSection();
	assert.ok(section, "the grilling skill has a section on what a question may ask");
	assert.match(section, /Ask one decision in each question/, "one question asks one decision");
});

void test("the grilling skill does not offer a choice named only by its mechanism or internal gain", () => {
	const section = grillingQuestionSection();
	assert.ok(section, "the grilling skill has a section on what a question may ask");
	assert.match(section, /A choice named only by its mechanism or its internal gain gives the Human nothing to weigh/, "a choice named only by mechanism or internal gain is not put to the Human as it stands");
});

void test("the grilling skill carries the guarded-push question as the Manager's to decide, not ask", () => {
	const section = grillingQuestionSection();
	assert.ok(section, "the grilling skill has a section on what a question may ask");
	assert.match(section, /Should every squash landing push guarded, naming the commit the branch must still be on\?/, "the guarded-push question is quoted as it was asked");
	assert.match(section, /The Manager decides yes and records it/, "the guarded-push question is decided by the Manager instead of asked");
});

void test("the grilling skill carries the wait-or-land question as the restatement to ask", () => {
	const section = grillingQuestionSection();
	assert.ok(section, "the grilling skill has a section on what a question may ask");
	assert.match(section, /An Epic's final review takes about 25 minutes/, "the wait-or-land restatement is quoted");
	assert.match(section, /stop and review again \(nothing lands that a reviewer did not read/, "the restatement names what stopping gets the Human");
	assert.match(section, /land anyway once the tests pass \(no delay, but a clash the tests miss can reach main unread\)/, "the restatement names what landing costs and risks");
});

void test("the grilling skill records each round's decisions made without asking as one comment on the Epic", () => {
	const section = grillingQuestionSection();
	assert.ok(section, "the grilling skill has a section on what a question may ask");
	assert.match(section, /For each round, put the decisions you made without asking in one comment on the Epic/, "one comment per round holds the decisions");
	assert.match(section, /one line each naming the question, the choice and the reason/, "each line names the question, the choice and the reason");
	assert.match(section, /bd comments add <epic id>/, "it gives the command that records them");
});

void test("the grilling skill keeps grilling with a Manager on a strong model, never handed to a Scout, a Run or an Epic Manager", () => {
	const section = grillingQuestionSection();
	assert.ok(section, "the grilling skill has a section on what a question may ask");
	assert.match(section, /Grilling stays with a Manager on a strong model/, "grilling stays with a Manager on a strong model");
	assert.match(section, /never hand a round, or the judging of what the Human would notice, to a Scout, a Run or an Epic Manager/, "no round is handed to a Scout, a Run or an Epic Manager");
});

void test("the grilling skill marks the round's answer acted on with factory acted, not by removing the answered label", () => {
	const text = installedSkill("grilling");
	assert.match(lineContaining(text, "factory acted"), /factory acted <epic id>/, "once the round is acted on, grilling runs factory acted on the Epic");
	assert.doesNotMatch(text, /bd label remove <epic id> answered/, "grilling no longer sends the Manager to remove the answered label by hand");
});

void test("the to-spec skill marks a Spec review answer acted on with factory acted under ask and under self, not by removing the answered label", () => {
	const text = installedSkill("to-spec").replaceAll(/\s+/g, " ");
	assert.match(text, /Once the Human approves, mark every answer acted on with `factory acted --all <epic id>`/, "under ask, approval marks every answer acted on, the changes and the approval, with factory acted --all");
	assert.match(text, /once the Human has answered and you have acted on it, mark it acted on with `factory acted <epic id>`/, "under self, an acted-on answer is marked acted on with factory acted");
	assert.doesNotMatch(text, /bd label remove <epic id> answered/, "to-spec no longer sends the Manager to remove the answered label by hand");
});

void test("the to-spec skill writes the Spec into the Epic the grilling ran on", () => {
	const text = installedSkill("to-spec");
	const line = lineContaining(text, "Write the Spec into the Epic's description");
	assert.match(line, /rather than making another/);
});

void test("the wayfinder skill makes an Epic Owner's own Epic the Map and has it ask the Project Manager by Notice for each Spec's Epic (fac-as77.81.11)", () => {
	const text = installedSkill("wayfinder").replaceAll(/\s+/g, " ");
	assert.match(text, /An Epic Owner makes no new Epic for the Map: the Owner's own Epic becomes the Map/, "an Owner's own Epic becomes the Map");
	assert.match(text, /for each Spec the Map settles, the Owner asks its Project Manager by Notice to create that Epic under the root Bead and open its Owner with `em <epic id>`/, "each Spec's Epic is asked of the Project Manager by Notice");
});

void test("every Epic the to-spec skill makes opens under the project's root Bead", () => {
	// Wayfinding ends by writing each Spec in the Destination with to-spec, which makes
	// one Epic per Spec under the project's root Bead (fac-3s1x.3), so the roadmap tree
	// stays whole. The grilling path still writes into the Epic grilling ran on.
	const text = installedSkill("to-spec");
	const makes = text.split("\n").filter((each) => each.includes("bd create --type=epic"));
	assert.ok(makes.length > 0, "to-spec names the Epic it makes for a Map's Spec");

	for (const line of makes) {
		assert.match(line, /--parent=<root id>/, `an Epic to-spec makes opens under the root: ${line}`);
		assert.match(line, /--no-inherit-labels/, `it carries none of the root's labels: ${line}`);
	}
});

void test("the to-spec skill creates a repo's Beads with the maintainer role, so a fork reads its own Beads", () => {
	assert.match(lineContaining(installedSkill("to-spec"), "bd init"), /bd init --role maintainer/);
});

void test("the to-spec skill puts the Spec review on the Epic as an Ask", () => {
	assert.match(lineContaining(installedSkill("to-spec"), "factory ask"), /factory ask <epic id> spec-review/);
});

void test("the to-spec skill says what FACTORY_SPEC_REVIEW=ask, =auto and =self each do with a Spec (fac-as77.81.5)", () => {
	const flat = installedSkill("to-spec").replaceAll(/\s+/g, " ");
	assert.match(flat, /`\$FACTORY_SPEC_REVIEW`/, "the skill reads the setting start exported to the shell");
	assert.match(flat, /neither `ask`, `auto` nor `self`/, "an unrecognised value is named as falling back to ask");
	assert.match(flat, /ask.*factory ask <epic id> spec-review/s, "ask puts the Spec review to the Human as an Ask");
	assert.match(flat, /auto/, "auto is named beside ask");
	assert.match(flat, /do not put[^.]*Ask/i, "auto puts no spec-review Ask");
	assert.match(flat, /say in this pane[^.]*Spec[^.]*name[^.]*Epic/si, "auto says in the pane the Spec was written and names the Epic where it can be read");
	assert.match(flat, /self[^.]*approve[^.]*Spec yourself/s, "self approves its own Spec");
	assert.match(flat, /self[^.]*spec-review Ask[^.]*only when[^.]*want the Human's judgment/s, "under self the planner puts a spec-review Ask only when the planner wants the Human's judgment");
	assert.match(flat, /Grilling is unchanged under any (?:of the three values|value)/, "grilling is unchanged under any value");
});

void test("the to-spec skill lists grilling's decisions made without asking under Implementation Decisions as the Manager's own", () => {
	const decisions = sectionBetween(installedSkill("to-spec").replaceAll(/\s+/g, " "), "## Implementation Decisions", "## Testing Decisions");
	assert.ok(decisions, "the Spec template has an Implementation Decisions section");
	assert.match(decisions, /the decisions grilling made without asking the Human, each marked as the Manager's own/, "grilling's unasked decisions are the Manager's own under Implementation Decisions");
});

void test("the to-spec skill tells the Manager to set an Epic's short_name where it writes or creates the Epic", () => {
	assertSkillSetsShortName("to-spec", /bd update <epic id> --set-metadata short_name=/);
});

void test("the grilling skill tells the Manager to set an Epic's short_name where it opens the Epic", () => {
	assertSkillSetsShortName("grilling", /bd update <epic id> --set-metadata short_name=/);
});

void test("the wayfinder skill tells the Manager to set an Epic's short_name where it creates the Map Epic", () => {
	assertSkillSetsShortName("wayfinder", /bd update <map id> --set-metadata short_name=/);
});

void test("no engineering skill names Pocock's own setup: no issue tracker, setup command, ticket or user to confirm with", () => {
	const forbidden = /issue[- ]tracker|setup-matt-pocock-skills|\btickets?\b|\busers? to confirm|confirm (?:it|them|the seam|each seam) with (?:a|the) user/i;

	for (const name of skillNames) {assert.doesNotMatch(installedSkill(name), forbidden, `${name} names none of it`);}
});

/** The Managers' pi folder, which pi reads skills from when a Project Manager starts. */
const managerPiFolder = join(mac.home, ".local", "share", "factory", "pm-agent");

/** Every skill the Factory ships, by the names pi loads them under. */
const factorySkillNames = (): Array<string> =>
	readdirSync(join(repoRoot, "skills"), { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map(({ name }) => name);

void test("install links each Factory skill into the Manager's pi folder, pointing at the Factory's copy", () => {
	for (const name of factorySkillNames()) {
		const link = join(managerPiFolder, "skills", name);
		assert.ok(lstatSync(link).isSymbolicLink(), `${name} is a link in the Manager's pi folder`);
		assert.equal(
			realpathSync(link),
			realpathSync(join(mac.home, ".local", "share", "factory", "skills", name)),
			`${name} points at the Factory's installed skill`,
		);
	}
});

void test("the setup skill routes every guided choice to the step that owns it, so any pane changes it the same way", () => {
	// The skill's work is routing: it names the one command that replays each choice the
	// guided first run made, so a change in any pane runs the same command the first run
	// did. The steps' own behaviour is proven where each step runs, in setup-finish.test.ts;
	// this test pins that the skill drops none of the choices (fac-amz.5).
	const text = installedSkill("setup");
	assert.match(text, /~\/\.config\/factory\/chains\.json/, "the skill names the one file that sets the models");
	assert.ok(text.includes("scripts/setup models --yes --edit"), "the skill runs the guided edit command");
	assert.match(text, /[Tt]he ten roles are/, "the skill names all ten Factory roles");
	assert.ok(text.includes("`eo`"), "the skill names the Epic Owner's eo role among them");
	assert.doesNotMatch(text, /each Epic Owner runs on this role too/, "the skill no longer puts the Epic Owner on the pm role");

	for (const command of [
		"scripts/setup models --yes",
		"scripts/setup github --yes",
		"scripts/setup projects --yes",
		"scripts/setup addons --yes",
		"scripts/setup phone --yes",
	]) {
		assert.ok(text.includes(command), `the skill routes a choice through ${command}`);
	}
});

/** The record-demo skill's rule for real product only (fac-mre8.27): a demo staged a made-up
 * 'watcher ready' status from an imaginary add-on in the footer, and the Human read it as
 * something newly installed. */
void test("the record-demo skill shows only the real product and never stages made-up content", () => {
	const flat = installedSkill("record-demo").replaceAll(/\s+/g, " ");
	assert.match(flat, /Show only the real product/, "a demo shows only the real product");
	assert.match(flat, /Never stage made-up content/, "a demo never stages made-up content");
	assert.match(flat, /no invented status, message, conversation or note/, "no invented statuses, messages, conversations or notes");
	assert.match(flat, /use a real add-on that produces that state, or leave that state out of the demo/, "a state that needs another add-on is shown with a real one or left out");
});

/** The record-demo skill's broken-app rule (fac-as77.81.7): a broken demo ends the Run without
 * landing, and the Epic Owner decides that rework — its Project Manager only when the Epic has
 * no Owner — never the Project Manager reworking the Bead while an Owner leads the Epic. */
void test("the record-demo skill ends a broken demo without landing for the Epic Owner to decide the rework", () => {
	const flat = installedSkill("record-demo").replaceAll(/\s+/g, " ");
	assert.match(flat, /do not save a video: report the defect and the frame that shows it, so the Run ends without landing and its Epic Owner decides the rework/, "a broken app leaves no video and ends without landing for the Epic Owner to decide");
	assert.doesNotMatch(flat, /Project Manager reworks the Bead/, "the skill no longer gives the broken demo's rework to the Project Manager");
});

/** The record-demo skill's cleanup rule (fac-mre8.45): a demo agent derived a demos folder
 * from a wrong FACTORY_DEMOS value and ran rm -rf on it, in the release rehearsal for
 * fac-as77.21 (Run c97aefb6, 2026-12-12). A demo agent must never delete a path it did
 * not create. */
void test("the record-demo skill removes only what it created, by exact path, and never runs rm -rf on a folder it did not create", () => {
	const flat = installedSkill("record-demo").replaceAll(/\s+/g, " ");
	assert.match(flat, /Never run `rm -rf` on a folder you did not create/, "the skill forbids rm -rf on a folder it did not create");
	assert.match(flat, /Remove only the files you made, by exact path/, "the skill removes only the files it made, by exact path");
	assert.match(flat, /never[^.]*\$FACTORY_DEMOS[^.]*folder[^.]*did not create/i, "the skill names $FACTORY_DEMOS as a folder the demo did not create");
});

void test("the factory-build-gated demo node removes only what it created, by exact path, and never runs rm -rf on a folder it did not create", () => {
	const yaml = readFileSync(join(repoRoot, "workflows", "factory", "factory-build-gated", "factory-build-gated.yaml"), "utf8");
	const demo = yaml.split(/\n(?= {2}- id: )/).find((node) => node.startsWith("  - id: demo\n"));
	assert.ok(demo, "factory-build-gated has a demo node");
	const flatDemo = demo.replaceAll(/\s+/g, " ");
	assert.match(flatDemo, /Never run `rm -rf` on a folder you did not create/, "the demo node forbids rm -rf on a folder it did not create");
	assert.match(flatDemo, /only the files you made, by exact path/, "the demo node removes only the files it made, by exact path");
});

void test("the node library's demo snippet removes only what it created, by exact path, and never runs rm -rf on a folder it did not create", () => {
	const flatNodes = readFileSync(join(repoRoot, "workflows", "factory", "NODES.md"), "utf8").replaceAll(/\s+/g, " ");
	assert.match(flatNodes, /Never run `rm -rf` on a folder you did not create/, "the node library's demo snippet forbids rm -rf on a folder it did not create");
	assert.match(flatNodes, /only the files you made, by exact path/, "the node library's demo snippet removes only the files it made, by exact path");
});

void test("the record-demo skill keeps the recording until the final cleanup in step 6", () => {
	const flat = installedSkill("record-demo").replaceAll(/\s+/g, " ");
	const step3 = sectionBetween(flat, "3. **Stop the app**", "4. **Cut the idle stretches**");
	assert.ok(step3, "the skill has a step 3 that stops the app");
	assert.match(step3, /Leave everything else you made for this demo where it is until the final cleanup in step 6/, "step 3 leaves the recording in place until the final cleanup");
	assert.match(step3, /step 4 still needs the recording \(\.webm\) to trim it/, "step 3 says step 4 still needs the recording");
	assert.doesNotMatch(step3, /Remove only the files you made/, "step 3 does not order the general cleanup before step 4 trims the recording");
});

void test("the record-demo skill puts the final cleanup after the check in step 5 and leaves the saved MP4 in place", () => {
	const flat = installedSkill("record-demo").replaceAll(/\s+/g, " ");
	const checkedAt = flat.indexOf("5. **Check it as the Human will see it.**");
	const cleanupAt = flat.indexOf("6. **Remove what you made for this demo");
	assert.ok(checkedAt >= 0 && cleanupAt > checkedAt, "the final cleanup is named after the check in step 5");
	assert.match(flat, /Leave the saved MP4 at the path named under 'Where it goes' below/, "the final cleanup leaves the saved MP4 in place");
});

void test("the record-demo skill creates the Playwright script's folder as it creates the app's data folder", () => {
	const flat = installedSkill("record-demo").replaceAll(/\s+/g, " ");
	const step2 = sectionBetween(flat, "2. **Write a Playwright script**", "3. **Stop the app**");
	assert.ok(step2, "the skill has a step 2 that writes the Playwright script");
	assert.match(step2, /in a fresh temporary folder you create for this demo, whose exact path you keep/, "step 2 keeps the script folder's exact path, as step 1 does for the data folder");
});

/** The record-demo skill's sizes and order (fac-as77.80): every demo records at iPhone 13 mini
 * size, and a page also meant for laptops ends with one short pass at laptop size after the
 * phone pass, which always comes first and carries the demo. The spec's Human gate section
 * states the same sizes in the same order. */
void test("the record-demo skill records at 375 by 812, with an optional short 1280 by 800 pass after the phone pass", () => {
	const flat = installedSkill("record-demo").replaceAll(/\s+/g, " ");
	assert.match(flat, /viewport: \{ width: 375, height: 812 \}/, "the script's viewport is 375 by 812");
	assert.match(flat, /recordVideo: \{ dir: VIDEO_DIR, size: \{ width: 375, height: 812 \} \}/, "the script's video size is 375 by 812");
	assert.doesNotMatch(flat, /width: 1000/, "the old 1000 by 640 viewport is gone");
	assert.doesNotMatch(flat, /height: 640/, "the old 1000 by 640 video size is gone");
	assert.match(flat, /viewport: \{ width: 1280, height: 800 \}/, "the laptop pass's viewport is 1280 by 800");
	assert.match(flat, /recordVideo: \{ dir: VIDEO_DIR, size: \{ width: 1280, height: 800 \} \}/, "the laptop pass's video size is 1280 by 800");
	assert.match(flat, /page a person also opens on a laptop/, "the second pass is for a page also opened on a laptop");
	assert.match(flat, /one short second pass after the phone pass/, "the laptop pass is one short pass after the phone pass");
	assert.match(flat, /the phone pass always comes first and carries the demo/, "the phone pass always comes first and carries the demo");
	assert.match(flat, /saved demo ends with the laptop pass/, "the demo ends with the laptop pass");
	assert.match(flat, /A page nobody opens on a laptop gets no second pass/, "a page nobody opens on a laptop gets no second pass");
	const phoneAt = flat.indexOf("width: 375");
	const laptopAt = flat.indexOf("width: 1280");
	assert.ok(phoneAt >= 0 && laptopAt > phoneAt, "the phone size is stated before the laptop size");
	const step5 = sectionBetween(flat, "5. **Check it as the Human will see it.**", "6. **Remove what you made for this demo");
	assert.ok(step5, "the skill has a step 5 that checks the video");
	assert.match(step5, /scale=240:-1/, "step 5 scales frames 240 wide for a tall, narrow video");
	assert.doesNotMatch(step5, /scale=480:-1/, "step 5 no longer scales frames to the old landscape width");
	const spec = readFileSync(join(repoRoot, "2026-10-16-factory-stack.md"), "utf8").replaceAll(/\s+/g, " ");
	const gate = sectionBetween(spec, "**Human gate for taste and fit.**", "- **Epic landing.**");
	assert.ok(gate, "the spec has a Human gate section");
	assert.match(gate, /records at 375 by 812/, "the spec states the 375 by 812 demo size");
	assert.match(gate, /second pass at 1280 by 800 after the phone pass/, "the spec states the laptop pass after the phone pass");
	assert.match(gate, /phone pass, which always comes first and carries the demo/, "the spec states the phone pass comes first and carries the demo");
	assert.ok(gate.indexOf("375 by 812") < gate.indexOf("1280 by 800"), "the spec states the phone size before the laptop size");
});

/** The record-demo skill's join (fac-as77.80.2): step 4 used to pad both passes to one common
 * size of about 1280 by 812, so on an iPhone 13 mini the phone pass showed about 110 points
 * wide — the wrong scale the Epic exists to fix — and step 5's 240-wide contact sheet shrank
 * it past checking. The join now keeps the phone pass's frame and scales the laptop pass into
 * it, so the joined video stays phone-shaped and 240 wide suits both passes. */
void test("the record-demo skill joins a laptop pass into the phone pass's frame, keeping the joined video phone-shaped", () => {
	const flat = installedSkill("record-demo").replaceAll(/\s+/g, " ");
	const step4 = sectionBetween(flat, "4. **Cut the idle stretches**", "5. **Check it as the Human will see it.**");
	assert.ok(step4, "the skill has a step 4 that cuts the idle stretches");
	assert.match(step4, /keeping the joined video phone-shaped/, "step 4 keeps the joined video phone-shaped");
	assert.match(step4, /Leave the phone pass at its native size/, "step 4 leaves the phone pass at its native size");
	assert.match(step4, /the 374 by 812 that trim-idle gives it/, "step 4 names the phone pass's native size after trimming");
	assert.match(step4, /scale the laptop pass down to fit inside that frame, keeping its aspect ratio/, "step 4 scales the laptop pass down into the phone frame, keeping its aspect ratio");
	assert.match(step4, /pad it to the phone frame/, "step 4 pads the scaled laptop pass to the phone frame");
	assert.match(step4, /\[1:v\]scale=374:-2,pad=374:812:\(374-iw\)\/2:\(812-ih\)\/2/, "the join scales the laptop pass to the phone frame's width and pads it to that frame");
	assert.match(step4, /\[0:v\]setsar=1\[v0\]/, "the join leaves the phone pass's picture untouched");
	assert.match(step4, /concat=n=2:v=1:a=0/, "the join concatenates the phone pass first and the laptop pass last");
	assert.match(step4, /never padded out to a wide common size/, "step 4 never pads the phone pass out to a wide common size");
	assert.doesNotMatch(step4, /padded to one common size/, "step 4 no longer pads both passes to one common size");
	const step5 = sectionBetween(flat, "5. **Check it as the Human will see it.**", "6. **Remove what you made for this demo");
	assert.ok(step5, "the skill has a step 5 that checks the video");
	assert.match(step5, /Scale the frames 240 wide/, "step 5 scales the contact-sheet frames 240 wide");
	assert.match(step5, /suits both passes now that the joined video is phone-shaped/, "step 5 says 240 wide suits both passes because the joined video is phone-shaped");
});

void test("install links no Factory skill into the person's shared skills folder", () => {
	for (const name of factorySkillNames()) {
		assert.ok(!existsSync(join(mac.home, ".agents", "skills", name)), `~/.agents/skills/${name} is not written`);
	}
});

void test("install leaves a raw copy of a Factory skill in the person's shared skills folder alone", () => {
	const raw = makeMac({ profile: squashProfile });

	try {
		const copy = join(raw.home, ".agents", "skills", "tdd", "SKILL.md");
		mkdirSync(dirname(copy), { recursive: true });
		writeFileSync(copy, "# the raw copy\n");
		const result = raw.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(readFileSync(copy, "utf8"), "# the raw copy\n", "the raw copy is left as it is");
		assert.doesNotMatch(result.stderr, /skipped tdd/, "install neither replaces nor complains about it");
	} finally {
		rmSync(dirname(raw.home), { recursive: true, force: true });
	}
});

/** The folder the Factory ships skills in. */
const skillFolders = ["skills"];

/** One skill the Factory ships: its folder, the name a session loads it by, and its file. */
type ShippedSkill = { folder: string; skill: string; file: string };

/** Every skill the Factory ships in either folder, so one loop checks them all and names each failure. */
const shippedSkills = (): Array<ShippedSkill> =>
	skillFolders.flatMap((folder) =>
		readdirSync(join(repoRoot, folder), { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map(({ name }) => ({ folder, skill: name, file: join(repoRoot, folder, name, "SKILL.md") })),
	);

// pi and OpenClaw both parse a skill's front matter as YAML and refuse the skill when it
// fails, so a plain description holding ": " (a nested mapping) hides the skill from every
// session (fac-6a7.5's first release, seen as a plain pi session's Skill conflicts). install
// copies each folder whole, so the shipped file is the one a session loads. Node has no YAML
// parser, so the test borrows Bun's, which Archon needs anyway.
void test("every Factory skill's front matter parses as YAML with a name and a description", () => {
	const shipped = shippedSkills();

	for (const folder of skillFolders) {assert.ok(shipped.some((each) => each.folder === folder), `${folder} ships a skill`);}

	for (const { folder, skill, file } of shipped) {
		const frontMatter = readFileSync(file, "utf8").split(/^---$/m)[1];
		const parsed = spawnSync("bun", ["-e", "const m = Bun.YAML.parse(await Bun.stdin.text()); console.log(JSON.stringify(m))"], { input: frontMatter, encoding: "utf8" });
		assert.equal(parsed.status, 0, `${folder}/${skill}: ${parsed.stderr}`);
		const meta = JSON.parse(parsed.stdout);
		assert.equal(meta.name, skill);
		assert.ok(meta.description, `${folder}/${skill} has no description`);
	}
});
