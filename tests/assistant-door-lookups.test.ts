/**
 * The assistant door's lookups (fac-as77.181.7): through the door, a person's own assistant looks up
 * any project, Epic or Bead in full with its comments, searches all Beads and lessons by words
 * across every project, reads what happened since it last asked under its own reader name, and sees
 * what the models cost. The seam is the door as a client sees it, as in assistant-door.test.ts: each
 * test starts the real server on the loopback address and talks MCP over HTTP. What a lookup answers
 * is compared with what `bd show --json` answers for the same Bead, and what costs answers with
 * what `factory costs` answers, so the door is judged by the Factory's own readers.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Home, Json } from "./fixtures/factory-home.ts";
import { serveDoor } from "./fixtures/door-server.ts";
import type { Door } from "./fixtures/door-server.ts";

/** One Bead as `bd show --json` prints it, in the fields these tests compare. */
type Shown = {
	id: string;
	title?: string;
	description?: string;
	acceptance_criteria?: string;
	status?: string;
	priority?: number;
	issue_type?: string;
	dependencies?: Array<{ id: string; dependency_type?: string; type?: string }>;
};

/** What factory_lookup answers. */
type Lookup = {
	read_at?: string;
	found?: boolean;
	id?: string;
	project?: string;
	bead?: Shown;
	comments?: Array<{ text: string }>;
	comment_count?: number;
	children?: Array<{ id: string }>;
	children_total?: number;
	next_offset?: number;
	next_children_offset?: number;
	unreadable?: Array<{ source: string; detail: string }>;
};

/** What factory_search and factory_news answer, in one page. */
type Page = {
	read_at?: string;
	query?: string;
	hits?: Array<{ kind?: string; project?: string; id?: string; title?: string; key?: string; text?: string }>;
	events?: Array<{ at?: string; kind?: string; project?: string; text: string }>;
	total?: number;
	remaining?: number;
	next_offset?: number;
	unreadable?: Array<{ source: string; detail: string }>;
};

/** What factory_costs answers: the shape `factory costs --json` prints, in one part of its rows. */
type Costs = {
	read_at?: string;
	days?: number;
	by?: Array<string>;
	rows?: Array<Record<string, Json>>;
	total?: number;
	next_offset?: number;
	unreadable?: Array<{ source: string; detail: string }>;
};

/** `bd show <id> --json` in a fixture project, through the stand-in bd on the home's PATH. */
const bdShow = (mac: Home, folder: string, id: string): Shown => {
	const shown = spawnSync("bd", ["-C", folder, "show", id, "--json"], { cwd: folder, env: mac.env, encoding: "utf8" });

	assert.equal(shown.status, 0, shown.stderr);

	return promised<Array<Shown>>(shown.stdout)[0];
};

/** The texts of `bd comments <id> --json` in a fixture project, as bd prints them. */
const bdCommentTexts = (mac: Home, folder: string, id: string): Array<string> => {
	const comments = spawnSync("bd", ["-C", folder, "comments", id, "--json"], { cwd: folder, env: mac.env, encoding: "utf8" });

	assert.equal(comments.status, 0, comments.stderr);

	return promised<Array<{ text: string }>>(comments.stdout).map((comment) => comment.text);
};

/** Calls one door tool and takes its answer as the shape named: a refusal or a missing answer fails here, naming the reply. */
const callTool = async <Answer>(door: Door, token: string, name: string, args: Record<string, Json> = {}): Promise<Answer> => {
	const { status, answer, body } = await door.call(token, name, args);

	assert.equal(status, 200, body);

	return promised<Answer>(JSON.stringify(answer));
};

/** Asserts an answer carries the time its facts were read, within five seconds of the call around it. */
const assertReadAt = (answer: { read_at?: string }, before: number, after: number): void => {
	const readAt = Date.parse(String(answer.read_at));

	assert.ok(Number.isFinite(readAt) && readAt >= before - 5000 && readAt <= after + 5000, `read_at names when the facts were read: ${answer.read_at}`);
};

/** The lessons a fixture project holds, as the stand-in bd keeps them beside its Beads. */
const plantLessons = (folder: string, lessons: Record<string, string>): void => {
	writeFileSync(join(folder, ".beads", "stand-in-memories.json"), JSON.stringify(lessons));
};

/** The moment `minutesAgo` minutes before now, as a news feed stamps it. */
const atMinutesAgo = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60 * 1000).toISOString().replace("Z", "+00:00");

/** The record's own column orders, as bin/record takes a session's and a call's fields. */
const SESSION_ORDER = ["session_id", "kind", "pane", "project", "role", "epic", "bead", "run", "workflow", "node", "login", "model", "thinking_level", "pid", "pid_started", "started_at", "changed_at", "last_answer_at", "ended_at"];
const CALL_ORDER = ["session_id", "kind", "at", "entry_id", "login", "model", "thinking_level", "input", "output", "cache_read", "cache_write", "cache_write_1h", "reasoning", "total", "cost_usd"];

/** Writes one session or call row through bin/record, as the recorder writes it. */
const recordRow = (mac: Home, verb: string, fields: Record<string, string>): void => {
	const order = verb === "session" ? SESSION_ORDER : CALL_ORDER;
	const wrote = mac.run("record", [verb, ...order.map((key) => fields[key] ?? "")]);

	assert.equal(wrote.status, 0, wrote.stderr);
};

void test("looking up a project, an Epic and a Bead returns the same description, criteria, state, blockers and comments as bd show", async () => {
	const mac = factoryHome();

	const alpha = mac.project("alpha", {
		beads: [
			{ id: "alpha-epic", title: "Alpha epic", issue_type: "epic", priority: 1, parent: "alpha-root", description: "The alpha Spec, in full.", acceptance_criteria: "- [ ] the alpha plan ships", comments: [{ text: "the epic's first comment", created_at: "2026-12-25T00:00:00Z" }] },
			{ id: "alpha-1", title: "Blocker bead", parent: "alpha-epic" },
			{ id: "alpha-2", title: "Waiting bead", parent: "alpha-epic", waits_for: ["alpha-1"], description: "Waited-for work.", comments: [{ text: "first on the waiting bead", created_at: "2026-12-25T00:00:00Z" }, { text: "second on the waiting bead", created_at: "2026-12-25T01:00:00Z" }] },
		],
	});

	const door = await serveDoor(mac);
	const token = await door.signIn();

	for (const [asked, beadId] of [["alpha", "alpha-root"], ["alpha-epic", "alpha-epic"], ["alpha-2", "alpha-2"]] as const) {
		const before = Date.now();
		const answer = await callTool<Lookup>(door, token, "factory_lookup", { id: asked });
		const after = Date.now();

		assertReadAt(answer, before, after);
		assert.equal(answer.found, true, `looking up ${asked} found nothing: ${JSON.stringify(answer)}`);
		assert.equal(answer.project, "alpha", `looking up ${asked} names its project`);

		const shown = bdShow(mac, alpha, beadId);
		assert.equal(answer.bead?.id, shown.id);
		assert.equal(answer.bead?.description ?? "", shown.description ?? "", `${beadId}: the description is the one bd show gives`);
		assert.equal(answer.bead?.acceptance_criteria ?? "", shown.acceptance_criteria ?? "", `${beadId}: the acceptance criteria are the ones bd show gives`);
		assert.equal(answer.bead?.status, shown.status, `${beadId}: the state is the one bd show gives`);

		const shownBlockers = (shown.dependencies ?? []).filter((each) => each.dependency_type === "blocks").map((each) => each.id).sort();
		const doorBlockers = (answer.bead?.dependencies ?? []).filter((each) => (each.dependency_type ?? each.type) === "blocks").map((each) => each.id).sort();
		assert.deepEqual(doorBlockers, shownBlockers, `${beadId}: the blockers are the ones bd show gives`);

		assert.deepEqual((answer.comments ?? []).map((each) => each.text), bdCommentTexts(mac, alpha, beadId), `${beadId}: the comments are the ones bd gives`);
		assert.ok(!JSON.stringify(answer).includes("t@example.com"), "no owner address leaves through a lookup");
		assert.ok(!JSON.stringify(answer).includes('"created_by"'), `${asked}: no created_by field leaves through a lookup, at any depth`);
	}

	const epic = await callTool<Lookup>(door, token, "factory_lookup", { id: "alpha-epic" });

	assert.deepEqual((epic.children ?? []).map((each) => each.id).sort(), ["alpha-1", "alpha-2"], "looking up an Epic names the Beads under it");
});

void test("a project added after the server started is found by lookup and by search, with no restart", async () => {
	const mac = factoryHome();

	mac.project("alpha", { beads: [{ id: "alpha-epic", title: "Alpha epic", issue_type: "epic", parent: "alpha-root", description: "the sharedword plan" }] });

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const before = await callTool<Lookup>(door, token, "factory_lookup", { id: "gamma-epic" });

	assert.equal(before.found, false, "gamma is not there before it is added");

	mac.project("gamma", { beads: [{ id: "gamma-epic", title: "Gamma epic", issue_type: "epic", parent: "gamma-root", description: "the sharedword plan for gamma" }] });

	const added = await callTool<Lookup>(door, token, "factory_lookup", { id: "gamma-epic" });

	assert.equal(added.found, true, "the new project's Epic is found without a restart");
	assert.equal(added.project, "gamma");
	assert.equal(added.bead?.description, "the sharedword plan for gamma");

	const searched = await callTool<Page>(door, token, "factory_search", { query: "sharedword" });

	assert.deepEqual((searched.hits ?? []).map((each) => each.id).sort((one, other) => String(one).localeCompare(String(other))), ["alpha-epic", "gamma-epic"], "search reaches the new project too");
});

void test("searching a word returns the Beads and the lessons that hold it, across two projects", async () => {
	const mac = factoryHome();

	mac.project("alpha", {
		beads: [
			{ id: "alpha-2", title: "Alpha piece", parent: "alpha-root", description: "holds the quixotic word in its description" },
			{ id: "alpha-3", title: "Other piece", parent: "alpha-root", description: "holds nothing of it" },
		],
	});

	const beta = mac.project("beta", {
		beads: [
			{ id: "beta-1", title: "Beta piece", parent: "beta-root", description: "plain work", comments: [{ text: "the quixotic word in a comment", created_at: "2026-12-25T00:00:00Z" }] },
		],
	});

	plantLessons(beta, { "beta-lesson": "a lesson holding the quixotic word", "other-lesson": "a lesson without it" });

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const before = Date.now();
	const answer = await callTool<Page>(door, token, "factory_search", { query: "quixotic" });
	const after = Date.now();

	assertReadAt(answer, before, after);

	const beads = (answer.hits ?? []).filter((each) => each.kind === "bead").map((each) => `${each.project}/${each.id}`).sort();
	const lessons = (answer.hits ?? []).filter((each) => each.kind === "lesson").map((each) => `${each.project}/${each.key}`).sort();

	assert.deepEqual(beads, ["alpha/alpha-2", "beta/beta-1"], "the Beads holding the word, in each project, description and comment alike");
	assert.deepEqual(lessons, ["beta/beta-lesson"], "the lesson holding the word");
	assert.equal(answer.total, 3);
});

void test("news returns each event once under the assistant's own reader name, and leaves the person's bookmark where it was", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha");

	const old = mac.run("factory", ["stuck", "an old trouble already caught up"], { cwd: alpha });

	assert.equal(old.status, 0, old.stderr);
	assert.equal(mac.run("factory", ["news", "--reader", "person", "--json"]).status, 0, "the person catches up on the old trouble");

	const personBookmark = join(mac.factory, "news.person.read");
	const personBefore = readFileSync(personBookmark, "utf8");

	const fresh = mac.run("factory", ["stuck", "a fresh trouble for the assistant"], { cwd: alpha });

	assert.equal(fresh.status, 0, fresh.stderr);

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const before = Date.now();
	const first = await callTool<Page>(door, token, "factory_news");
	const after = Date.now();

	assertReadAt(first, before, after);
	assert.deepEqual((first.events ?? []).map((each) => each.text), ["alpha is stuck: an old trouble already caught up", "alpha is stuck: a fresh trouble for the assistant"], "the assistant reads what happened since it last asked, oldest first");

	const second = await callTool<Page>(door, token, "factory_news");

	assert.deepEqual(second.events ?? [], [], "each event comes once: the next asking finds nothing new");
	assert.equal(readFileSync(personBookmark, "utf8"), personBefore, "the person's own bookmark stands where it was");

	const assistantBookmark = readFileSync(join(mac.factory, "news.assistant.read"), "utf8").trim();

	assert.ok((first.events ?? []).at(-1)?.at === assistantBookmark, "the assistant's bookmark moved to the last event it was handed");

	const personPeek = promised<Array<{ text: string }>>(mac.run("factory", ["news", "--reader", "person", "--peek", "--json"]).stdout);

	assert.deepEqual(personPeek.map((each) => each.text), ["alpha is stuck: a fresh trouble for the assistant"], "the person still finds the fresh trouble");
});

void test("costs for a number of days equal those of factory costs for the same days", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha");
	const at = new Date().toISOString();

	// Two sessions with what they cost planted as the recorder writes it: one on the alpha Epic, one on none.
	for (const [session, epic] of [["cost-s1", "alpha-epic"], ["cost-s2", ""]] as const) {
		recordRow(mac, "session", { session_id: session, kind: "run-step", project: alpha, role: "work", epic, login: "codex-a", model: "model-a", thinking_level: "high", pid: "424242", pid_started: "Thu Jan  1 00:00:00 1970", started_at: at, changed_at: at, last_answer_at: at });
	}

	recordRow(mac, "call", { session_id: "cost-s1", kind: "answer", at, entry_id: "entry-1", login: "codex-a", model: "model-a", thinking_level: "high", input: "10", output: "2", total: "12", cost_usd: "0.5" });
	recordRow(mac, "call", { session_id: "cost-s2", kind: "answer", at, entry_id: "entry-2", login: "codex-a", model: "model-a", thinking_level: "high", input: "20", output: "4", total: "24", cost_usd: "1.25" });

	const door = await serveDoor(mac);
	const token = await door.signIn();

	for (const days of [7, 30]) {
		const verb = promised<Costs>(mac.run("factory", ["costs", "--days", String(days), "--json"]).stdout);
		const before = Date.now();
		const answer = await callTool<Costs>(door, token, "factory_costs", { days });
		const after = Date.now();

		assertReadAt(answer, before, after);
		assert.equal(answer.days, verb.days, `costs for ${days} days names the same span as factory costs`);
		assert.deepEqual(answer.rows, verb.rows, `costs for ${days} days are the ones factory costs lists`);
	}
});

void test("a planted key and an owner address in a Bead, a comment and a lesson appear in no answer", async () => {
	const mac = factoryHome();
	const plantedKey = `ghp_${"A1".repeat(18)}`;
	const plantedAws = `AKIA${"IOSFODNN7EXAMPLE"}`;

	mac.project("alpha", {
		beads: [
			{ id: "alpha-2", title: "Leaky bead", parent: "alpha-root", description: `deploy with ${plantedKey} today, the leakword bead`, comments: [{ text: `the other key ${plantedAws} in a comment`, created_at: "2026-12-25T00:00:00Z" }] },
		],
	});
	const beta = mac.project("beta");

	plantLessons(beta, { "leak-lesson": `a lesson with ${plantedKey} inside, the leakword lesson` });

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const lookup = await callTool<Lookup>(door, token, "factory_lookup", { id: "alpha-2" });
	const searched = await callTool<Page>(door, token, "factory_search", { query: "leakword" });
	const both = `${JSON.stringify(lookup)} ${JSON.stringify(searched)}`;

	assert.ok((lookup.comments ?? []).some((each) => each.text.includes("[REDACTED]")), "the key in the Bead's description and comment is blanked, and stands as blanked");
	assert.ok((searched.hits ?? []).some((each) => each.text?.includes("[REDACTED]")), "the key in the lesson is blanked, and stands as blanked");
	assert.ok(!both.includes(plantedKey), "the planted GitHub key appears in no answer");
	assert.ok(!both.includes(plantedAws), "the planted AWS key appears in no answer");
	assert.ok(!both.includes("t@example.com"), "the owner address the stand-in gives every Bead appears in no answer");
});

void test("with one project unreadable, lookup and search name it and still answer from the other", async () => {
	const mac = factoryHome();

	mac.project("alpha", { beads: [{ id: "alpha-epic", title: "Alpha epic", issue_type: "epic", parent: "alpha-root", description: "the readableword epic" }] });
	const beta = mac.project("beta", { beads: [{ id: "beta-epic", title: "Beta epic", issue_type: "epic", parent: "beta-root", description: "the readableword epic of beta" }] });

	writeFileSync(join(beta, ".beads", "broken"), "");

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const lookup = await callTool<Lookup>(door, token, "factory_lookup", { id: "alpha-epic" });

	assert.equal(lookup.found, true, "the readable project's Epic is still found");
	assert.equal(lookup.bead?.description, "the readableword epic");
	assert.ok((lookup.unreadable ?? []).some((each) => each.detail.includes("beta")), `the broken project is named, not read as holding nothing: ${JSON.stringify(lookup.unreadable)}`);

	const unknown = await callTool<Lookup>(door, token, "factory_lookup", { id: "beta-epic" });

	assert.equal(unknown.found, undefined, "an Epic of the project that could not be read is not said to be absent");
	assert.ok((unknown.unreadable ?? []).some((each) => each.detail.includes("beta")), `the project that may hold it is named: ${JSON.stringify(unknown.unreadable)}`);

	const searched = await callTool<Page>(door, token, "factory_search", { query: "readableword" });

	assert.deepEqual((searched.hits ?? []).map((each) => each.id), ["alpha-epic"], "search still returns the readable project's Bead");
	assert.ok((searched.unreadable ?? []).some((each) => each.detail.includes("beta")), `search names the broken project: ${JSON.stringify(searched.unreadable)}`);
	assert.ok(
		(searched.unreadable ?? []).some((each) => each.source === "lessons" && each.detail.includes("beta")),
		`beta's lessons could not be searched either, and search says so: ${JSON.stringify(searched.unreadable)}`,
	);
});

void test("a long search answer is given in parts, with the next part asked for by its offset", async () => {
	const mac = factoryHome();

	const beads = Array.from({ length: 30 }, (_unused, number) => ({
		id: `page-${String(number).padStart(2, "0")}`,
		title: `Paged bead ${number}`,
		parent: "alpha-root",
		description: `a paginationword bead ${number}`,
	}));

	mac.project("alpha", { beads });

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const first = await callTool<Page>(door, token, "factory_search", { query: "paginationword" });

	assert.equal((first.hits ?? []).length, 25, "the first part holds a page of hits");
	assert.equal(first.total, 30);
	assert.equal(first.next_offset, 25, "the first part names where the next part starts");

	const second = await callTool<Page>(door, token, "factory_search", { query: "paginationword", offset: 25 });

	assert.deepEqual((second.hits ?? []).map((each) => each.id), ["page-25", "page-26", "page-27", "page-28", "page-29"], "the next part holds the rest");
	assert.ok(!("next_offset" in second), "the last part names no next part");
});

void test("a long news answer is given in parts, each asking handing over the next part and moving the bookmark past it", async () => {
	const mac = factoryHome();

	mac.project("alpha");
	writeFileSync(join(mac.factory, "news.jsonl"), Array.from({ length: 30 }, (_unused, number) => JSON.stringify({ at: atMinutesAgo(30 - number), kind: "stuck", project: "alpha", text: `trouble ${String(number).padStart(2, "0")}` })).join("\n") + "\n");

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const first = await callTool<Page>(door, token, "factory_news");

	assert.equal((first.events ?? []).length, 25, "the first part holds a page of events");
	assert.equal(first.remaining, 5, "five unseen events still stand after the first part");
	assert.equal(readFileSync(join(mac.factory, "news.assistant.read"), "utf8").trim(), (first.events ?? []).at(-1)?.at, "the bookmark moved past exactly what the first part handed over");

	const second = await callTool<Page>(door, token, "factory_news");

	assert.deepEqual((second.events ?? []).map((each) => each.text), ["trouble 25", "trouble 26", "trouble 27", "trouble 28", "trouble 29"], "asking again hands over the next part, not the first again");
	assert.equal(second.remaining, 0, "nothing unseen stands after the last part");

	const again = await callTool<Page>(door, token, "factory_news");

	assert.deepEqual(again.events ?? [], [], "every event has been given once");
});

void test("reading the news does not make factory_state say that nothing is stuck", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha");

	assert.equal(mac.run("factory", ["stuck", "GitHub is down"], { cwd: alpha }).status, 0);

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const before = await door.callState(token);

	assert.ok((before.state?.stuck ?? []).some((each) => String(each.text).includes("GitHub is down")), "factory_state names the trouble as stuck");

	await callTool<Page>(door, token, "factory_news");

	const after = await door.callState(token);

	assert.ok((after.state?.stuck ?? []).some((each) => String(each.text).includes("GitHub is down")), "the trouble stands stuck in factory_state still, though factory_news handed it over");
});

void test("searching finds a word that stands only in a close reason, in the design or in a label", async () => {
	const mac = factoryHome();

	mac.project("alpha", {
		beads: [
			{ id: "closed-1", title: "Closed piece", status: "closed", close_reason: "Landed: the closereasonword shipped", parent: "alpha-root" },
			{ id: "designed-1", title: "Designed piece", parent: "alpha-root", design: "the designword approach" },
			{ id: "labelled-1", title: "Labelled piece", parent: "alpha-root", labels: ["labelword"] },
		],
	});

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const closed = await callTool<Page>(door, token, "factory_search", { query: "closereasonword" });

	assert.deepEqual((closed.hits ?? []).map((each) => each.id), ["closed-1"], "the Bead whose close reason holds the word is found");

	const designed = await callTool<Page>(door, token, "factory_search", { query: "designword" });

	assert.deepEqual((designed.hits ?? []).map((each) => each.id), ["designed-1"], "the Bead whose design holds the word is found");

	const labelled = await callTool<Page>(door, token, "factory_search", { query: "labelword" });

	assert.deepEqual((labelled.hits ?? []).map((each) => each.id), ["labelled-1"], "the Bead whose label holds the word is found");
});

void test("searching by several words finds a Bead or lesson holding every word, wherever each stands", async () => {
	const mac = factoryHome();

	mac.project("alpha", { beads: [{ id: "alpha-2", title: "Split piece", parent: "alpha-root", description: "first line\nsecond zephyr line" }] });
	const beta = mac.project("beta");

	plantLessons(beta, { "word-lesson": "alpha beta gamma" });

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const bead = await callTool<Page>(door, token, "factory_search", { query: "line zephyr" });

	assert.deepEqual((bead.hits ?? []).map((each) => each.id), ["alpha-2"], "the words stand apart, a line end between them, and the Bead is found");

	const lesson = await callTool<Page>(door, token, "factory_search", { query: "gamma alpha" });

	assert.deepEqual((lesson.hits ?? []).filter((each) => each.kind === "lesson").map((each) => each.key), ["word-lesson"], "the lesson holds both words, in the other order, and is found");
});

void test("a long lookup is given in parts: its children, its comments, and a part of long comments", async () => {
	const mac = factoryHome();
	const children = Array.from({ length: 30 }, (_unused, number) => ({ id: `child-${String(number).padStart(2, "0")}`, title: `Child ${number}`, parent: "alpha-epic" }));
	const comments = Array.from({ length: 30 }, (_unused, number) => ({ text: `comment ${number}`, created_at: "2026-12-25T00:00:00Z" }));

	mac.project("alpha", {
		beads: [
			{ id: "alpha-epic", title: "Alpha epic", issue_type: "epic", parent: "alpha-root" },
			{ id: "alpha-2", title: "Commented piece", parent: "alpha-epic", comments },
			{ id: "alpha-long", title: "Long commented piece", parent: "alpha-epic", comments: Array.from({ length: 5 }, () => ({ text: `longcommentword ${"x".repeat(3000)}`, created_at: "2026-12-25T00:00:00Z" })) },
			...children,
		],
	});

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const epicFirst = await callTool<Lookup>(door, token, "factory_lookup", { id: "alpha-epic" });

	assert.equal((epicFirst.children ?? []).length, 25, "the first part of the children holds a page");
	assert.equal(epicFirst.children_total, 32, "the Epic has 32 Beads under it in all");
	assert.equal(epicFirst.next_children_offset, 25, "the first part names where the next part of children starts");

	const epicSecond = await callTool<Lookup>(door, token, "factory_lookup", { id: "alpha-epic", children_offset: 25 });

	assert.equal((epicSecond.children ?? []).length, 7, "the next part holds the rest of the children");
	assert.ok(!("next_children_offset" in epicSecond), "the last part of children names no next part");

	const commentedFirst = await callTool<Lookup>(door, token, "factory_lookup", { id: "alpha-2" });

	assert.equal((commentedFirst.comments ?? []).length, 25, "the first part of the comments holds a page");
	assert.equal(commentedFirst.comment_count, 30);
	assert.equal(commentedFirst.next_offset, 25, "the first part names where the next part of comments starts");

	const commentedSecond = await callTool<Lookup>(door, token, "factory_lookup", { id: "alpha-2", offset: 25 });

	assert.deepEqual((commentedSecond.comments ?? []).map((each) => each.text), ["comment 25", "comment 26", "comment 27", "comment 28", "comment 29"], "the next part holds the rest of the comments");
	assert.ok(!("next_offset" in commentedSecond), "the last part of comments names no next part");

	const longFirst = await callTool<Lookup>(door, token, "factory_lookup", { id: "alpha-long" });

	assert.equal((longFirst.comments ?? []).length, 2, "a part of long comments stops before 8,000 characters");
	assert.equal(longFirst.next_offset, 2, "the next part of long comments starts right after");
});

void test("costs longer than one part are given in parts that together equal factory costs", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha");
	const at = new Date().toISOString();

	for (let number = 0; number < 30; number++) {
		const session = `cost-page-${number}`;

		recordRow(mac, "session", { session_id: session, kind: "run-step", project: alpha, role: "work", epic: `epic-${String(number).padStart(2, "0")}`, login: "codex-a", model: "model-a", thinking_level: "high", pid: "424242", pid_started: "Thu Jan  1 00:00:00 1970", started_at: at, changed_at: at, last_answer_at: at });
		recordRow(mac, "call", { session_id: session, kind: "answer", at, entry_id: `entry-${number}`, login: "codex-a", model: "model-a", thinking_level: "high", input: "10", output: "2", total: "12", cost_usd: String(30 - number) });
	}

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const verb = promised<Costs>(mac.run("factory", ["costs", "--days", "7", "--json"]).stdout);
	const first = await callTool<Costs>(door, token, "factory_costs", { days: 7 });

	assert.equal((first.rows ?? []).length, 25, "the first part holds a page of rows");
	assert.equal(first.total, 30, "thirty rows in all");
	assert.equal(first.next_offset, 25, "the first part names where the next part starts");

	const second = await callTool<Costs>(door, token, "factory_costs", { days: 7, offset: 25 });

	assert.equal((second.rows ?? []).length, 5, "the next part holds the rest");
	assert.ok(!("next_offset" in second), "the last part names no next part");
	assert.deepEqual([...(first.rows ?? []), ...(second.rows ?? [])], verb.rows, "the parts together are the rows factory costs lists");
});

void test("a lookup is stamped with its own project's reading, not another project's older one", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [{ id: "alpha-epic", title: "Alpha epic", issue_type: "epic", parent: "alpha-root", description: "alpha epic" }] });

	mac.project("beta", { beads: [{ id: "beta-epic", title: "Beta epic", issue_type: "epic", parent: "beta-root", description: "beta epic" }] });

	// One write in alpha only, so its store carries the Dolt manifest the door keeps a finished
	// reading by (beads_signature): alpha's first lookup below is kept and answers that reading
	// again on every later call, however old it stands, until alpha is written to again.
	const wrote = spawnSync("bd", ["-C", alpha, "comments", "add", "alpha-epic", "hi"], { cwd: alpha, env: mac.env, encoding: "utf8" });

	assert.equal(wrote.status, 0, wrote.stderr);

	const door = await serveDoor(mac);
	const token = await door.signIn();

	await callTool<Lookup>(door, token, "factory_lookup", { id: "alpha-epic" });
	await new Promise((resolve) => { setTimeout(resolve, 2100); });

	const askedAt = Date.now();
	const beta = await callTool<Lookup>(door, token, "factory_lookup", { id: "beta-epic" });

	assert.equal(beta.bead?.id, "beta-epic");
	assert.ok(Number.isFinite(Date.parse(String(beta.read_at))) && Date.parse(String(beta.read_at)) >= askedAt - 1500, `beta's lookup is stamped from beta's reading made for this call, not alpha's older kept one: ${beta.read_at}`);
});
