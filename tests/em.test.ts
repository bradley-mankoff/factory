/**
 * Opening an Epic's Managers (project-manager/em): where each one starts, the worktree and branch it is
 * given, and what is refused before anything is made. Git is real, with a real origin; herdr and pi
 * are stand-ins, and the launcher between them is the real project-manager/start.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, stopManager } from './fixtures/factory-home.ts';
import type { Home } from './fixtures/factory-home.ts';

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

/** The environment of the Epic Owner's own pane, where it starts its Epic Manager. */
const inTheOwnersPane = { FACTORY_EO_EPIC: "app-1", FACTORY_PM_AGENT: "eo-app-app-1", HERDR_PANE_ID: "new-pane" };

const herdrMade = (mac: Home): Array<string> => mac.log("herdr").split("\n").filter((line) => /^(?:tab create|pane split|pane swap)/.test(line));

const labelsOf = (mac: Home): Array<string> => mac.beads("app").find(({ id }) => id === "app-1")?.labels ?? [];

/** Writes a project's own settings. */
const settings = (folder: string, lines: string): void => {
	mkdirSync(join(folder, ".archon"), { recursive: true });
	writeFileSync(join(folder, ".archon", ".env"), lines);
};

void test("a new Epic gets a tab with its short name, a pushed branch cut from develop, and its Owner at work", () => {
	const { mac, folder, origin, worktree, em } = epic();
	const opened = em();

	assert.equal(opened.status, 0, opened.stderr);
	assert.equal(opened.stdout, "eo-app-app-1\n");
	assert.deepEqual(herdrMade(mac), [`tab create --workspace w1 --cwd ${worktree} --label quiet drafts --no-focus`]);
	assert.equal(mac.git(worktree, "branch", "--show-current"), "app-1-drafts-save-by-themselves");
	assert.equal(mac.git(worktree, "rev-parse", "HEAD"), mac.git(folder, "rev-parse", "origin/develop"));
	assert.equal(mac.git(origin, "rev-parse", "app-1-drafts-save-by-themselves"), mac.git(worktree, "rev-parse", "HEAD"));
	assert.deepEqual(labelsOf(mac), ["epic-branch:app-1-drafts-save-by-themselves"]);

	const { args, env, folder: started } = mac.started("eo-app-app-1");
	assert.equal(started, worktree);
	assert.deepEqual([env.FACTORY_EO_EPIC, env.FACTORY_EM_EPIC, env.FACTORY_PM_BRANCH], ["app-1", undefined, "app-1-drafts-save-by-themselves"]);
	assert.equal(args[args.indexOf("--model") + 1], "chain/eo");
	assert.match(args.at(-1) ?? "", /^\*Epic app-1: get to work\..*plan it/);
	assert.ok(args.some((arg) => arg.startsWith("# The Epic Owner") && arg.includes("Epic app-1")), "its own instructions, with its Epic filled in");
});

void test("an Epic with no short name shows its id, and em says how to give it one", () => {
	const { mac, em } = epic(["main"], { metadata: {} });
	assert.match(em().stderr, /app-1 has no short name.*--set-metadata short_name/);
	assert.match(herdrMade(mac)[0] ?? "", /--label app-1 --no-focus$/);
	assert.equal(mac.git(join(mac.factory, "epics", "app", "app-1"), "log", "-1", "--format=%s"), "work on main", "a project with no develop starts from main");
});

void test("the Owner starts its Epic Manager below it in the same worktree, once", () => {
	const { mac, worktree, em } = epic();
	em();
	const opened = em(["app-1"], inTheOwnersPane);

	assert.equal(opened.stdout, "em-app-app-1\n", opened.stderr);
	assert.equal(herdrMade(mac).at(-1), `pane split new-pane --direction down --cwd ${worktree} --no-focus`);
	const { args, env, folder } = mac.started("em-app-app-1");
	assert.deepEqual([folder, env.FACTORY_EM_EPIC, env.FACTORY_EO_EPIC], [worktree, "app-1", undefined]);
	assert.match(args.at(-1) ?? "", /build its Beads/);

	const made = herdrMade(mac).length;
	assert.equal(em(["app-1"], inTheOwnersPane).stdout, "em-app-app-1\n");
	assert.equal(em().stdout, "eo-app-app-1\n", "from elsewhere it is the Owner that is found");
	assert.equal(herdrMade(mac).length, made, "nothing more was opened");
});

void test("an Owner that stopped comes back above its Epic Manager, on its own conversation", async () => {
	const { mac, folder, em } = epic();
	const conversation = join(mac.home, "the-owners.jsonl");
	writeFileSync(conversation, "{}\n");
	em();
	const owner = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", folder, pane: "p5", state: "idle", session: conversation });
	em(["app-1"], inTheOwnersPane);
	await stopManager(owner);
	process.kill(Number(mac.record("SELECT max(pid) AS pid FROM managers WHERE label = 'eo-app-app-1' AND herdr_pane = 'new-pane'")[0]?.pid), "SIGKILL");
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "split-pane", workspace_id: "w1", tab_id: "t1", focused: true }] } }));

	const back = em();

	assert.equal(back.stdout, "eo-app-app-1\n", back.stderr);
	assert.equal(herdrMade(mac).at(-1), "pane swap --source-pane split-pane --target-pane split-pane");
	const log = mac.log("herdr").split("\n");
	assert.ok(log.indexOf("workspace focus w1") > log.lastIndexOf("pane swap --source-pane split-pane --target-pane split-pane"), "the space the person was in is focused again after the swap, which takes the focus in real herdr");
	assert.match(mac.log("herdr"), /^tab focus t1$/m);
	const { args } = mac.started("eo-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], conversation);
});

void test("em says where the Owner stands when herdr would not put it above its Epic Manager", async () => {
	const { mac, folder, em } = epic();
	const conversation = join(mac.home, "the-owners.jsonl");
	writeFileSync(conversation, "{}\n");
	em();
	const owner = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", folder, pane: "p5", state: "idle", session: conversation });
	em(["app-1"], inTheOwnersPane);
	await stopManager(owner);
	process.kill(Number(mac.record("SELECT max(pid) AS pid FROM managers WHERE label = 'eo-app-app-1' AND herdr_pane = 'new-pane'")[0]?.pid), "SIGKILL");
	mac.stand("swap-broken", "");

	const back = em();

	assert.equal(back.stdout, "eo-app-app-1\n", back.stderr);
	assert.match(back.stderr, /started eo-app-app-1, but it stands below em-app-app-1 because herdr would not put it above: swap refused/);
});

void test("an Owner that stopped, with no Epic Manager running, comes back on its newest conversation in its project's space, without the first message", async () => {
	const { mac, folder, worktree, em } = epic();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const older = join(mac.home, "older.jsonl");
	const newest = join(mac.home, "newest.jsonl");
	writeFileSync(older, "{}\n");
	writeFileSync(newest, "{}\n");
	const stopped = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: older });
	await stopManager(stopped);
	const last = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder: worktree, pane: "p6", state: "idle", session: newest });
	await stopManager(last);

	const back = em();

	assert.equal(back.stdout, "eo-app-app-1\n", back.stderr);
	// The caller's own space is w1; the Owner's tab goes where its project's Manager runs.
	assert.equal(herdrMade(mac).at(-1), `tab create --workspace w2 --cwd ${worktree} --label quiet drafts --no-focus`);
	const { args, folder: started } = mac.started("eo-app-app-1");
	assert.equal(started, worktree);
	assert.equal(args[args.indexOf("--session") + 1], newest);
	assert.equal(args.at(-1), newest, "no first message tells it to plan again");
});

void test("an Owner whose conversation file is gone starts again on the first message", async () => {
	const { mac, worktree, em } = epic();
	const stopped = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: join(mac.home, "gone.jsonl") });
	await stopManager(stopped);

	assert.equal(em().stdout, "eo-app-app-1\n");
	const { args } = mac.started("eo-app-app-1");
	assert.equal(args.includes("--session"), false);
	assert.match(args.at(-1) ?? "", /^\*Epic app-1: get to work\..*plan it/);
});

void test("an Owner whose conversation file is gone starts above its running Epic Manager, and the person's focus comes back", async () => {
	const { mac, worktree, em } = epic();
	await stopManager(mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: join(mac.home, "gone.jsonl") }));
	mac.manager("em-app-app-1", { role: "em", epic: "app-1", branch: "work", folder: worktree, pane: "p2", state: "working" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p7", workspace_id: "w3", tab_id: "t3", focused: true }] } }));

	assert.equal(em().stdout, "eo-app-app-1\n");
	assert.match(mac.log("herdr"), /^pane run split-pane [^]*^pane swap --source-pane p2 --target-pane split-pane$[^]*^workspace focus w3$/m);
	assert.match(mac.started("eo-app-app-1").args.at(-1) ?? "", /^\*Epic app-1: get to work\./);
});

void test("an Owner that stopped while no Manager of its project runs gets a new space, on its conversation", async () => {
	const { mac, worktree, em } = epic();
	const conversation = join(mac.home, "the-owners.jsonl");
	writeFileSync(conversation, "{}\n");
	const stopped = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: conversation });
	await stopManager(stopped);

	assert.equal(em().stdout, "eo-app-app-1\n");
	assert.deepEqual(mac.log("herdr").split("\n").filter((line) => line.startsWith("workspace create")), [`workspace create --cwd ${worktree} --label app-1 --no-focus`]);
	assert.deepEqual(herdrMade(mac), [], "no tab or split was made");
	assert.match(mac.log("herdr"), /^tab rename new-tab quiet drafts$/m, "its tab is named for the Epic");
	const { args } = mac.started("eo-app-app-1");
	assert.equal(args[args.indexOf("--session") + 1], conversation);
	assert.equal(args.at(-1), conversation, "no first message tells it to plan again");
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

void test("a merge of the followed branch that conflicts, or that origin refuses, moves nothing", () => {
	for (const [breaks, says] of [["conflict", /conflicts in clash\.txt, so app-1 has no Epic branch and base is unmoved/], ["refusal", /origin refused the push of base/]] as const) {
		const made = epic(["main", "develop", "base"]);
		const { mac, folder, origin } = made;
		mac.git(folder, "config", "core.excludesFile", join(mac.home, "none"));

		for (const branch of ["develop", "base"]) {
			mac.git(folder, "checkout", "-q", branch);
			writeFileSync(join(folder, breaks === "conflict" ? "clash.txt" : `${branch}.txt`), branch);
			mac.git(folder, "add", ".", ":!.beads");
			mac.git(folder, "commit", "-q", "-m", branch);
			mac.git(folder, "push", "-q", "origin", branch);
		}

		mac.git(folder, "checkout", "-q", "main");
		settings(folder, "FACTORY_LANDING_BRANCH=base\nFACTORY_LANDING_BRANCH_FOLLOWS=develop\n");

		if (breaks === "refusal") {writeFileSync(join(origin, "hooks", "pre-receive"), "#!/bin/sh\necho 'rejected by a rule' >&2\nexit 1\n", { mode: 0o755 });}

		const base = mac.git(origin, "rev-parse", "base");

		assert.match(made.em().stderr, says, breaks);
		assert.equal(mac.git(origin, "rev-parse", "base"), base, breaks);
		nothingMade(made);
	}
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
	assert.equal(herdrMade(mac).length, 1, "no second tab: no other Manager of its project runs");
	assert.match(mac.log("herdr"), new RegExp(`^workspace create --cwd ${worktree} --label app-1 --no-focus$`, "m"), "its Owner is started again in a new space");
	const { args } = mac.started("eo-app-app-1");
	assert.equal(args.at(-1), join(mac.home, "..", "stand-ins", "eo-app-app-1.jsonl"), "on its conversation");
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

void test("a brought-back Owner that does not open its conversation is reported with the pane to look at", async () => {
	const { mac, folder, worktree, em } = epic();
	mac.manager("pm-app", { role: "pm", folder, pane: "p9", state: "idle" });
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "p9", workspace_id: "w2", tab_id: "t9" }] } }));
	const conversation = join(mac.home, "the-owners.jsonl");
	writeFileSync(conversation, "{}\n");
	const stopped = mac.manager("eo-app-app-1", { role: "eo", epic: "app-1", branch: "work", folder: worktree, pane: "p5", state: "idle", session: conversation });
	await stopManager(stopped);
	rmSync(join(mac.home, "..", "stand-ins", "panes-run"));

	const failed = em(["app-1"], { FACTORY_EM_START_SECONDS: "1" });

	assert.equal(failed.status, 1);
	assert.match(failed.stderr, /eo-app-app-1 was started in pane new-pane, but its session did not take its Notices within 1 seconds; look at that pane/);
	assert.doesNotMatch(failed.stderr, /could not be brought back/, "a Manager that was started is not said to have not been brought back");
});

void test("a Manager that never opens its conversation is reported with the pane to look at", () => {
	const { mac, em } = epic(["main"]);
	rmSync(join(mac.home, "..", "stand-ins", "panes-run"));
	const failed = em(["app-1"], { FACTORY_EM_START_SECONDS: "1" });
	assert.equal(failed.status, 1);
	assert.match(failed.stderr, /eo-app-app-1 was started in pane new-pane, but did not open its conversation within 1 seconds/);
});

void test("inside a Run em opens nothing in the person's own herdr", () => {
	const made = epic();
	const refused = made.em(["app-1"], { WORKFLOW_ID: "run-1", ARTIFACTS_DIR: "/tmp/run-1" });
	assert.notEqual(refused.status, 0);
	nothingMade(made);
});
