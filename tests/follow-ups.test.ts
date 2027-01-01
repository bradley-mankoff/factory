/**
 * A follow-up (fac-as77.230.1): `factory follow-up "<title>" --in 7d` or `--on YYYY-MM-DD`, with
 * its text on standard input, makes a Bead under the project's root Bead, labelled `follow-up`
 * and put off with bd's deferral until that day. `bin/follow-ups`, run at 09:00 like
 * `bin/daily-promotion`, brings up those that are due: the project's Project Manager gets a
 * Notice on the day and on each of the next two mornings while the Bead is neither closed nor
 * claimed, then one news line that it still stands undone and no more Notices; in a paused
 * project the three mornings begin when the project goes on. The seam is the programs as they
 * are run, on scratch projects on a factoryHome: real `factory` and `bin/follow-ups`, the
 * stand-in `bd` at the Beads edge, and the date a run stands under set by
 * FACTORY_FOLLOWUPS_DATE. Nothing here looks inside either program.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Bead, Home } from "./fixtures/factory-home.ts";

/** The mornings a test stands a run under: the day before the follow-up is due, and the days after. */
const BEFORE = "2026-12-25 09:00";
const DAY_ONE = "2026-12-26 09:00";
const DAY_TWO = "2026-12-27 09:00";
const DAY_THREE = "2026-12-28 09:00";
const DAY_FOUR = "2026-12-29 09:00";
const DAY_FIVE = "2026-12-30 09:00";

/** The folder of a scratch project, as the fixture makes it. */
const folderOf = (mac: Home, name: string): string => join(mac.home, "projects", name);

/** The follow-up Beads a project holds now. */
const followUps = (mac: Home, name: string): Array<Bead> =>
	mac.beads(name).filter((bead) => (bead.labels ?? []).includes("follow-up"));

/** The local day a Bead's deferral names, as YYYY-MM-DD. */
const deferredOn = (bead: Bead): string => {
	const moment = new Date(bead.defer_until ?? "");

	return [moment.getFullYear(), String(moment.getMonth() + 1).padStart(2, "0"), String(moment.getDate()).padStart(2, "0")].join("-");
};

/** The dated lines in one Project Manager's Notice file, oldest first. */
const noticeLines = (mac: Home, name: string): Array<string> => {
	const path = join(mac.home, ".local", "share", "factory", "notices", `pm-${name}.md`);

	return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
};

/** The events in the news feed, as rows. */
const newsEvents = (mac: Home): Array<{ at: string; kind: string; project: string; text: string }> => {
	const path = join(mac.home, ".local", "share", "factory", "news.jsonl");

	return existsSync(path)
		? readFileSync(path, "utf8")
				.split("\n")
				.filter(Boolean)
				.map((line) => promised<{ at: string; kind: string; project: string; text: string }>(line))
		: [];
};

/** One follow-up due on 2026-12-26, as `factory follow-up` would leave it, for project `name`. */
const dueFollowUp = (name: string): Bead => ({
	id: `${name}-probe`,
	title: "Study the trial week",
	issue_type: "task",
	status: "deferred",
	labels: ["follow-up"],
	parent: `${name}-root`,
	description: "Read what the trial week kept and ask once.",
	defer_until: "2026-12-26T06:00:00Z",
});

/** Records the project's Project Manager as running, so a Notice has its Manager. */
const recordProjectManager = (mac: Home, name: string) => mac.manager(`pm-${name}`, { role: "pm", folder: folderOf(mac, name) });

/** Changes one Bead in a scratch project's store, as a claim or a closing there would. */
const changeBead = (mac: Home, name: string, id: string, patch: Partial<Bead>): void => {
	const path = join(folderOf(mac, name), ".beads", "stand-in.json");
	const beads = promised<Array<Bead>>(readFileSync(path, "utf8"));

	writeFileSync(path, JSON.stringify(beads.map((bead) => (bead.id === id ? { ...bead, ...patch } : bead))));
};

/** One follow-ups run standing under the date named, as the 09:00 login job runs it. */
const runFollowUps = (mac: Home, date: string): { status: number | null; stdout: string; stderr: string } =>
	mac.run("follow-ups", [], { env: { FACTORY_FOLLOWUPS_DATE: date } });

void test("factory follow-up --in 7d and --on make a Bead under the root Bead with the label, the right day and the text from standard input", () => {
	const mac = factoryHome();
	const folder = mac.project("alpha");
	const stood = { env: { FACTORY_FOLLOWUPS_DATE: "2099-12-19 09:00" } };

	const inSeven = mac.run("factory", ["follow-up", "Study the trial week", "--in", "7d"], {
		cwd: folder,
		input: "Read what the trial week kept.\n",
		...stood,
	});

	assert.equal(inSeven.status, 0, inSeven.stderr || inSeven.stdout);
	assert.match(inSeven.stdout, /2099-12-26/, "the confirmation names the day seven days out");

	const onDay = mac.run("factory", ["follow-up", "Ask about showing it", "--on", "2100-01-15"], {
		cwd: folder,
		input: "Ask once, with three pairs to see.\n",
		...stood,
	});

	assert.equal(onDay.status, 0, onDay.stderr || onDay.stdout);

	const made = followUps(mac, "alpha");

	assert.equal(made.length, 2, "two follow-ups stand in the project");

	for (const bead of made) {
		assert.equal(bead.parent, "alpha-root", `${bead.id} stands under the root Bead`);
		assert.deepEqual(bead.labels, ["follow-up"], `${bead.id} carries the follow-up label alone, not the root's`);
		assert.equal(bead.status, "deferred", `${bead.id} is put off until its day`);
	}

	assert.equal(deferredOn(made[0]), "2099-12-26", "--in 7d puts the first follow-up off for seven days");
	assert.equal(made[0]?.description, "Read what the trial week kept.", "the first follow-up holds the text from standard input");
	assert.equal(deferredOn(made[1]), "2100-01-15", "--on puts the second follow-up off until the day named");
	assert.equal(made[1]?.description, "Ask once, with three pairs to see.", "the second follow-up holds its text from standard input");
});

void test("factory follow-up refuses a day that has passed and an empty text, and makes nothing", () => {
	const mac = factoryHome();
	const folder = mac.project("alpha");
	const stood = { env: { FACTORY_FOLLOWUPS_DATE: "2026-12-19 09:00" } };

	const passed = mac.run("factory", ["follow-up", "Study the trial week", "--on", "2026-12-18"], {
		cwd: folder,
		input: "Read what the trial week kept.\n",
		...stood,
	});

	assert.notEqual(passed.status, 0, "a day that has passed is refused");
	assert.match(passed.stderr, /past|passed|already|before today/i, `the refusal says the day has passed: ${passed.stderr}`);

	const empty = mac.run("factory", ["follow-up", "Study the trial week", "--in", "7d"], {
		cwd: folder,
		input: "  \n",
		...stood,
	});

	assert.notEqual(empty.status, 0, "an empty text is refused");
	assert.match(empty.stderr, /standard input|text|empty/i, `the refusal says the text is missing: ${empty.stderr}`);

	for (const far of ["3000000d", "99999999d"]) {
		const refused = mac.run("factory", ["follow-up", "Study the trial week", "--in", far], {
			cwd: folder,
			input: "Read what the trial week kept.\n",
			...stood,
		});

		assert.notEqual(refused.status, 0, `--in ${far} is refused`);
		assert.match(refused.stderr, /too far|takes days/i, `the refusal says the day is too far ahead: ${refused.stderr}`);
		assert.doesNotMatch(refused.stderr, /Traceback/, "no traceback reaches the person");
	}

	assert.deepEqual(followUps(mac, "alpha"), [], "no refusal made a follow-up");
});

void test("the day before nothing is sent; on the day and each of the next two mornings one Notice is left; on the fourth one news line and no Notice; on the fifth nothing", () => {
	const mac = factoryHome();

	mac.project("alpha", { beads: [dueFollowUp("alpha")] });
	recordProjectManager(mac, "alpha");

	const before = runFollowUps(mac, BEFORE);

	assert.equal(before.status, 0, before.stderr || before.stdout);
	assert.deepEqual(noticeLines(mac, "alpha"), [], "nothing is sent the day before");

	const first = runFollowUps(mac, DAY_ONE);

	assert.equal(first.status, 0, first.stderr || first.stdout);
	assert.equal(noticeLines(mac, "alpha").length, 1, "one Notice is left on the day");
	assert.match(noticeLines(mac, "alpha")[0] ?? "", /alpha-probe/, "the Notice names the follow-up");
	assert.match(noticeLines(mac, "alpha")[0] ?? "", /Study the trial week/, "the Notice names what it is about");
	assert.match(noticeLines(mac, "alpha")[0] ?? "", /bin\/follow-ups/, "the Notice points to where what the Manager owes stands");

	const again = runFollowUps(mac, DAY_ONE);

	assert.equal(again.status, 0, again.stderr || again.stdout);
	assert.equal(noticeLines(mac, "alpha").length, 1, "a second run the same morning leaves no second Notice");

	for (const [date, mornings] of [[DAY_TWO, 2], [DAY_THREE, 3]] as const) {
		const result = runFollowUps(mac, date);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(noticeLines(mac, "alpha").length, mornings, `one Notice on morning ${mornings}`);
	}

	assert.deepEqual(newsEvents(mac).filter((event) => event.kind === "follow-up"), [], "no news line while the Notices are still coming");

	const fourth = runFollowUps(mac, DAY_FOUR);

	assert.equal(fourth.status, 0, fourth.stderr || fourth.stdout);
	assert.equal(noticeLines(mac, "alpha").length, 3, "no fourth Notice is left");
	const undone = newsEvents(mac).filter((event) => event.kind === "follow-up");

	assert.equal(undone.length, 1, "one news line says the follow-up stands undone on the fourth morning");
	assert.match(undone[0]?.text ?? "", /alpha-probe/, "the news line names the follow-up");
	assert.match(undone[0]?.text ?? "", /undone|still stands/i, "the news line says it stands undone");
	assert.equal(undone[0]?.project, "alpha", "the news line names its project");

	const fifth = runFollowUps(mac, DAY_FIVE);

	assert.equal(fifth.status, 0, fifth.stderr || fifth.stdout);
	assert.equal(noticeLines(mac, "alpha").length, 3, "nothing is sent on the fifth morning");
	assert.equal(newsEvents(mac).filter((event) => event.kind === "follow-up").length, 1, "and no second news line follows it");
});

void test("a follow-up closed or claimed after its first Notice brings no second one", () => {
	const mac = factoryHome();

	mac.project("closedproj", { beads: [dueFollowUp("closedproj")] });
	mac.project("claimedproj", { beads: [dueFollowUp("claimedproj")] });
	recordProjectManager(mac, "closedproj");
	recordProjectManager(mac, "claimedproj");

	assert.equal(runFollowUps(mac, DAY_ONE).status, 0);
	assert.equal(noticeLines(mac, "closedproj").length, 1, "the closed project's follow-up is brought up once");
	assert.equal(noticeLines(mac, "claimedproj").length, 1, "the claimed project's follow-up is brought up once");

	changeBead(mac, "closedproj", "closedproj-probe", { status: "closed" });
	changeBead(mac, "claimedproj", "claimedproj-probe", { status: "in_progress", assignee: "pm-claimedproj" });

	for (const date of [DAY_TWO, DAY_THREE, DAY_FOUR]) {
		assert.equal(runFollowUps(mac, date).status, 0);
	}

	assert.equal(noticeLines(mac, "closedproj").length, 1, "a closed follow-up brings no second Notice");
	assert.equal(noticeLines(mac, "claimedproj").length, 1, "a claimed follow-up brings no second Notice");
	assert.deepEqual(newsEvents(mac).filter((event) => event.kind === "follow-up"), [], "and neither is reported undone");
});

void test("in a paused project nothing is sent, and its three mornings count from the first morning after it goes on", () => {
	const mac = factoryHome();

	mac.project("alpha", { state: "paused", beads: [dueFollowUp("alpha")] });
	recordProjectManager(mac, "alpha");

	for (const date of [DAY_ONE, DAY_TWO, DAY_THREE]) {
		assert.equal(runFollowUps(mac, date).status, 0);
	}

	assert.deepEqual(noticeLines(mac, "alpha"), [], "nothing is sent while the project is paused");
	assert.deepEqual(newsEvents(mac).filter((event) => event.kind === "follow-up"), [], "and no news line comes either");

	changeBead(mac, "alpha", "alpha-root", { status: "open" });

	assert.equal(runFollowUps(mac, DAY_FOUR).status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 1, "the first morning after the project goes on brings the first Notice");
	assert.equal(runFollowUps(mac, DAY_FIVE).status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 2, "the second morning after it goes on brings the second");
	assert.equal(runFollowUps(mac, "2026-12-31 09:00").status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 3, "the third morning after it goes on brings the third");
	assert.equal(runFollowUps(mac, "2027-01-01 09:00").status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 3, "the morning after those three brings no Notice");
	assert.equal(newsEvents(mac).filter((event) => event.kind === "follow-up").length, 1, "and brings the one news line instead");
});

void test("a project whose Beads cannot be read is named in the output and another project's due follow-up is still brought up", () => {
	const mac = factoryHome();

	mac.project("brokenproj", { beads: [dueFollowUp("brokenproj")] });
	mac.project("goodproj", { beads: [dueFollowUp("goodproj")] });
	recordProjectManager(mac, "goodproj");
	writeFileSync(join(folderOf(mac, "brokenproj"), ".beads", "broken"), "");

	const result = runFollowUps(mac, DAY_ONE);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /brokenproj/, "the unreadable project is named in the output");
	assert.match(result.stdout + result.stderr, /skipped|not.*read|could not/i, "the output says its Beads could not be read");
	assert.equal(noticeLines(mac, "goodproj").length, 1, "the other project's due follow-up is still brought up");
	assert.match(noticeLines(mac, "goodproj")[0] ?? "", /goodproj-probe/, "its Notice names its follow-up");
});

void test("a follow-up put off again to a new day is brought up afresh on that day, after the news line and after one Notice alike", () => {
	const mac = factoryHome();

	mac.project("alpha", { beads: [dueFollowUp("alpha")] });
	mac.project("beta", { beads: [dueFollowUp("beta")] });
	recordProjectManager(mac, "alpha");
	recordProjectManager(mac, "beta");

	assert.equal(runFollowUps(mac, DAY_ONE).status, 0);
	assert.equal(noticeLines(mac, "beta").length, 1, "beta has had its first Notice");

	// As a Manager puts a follow-up off again with bd update --defer: the day moves, the label stays.
	changeBead(mac, "beta", "beta-probe", { status: "deferred", defer_until: "2026-12-30T06:00:00Z" });

	for (const date of [DAY_TWO, DAY_THREE, DAY_FOUR]) {
		assert.equal(runFollowUps(mac, date).status, 0);
	}

	assert.equal(noticeLines(mac, "alpha").length, 3, "alpha had its three mornings and its news line");
	assert.equal(noticeLines(mac, "beta").length, 1, "beta's new day has not come yet, so nothing more was sent for it");
	assert.equal(newsEvents(mac).filter((event) => event.kind === "follow-up" && event.project === "alpha").length, 1, "alpha's first day ended in its news line");
	assert.equal(newsEvents(mac).filter((event) => event.kind === "follow-up" && event.project === "beta").length, 0, "beta has no news line");

	changeBead(mac, "alpha", "alpha-probe", { status: "deferred", defer_until: "2027-01-10T06:00:00Z" });

	assert.equal(runFollowUps(mac, DAY_FIVE).status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 3, "alpha's new day has not come on 2026-12-30");
	assert.equal(noticeLines(mac, "beta").length, 2, "beta gets a first Notice for its new day on 2026-12-30");
	assert.equal(runFollowUps(mac, "2026-12-31 09:00").status, 0);
	assert.equal(noticeLines(mac, "beta").length, 3, "beta gets a second Notice for its new day");
	assert.equal(runFollowUps(mac, "2027-01-01 09:00").status, 0);
	assert.equal(noticeLines(mac, "beta").length, 4, "beta gets a third Notice for its new day, three in all for it");
	assert.equal(runFollowUps(mac, "2027-01-02 09:00").status, 0);
	assert.equal(noticeLines(mac, "beta").length, 4, "and no fourth Notice for its new day");
	assert.equal(newsEvents(mac).filter((event) => event.kind === "follow-up" && event.project === "beta").length, 1, "beta's new day ends in its own news line");

	assert.equal(runFollowUps(mac, "2027-01-09 09:00").status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 3, "alpha's new day has not come on 2027-01-09");

	for (const [date, mornings] of [["2027-01-10 09:00", 4], ["2027-01-11 09:00", 5], ["2027-01-12 09:00", 6]] as const) {
		assert.equal(runFollowUps(mac, date).status, 0);
		assert.equal(noticeLines(mac, "alpha").length, mornings, "alpha is brought up afresh on its new day");
	}

	assert.equal(runFollowUps(mac, "2027-01-13 09:00").status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 6, "alpha gets no fourth Notice for its new day");
	assert.equal(newsEvents(mac).filter((event) => event.kind === "follow-up" && event.project === "alpha").length, 2, "alpha's new day ends in a second news line of its own");
	assert.equal(runFollowUps(mac, "2027-01-14 09:00").status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 6, "and nothing follows it");
});

void test("a finished follow-up sends nothing more when the Mac's time zone moves west, though the deferral moment never changed", () => {
	const mac = factoryHome();

	// Midnight in New York on 2026-12-26, as bd stores it: the same moment is still 2026-12-25 in Los Angeles.
	mac.project("alpha", { beads: [{ ...dueFollowUp("alpha"), defer_until: "2026-12-26T05:00:00Z" }] });
	recordProjectManager(mac, "alpha");

	const runIn = (date: string, zone: string): { status: number | null; stdout: string; stderr: string } =>
		mac.run("follow-ups", [], { env: { FACTORY_FOLLOWUPS_DATE: date, TZ: zone } });

	for (const date of [DAY_ONE, DAY_TWO, DAY_THREE, DAY_FOUR, DAY_FIVE]) {
		assert.equal(runIn(date, "America/New_York").status, 0);
	}

	assert.equal(noticeLines(mac, "alpha").length, 3, "three Notices in New York");
	assert.equal(newsEvents(mac).filter((event) => event.kind === "follow-up").length, 1, "and its one news line");

	assert.equal(runIn("2026-12-31 09:00", "America/Los_Angeles").status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 3, "moving west changes the local day but not the deferral, so no fourth Notice is sent");
	assert.equal(newsEvents(mac).filter((event) => event.kind === "follow-up").length, 1, "and no second news line follows it");
	assert.equal(runIn("2027-01-01 09:00", "America/New_York").status, 0);
	assert.equal(noticeLines(mac, "alpha").length, 3, "moving back east sends nothing either");
});

void test("a project whose Beads answer too slowly is named skipped within the read limit and another project's due follow-up is still brought up", () => {
	const mac = factoryHome();

	mac.project("slowproj", { beads: [dueFollowUp("slowproj")] });
	mac.project("goodproj", { beads: [dueFollowUp("goodproj")] });
	recordProjectManager(mac, "goodproj");
	writeFileSync(join(folderOf(mac, "slowproj"), ".beads", "slow.json"), JSON.stringify({ list: 6 }));

	const result = mac.run("follow-ups", [], {
		env: { FACTORY_FOLLOWUPS_DATE: DAY_ONE, FACTORY_FOLLOWUPS_BD_TIMEOUT_SECONDS: "2", FACTORY_FOLLOWUPS_TIMEOUT_SECONDS: "30" },
	});

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout + result.stderr, /slowproj/, "the slow project is named in the output");
	assert.match(result.stdout + result.stderr, /skipped|could not be read/i, "the output says its Beads could not be read in time");
	assert.equal(noticeLines(mac, "goodproj").length, 1, "the other project's due follow-up is still brought up");
});

void test("factory follow-up whose making does not answer within its limit says whether the follow-up was made is not known, with no traceback", () => {
	const mac = factoryHome();
	const folder = mac.project("alpha");

	writeFileSync(join(folderOf(mac, "alpha"), ".beads", "slow.json"), JSON.stringify({ create: 6 }));

	const result = mac.run("factory", ["follow-up", "Study the trial week", "--in", "7d"], {
		cwd: folder,
		input: "Read what the trial week kept.\n",
		env: { FACTORY_FOLLOWUPS_DATE: "2026-12-19 09:00", FACTORY_FOLLOWUPS_BD_TIMEOUT_SECONDS: "2" },
	});

	assert.notEqual(result.status, 0, "the unanswered making is refused");
	assert.match(result.stderr, /not known whether.*follow-up was made|whether.*was made is not known/i, `the refusal says whether it was made is not known: ${result.stderr}`);
	assert.doesNotMatch(result.stderr, /Traceback/, "no traceback reaches the person");
	assert.deepEqual(followUps(mac, "alpha"), [], "the killed making left no follow-up here");
});
