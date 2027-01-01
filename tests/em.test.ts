/**
 * Opening an Epic's Managers (project-manager/em): where each one starts, the worktree and branch it is
 * given, and what is refused before anything is made. Git is real, with a real origin; herdr and pi
 * are stand-ins, and the launcher between them is the real project-manager/start.
 * bin/factory_core/landing.py is named here so scripts/reach, which picks a test by the names in
 * its text, runs this test for a change to the landing module alone: its tests judge
 * `resolver_under_way` there, whether a resolver for the same clash already under way, running
 * or waiting for a place, counts, and whether an ordinary resolver, running or waiting, does not.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { factoryHome, promised, root, stopManager } from './fixtures/factory-home.ts';
import type { Bead, Home } from './fixtures/factory-home.ts';

const epicBead = { id: "app-1", title: "Drafts save by themselves!", issue_type: "epic", metadata: { short_name: "quiet drafts" } };

type Epic = { mac: Home; folder: string; origin: string; worktree: string; em: (args?: Array<string>, env?: NodeJS.ProcessEnv) => { status: number | null; stdout: string; stderr: string } };

const epic = (branches = ["main", "develop"], bead: Partial<Bead> = {}): Epic => {
	const mac = factoryHome();
	const folder = mac.project("app", { beads: [{ ...epicBead, ...bead }, { id: "app-1.1", parent: "app-1" }] });
	const origin = branches.length > 0 ? mac.origin("app", branches) : "";
	mac.panesRun();
	const space = { HERDR_ENV: "1", HERDR_PANE_ID: "p0", HERDR_WORKSPACE_ID: "w1" };

	return {
		mac, folder, origin,
		worktree: join(mac.factory, "epics", "app", "app-1"),
		em: (args = ["app-1"], env = {}) => mac.run("project-manager/em", args, { cwd: folder, env: { ...space, ...env } }),
	};
};

/** The environment of the Epic Manager's own pane, where `em` must open no second pane. */
const inTheManagerPane = { FACTORY_EM_EPIC: "app-1", FACTORY_PM_AGENT: "em-app-app-1", HERDR_PANE_ID: "new-pane" };

const herdrMade = (mac: Home): Array<string> => mac.log("herdr").split("\n").filter((line) => /^(?:tab create|pane split|pane swap)/.test(line));

const labelsOf = (mac: Home): Array<string> => mac.beads("app").find(({ id }) => id === "app-1")?.labels ?? [];

/** Every factory-resolver start Archon was handed, as one line each. */
const resolverStarts = (mac: Home): Array<string> => mac.log("archon").split("\n").filter(Boolean).map((line) => promised<Array<string>>(line).join(" ")).filter((line) => line.startsWith("workflow run factory-resolver"));

/** A project whose landing branch base follows develop, the two clashing in clash.txt on origin. */
const clashingEpic = (): Epic => {
	const made = epic(["main", "develop", "base"]);
	const { mac, folder } = made;
	mac.git(folder, "config", "core.excludesFile", join(mac.home, "none"));

	for (const branch of ["develop", "base"]) {
		mac.git(folder, "checkout", "-q", branch);
		writeFileSync(join(folder, "clash.txt"), branch);
		mac.git(folder, "add", ".", ":!.beads");
		mac.git(folder, "commit", "-q", "-m", branch);
		mac.git(folder, "push", "-q", "origin", branch);
	}

	mac.git(folder, "checkout", "-q", "main");
	settings(folder, "FACTORY_LANDING_BRANCH=base\nFACTORY_LANDING_BRANCH_FOLLOWS=develop\n");

	return made;
};

/** Adds a second Epic, app-2, to a clashing project's Beads. */
const addSecondEpic = (made: Epic): void => {
	const beadsPath = join(made.folder, ".beads", "stand-in.json");
	const beads = promised<Array<Bead>>(readFileSync(beadsPath, "utf8"));
	beads.push({ id: "app-2", title: "Second drafts", issue_type: "epic", metadata: { short_name: "second drafts" } });
	writeFileSync(beadsPath, JSON.stringify(beads));
};

/** Queues a factory-resolver start for app-1 in the Run queue, as bin/run-slots queues it when no
 * place is free: with `follows` named it is the landing-follows kind, and empty it is an ordinary
 * resolver for the approved Epic. No place is free, so Archon is handed no start yet. */
const queueResolver = (made: Epic, follows: string): void => {
	const { mac, folder } = made;
	mac.profile("MAX_RUNS=1\n");
	mac.runs([{ id: "99999999-9999-9999-9999-999999999999", status: "running", workflow_name: "factory-research", user_message: "pm-other · other-1" }]);
	const archon = join((mac.env.PATH ?? "").split(":")[0] ?? "", "archon");
	const args = ["--", archon, "workflow", "run", "factory-resolver", "--from", follows ? "origin/base" : "app-1-drafts-save-by-themselves", "--base", "base", ...(follows ? ["--input", `follows=${follows}`] : []), "--detach", "em-app-app-1 · app-1"];
	const queued = mac.run("run-slots", args, { cwd: folder, env: { FACTORY_RUN_SPACING_SECONDS: "0" } });
	assert.equal(queued.status, 0, queued.stderr);
	assert.match(queued.stderr, /queued for a free Run slot/, "the resolver start waits in the Run queue");
	assert.deepEqual(resolverStarts(mac), [], "no resolver was handed to Archon while it waits");
};

/** Writes a project's own settings. */
const settings = (folder: string, lines: string): void => {
	mkdirSync(join(folder, ".archon"), { recursive: true });
	writeFileSync(join(folder, ".archon", ".env"), lines);
};

void test("a new Epic gets a tab with its short name, a pushed branch cut from develop, and its Manager at work", () => {
	const { mac, folder, origin, worktree, em } = epic();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w1", tab_id: "t9" }] } }));
	const opened = em();

	assert.equal(opened.status, 0, opened.stderr);
	assert.equal(opened.stdout, "em-app-app-1\n");
	assert.deepEqual(herdrMade(mac), [`tab create --workspace w1 --cwd ${worktree} --label quiet drafts --no-focus`]);
	assert.equal(mac.log("herdr").split("\n").filter((line) => line.startsWith("pane run ")).length, 1, "one start command typed");
	assert.doesNotMatch(mac.log("herdr"), /^(workspace|tab|pane) focus /m, "the focus is left alone");
	assert.equal(mac.git(worktree, "branch", "--show-current"), "app-1-drafts-save-by-themselves");
	assert.equal(mac.git(worktree, "rev-parse", "HEAD"), mac.git(folder, "rev-parse", "origin/develop"));
	assert.equal(mac.git(origin, "rev-parse", "app-1-drafts-save-by-themselves"), mac.git(worktree, "rev-parse", "HEAD"));
	assert.deepEqual(labelsOf(mac), ["epic-branch:app-1-drafts-save-by-themselves"]);

	const { args, env, folder: started } = mac.started("em-app-app-1");
	assert.equal(started, worktree);
	assert.deepEqual([env.FACTORY_EM_EPIC, env.FACTORY_EO_EPIC, env.FACTORY_PM_BRANCH], ["app-1", undefined, "app-1-drafts-save-by-themselves"]);
	assert.equal(args[args.indexOf("--model") + 1], "chain/em");
	assert.match(args.at(-1) ?? "", /^\*Epic app-1: get to work\..*plan it/);
	assert.ok(args.some((arg) => arg.startsWith("# The Epic Manager") && arg.includes("Epic app-1")), "its own instructions, with its Epic filled in");
});

void test("an Epic with no short name shows its id, and em says how to give it one", () => {
	const { mac, folder, em } = epic(["main"], { metadata: {} });
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w1", tab_id: "t9" }] } }));
	assert.match(em().stderr, /app-1 has no short name.*--set-metadata short_name/);
	assert.match(herdrMade(mac)[0] ?? "", /--label app-1 --no-focus$/);
	assert.equal(mac.git(join(mac.factory, "epics", "app", "app-1"), "log", "-1", "--format=%s"), "work on main", "a project with no develop starts from main");
});

void test("the Manager running em in its own pane opens no second pane, and neither does anyone running it again", () => {
	const { mac, em } = epic();
	em();
	const runsBefore = mac.log("herdr").split("\n").filter((line) => line.startsWith("pane run ")).length;
	const madeBefore = herdrMade(mac).length;

	const opened = em(["app-1"], inTheManagerPane);

	assert.equal(opened.stdout, "em-app-app-1\n", opened.stderr);
	assert.equal(herdrMade(mac).length, madeBefore, "no tab or split was made for a second pane");
	assert.equal(mac.log("herdr").split("\n").filter((line) => line.startsWith("pane run ")).length, runsBefore, "no second start was typed");
	assert.equal(em().stdout, "em-app-app-1\n", "from elsewhere it is the same Manager that is found");
	assert.equal(herdrMade(mac).length, madeBefore, "nothing more was opened");
});

void test("a Manager that stopped comes back on its newest conversation in its project's space, told to read what is new on its Epic", async () => {
	const { mac, folder, worktree, em } = epic();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const older = join(mac.home, "older.jsonl");
	const newest = join(mac.home, "newest.jsonl");
	writeFileSync(older, "{}\n");
	writeFileSync(newest, "{}\n");
	const stopped = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: older });
	await stopManager(stopped);
	const last = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: worktree, pane: "p6", state: "idle", session: newest });
	await stopManager(last);

	const back = em();

	assert.equal(back.stdout, "em-app-app-1\n", back.stderr);
	// The caller's own space is w1; the Manager's tab goes where its project's Manager runs.
	assert.equal(herdrMade(mac).at(-1), `tab create --workspace w2 --cwd ${worktree} --label quiet drafts --no-focus`);
	const { args, folder: started } = mac.started("em-app-app-1");
	assert.equal(started, worktree);
	assert.equal(args[args.indexOf("--session") + 1], newest);
	assert.match(args.at(-1) ?? "", /^\*Epic app-1:.*bd show app-1.*newest comments.*act on what is new.*go on from where you stopped\./, "a message after its conversation file, telling it to read what is new on its Epic");
	assert.doesNotMatch(args.at(-1) ?? "", /plan it/, "it is not told to plan the Epic again");
});

void test("a Manager whose newest record names no conversation comes back on its older conversation", async () => {
	const { mac, worktree, em } = epic();
	const conversation = join(mac.home, "the-managers.jsonl");
	writeFileSync(conversation, "{}\n");
	const stopped = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: conversation });
	await stopManager(stopped);
	const endedEarly = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle" });
	await stopManager(endedEarly);

	assert.equal(em().stdout, "em-app-app-1\n");
	const { args } = mac.started("em-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], conversation, "the older conversation, not an empty one");
});

void test("a Manager whose conversation file is gone starts again on the first message", async () => {
	const { mac, worktree, em } = epic();
	const stopped = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: join(mac.home, "gone.jsonl") });
	await stopManager(stopped);

	assert.equal(em().stdout, "em-app-app-1\n");
	const { args } = mac.started("em-app-app-1");
	assert.equal(args.includes("--session"), false);
	assert.match(args.at(-1) ?? "", /^\*Epic app-1: get to work\..*plan it/);
});

void test("a Manager that stopped while no Manager of its project runs gets a new space, on its conversation", async () => {
	const { mac, worktree, em } = epic();
	const conversation = join(mac.home, "the-managers.jsonl");
	writeFileSync(conversation, "{}\n");
	const stopped = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: conversation });
	await stopManager(stopped);

	assert.equal(em().stdout, "em-app-app-1\n");
	assert.deepEqual(mac.log("herdr").split("\n").filter((line) => line.startsWith("workspace create")), [`workspace create --cwd ${worktree} --label app --no-focus`], "the new space is named after the project, not the Epic");
	assert.deepEqual(herdrMade(mac), [], "no tab or split was made");
	assert.match(mac.log("herdr"), /^tab rename new-tab quiet drafts$/m, "its tab is named for the Epic");
	const { args } = mac.started("em-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], conversation);
	assert.match(args.at(-1) ?? "", /^\*Epic app-1:.*bd show app-1.*newest comments.*act on what is new.*go on from where you stopped\./, "a message after its conversation file, telling it to read what is new on its Epic");
	assert.doesNotMatch(args.at(-1) ?? "", /plan it/, "it is not told to plan the Epic again");
});

void test("an Epic is cut from the landing branch its project names, with the branch that one follows merged in first", () => {
	const { mac, folder, origin, worktree, em } = epic(["main", "develop", "mine/base"]);
	settings(folder, "FACTORY_LANDING_BRANCH=mine/base\nFACTORY_LANDING_BRANCH_FOLLOWS=develop\n");
	const before = mac.git(origin, "rev-parse", "develop");

	assert.equal(em().status, 0);

	for (const file of ["on-mine-base.txt", "on-develop.txt"]) {assert.ok(existsSync(join(worktree, file)), file);}

	assert.equal(mac.git(origin, "rev-parse", "mine/base"), mac.git(worktree, "rev-parse", "HEAD"), "the landing branch moved with it");
	assert.equal(mac.git(origin, "rev-parse", "develop"), before, "the branch it follows did not");
});

/** Everything an em that refuses must leave as it was. */
const nothingMade = ({ mac, folder, worktree }: Epic): void => {
	assert.equal(existsSync(worktree), false, "no worktree");
	assert.equal(mac.git(folder, "branch", "--list", "app-1*"), "", "no branch");
	assert.deepEqual(labelsOf(mac), [], "no label");
	assert.deepEqual(herdrMade(mac), [], "no tab");
};

void test("em refuses in one sentence, before it makes anything", () => {
	const cases: Array<[string, RegExp, () => Epic, Array<string>?]> = [
		["a Bead that is no Epic", /app-1\.1 is not an Epic in app \(bd calls it/, () => epic(), ["app-1.1"]],
		["a project with no origin", /app has no origin remote/, () => epic([])],
		["an origin that cannot be fetched", /origin could not be fetched/, () => {
			const made = epic();
			rmSync(made.origin, { recursive: true });

			return made;
		}],
		["a protected landing branch", /the Profile protects app's develop/, () => {
			const made = epic();
			made.mac.profile("PROTECTED_TARGETS='app:main,develop'\n");

			return made;
		}],
		["a branch that does not exist", /branch nowhere does not exist in app/, () => epic(), ["app-1", "--branch", "nowhere"]],
	];

	for (const [what, says, make, args] of cases) {
		const made = make();
		const refused = made.em(args);
		assert.notEqual(refused.status, 0, what);
		assert.match(refused.stderr, says, what);
		assert.equal(refused.stdout, "", what);
		nothingMade(made);
	}
});

void test("a merge of the followed branch that origin refuses to take moves nothing", () => {
	const made = epic(["main", "develop", "base"]);
	const { mac, folder, origin } = made;
	mac.git(folder, "config", "core.excludesFile", join(mac.home, "none"));

	for (const branch of ["develop", "base"]) {
		mac.git(folder, "checkout", "-q", branch);
		writeFileSync(join(folder, `${branch}.txt`), branch);
		mac.git(folder, "add", ".", ":!.beads");
		mac.git(folder, "commit", "-q", "-m", branch);
		mac.git(folder, "push", "-q", "origin", branch);
	}

	mac.git(folder, "checkout", "-q", "main");
	settings(folder, "FACTORY_LANDING_BRANCH=base\nFACTORY_LANDING_BRANCH_FOLLOWS=develop\n");
	writeFileSync(join(origin, "hooks", "pre-receive"), "#!/bin/sh\necho 'rejected by a rule' >&2\nexit 1\n", { mode: 0o755 });

	const base = mac.git(origin, "rev-parse", "base");

	assert.match(made.em().stderr, /origin refused the push of base/);
	assert.equal(mac.git(origin, "rev-parse", "base"), base);
	nothingMade(made);
});

void test("where the followed branch conflicts with the landing branch, em starts the resolver on the landing branch, makes nothing for the Epic, and says what happens next in one sentence", () => {
	const made = clashingEpic();
	const { mac, origin } = made;
	const base = mac.git(origin, "rev-parse", "base");

	const opened = made.em();

	assert.equal(opened.status, 0, opened.stderr);
	assert.equal(opened.stderr, "");
	assert.equal(opened.stdout.split("\n").filter(Boolean).length, 1, "one sentence");
	assert.match(opened.stdout, /^em: merging develop into base conflicts, so em started the factory-resolver Workflow on base .*app-1 can be opened once that lands\.\n$/);
	assert.equal(resolverStarts(mac).length, 1, "one resolver was started");
	assert.match(resolverStarts(mac)[0], /--from origin\/base --base base/, "the resolver starts from the landing branch against itself");
	assert.match(resolverStarts(mac)[0], /--input follows=develop/, "the resolver is told the branch the landing branch follows");
	assert.ok(resolverStarts(mac)[0].endsWith("· app-1"), "the resolver's message names the Epic");
	assert.equal(mac.git(origin, "rev-parse", "base"), base, "the landing branch has not moved yet");
	nothingMade(made);
});

void test("a second em while the resolver for the clash runs starts no second resolver and says it is under way", () => {
	const made = clashingEpic();
	const { mac } = made;

	assert.equal(made.em().status, 0);
	const again = made.em();

	assert.equal(again.status, 0, again.stderr);
	assert.match(again.stdout, /^em: a factory-resolver Run is already under way merging develop into base, so app-1 has no Epic branch yet and can be opened once that lands\.\n$/);
	assert.equal(resolverStarts(mac).length, 1, "no second resolver was started");
	nothingMade(made);
});

void test("a second em for another Epic while the resolver runs starts no second resolver either", () => {
	const made = clashingEpic();
	const { mac } = made;
	addSecondEpic(made);

	assert.equal(made.em().status, 0);
	const again = made.em(["app-2"]);

	assert.equal(again.status, 0, again.stderr);
	assert.match(again.stdout, /^em: a factory-resolver Run is already under way merging develop into base, so app-2 has no Epic branch yet and can be opened once that lands\.\n$/);
	assert.equal(resolverStarts(mac).length, 1, "no second resolver was started for the other Epic");
	assert.equal(existsSync(made.worktree), false, "no worktree for app-1");
	assert.equal(existsSync(join(mac.factory, "epics", "app", "app-2")), false, "no worktree for app-2");
});

void test("an ordinary resolver for an approved Epic does not count as the landing-follows resolver under way", () => {
	const made = clashingEpic();
	const { mac, folder } = made;
	mac.runs([{ id: "epic-resolver-1", status: "running", workflow_name: "factory-resolver", user_message: "em-app-app-1 · app-1", working_path: folder, codebase_name: "app", metadata: { inputs: { follows: "" } } }]);

	const opened = made.em();

	assert.equal(opened.status, 0, opened.stderr);
	assert.match(opened.stdout, /started the factory-resolver Workflow on base/, "the landing-follows resolver was started");
	assert.equal(resolverStarts(mac).length, 1, "one landing-follows resolver was started");
});

void test("while a landing-follows resolver waits for a place, em for another Epic starts no second resolver", () => {
	const made = clashingEpic();
	const { mac } = made;
	addSecondEpic(made);
	queueResolver(made, "develop");

	const again = made.em(["app-2"]);

	assert.equal(again.status, 0, again.stderr);
	assert.match(again.stdout, /^em: a factory-resolver Run is already under way merging develop into base, so app-2 has no Epic branch yet and can be opened once that lands\.\n$/);
	assert.deepEqual(resolverStarts(mac), [], "no second resolver was started for the other Epic while the first waits");
	assert.equal(existsSync(made.worktree), false, "no worktree for app-1");
	assert.equal(existsSync(join(mac.factory, "epics", "app", "app-2")), false, "no worktree for app-2");
});

void test("a waiting ordinary resolver for an approved Epic does not count as the landing-follows resolver under way", () => {
	const made = clashingEpic();
	const { mac } = made;
	queueResolver(made, "");

	const opened = made.em();

	assert.equal(opened.status, 0, opened.stderr);
	assert.match(opened.stdout, /started the factory-resolver Workflow on base/, "the landing-follows resolver was started");
	assert.equal(resolverStarts(mac).length, 1, "one landing-follows resolver was started");
	assert.match(resolverStarts(mac)[0], /--input follows=develop/, "the resolver started is the landing-follows kind");
});

void test("the resolver works from the landing branch as origin has it, where no local copy of it stands", () => {
	const made = clashingEpic();
	const { mac, folder, origin } = made;
	mac.git(folder, "branch", "-D", "base");
	mac.git(folder, "branch", "-D", "develop");

	const opened = made.em();

	assert.equal(opened.status, 0, opened.stderr);
	const words = resolverStarts(mac)[0].split(" ");
	const reference = words[words.indexOf("--from") + 1];
	assert.equal(mac.git(folder, "rev-parse", reference), mac.git(origin, "rev-parse", "base"), "the reference em passes names origin's landing branch, not a local copy");

	const tree = join(mac.home, "from-reference");
	mac.git(folder, "worktree", "add", "-q", "--detach", tree, reference);
	assert.equal(mac.git(tree, "rev-parse", "HEAD"), mac.git(origin, "rev-parse", "base"), "a worktree cut from em's reference stands at origin's landing branch");
	mac.git(folder, "worktree", "remove", "--force", tree);
});

void test("the resolver works from the landing branch as origin has it, where the local copy is behind origin", () => {
	const made = clashingEpic();
	const { mac, folder, origin } = made;
	mac.git(folder, "update-ref", "refs/heads/base", mac.git(folder, "rev-parse", "base~1"));
	assert.notEqual(mac.git(folder, "rev-parse", "base"), mac.git(origin, "rev-parse", "base"), "the local landing branch stands behind origin");

	const opened = made.em();

	assert.equal(opened.status, 0, opened.stderr);
	const words = resolverStarts(mac)[0].split(" ");
	const reference = words[words.indexOf("--from") + 1];
	assert.equal(mac.git(folder, "rev-parse", reference), mac.git(origin, "rev-parse", "base"), "the reference em passes names origin's landing branch, not the local copy behind it");
});

void test("where Archon refuses the resolver start, em says what it said about the conflict before the resolver existed", () => {
	const made = clashingEpic();
	const { mac, origin } = made;
	mac.stand("archon-refuses", "workflow run factory-resolver");
	const base = mac.git(origin, "rev-parse", "base");

	const refused = made.em();

	assert.notEqual(refused.status, 0);
	assert.equal(refused.stdout, "");
	assert.match(refused.stderr, /merging develop into base conflicts in clash\.txt, so app-1 has no Epic branch and base is unmoved/);
	assert.equal(resolverStarts(mac).length, 1, "the start was tried");
	assert.equal(mac.git(origin, "rev-parse", "base"), base);
	nothingMade(made);
});

void test("where Archon cannot say which Runs go, em names the conflict, says so, and starts no resolver", () => {
	const made = clashingEpic();
	const { mac } = made;
	mac.stand("archon-broken", "");

	const refused = made.em();

	assert.equal(refused.status, 1);
	assert.match(refused.stderr, /conflicts in clash\.txt, .*Archon did not say whether a resolver is already settling it, so none was started/);
	assert.deepEqual(resolverStarts(mac), []);
	nothingMade(made);
});

void test("where Archon is missing, em says the same about the conflict and makes nothing", () => {
	const made = clashingEpic();
	const { mac, origin } = made;
	const base = mac.git(origin, "rev-parse", "base");
	rmSync(join(mac.home, "..", "bin", "archon"));

	const refused = made.em(["app-1"], { PATH: `${join(mac.home, "..", "bin")}:/opt/homebrew/bin:/usr/bin:/bin` });

	assert.notEqual(refused.status, 0);
	assert.equal(refused.stdout, "");
	assert.match(refused.stderr, /merging develop into base conflicts in clash\.txt, so app-1 has no Epic branch and base is unmoved/);
	assert.equal(mac.git(origin, "rev-parse", "base"), base);
	nothingMade(made);
});

void test("when the resolver has landed its merge on the landing branch, em then opens the Epic from it", () => {
	const made = clashingEpic();
	const { mac, folder, worktree } = made;
	assert.equal(made.em().status, 0);

	// The landing the resolver's land node puts on origin: the settled merge commit itself,
	// pushed to the landing branch, so the followed branch stands as its ancestor.
	mac.git(folder, "checkout", "-q", "base");
	assert.notEqual(spawnSync("git", ["-C", folder, "merge", "--no-commit", "develop"], { env: mac.env }).status, 0, "the hand merge meets the clash it settles");
	writeFileSync(join(folder, "clash.txt"), "base\ndevelop\n");
	mac.git(folder, "add", "clash.txt");
	mac.git(folder, "commit", "-q", "-m", "Merge develop into base");
	mac.git(folder, "push", "-q", "origin", "base");
	mac.git(folder, "checkout", "-q", "main");

	const opened = made.em();

	assert.equal(opened.status, 0, opened.stderr);
	assert.equal(opened.stdout, "em-app-app-1\n");
	assert.equal(readFileSync(join(worktree, "clash.txt"), "utf8"), "base\ndevelop\n", "the Epic branch carries both sides as settled");
	assert.equal(resolverStarts(mac).length, 1, "em started no further resolver once the merge had landed");
});

void test("a worktree that stands is used as it stands, even when origin cannot be reached", () => {
	const { mac, origin, worktree, em } = epic();
	em();
	writeFileSync(join(worktree, "unfinished.txt"), "mine\n");
	process.kill(Number(mac.record("SELECT pid FROM managers")[0]?.pid), "SIGKILL");
	rmSync(origin, { recursive: true });

	assert.equal(em(["app-1", "--branch", "another"]).status, 1, "but not on another branch than it leads");
	const again = em();
	assert.equal(again.status, 0, again.stderr);
	assert.equal(readFileSync(join(worktree, "unfinished.txt"), "utf8"), "mine\n");
	assert.equal(mac.log("herdr").split("\n").filter((line) => line.startsWith("workspace create")).length, 2, "one new space for each start: no other Manager of its project runs");
	assert.deepEqual(herdrMade(mac), [], "no tab or split was made");
	assert.match(mac.log("herdr"), new RegExp(`^workspace create --cwd ${worktree} --label app --no-focus$`, "m"), "its Manager is started again in a new space named after the project");
	const { args } = mac.started("em-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], join(mac.home, "..", "stand-ins", "em-app-app-1.jsonl"), "on its conversation");
});

void test("an Epic goes on from the branch it has, and from current work once that branch has landed", () => {
	const known = epic(["main", "develop", "older-work"], { labels: ["epic-branch:older-work"] });
	assert.equal(known.em().status, 0);
	assert.equal(known.mac.git(known.worktree, "branch", "--show-current"), "older-work");

	const landed = epic(["main", "develop", "app-1-drafts-save-by-themselves"], { labels: ["epic-branch:app-1-drafts-save-by-themselves", "landing-used"] });
	assert.equal(landed.em().status, 0);
	assert.equal(landed.mac.git(landed.worktree, "branch", "--show-current"), "app-1-drafts-save-by-themselves-2");
	assert.equal(landed.mac.git(landed.worktree, "rev-parse", "HEAD"), landed.mac.git(landed.folder, "rev-parse", "origin/develop"));
	assert.ok(labelsOf(landed.mac).includes("epic-branch:app-1-drafts-save-by-themselves-2"));
});

void test("a brought-back Manager that does not open its conversation is reported with the pane to look at", async () => {
	const { mac, folder, worktree, em } = epic();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const conversation = join(mac.home, "the-managers.jsonl");
	writeFileSync(conversation, "{}\n");
	const stopped = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: conversation });
	await stopManager(stopped);
	rmSync(join(mac.home, "..", "stand-ins", "panes-run"));

	const failed = em(["app-1"], { FACTORY_EM_START_SECONDS: "1" });

	assert.equal(failed.status, 1);
	assert.match(failed.stderr, /em-app-app-1 was started in pane new-pane, but its session did not take its Notices within 1 seconds; look at that pane/);
	assert.doesNotMatch(failed.stderr, /could not be brought back/, "a Manager that was started is not said to have not been brought back");
});

void test("a first start that runs but is not ready in time ends nonzero and names the pane, keeping its space", () => {
	const { mac, em } = epic(["main"]);
	// The launcher records its Manager as running in the new pane, then pi stands there without taking its Notices.
	putProgram(join(dirname(mac.home), "bin", "pi"), "#!/bin/sh\nexec sleep 30\n");
	const failed = em(["app-1"], { FACTORY_EM_START_SECONDS: "2" });
	assert.equal(failed.status, 1);
	assert.match(failed.stderr, /em-app-app-1 was started in pane new-pane, but its session did not take its Notices within 2 seconds; look at that pane/);
	assert.doesNotMatch(mac.log("herdr"), /workspace close/, "a Manager that runs keeps its space");
});

void test("a first start while no Manager of its project runs gets a new space, its tab named for the Epic", () => {
	const { mac, worktree, em } = epic();
	const opened = em();
	assert.equal(opened.status, 0, opened.stderr);
	assert.equal(opened.stdout, "em-app-app-1\n");
	assert.deepEqual(mac.log("herdr").split("\n").filter((line) => line.startsWith("workspace create")), [`workspace create --cwd ${worktree} --label app --no-focus`], "the new space is named after the project, not the Epic");
	assert.match(mac.log("herdr"), /^tab rename new-tab quiet drafts$/m, "its tab is named for the Epic");
	assert.match(mac.started("em-app-app-1").args.at(-1) ?? "", /^\*Epic app-1: get to work\..*plan it/);
});

void test("a first start whose Manager never runs ends nonzero saying the Manager could not be started, and its space is closed again", () => {
	const { mac, em } = epic(["main"]);
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "new-pane", workspace_id: "w-new", tab_id: "new-tab" }] } }));
	rmSync(join(mac.home, "..", "stand-ins", "panes-run"));
	const failed = em(["app-1"], { FACTORY_EM_START_SECONDS: "1" });
	assert.equal(failed.status, 1);
	assert.match(failed.stderr, /em: em-app-app-1 could not be started: its session did not take its Notices within 1 seconds, so the space made for it was closed again/);
	assert.equal(failed.stdout, "");
	assert.match(mac.log("herdr"), /^workspace close w-new$/m);
});

void test("tell-pm while em's first start of a Manager is typed and not yet recorded types no second start", async () => {
	const { mac, folder } = epic();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	await stopManager(mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder, pane: "p5", state: "idle", session: join(mac.home, "gone.jsonl") }));
	rmSync(join(mac.home, "..", "stand-ins", "panes-run"));
	const child = spawn(join(root, "project-manager/em"), ["app-1"], { cwd: folder, env: { ...mac.env, HERDR_ENV: "1", HERDR_PANE_ID: "p0", HERDR_WORKSPACE_ID: "w1", FACTORY_EM_START_SECONDS: "3" } });
	const exited = new Promise<number | null>((resolve) => {child.once("exit", (code) => resolve(code));});
	const deadline = Date.now() + 15_000;

	while (!mac.log("herdr").includes("pane run") && Date.now() < deadline) {await new Promise((resolve) => {setTimeout(resolve, 50);});}

	assert.ok(mac.log("herdr").includes("pane run"), "em typed its first start");
	const told = mac.run("tell-pm", ["app-1", "while it starts"], { cwd: folder });
	assert.equal(told.status, 0, told.stderr);
	assert.match(told.stdout, /em-app-app-1 is being started/, "the line finds the first start under way");
	assert.equal(await exited, 1, "em ends nonzero: its Manager never took its Notices");
	assert.equal(mac.log("herdr").split("\n").filter((line) => line.startsWith("pane run ")).length, 1, "one start typed");
});

void test("inside a Run em opens nothing in the person's own herdr", () => {
	const made = epic();
	const refused = made.em(["app-1"], { WORKFLOW_ID: "run-1", ARTIFACTS_DIR: "/tmp/run-1" });
	assert.notEqual(refused.status, 0);
	nothingMade(made);
});

void test("an Epic whose retired agent's record was set aside at the install, though newer, comes back under em on the planning agent's conversation, never the retired one's", async () => {
	// Install sets every em record aside before anything takes the new name (judged by
	// the install test); the records here are as it leaves them, the set-aside one newer.
	const { mac, folder, worktree, em } = epic();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const planning = join(mac.home, "planning.jsonl");
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(planning, "{}\n");
	writeFileSync(retired, "{}\n");
	// Both former agents of this Epic left records, the retired one's the newer.
	const planned = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: planning });
	await stopManager(planned);
	const stoppedRetired = mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "work", folder: worktree, pane: "p6", state: "idle", session: retired });
	await stopManager(stoppedRetired);

	const back = em();

	assert.equal(back.stdout, "em-app-app-1\n", back.stderr);
	const { args, env } = mac.started("em-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], planning, "the planning agent's conversation, though the retired agent's set-aside record is newer");
	assert.equal(env.FACTORY_EM_EPIC, "app-1", "the Epic is named in the renamed environment");
	assert.equal(env.FACTORY_EO_EPIC, undefined, "and not in the old one");
	assert.equal(args[args.indexOf("--model") + 1], "chain/em", "on the renamed role's Chain");
	const recorded = mac.record("SELECT role FROM managers WHERE label = 'em-app-app-1' ORDER BY started_at");
	assert.equal(recorded.at(-1)?.role, "em", "recorded under its new label and role");
});

void test("an Epic whose renamed agent has opened once and closed still comes back on the planning conversation", async () => {
	const { mac, folder, worktree, em } = epic();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const planning = join(mac.home, "planning.jsonl");
	const retired = join(mac.home, "retired.jsonl");
	writeFileSync(planning, "{}\n");
	writeFileSync(retired, "{}\n");
	const planned = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: planning });
	await stopManager(planned);
	const stoppedRetired = mac.manager("retired-em-app-app-1", { role: "retired-em", epic: "app-1", branch: "work", folder: worktree, pane: "p6", state: "idle", session: retired });
	await stopManager(stoppedRetired);
	// The renamed agent was opened once, on the planning conversation, and closed: its own
	// em record is now the newest of the three.
	const renamed = mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: worktree, pane: "p7", state: "idle", session: planning });
	await stopManager(renamed);

	assert.equal(em().stdout, "em-app-app-1\n");
	const { args } = mac.started("em-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], planning, "still the planning conversation, not the retired agent's");
});

void test("an agent still running under its old eo label is jumped to, and no second pane is opened under em", () => {
	const { mac, worktree, em } = epic();
	mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: join(mac.home, "planning.jsonl") });

	const opened = em(["app-1"], { FACTORY_EO_EPIC: "app-1", FACTORY_PM_AGENT: "eo-app-app-1", HERDR_PANE_ID: "new-pane" });

	assert.equal(opened.stdout, "eo-app-app-1\n", opened.stderr);
	assert.equal(mac.log("herdr").split("\n").filter((line) => line.startsWith("pane run ")).length, 0, "no start was typed for a second pane");
	assert.deepEqual(herdrMade(mac), [], "no tab or space was made");
});
