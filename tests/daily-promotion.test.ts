/**
 * The daily promotion question (fac-as77.92.6): once a day at 09:00 and with no model call,
 * `bin/daily-promotion` looks at every listed project that has a develop branch and, where
 * moving develop onto main would change main's files, puts one landing Ask on the project's
 * root Bead naming what develop carries by the titles of its Epics. The seam is the program
 * as launchd runs it, on scratch projects: real git with a bare origin, the stand-in `bd`
 * at the Beads edge, and the date a run stands under set by FACTORY_PROMOTION_DATE. Answers
 * are put in with the real `factory answer` and marked acted on with the real
 * `factory acted`, so a test reads the suppression back through the same state those
 * commands wrote. Nothing here looks inside the program.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { factoryHome, promised, stopManager } from "./fixtures/factory-home.ts";
import type { Bead, Home } from "./fixtures/factory-home.ts";

/** The day and hour a daily run stands under: a test sets the date the program runs on. */
const DAY_ONE = "2026-12-26 09:00";
const DAY_TWO = "2026-12-27 09:00";

/** The root Bead of the project named, as the fixture makes it. */
const rootId = (name: string): string => `${name}-root`;

/** The landing Asks on a project's root Bead, as whole comment texts. */
const landingQuestions = (mac: Home, name: string): Array<string> => {
	const root = mac.beads(name).find((bead) => bead.id === rootId(name));

	return (root?.comments ?? []).map((comment) => comment.text).filter((text) => text.startsWith("Ask: landing"));
};

/** One daily run standing under the date named, as the 09:00 login job runs it. */
const runDaily = (mac: Home, date: string, env: NodeJS.ProcessEnv = {}): { status: number | null; stdout: string; stderr: string } =>
	mac.run("daily-promotion", [], { env: { ...env, FACTORY_PROMOTION_DATE: date } });

/** An Epic develop carries onto main, as `factory land` left it labelled when it landed there. */
const carriedEpic = (id: string, title: string): Bead => ({
	id,
	title,
	issue_type: "epic",
	status: "closed",
	labels: ["carried-on-develop"],
});

/** The stand-in rewriter standing on this Mac's PATH, under the name the real one carries. */
const installRewriter = (mac: Home): void => {
	putProgram(
		join(dirname(mac.home), "bin", "plain-voice-reword"),
		readFileSync(join(import.meta.dirname, "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);
};

/** What the stand-in rewriter was given, one request per line it recorded. */
const received = (mac: Home): Array<{ parts: Record<string, string>; background: string; keep: Array<string> }> => {
	const file = join(dirname(mac.home), "stand-ins", "plain-received.jsonl");

	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => promised(line)) : [];
};

/** An Epic Spec holding only the two parts the rewriter is given, marked by name. */
const specFor = (mark: string): string =>
	`## Problem Statement\n\nPROBLEM ${mark} words.\n\n## Solution\n\nSOLUTION ${mark} words.\n\n## Out of Scope\n\nSCOPE ${mark} never sent.`;

/** The folder of a scratch project, as the fixture makes it. */
const folderOf = (mac: Home, name: string): string => join(mac.home, "projects", name);

/** The dated lines in one Project Manager's Notice file, oldest first. */
const noticeLines = (mac: Home, name: string): Array<string> => {
	const path = join(mac.home, ".local", "share", "factory", "notices", `pm-${name}.md`);

	return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
};

/** Adds one Bead to a scratch project where it stands, as a landing there would leave it. */
const addBead = (mac: Home, name: string, bead: Bead): void => {
	const path = join(folderOf(mac, name), ".beads", "stand-in.json");
	const beads = promised<Array<Bead>>(readFileSync(path, "utf8"));

	beads.push(bead);
	writeFileSync(path, JSON.stringify(beads));
};

/** Records the project's Project Manager as running, so an answer's Notice has its Manager. */
const recordProjectManager = (mac: Home, name: string) => mac.manager(`pm-${name}`, { role: "pm", folder: folderOf(mac, name) });

/** Names staging as the project's landing branch in its own settings. */
const landOnStaging = (mac: Home, name: string): void => {
	mkdirSync(join(folderOf(mac, name), ".archon"), { recursive: true });
	writeFileSync(join(folderOf(mac, name), ".archon", ".env"), "FACTORY_LANDING_BRANCH=staging\n");
};

/** Names how a project lands in its own settings, as `factory new` writes it there. */
const landWith = (mac: Home, name: string, how: "squash" | "pull-request"): void => {
	mkdirSync(join(folderOf(mac, name), ".archon"), { recursive: true });
	writeFileSync(join(folderOf(mac, name), ".archon", ".env"), `FACTORY_LANDING=${how}\n`);
};

/** Puts the Human's marked answer to the root Bead's landing question in with `factory answer`. */
const answerLanding = (mac: Home, name: string, mark: "yes" | "no", words: string): void => {
	const result = mac.run("factory", ["answer", `--${mark}`, rootId(name), words], { cwd: folderOf(mac, name) });

	assert.equal(result.status, 0, result.stderr || result.stdout);
};

/** Puts a decision Ask on the root Bead, as a Manager there does, over whatever question waits there, and leaves it waiting. */
const askDecision = (mac: Home, name: string): void => {
	const asked = mac.run("factory", ["ask", rootId(name), "decision", "--replace", "Which heading should the page carry?"], {
		cwd: folderOf(mac, name),
		env: { FACTORY_PM_AGENT: `pm-${name}` },
	});

	assert.equal(asked.status, 0, asked.stderr || asked.stdout);
};

/** Answers the root Bead's decision Ask yes, as a question of another kind there is answered. */
const answerDecisionYes = (mac: Home, name: string): void => {
	const answered = mac.run("factory", ["answer", "--yes", rootId(name), "yes, the short heading"], {
		cwd: folderOf(mac, name),
	});

	assert.equal(answered.status, 0, answered.stderr || answered.stdout);
};

/** Puts a decision Ask on the root Bead and answers it yes, as a question of another kind there is answered. */
const askAndAnswerDecisionYes = (mac: Home, name: string): void => {
	askDecision(mac, name);
	answerDecisionYes(mac, name);
};

/** Marks the root Bead's answer acted on, as its Project Manager does once it has acted. */
const actOnLanding = (mac: Home, name: string): void => {
	const result = mac.run("factory", ["acted", rootId(name)], { cwd: folderOf(mac, name) });

	assert.equal(result.status, 0, result.stderr || result.stdout);
};

/** Commits one file on a branch of a scratch project, pushes it and stands on main again. */
const pushFile = (mac: Home, folder: string, branch: string, file: string, words: string): void => {
	mac.git(folder, "checkout", "-q", branch);
	writeFileSync(join(folder, file), words);
	mac.git(folder, "add", file);
	mac.git(folder, "commit", "-qm", `${branch} changes ${file}`);
	mac.git(folder, "push", "-q", "-u", "origin", branch);
	mac.git(folder, "checkout", "-q", "main");
};

/** A scratch project whose develop and main changed the same file differently, with its Manager recorded. */
const clashingProject = (mac: Home, name = "clashing") => {
	const folder = mac.project(name, { beads: [carriedEpic(`${name}-epic-a`, "Build the Epic work")] });

	mac.origin(name, ["main"]);
	pushFile(mac, folder, "main", "clash.txt", "base words\n");
	mac.git(folder, "branch", "develop");
	pushFile(mac, folder, "develop", "clash.txt", "develop words\n");
	pushFile(mac, folder, "main", "clash.txt", "main words\n");
	const stands = recordProjectManager(mac, name);

	const noticePath = join(mac.home, ".local", "share", "factory", "notices", `pm-${name}.md`);

	const notices = (): Array<string> => (existsSync(noticePath) ? readFileSync(noticePath, "utf8").split("\n").filter(Boolean) : []);

	return { folder, notices, stands };
};

/** A scratch project whose develop holds one file main lacks, on a bare origin. */
const projectWithDevelopAhead = (mac: Home, name: string, epics: Array<Bead>): string => {
	const folder = mac.project(name, { beads: epics });

	mac.origin(name, ["main", "develop"]);

	return folder;
};

void test("a question is put where the branches went apart and moving develop onto main would still change main's files", () => {
	const mac = factoryHome();

	const folder = projectWithDevelopAhead(mac, "diverged", [carriedEpic("diverged-epic-a", "Build the Epic work")]);
	pushFile(mac, folder, "main", "main-only.txt", "from main only\n");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const questions = landingQuestions(mac, "diverged");

	assert.equal(questions.length, 1, "one landing question is put");
	assert.ok(questions[0]?.includes("Build the Epic work"), `the question names the carried Epic: ${questions[0]}`);
});

void test("a question is put where develop would change main's files though no Epic is carried", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "uncarried", []);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const questions = landingQuestions(mac, "uncarried");

	assert.equal(questions.length, 1, "one landing question is put");
	assert.ok(questions[0]?.includes("Develop holds work that main does not"), `the question says so in plain words: ${questions[0]}`);
});

void test("no question is put where moving develop onto main would change none of main's files, though the branches name different commits holding the same files", () => {
	const mac = factoryHome();

	const folder = mac.project("samefiles", { beads: [carriedEpic("samefiles-epic-a", "Build the Epic work")] });

	mac.origin("samefiles", ["main"]);
	// Both branches gain the same file with the same words, in different commits, as a
	// promotion made the old squashing way leaves them: the commits differ, the files do not.
	mac.git(folder, "branch", "develop");
	pushFile(mac, folder, "develop", "shared.txt", "the same words\n");
	pushFile(mac, folder, "main", "shared.txt", "the same words\n");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "samefiles"), [], "no landing question is put");
});

void test("no question is put in a project below the priority floor", () => {
	const mac = factoryHome();

	mac.profile("PRIORITY_FLOOR=P1\n");
	mac.project("belowfloor", { priority: 3, beads: [carriedEpic("belowfloor-epic-a", "Build the Epic work")] });
	mac.origin("belowfloor", ["main", "develop"]);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "belowfloor"), [], "no landing question is put below the floor");
});

void test("no question is put in a paused project", () => {
	const mac = factoryHome();

	mac.project("pausedproj", { state: "paused", beads: [carriedEpic("pausedproj-epic-a", "Build the Epic work")] });
	mac.origin("pausedproj", ["main", "develop"]);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "pausedproj"), [], "no landing question is put while paused");
});

void test("no question is put in a project with no develop branch", () => {
	const mac = factoryHome();

	mac.project("nodevelop", { beads: [carriedEpic("nodevelop-epic-a", "Build the Epic work")] });
	mac.origin("nodevelop", ["main"]);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "nodevelop"), [], "no landing question is put without a develop branch");
});

void test("no question is put where develop was deleted on origin, and the clone's old copy of it still stands", () => {
	const mac = factoryHome();

	const folder = mac.project("gonefromorigin", { beads: [carriedEpic("gonefromorigin-epic-a", "Build the Epic work")] });
	const bare = mac.origin("gonefromorigin", ["main", "develop"]);
	const oldTip = mac.git(folder, "rev-parse", "refs/remotes/origin/develop");

	// Develop is deleted on origin, as a branch deleted on GitHub is, while this clone
	// still holds its old copy: only asking origin directly can show that it is gone.
	mac.git(bare, "update-ref", "-d", "refs/heads/develop");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "gonefromorigin"), [], "no landing question is put where origin has no develop");
	assert.ok(!(result.stdout + result.stderr).includes("gonefromorigin"), "nothing is printed about that project");
	assert.equal(mac.git(folder, "rev-parse", "refs/remotes/origin/develop"), oldTip, "the clone's old copy of develop still stands, because the report on finished worktrees reads it");
});

void test("a project whose develop would change main's files gets one landing question naming the Epics by title, and every project's questions come in one run", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "alpha", [
		carriedEpic("alpha-epic-a", "Build the Epic work"),
		carriedEpic("alpha-epic-b", "Teach the page to sing"),
	]);
	projectWithDevelopAhead(mac, "beta", [carriedEpic("beta-epic-a", "Ship the release notes")]);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);

	for (const [name, titles] of [
		["alpha", ["Build the Epic work", "Teach the page to sing"]],
		["beta", ["Ship the release notes"]],
	] as const) {
		const questions = landingQuestions(mac, name);

		assert.equal(questions.length, 1, `${name} got exactly one landing question: ${questions.join("\n")}`);

		for (const title of titles) {
			assert.ok(questions[0]?.includes(title), `${name}'s question names "${title}": ${questions[0]}`);
		}

	}
});

void test("the question is dated the morning it runs under and holds no commit id, no Bead id and no branch name but develop and main", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "worded", [carriedEpic("worded-epic-a", "Build the Epic work")]);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const [asked = ""] = landingQuestions(mac, "worded");
	const words = asked.split("Question: ")[1] ?? "";

	assert.equal(asked.match(/^Asked: (.*)$/m)?.[1], DAY_ONE);
	assert.doesNotMatch(words, /\b[0-9a-f]{7,40}\b|refs\/|\borigin\b|worded-/);
	assert.match(words, /\bdevelop\b.*\bmain\b/);
});

void test("after a no acted on, the same work is not asked about the next day and is asked about again once new work has landed on develop", () => {
	const mac = factoryHome();

	const folder = projectWithDevelopAhead(mac, "refused", [carriedEpic("refused-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "refused");
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	answerLanding(mac, "refused", "no", "no");
	actOnLanding(mac, "refused");

	const sameWork = runDaily(mac, DAY_TWO);

	assert.equal(sameWork.status, 0, sameWork.stderr || sameWork.stdout);
	assert.equal(landingQuestions(mac, "refused").length, 1, "the same work is not asked about the next day");

	// A new Epic lands on develop: a new file pushed there and its carried label left behind.
	pushFile(mac, folder, "develop", "new-work.txt", "new work\n");
	addBead(mac, "refused", carriedEpic("refused-epic-b", "Teach the page to sing"));

	const newWork = runDaily(mac, DAY_TWO);

	assert.equal(newWork.status, 0, newWork.stderr || newWork.stdout);
	const questions = landingQuestions(mac, "refused");
	assert.equal(questions.length, 2, "the new work is asked about");
	assert.ok(questions[1]?.includes("Teach the page to sing"), `the second question names the new Epic: ${questions[1]}`);
});

void test("the answer's Notice goes to that project's Project Manager", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "noticed", [carriedEpic("noticed-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "noticed");
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	answerLanding(mac, "noticed", "no", "no, not this week");

	const noticePath = join(mac.home, ".local", "share", "factory", "notices", "pm-noticed.md");

	assert.ok(existsSync(noticePath), "a Notice file stands for the project's Manager");
	assert.match(readFileSync(noticePath, "utf8"), /no, not this week/, "the Notice carries the Human's answer to that Manager");
});

void test("a project whose Beads cannot be read is named in the output and does not stop another project being asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "brokenbeads", [carriedEpic("brokenbeads-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "stillasked", [carriedEpic("stillasked-epic-a", "Ship the release notes")]);
	writeFileSync(join(folderOf(mac, "brokenbeads"), ".beads", "broken"), "");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /brokenbeads/, "the unreadable project is named in the program's output");
	assert.equal(landingQuestions(mac, "stillasked").length, 1, "the other project is still asked");
});

void test("a project whose git cannot be read is named in the output and does not stop another project being asked", () => {
	const mac = factoryHome();

	const broken = projectWithDevelopAhead(mac, "brokengit", [carriedEpic("brokengit-epic-a", "Build the Epic work")]);

	projectWithDevelopAhead(mac, "stillaskedtwo", [carriedEpic("stillaskedtwo-epic-a", "Ship the release notes")]);
	rmSync(join(broken, ".git"), { recursive: true, force: true });

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /brokengit/, "the unreadable project is named in the program's output");
	assert.equal(landingQuestions(mac, "stillaskedtwo").length, 1, "the other project is still asked");
});

void test("no second question is put while a landing question is still open the next day", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "openproj", [carriedEpic("openproj-epic-a", "Build the Epic work")]);
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	assert.equal(landingQuestions(mac, "openproj").length, 1);

	const result = runDaily(mac, DAY_TWO);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(landingQuestions(mac, "openproj").length, 1, "the open question is not asked again");
});

void test("no second question is put while a landing answer waits to be acted on", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "unacted", [carriedEpic("unacted-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "unacted");
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	answerLanding(mac, "unacted", "no", "no");

	const result = runDaily(mac, DAY_TWO);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(landingQuestions(mac, "unacted").length, 1, "the answered question is not asked again before it is acted on");
});

void test("after a no acted on, a commit on main alone does not lift it, and the same work is not asked about the next day", () => {
	const mac = factoryHome();

	const folder = projectWithDevelopAhead(mac, "mainmoved", [carriedEpic("mainmoved-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "mainmoved");
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	answerLanding(mac, "mainmoved", "no", "no");
	actOnLanding(mac, "mainmoved");

	// Something lands on main alone, as a hotfix pushed straight there does: develop has not moved.
	pushFile(mac, folder, "main", "hotfix.txt", "a hotfix on main only\n");

	const result = runDaily(mac, DAY_TWO);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(landingQuestions(mac, "mainmoved").length, 1, "a commit on main alone is nothing new on develop, so the no still holds");
});

void test("a yes to a later decision Ask on the root Bead does not lift a no to the landing question", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "crossedno", [carriedEpic("crossedno-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "crossedno");
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	answerLanding(mac, "crossedno", "no", "no");
	actOnLanding(mac, "crossedno");
	askAndAnswerDecisionYes(mac, "crossedno");
	actOnLanding(mac, "crossedno");

	const result = runDaily(mac, DAY_TWO);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(landingQuestions(mac, "crossedno").length, 1, "the decision's yes says nothing about develop and main, so the no still holds");
});

void test("while a decision question waits on the root Bead, no landing question is put there and factory asks still lists the decision; the morning after it is answered, the landing question is put", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "waitingdecision", [carriedEpic("waitingdecision-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "waitingdecision");
	askDecision(mac, "waitingdecision");

	const blocked = runDaily(mac, DAY_ONE);

	assert.equal(blocked.status, 0, blocked.stderr || blocked.stdout);
	assert.deepEqual(landingQuestions(mac, "waitingdecision"), [], "no landing question is put while another question waits on the root Bead");

	const listed = mac.run("factory", ["asks", "--project", folderOf(mac, "waitingdecision")]);

	assert.equal(listed.status, 0, listed.stderr || listed.stdout);
	assert.match(listed.stdout, /Which heading should the page carry\?/, "factory asks still lists the waiting decision");
	assert.doesNotMatch(listed.stdout, /Move develop onto main/, "factory asks lists no landing question over it");

	answerDecisionYes(mac, "waitingdecision");
	actOnLanding(mac, "waitingdecision");

	const asked = runDaily(mac, DAY_TWO);

	assert.equal(asked.status, 0, asked.stderr || asked.stdout);
	assert.equal(landingQuestions(mac, "waitingdecision").length, 1, "the morning after the decision was answered, the landing question is put");
});

void test("a landing question covered by a later decision question before it was answered is put again on a later morning once nothing waits, and not twice on that later day", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "coveredlanding", [carriedEpic("coveredlanding-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "coveredlanding");
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	assert.equal(landingQuestions(mac, "coveredlanding").length, 1);
	askAndAnswerDecisionYes(mac, "coveredlanding");
	actOnLanding(mac, "coveredlanding");

	const askedAgain = runDaily(mac, DAY_TWO);

	assert.equal(askedAgain.status, 0, askedAgain.stderr || askedAgain.stdout);
	assert.equal(landingQuestions(mac, "coveredlanding").length, 2, "the covered landing question is put again once nothing waits on the root Bead");

	const sameDay = runDaily(mac, DAY_TWO);

	assert.equal(sameDay.status, 0, sameDay.stderr || sameDay.stdout);
	assert.equal(landingQuestions(mac, "coveredlanding").length, 2, "it is not put twice on one day");
});

void test("a landing question covered by a later decision question is not put again on the same day it was first asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "coveredsameday", [carriedEpic("coveredsameday-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "coveredsameday");
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	assert.equal(landingQuestions(mac, "coveredsameday").length, 1);
	askAndAnswerDecisionYes(mac, "coveredsameday");
	actOnLanding(mac, "coveredsameday");

	const sameDay = runDaily(mac, DAY_ONE);

	assert.equal(sameDay.status, 0, sameDay.stderr || sameDay.stdout);
	assert.equal(landingQuestions(mac, "coveredsameday").length, 1, "a covered landing question is not put again the day it was first asked");
});

void test("where develop and main clash, no question is put and the project's Manager gets one Notice naming the files", () => {
	const mac = factoryHome();
	const { notices } = clashingProject(mac);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "clashing"), [], "no question is put where a yes could not be carried out");
	assert.equal(notices().length, 1, "the project's Manager gets one Notice");
	assert.match(notices()[0] ?? "", /clash\.txt/, "the Notice names the file that clashes");
	assert.match(notices()[0] ?? "", /Epic/, "the Notice says joining the two is work for an Epic");
});

void test("a clash gets no second Notice the next day while develop and main stand still", () => {
	const mac = factoryHome();
	const { notices } = clashingProject(mac);
	assert.equal(runDaily(mac, DAY_ONE).status, 0);

	const result = runDaily(mac, DAY_TWO);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(notices().length, 1);
});

void test("a clash earns a second Notice once develop has changed", () => {
	const mac = factoryHome();
	const { folder, notices } = clashingProject(mac);
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	pushFile(mac, folder, "develop", "develop-moved.txt", "develop moved\n");

	const result = runDaily(mac, DAY_TWO);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(notices().length, 2);
});

void test("a clash for a project whose Manager is closed opens that Manager", async () => {
	// Somebody has to settle the clash, so tell-pm opening a closed Manager for the Notice is
	// right, closed Managers being ordinary now: herdr is asked to start this project's Manager.
	const mac = factoryHome();
	const { notices, stands } = clashingProject(mac);
	await stopManager(stands);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "clashing"), [], "no question is put where a yes could not be carried out");
	assert.equal(notices().length, 1, "the Manager gets the clash Notice");
	assert.match(mac.log("herdr"), /pane run \S+ .*project-manager\/start/, "the closed Manager was opened for the Notice");
});

void test("where herdr refuses to open a closed Manager for a clash, the line stands once after two mornings and standard error holds tell-pm's sentence", async () => {
	// tell-pm ends well with the line safe in its Notice file and a sentence saying nobody
	// reads it yet. The program prints that sentence on standard error, and the clash still
	// counts as told, so the second morning leaves no second line.
	const mac = factoryHome();
	const { notices, stands } = clashingProject(mac);
	mac.stand("herdr-broken", "");
	await stopManager(stands);

	const first = runDaily(mac, DAY_ONE);

	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.equal(notices().length, 1, "the line stands in the closed Manager's Notice file");
	assert.ok(first.stderr.includes("tell-pm: the line is in pm-clashing's Notice file, but nobody reads it yet: no server is running."), `standard error holds tell-pm's sentence: ${first.stderr}`);

	const second = runDaily(mac, DAY_TWO);

	assert.equal(second.status, 0, second.stderr || second.stdout);
	assert.equal(notices().length, 1, "the clash counted as told, so the line is not written again the next morning");
});

void test("a clash whose Manager's herdr is slow to answer is told once over two mornings", async () => {
	// In the world: herdr takes 40 seconds in all to answer tell-pm, past the 30 seconds
	// daily-promotion once allowed it, so it wrote the same clash line again each
	// morning. Scaled down here: each of the three herdr calls opening the closed
	// Manager sleeps a second (three seconds in all), and the one shared limit on
	// leaving a line is set to ten seconds, far below its default. The first morning's
	// answer comes inside it, the clash counts as told, and the second morning writes
	// no second line.
	const mac = factoryHome();
	const { notices, stands } = clashingProject(mac);
	mac.stand("herdr-slow", "1");
	await stopManager(stands);

	const first = runDaily(mac, DAY_ONE, { FACTORY_TELL_TIMEOUT_SECONDS: "10" });

	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.equal(notices().length, 1, "the clash line was left for the closed Manager");
	assert.match(mac.log("herdr"), /pane run \S+ .*project-manager\/start/, "the slow herdr opened the Manager");

	const second = runDaily(mac, DAY_TWO, { FACTORY_TELL_TIMEOUT_SECONDS: "10" });

	assert.equal(second.status, 0, second.stderr || second.stdout);
	assert.equal(notices().length, 1, "the clash counted as told, so the line is not written again the next morning");
});

void test("a clash whose herdr outlasts the shared limit is not counted as told, and the line is written again the next morning", async () => {
	// The other half of the slow-herdr case, and the half that judges the limit: each
	// herdr call sleeps two seconds (six in all), and the one shared limit on leaving a
	// line is set to three seconds, below that total. daily-promotion must obey it and
	// say no answer came within it, and because a clash not counted as told is told
	// again the next morning, the line stands twice after two mornings. A program
	// keeping a limit of its own — daily-promotion's old 30 seconds, which never read
	// the shared limit's environment — would hear the answer inside its limit, count
	// the clash told and write no second line, failing every assertion here.
	const mac = factoryHome();
	const { notices, stands } = clashingProject(mac);
	mac.stand("herdr-slow", "2");
	await stopManager(stands);

	const first = runDaily(mac, DAY_ONE, { FACTORY_TELL_TIMEOUT_SECONDS: "3" });

	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.match(first.stderr, /Manager's Notice could not be left \(bin\/tell-pm did not answer within 3 seconds\)/, "standard error says no answer came within the shared limit");
	assert.equal(notices().length, 1, "tell-pm wrote the line before herdr was asked");

	const second = runDaily(mac, DAY_TWO, { FACTORY_TELL_TIMEOUT_SECONDS: "3" });

	assert.equal(second.status, 0, second.stderr || second.stdout);
	assert.equal(notices().length, 2, "the clash was not counted as told, so the line is written again the next morning");
});

void test("a project whose origin does not answer within the set time is named as skipped and the projects after it are still asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "hangproj", [carriedEpic("hangproj-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "afterhang", [carriedEpic("afterhang-epic-a", "Ship the release notes")]);
	// A stand-in git at the edge that hangs on fetching the one project's origin, as a
	// dead origin hanging instead of failing would, and delegates every other call.
	const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
	const gitStandIn = join(mac.home, "..", "bin", "git");

	writeFileSync(gitStandIn, `#!/bin/sh\ncase "$*" in\n\t*hangproj*fetch*) exec sleep 30 ;;\nesac\nexec ${realGit} "$@"\n`);
	chmodSync(gitStandIn, 0o755);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /skipped hangproj/, "the hanging project is named as skipped");
	assert.deepEqual(landingQuestions(mac, "hangproj"), [], "the hanging project is not asked");
	assert.equal(landingQuestions(mac, "afterhang").length, 1, "the project after it is still asked");
});

void test("a project whose origin stops answering after the fetch, when develop is asked of it directly, is named as skipped and the next project is still asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "ghostdevelop", [carriedEpic("ghostdevelop-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "afterghost", [carriedEpic("afterghost-epic-a", "Ship the release notes")]);
	// A stand-in git at the edge that answers the fetch and then fails asking origin
	// directly for develop, as an origin that stops answering between the two would,
	// and delegates every other call.
	const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
	const gitStandIn = join(mac.home, "..", "bin", "git");

	writeFileSync(gitStandIn, `#!/bin/sh\ncase "$*" in\n\t*ghostdevelop*ls-remote*) echo "origin stopped answering" >&2; exit 1 ;;\nesac\nexec ${realGit} "$@"\n`);
	chmodSync(gitStandIn, 0o755);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /skipped ghostdevelop/, "the project whose origin stopped answering is named as skipped");
	assert.deepEqual(landingQuestions(mac, "ghostdevelop"), [], "that project is not asked");
	assert.equal(landingQuestions(mac, "afterghost").length, 1, "the next project is still asked");
});

void test("with main or develop protected in the Profile, no question is put, no Notice about a clash is left and nothing is printed about that project", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "wardmain", [carriedEpic("wardmain-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "warddevelop", [carriedEpic("warddevelop-epic-a", "Build the Epic work")]);
	const { notices } = clashingProject(mac, "wardclash");
	mac.profile('PROTECTED_TARGETS="wardmain:main warddevelop:develop wardclash:main"\n');

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);

	for (const name of ["wardmain", "warddevelop", "wardclash"]) {
		assert.deepEqual(landingQuestions(mac, name), [], `${name} gets no landing question`);
		assert.ok(!(result.stdout + result.stderr).includes(name), `nothing is printed about ${name}`);
	}

	assert.deepEqual(notices(), [], "no Notice about a clash is left where main is protected");
});

void test("no question and no Notice where a project lands by squash and PROTECTED_TARGETS does not name it", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "squashunnamed", [carriedEpic("squashunnamed-epic-a", "Build the Epic work")]);
	landWith(mac, "squashunnamed", "squash");
	recordProjectManager(mac, "squashunnamed");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "squashunnamed"), [], "no landing question is put where the squash landing would refuse a yes");
	assert.deepEqual(noticeLines(mac, "squashunnamed"), [], "no Notice is left for its Manager");
	assert.ok(!(result.stdout + result.stderr).includes("squashunnamed"), "nothing is printed about that project");
});

void test("no question where this Mac lands by squash and PROTECTED_TARGETS does not name the project", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "macsquash", [carriedEpic("macsquash-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "macsquash");
	mac.profile("LANDING=squash\n");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "macsquash"), [], "no landing question is put where the squash landing would refuse a yes");
	assert.deepEqual(noticeLines(mac, "macsquash"), [], "no Notice is left for its Manager");
	assert.ok(!(result.stdout + result.stderr).includes("macsquash"), "nothing is printed about that project");
});

void test("a project that lands by squash and is named in PROTECTED_TARGETS without a protected branch is still asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "squashnamed", [carriedEpic("squashnamed-epic-a", "Build the Epic work")]);
	landWith(mac, "squashnamed", "squash");
	mac.profile('PROTECTED_TARGETS="squashnamed"\n');

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const questions = landingQuestions(mac, "squashnamed");

	assert.equal(questions.length, 1, "the named squash project is asked");
	assert.ok(questions[0]?.includes("Build the Epic work"), `the question names the carried Epic: ${questions[0]}`);
});

void test("a project that lands by pull request and is not named in PROTECTED_TARGETS is still asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "prunnamed", [carriedEpic("prunnamed-epic-a", "Build the Epic work")]);
	landWith(mac, "prunnamed", "pull-request");
	// This Mac lands by squash, but the project's own pull-request landing is the one
	// in force there, as a landing reads it when it starts.
	mac.profile("LANDING=squash\n");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const questions = landingQuestions(mac, "prunnamed");

	assert.equal(questions.length, 1, "the pull-request project is asked though the Profile does not name it");
	assert.ok(questions[0]?.includes("Build the Epic work"), `the question names the carried Epic: ${questions[0]}`);
});

void test("a squash project the Profile cannot be answered about is named as skipped and the next project is still asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "squashunanswered", [carriedEpic("squashunanswered-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "afterunanswered", [carriedEpic("afterunanswered-epic-a", "Ship the release notes")]);
	landWith(mac, "squashunanswered", "squash");
	// bin/protected-target asks the settings list through python3, so a stand-in
	// python3 at the edge that cannot answer that list on the third ask — the ask
	// whether the Profile names the squash project, after its two protected-branch
	// asks — stands in for the Profile being unable to answer, and delegates every
	// other call to the real python3.
	const realPython = execFileSync("which", ["python3"], { encoding: "utf8" }).trim();
	const pythonStandIn = join(mac.home, "..", "bin", "python3");
	const settingsCalls = join(mac.home, "..", "settings-calls");

	writeFileSync(
		pythonStandIn,
		`#!/bin/sh\ncase "$*" in\n\t*"factory_core.settings"*PROTECTED_TARGETS*)\n\t\tn=$(cat ${settingsCalls} 2>/dev/null || echo 0)\n\t\tn=$((n + 1))\n\t\tprintf %s "$n" > ${settingsCalls}\n\t\tif [ "$n" = "3" ]; then echo "the settings list could not be asked for" >&2; exit 3; fi\n\t\t;;\nesac\nexec ${realPython} "$@"\n`,
	);
	chmodSync(pythonStandIn, 0o755);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /skipped squashunanswered.*names it in PROTECTED_TARGETS/, "the project the Profile cannot be answered about is named as skipped, for the naming ask");
	assert.deepEqual(landingQuestions(mac, "squashunanswered"), [], "that project is not asked");
	assert.equal(landingQuestions(mac, "afterunanswered").length, 1, "the next project is still asked");
});

void test("a project whose landing cannot be read is named as skipped and the next project is still asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "unreadlanding", [carriedEpic("unreadlanding-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "afterunread", [carriedEpic("afterunread-epic-a", "Ship the release notes")]);
	landWith(mac, "unreadlanding", "squash");
	// The project's own settings file cannot be opened, as a file saved by root with
	// mode 600 or a login job refused access by macOS would leave it: whether the
	// project lands by squash could not be read, so no default may be taken for it.
	const envFile = join(folderOf(mac, "unreadlanding"), ".archon", ".env");
	chmodSync(envFile, 0o000);

	const result = runDaily(mac, DAY_ONE);
	chmodSync(envFile, 0o644);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /skipped unreadlanding: its landing could not be read/, "the project whose landing could not be read is named as skipped, with the reason");
	assert.deepEqual(landingQuestions(mac, "unreadlanding"), [], "that project is not asked");
	assert.equal(landingQuestions(mac, "afterunread").length, 1, "the next project is still asked");
});

void test("a project whose landing is mistyped is named as skipped and not asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "mistypedlanding", [carriedEpic("mistypedlanding-epic-a", "Build the Epic work")]);
	landWith(mac, "mistypedlanding", "squash");
	writeFileSync(join(folderOf(mac, "mistypedlanding"), ".archon", ".env"), "FACTORY_LANDING=sqash\n");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /skipped mistypedlanding: its landing could not be read/, "the project whose landing could not be read as written is named as skipped, with the reason");
	assert.deepEqual(landingQuestions(mac, "mistypedlanding"), [], "that project is not asked");
});

void test("a project whose own settings name a landing branch other than develop is left alone without a word", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "staginglanding", [carriedEpic("staginglanding-epic-a", "Build the Epic work")]);
	landOnStaging(mac, "staginglanding");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(landingQuestions(mac, "staginglanding"), [], "no landing question is put where the landing branch is not develop");
	assert.ok(!(result.stdout + result.stderr).includes("staginglanding"), "nothing is printed about that project");
});

void test("a squash project under a Profile that cannot be read is named as skipped and the next project is still asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "squashbroken", [carriedEpic("squashbroken-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "afterbrokenown", [carriedEpic("afterbrokenown-epic-a", "Ship the release notes")]);
	landWith(mac, "squashbroken", "squash");
	landWith(mac, "afterbrokenown", "pull-request");
	// The Profile cannot be read as a shell file (a quote left open, as a hand edit
	// leaves it): bin/protected-target answers from the last good value or the
	// default, with that warning on its stderr. Whether the Profile names a squash
	// project must not be taken from such an answer, so the project is named as
	// skipped with the warning, not left alone without a word.
	mac.profile("PROTECTED_TARGETS='squashbroken\n");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /skipped squashbroken.*could not check whether the Profile names it in PROTECTED_TARGETS/, "the squash project is named as skipped for the naming ask");
	assert.match(result.stdout + result.stderr, /last good value, or its default/, "the skipped reason carries the warning that the Profile could not be read");
	assert.deepEqual(landingQuestions(mac, "squashbroken"), [], "that project is not asked");
	assert.equal(landingQuestions(mac, "afterbrokenown").length, 1, "the next project, choosing its own landing, is still asked");
});

void test("where the Profile cannot be read as a shell file, projects that choose their own landing are still asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "brokenprot", [carriedEpic("brokenprot-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "afterbroken", [carriedEpic("afterbroken-epic-a", "Ship the release notes")]);
	landWith(mac, "brokenprot", "pull-request");
	landWith(mac, "afterbroken", "pull-request");
	// bin/protected-target now asks the settings list, which reads a Profile the shell cannot
	// parse as wrong for every setting and answers from the last good value, or the default
	// where none was ever noted. No value was noted on this Mac, so no branch is protected
	// and no project is skipped for want of an answer. Each project names its own landing,
	// so this Mac's unreadable Profile warning about its landing does not stand beside it
	// and make it skipped here: this test judges the protected answer alone.
	mac.profile("PROTECTED_TARGETS='brokenprot:main\n");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal((result.stdout + result.stderr).includes("skipped"), false, "no project is named as skipped");
	assert.equal(landingQuestions(mac, "brokenprot").length, 1, "the first project is still asked");
	assert.equal(landingQuestions(mac, "afterbroken").length, 1, "the other project is still asked");
});

void test("where bin/protected-target cannot answer for one project, that project is named as skipped and the other projects are still asked", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "brokenprot", [carriedEpic("brokenprot-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "afterbroken", [carriedEpic("afterbroken-epic-a", "Ship the release notes")]);
	// bin/protected-target asks the settings list through python3, so a stand-in python3 at
	// the edge that cannot answer that list the first time it is asked — as a broken
	// interpreter on the Mac would leave it — stands in for protected-target being unable to
	// answer, and delegates every other call to the real python3. Projects are asked in the
	// order the projects file names them, so the first ask is brokenprot's, and the next
	// project's ask answers as it did.
	const realPython = execFileSync("which", ["python3"], { encoding: "utf8" }).trim();
	const pythonStandIn = join(mac.home, "..", "bin", "python3");
	const settingsCalls = join(mac.home, "..", "settings-calls");

	writeFileSync(
		pythonStandIn,
		`#!/bin/sh\ncase "$*" in\n\t*"factory_core.settings"*PROTECTED_TARGETS*)\n\t\tn=$(cat ${settingsCalls} 2>/dev/null || echo 0)\n\t\tn=$((n + 1))\n\t\tprintf %s "$n" > ${settingsCalls}\n\t\tif [ "$n" = "1" ]; then echo "the settings list could not be asked for" >&2; exit 3; fi\n\t\t;;\nesac\nexec ${realPython} "$@"\n`,
	);
	chmodSync(pythonStandIn, 0o755);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /skipped brokenprot/, "the project protected-target cannot answer about is named as skipped");
	assert.deepEqual(landingQuestions(mac, "brokenprot"), [], "that project is not asked");
	assert.equal(landingQuestions(mac, "afterbroken").length, 1, "the other project is still asked");
});

void test("after a yes whose move was refused and which was marked acted on, the next morning puts no question while develop holds the same files and puts one once something new has landed on develop", () => {
	const mac = factoryHome();

	const folder = projectWithDevelopAhead(mac, "yesrefused", [carriedEpic("yesrefused-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "yesrefused");
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	answerLanding(mac, "yesrefused", "yes", "yes");
	actOnLanding(mac, "yesrefused");
	// The yes's move was refused, so main never took develop's files: develop stands as it stood
	// when the yes was asked for, with nothing new landed on it since.
	const sameWork = runDaily(mac, DAY_TWO);

	assert.equal(sameWork.status, 0, sameWork.stderr || sameWork.stdout);
	assert.equal(landingQuestions(mac, "yesrefused").length, 1, "the refused yes is not asked about again while develop holds the same files");

	pushFile(mac, folder, "develop", "new-work.txt", "new work\n");
	addBead(mac, "yesrefused", carriedEpic("yesrefused-epic-b", "Teach the page to sing"));

	const newWork = runDaily(mac, DAY_TWO);

	assert.equal(newWork.status, 0, newWork.stderr || newWork.stdout);
	const questions = landingQuestions(mac, "yesrefused");
	assert.equal(questions.length, 2, "the new work is asked about");
	assert.ok(questions[1]?.includes("Teach the page to sing"), `the second question names the new Epic: ${questions[1]}`);
});

void test("with main protected or a landing branch other than develop, nothing is printed even where origin cannot be reached", () => {
	const mac = factoryHome();

	const ward = projectWithDevelopAhead(mac, "wardoff", [carriedEpic("wardoff-epic-a", "Build the Epic work")]);
	const stage = projectWithDevelopAhead(mac, "stageoff", [carriedEpic("stageoff-epic-a", "Build the Epic work")]);
	landOnStaging(mac, "stageoff");
	mac.profile('PROTECTED_TARGETS="wardoff:main"\n');

	// Each origin now names a folder that is not there, as a Mac off the network its repos
	// need stands at 09:00: neither project can be fetched, and neither can ever be asked.
	for (const folder of [ward, stage]) {
		mac.git(folder, "remote", "set-url", "origin", join(mac.home, "no-such-origin.git"));
	}

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);

	for (const name of ["wardoff", "stageoff"]) {
		assert.deepEqual(landingQuestions(mac, name), [], `${name} gets no landing question`);
		assert.ok(!(result.stdout + result.stderr).includes(name), `nothing is printed about ${name} where its origin cannot be reached`);
	}
});

void test("a project whose develop is new on origin and named by no setting is still asked once origin is fetched", () => {
	const mac = factoryHome();

	const folder = projectWithDevelopAhead(mac, "newdevelop", [carriedEpic("newdevelop-epic-a", "Build the Epic work")]);
	// Neither a local develop nor origin's as this clone last fetched it: the branch is new on
	// origin, so only the fetch this run makes can show that the landing branch is develop.
	mac.git(folder, "branch", "-D", "develop");
	mac.git(folder, "update-ref", "-d", "refs/remotes/origin/develop");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const questions = landingQuestions(mac, "newdevelop");
	assert.equal(questions.length, 1, "the project is asked about the develop origin now shows");
	assert.ok(questions[0]?.includes("Build the Epic work"), `the question names the carried Epic: ${questions[0]}`);
});

void test("no second question is put on the same day, though the first was answered yes and acted on", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "same-day", [carriedEpic("same-day-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "same-day");
	assert.equal(runDaily(mac, DAY_ONE).status, 0);
	answerLanding(mac, "same-day", "yes", "yes");
	actOnLanding(mac, "same-day");

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(landingQuestions(mac, "same-day").length, 1, "at most once a day, even after a yes acted on");
});

void test("a landing question put for a running Project Manager leaves exactly one Notice line naming the root Bead and saying the question waits in its name to be shown in full, holding none of the question's words, and a second run that day and the next morning while it waits leave no further line", () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "shownproj", [carriedEpic("shownproj-epic-a", "Build the Epic work")]);
	recordProjectManager(mac, "shownproj");

	const first = runDaily(mac, DAY_ONE);

	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.equal(landingQuestions(mac, "shownproj").length, 1, "the landing question is put");
	const lines = noticeLines(mac, "shownproj");
	assert.equal(lines.length, 1, "exactly one Notice line is left for the running Project Manager");
	assert.match(lines[0] ?? "", /shownproj-root/, "the line names the root Bead");
	assert.match(lines[0] ?? "", /waits in your name/, "the line says the question waits in the Manager's name");
	assert.match(lines[0] ?? "", /show it in full in this pane/, "the line says the question is to be shown in full in the Manager's pane");
	assert.doesNotMatch(lines[0] ?? "", /Move develop onto main/, "the line holds none of the question's words");
	assert.doesNotMatch(lines[0] ?? "", /Build the Epic work/, "the line holds none of the question's words naming what develop carries");

	const sameDay = runDaily(mac, DAY_ONE);

	assert.equal(sameDay.status, 0, sameDay.stderr || sameDay.stdout);
	assert.equal(noticeLines(mac, "shownproj").length, 1, "a second run the same day leaves no further line");

	const nextMorning = runDaily(mac, DAY_TWO);

	assert.equal(nextMorning.status, 0, nextMorning.stderr || nextMorning.stdout);
	assert.equal(landingQuestions(mac, "shownproj").length, 1, "no second question is put while the first waits");
	assert.equal(noticeLines(mac, "shownproj").length, 1, "the next morning while the question waits leaves no further line");
});

void test("a landing question put for a closed Project Manager asks herdr to open it", async () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "closedpm", [carriedEpic("closedpm-epic-a", "Build the Epic work")]);
	const stands = recordProjectManager(mac, "closedpm");
	await stopManager(stands);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(landingQuestions(mac, "closedpm").length, 1, "the landing question is put");
	assert.equal(noticeLines(mac, "closedpm").length, 1, "the closed Manager gets the Notice line");
	assert.match(noticeLines(mac, "closedpm")[0] ?? "", /closedpm-root/, "the line names the root Bead");
	assert.match(mac.log("herdr"), /pane run \S+ .*project-manager\/start/, "herdr was asked to open the closed Project Manager");
});

void test("with two projects to ask and herdr refusing to open the first project's closed Manager, both questions are put before any message is left, the run ends well and standard error names the first project", async () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "firstproj", [carriedEpic("firstproj-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "secondproj", [carriedEpic("secondproj-epic-a", "Ship the release notes")]);
	const firstStands = recordProjectManager(mac, "firstproj");
	recordProjectManager(mac, "secondproj");
	await stopManager(firstStands);

	// A stand-in herdr at the edge, delegating to the fixture's own, that notes at the
	// first opening attempt whether the second project's question already stands, and
	// refuses that opening as a herdr with no server running would. The second Manager
	// runs, so its message needs no opening.
	const bin = join(mac.home, "..", "bin");
	const realHerdr = join(bin, "herdr-real");
	const firstFolder = folderOf(mac, "firstproj");
	const secondBeads = join(folderOf(mac, "secondproj"), ".beads", "stand-in.json");
	copyFileSync(join(bin, "herdr"), realHerdr);
	rmSync(join(bin, "herdr"));
	writeFileSync(
		join(bin, "herdr"),
		[
			"#!/bin/sh",
			`case "$*" in`,
			`\t*"${firstFolder}"*)`,
			`\t\tif grep -q "Ask: landing" "${secondBeads}" 2>/dev/null; then echo "opening attempt: second question already put" >> "$STAND_INS/herdr.log"; else echo "opening attempt: second question not yet put" >> "$STAND_INS/herdr.log"; fi`,
			`\t\tif [ "$1 $2" = "workspace create" ]; then echo "no server is running" >&2; exit 1; fi`,
			"\t\t;;",
			"esac",
			`exec "${realHerdr}" "$@"`,
			"",
		].join("\n"),
	);
	chmodSync(join(bin, "herdr"), 0o755);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(landingQuestions(mac, "firstproj").length, 1, "the first project's question is put");
	assert.equal(landingQuestions(mac, "secondproj").length, 1, "the second project's question is put");
	const log = mac.log("herdr");
	assert.match(log, /opening attempt: second question already put/, "both questions were put before the first message's opening was attempted");
	assert.doesNotMatch(log, /second question not yet put/, "no opening was attempted before the second question stood");
	assert.match(result.stderr, /firstproj/, "standard error names the project whose message was not read");
	assert.match(result.stderr, /left unread|nobody reads it yet/, "standard error says the first project's message was not read");
	assert.equal(noticeLines(mac, "secondproj").length, 1, "the second project's running Manager still gets its line");
	assert.match(noticeLines(mac, "secondproj")[0] ?? "", /secondproj-root/, "the second line names its root Bead");
});

void test("with two projects to ask and herdr not answering in time for the first, both questions are put, the run ends well and standard error names the first project", async () => {
	const mac = factoryHome();

	projectWithDevelopAhead(mac, "timedfirst", [carriedEpic("timedfirst-epic-a", "Build the Epic work")]);
	projectWithDevelopAhead(mac, "timedsecond", [carriedEpic("timedsecond-epic-a", "Ship the release notes")]);
	const firstStands = recordProjectManager(mac, "timedfirst");
	recordProjectManager(mac, "timedsecond");
	await stopManager(firstStands);
	// Each herdr call opening the first project's closed Manager sleeps two seconds,
	// past the three-second shared limit on leaving a line, as in the clash timeout
	// test above: tell-pm wrote its line, then herdr was too slow to answer inside it.
	mac.stand("herdr-slow", "2");

	const result = runDaily(mac, DAY_ONE, { FACTORY_TELL_TIMEOUT_SECONDS: "3" });

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.equal(landingQuestions(mac, "timedfirst").length, 1, "the first project's question is put");
	assert.equal(landingQuestions(mac, "timedsecond").length, 1, "the second project's question is put");
	assert.match(result.stderr, /timedfirst/, "standard error names the project whose message could not be confirmed as left");
	assert.match(result.stderr, /whether its Manager's Notice was left could not be confirmed \(bin\/tell-pm did not answer within 3 seconds\)/, "standard error says no answer came within the shared limit, without claiming the line tell-pm wrote was not left");
	assert.equal(noticeLines(mac, "timedfirst").length, 1, "tell-pm wrote the first line before herdr was asked");
	assert.equal(noticeLines(mac, "timedsecond").length, 1, "the second project's running Manager still gets its line");
});

void test("on on, the release question's background holds both Spec parts of every Epic it carries, and asks JSON shows his version with the original", () => {
	const mac = factoryHome();

	installRewriter(mac);
	mac.profile("PLAIN_WORDS=on\n");
	projectWithDevelopAhead(mac, "releasebg", [
		{ ...carriedEpic("releasebg-epic-a", "First carried piece"), description: specFor("ALPHA") },
		{ ...carriedEpic("releasebg-epic-b", "Second carried piece"), description: specFor("BETA") },
		{ ...carriedEpic("releasebg-epic-c", "Third carried piece"), description: specFor("GAMMA") },
	]);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const original = "Move develop onto main? Develop carries First carried piece, Second carried piece and Third carried piece that main does not.";
	const questions = landingQuestions(mac, "releasebg");

	assert.equal(questions.length, 1, "one landing question is put");
	assert.ok(questions[0]?.includes(original), `the written question stands as written: ${questions[0]}`);

	const [given] = received(mac);

	assert.ok(given, "the stand-in rewriter was given the question");
	assert.deepEqual(given.parts, { question: original }, "the rewriter was given the release question");

	for (const mark of ["ALPHA", "BETA", "GAMMA"]) {
		assert.match(given.background, new RegExp(`PROBLEM ${mark} words\\.`), `the background holds ${mark}'s Problem Statement`);
		assert.match(given.background, new RegExp(`SOLUTION ${mark} words\\.`), `the background holds ${mark}'s Solution`);
		assert.doesNotMatch(given.background, new RegExp(`SCOPE ${mark}`), `the background leaves out ${mark}'s other Spec parts`);
	}

	const asks = promised<Array<{ bead: string; kind: string; question: string; original?: string }>>(
		mac.run("factory", ["asks", "--open", "--json"], { cwd: folderOf(mac, "releasebg") }).stdout,
	);

	const shown = asks.find((each) => each.bead === rootId("releasebg") && each.kind === "landing");

	assert.deepEqual([shown?.question, shown?.original], [`Plain words: ${original}`, original], "asks JSON shows his version with the original beside it");
});

void test("a failing rewriter leaves the release question asked, with the original", () => {
	const mac = factoryHome();

	installRewriter(mac);
	mac.stand("plain-refuse", "");
	mac.profile("PLAIN_WORDS=on\n");
	projectWithDevelopAhead(mac, "refusedrewrite", [carriedEpic("refusedrewrite-epic-a", "Build the Epic work")]);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const original = "Move develop onto main? Develop carries Build the Epic work that main does not.";
	const questions = landingQuestions(mac, "refusedrewrite");

	assert.equal(questions.length, 1, "the landing question is put all the same");
	assert.ok(questions[0]?.includes(original), `the written question is the original: ${questions[0]}`);

	const asks = promised<Array<{ bead: string; kind: string; question: string; original?: string }>>(
		mac.run("factory", ["asks", "--open", "--json"], { cwd: folderOf(mac, "refusedrewrite") }).stdout,
	);

	const shown = asks.find((each) => each.bead === rootId("refusedrewrite") && each.kind === "landing");

	assert.deepEqual([shown?.question, shown?.original], [original, original], "asks JSON shows the original where the rewrite was refused");
});

void test("on record, the release question is byte for byte the off question and a kept file stands with the carried background", async () => {
	const mac = factoryHome();

	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	projectWithDevelopAhead(mac, "recordbg", [
		{ ...carriedEpic("recordbg-epic-a", "Build the Epic work"), description: specFor("ALPHA") },
	]);

	const result = runDaily(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const original = "Move develop onto main? Develop carries Build the Epic work that main does not.";
	const questions = landingQuestions(mac, "recordbg");

	assert.equal(questions.length, 1, "one landing question is put");
	assert.ok(questions[0]?.includes(`Question: ${original}`), `the written question is byte for byte the off one: ${questions[0]}`);

	const asks = promised<Array<{ bead: string; kind: string; question: string; original?: string }>>(
		mac.run("factory", ["asks", "--open", "--json"], { cwd: folderOf(mac, "recordbg") }).stdout,
	);

	const shown = asks.find((each) => each.bead === rootId("recordbg") && each.kind === "landing");

	assert.equal(shown?.question, original, "asks JSON shows the original on record");
	assert.equal(shown?.original, undefined, "asks JSON carries no original field on record");

	const folder = folderOf(mac, "recordbg");
	let kept = "";

	for (let waited = 0; waited < 15_000 && !kept.includes("Ending:"); waited += 100) {
		kept = mac.run("factory", ["plain", "--of", rootId("recordbg")], { cwd: folder }).stdout;
		await new Promise((resolve) => { setTimeout(resolve, 100); });
	}

	assert.match(kept, /Ending: reworded/, "a kept file stands for the release question on record");
	assert.match(received(mac).at(-1)?.background ?? "", /PROBLEM ALPHA words\./, "the background kept on record holds the carried Epic's Problem Statement");
});
