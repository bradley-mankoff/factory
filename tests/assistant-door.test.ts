/**
 * The assistant door (fac-as77.181.5): a person's own assistant signs in with GitHub and reads the state
 * of the Factory through one MCP tool. The seam is the door as a client sees it: each test starts the
 * real server on the loopback address, with the stand-in GitHub of tests/fixtures/door-server.ts, and
 * talks MCP over HTTP. What the state tool answers is compared with what the factory verbs answer on
 * the same fixture, so the door is judged by the Factory's own readers and adds none of its own.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import { putProgram } from "./fixtures/copy-template.ts";
import type { Json } from "./fixtures/factory-home.ts";
import { doorEnv, freeDoorPort, serveDoor } from "./fixtures/door-server.ts";
import type { LiveWaiting } from "./fixtures/door-server.ts";

const root = join(import.meta.dirname, "..");

/** The moment `hoursAgo` hours before now, as a news feed stamps it. */
const atHoursAgo = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString().replace("Z", "+00:00");
const newsEvent = (hoursAgo: number, kind: string, text: string) => JSON.stringify({ at: atHoursAgo(hoursAgo), kind, project: "alpha", text });

/** An ISO moment as `factory asks` stamps the local minute it was asked in. */
const localMinute = (iso: string) => {
	const moment = new Date(iso);

	return `${moment.getFullYear()}-${String(moment.getMonth() + 1).padStart(2, "0")}-${String(moment.getDate()).padStart(2, "0")} ${String(moment.getHours()).padStart(2, "0")}:${String(moment.getMinutes()).padStart(2, "0")}`;
};

/** One news event with only its words, project, kind and time kept, as the door keeps it. */
const keptEventFields = (event: { at?: string; kind?: string; project?: string; text: string }) => ({ at: event.at, kind: event.kind, project: event.project, text: event.text });

/** Whole landed items with only the waited fields left out: two readings moments apart agree on
 * everything else, waited included in neither by design. */
const withoutWaited = (items: Array<LiveWaiting>) => items.map((item) => {
	const rest = { ...item };
	delete rest.waited;
	delete rest.waited_seconds;

	return rest;
});


void test("without a token, with a wrong token and with another GitHub account, a client gets no tool list and no fact", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac);

	const anonymous = await door.tools();
	assert.equal(anonymous.status, 401, "no token is asked for a tool list");
	assert.deepEqual(anonymous.names, []);

	const wrong = await door.tools("a-token-the-door-never-issued");
	assert.equal(wrong.status, 401, "a wrong token is asked for a tool list");
	assert.deepEqual(wrong.names, []);

	door.github.as("someone-else");
	const otherToken = await door.signIn();
	const otherListed = await door.tools(otherToken);
	assert.equal(otherListed.status, 401, "another GitHub account's token is refused");
	assert.deepEqual(otherListed.names, [], "another GitHub account gets no tool list");
	const otherCall = await door.callState(otherToken);
	assert.equal(otherCall.status, 401, "another GitHub account gets no fact");
	assert.equal(otherCall.state, null);
});

void test("the one allowed account registers, signs in with OAuth and PKCE, and lists the tools", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac);

	const discovered = await door.raw("/.well-known/oauth-authorization-server");
	assert.equal(discovered.status, 200, "a client can discover the door's sign-in endpoints");
	const metadata = promised<{ registration_endpoint?: string; authorization_endpoint?: string; token_endpoint?: string }>(discovered.body);
	assert.ok(metadata.registration_endpoint?.endsWith("/register"), "the door says where a client registers itself");
	assert.ok(metadata.authorization_endpoint?.endsWith("/authorize"), "the door says where a client signs in");

	const token = await door.signIn();
	assert.ok(token.length > 20, "the sign-in ends with an access token");

	const authorize = door.github.authorizes.at(-1);
	assert.ok(authorize?.["code_challenge"], "PKCE is forwarded to GitHub: the stand-in was given a challenge");
	assert.equal(authorize?.["code_challenge_method"], "S256");

	const listed = await door.tools(token);
	assert.equal(listed.status, 200);
	assert.deepEqual(listed.names, ["factory_state", "factory_lookup", "factory_search", "factory_news", "factory_costs", "factory_list_files", "factory_read_file", "factory_search_files", "factory_tell_gm", "factory_gm_reply"]);
});

void test("factory_state returns the same asks, Runs, waiting starts, news and live facts as the factory verbs, for every project", async () => {
	const mac = factoryHome();

	const alpha = mac.project("alpha", {
		beads: [
			{ id: "alpha-epic", title: "Alpha epic", issue_type: "epic", priority: 1, parent: "alpha-root" },
			{ id: "alpha-ask", title: "Ask bead", status: "in_progress", parent: "alpha-epic" },
			{ id: "alpha-2", title: "Queued piece", priority: 1, parent: "alpha-epic" },
			{ id: "alpha-1", title: "Another piece", priority: 2, parent: "alpha-epic" },
		],
	});

	mac.project("beta");
	mac.origin("alpha", ["main", "develop"]);
	mac.git(alpha, "checkout", "-q", "develop");
	mac.git(alpha, "commit", "-q", "--allow-empty", "-m", "Epic alpha-epic: landed on develop");
	mac.git(alpha, "push", "-q", "origin", "develop");
	mac.git(alpha, "checkout", "-q", "main");

	const asked = mac.run("factory", ["ask", "alpha-ask", "decision", "Which of the two totals should ship?"], { cwd: alpha });
	assert.equal(asked.status, 0, asked.stderr);
	mac.run("factory", ["stuck", "the build farm is down"], { cwd: alpha });

	mac.runs([{ id: "run-1", status: "running", workflow_name: "factory-build", user_message: "em-alpha-alpha-epic · alpha-2", codebase_name: "person/alpha", active_nodes: ["work"] }]);
	mac.run("factory", ["pause"]);
	const queued = mac.run("run-slots", ["--", "archon", "workflow", "run", "factory-build", "em-alpha-alpha-epic · alpha-2"], { cwd: alpha });
	assert.equal(queued.status, 0, queued.stderr);
	mac.unpause();

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const before = Date.now();
	const { status, state, body } = await door.callState(token);
	const after = Date.now();
	assert.equal(status, 200, body);
	assert.ok(state, "factory_state answered nothing");

	const readAt = Date.parse(String(state.read_at));
	assert.ok(Number.isFinite(readAt) && readAt >= before - 5000 && readAt <= after + 5000, `read_at names when the facts were read: ${state.read_at}`);

	const verbAsks = promised<Array<{ project: string; bead: string; kind: string; question: string }>>(mac.run("factory", ["asks", "--open", "--json"]).stdout);
	assert.deepEqual(state.asks, verbAsks, "the asks are the ones factory asks lists");

	const verbRuns = promised<{ runs: Json; waiting: Json; held_back: string }>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(state.runs, verbRuns.runs, "the Runs going are the ones factory runs lists");
	assert.deepEqual(state.waiting_starts, verbRuns.waiting, "the starts waiting are the ones factory runs lists");
	assert.equal(state.held_back, verbRuns.held_back);

	const verbNews = promised<Array<{ at: string; kind: string; project: string; text: string }>>(mac.run("factory", ["news", "--reader", "assistant", "--peek", "--json"]).stdout);

	// The news is trimmed of what the answer already says elsewhere: a stuck event stands in
	// `stuck` instead of twice, and a question event whose Ask stands open stands in `asks`
	// in full, so neither is repeated in `news`. Every other event stands in `news` with its
	// words, project, kind and time, and no other field.
	const asksByWrapper = (event: { kind: string; project: string; text: string }) =>
		verbAsks.find((ask) => {

			return event.kind === "question" && event.project === ask.project &&
				event.text === `New question waiting in ${ask.project} (${ask.bead}, ${ask.kind}): ${ask.question.split(/\s+/).join(" ")}`;
		});

	for (const event of verbNews) {
		if (event.kind === "stuck") {
			assert.ok((state.stuck ?? []).some((each) => each.text === event.text), `the stuck event stands in stuck: ${event.text}`);
		} else if (asksByWrapper(event)) {
			assert.ok((state.asks ?? []).some((each) => each.question && event.text.endsWith(each.question.split(/\s+/).join(" "))), `the question event stands in asks in full: ${event.text}`);
		} else {
			assert.ok((state.news ?? []).some((each) => JSON.stringify(each) === JSON.stringify(event)), `the news event stands whole in news: ${event.text}`);
		}
	}

	assert.deepEqual(
		(state.news ?? []).map((each) => String(each.text)),
		verbNews.filter((event) => event.kind !== "stuck" && !asksByWrapper(event)).map((event) => event.text),
		"news repeats neither what stuck says nor an open Ask said in full",
	);

	const verbLive = promised<{ waiting: Array<LiveWaiting>; origin_unreadable: Array<string>; other_mac: Json }>(mac.run("factory", ["live", "--json"]).stdout);
	const doorLive = state.live;
	assert.ok(doorLive, "factory_state answered without its live facts");
	assert.deepEqual(withoutWaited(doorLive.waiting), withoutWaited(verbLive.waiting), "how far landed work has travelled is what factory live lists, whole but for the waited fields");
	assert.deepEqual(doorLive.origin_unreadable, verbLive.origin_unreadable);
	assert.deepEqual(doorLive.other_mac, verbLive.other_mac);

	const outOfWork = state.out_of_work ?? [];
	assert.ok(outOfWork.includes("beta"), `beta is out of work: ${JSON.stringify(outOfWork)}`);
	assert.ok(!outOfWork.includes("alpha"), "alpha still has work going");

	const stuck = state.stuck ?? [];
	assert.ok(stuck.some((event) => event.text.includes("the build farm is down")), "what is stuck stands in the answer");
});

void test("with one source unreadable, the answer names that source instead of showing it empty", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [{ id: "alpha-ask", title: "Ask bead", status: "in_progress" }] });
	const beta = mac.project("beta", { beads: [{ id: "beta-ask", title: "Ask bead", status: "in_progress" }] });

	for (const [folder, bead] of [[alpha, "alpha-ask"], [beta, "beta-ask"]] as const) {
		const asked = mac.run("factory", ["ask", bead, "decision", "Which total ships?"], { cwd: folder });
		assert.equal(asked.status, 0, asked.stderr);
	}

	writeFileSync(join(alpha, ".beads", "broken"), "");

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);
	assert.ok(state);

	const unreadable = state.unreadable ?? [];
	assert.ok(
		unreadable.some((each) => each.source === "asks" && each.detail.includes("alpha")),
		`the broken project's asks are named, not shown empty: ${JSON.stringify(unreadable)}`,
	);

	const asks = state.asks ?? [];
	assert.deepEqual(asks.map((each) => each.project), ["beta"], "the other project's question still comes, and alpha's does not stand as none waiting");
});

void test("with the news feed unreadable, the answer names news instead of showing it empty", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha");
	mac.run("factory", ["stuck", "the build farm is down"], { cwd: alpha });
	chmodSync(join(mac.factory, "news.jsonl"), 0o000);

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	chmodSync(join(mac.factory, "news.jsonl"), 0o644);
	assert.equal(status, 200, body);
	assert.ok(state);

	const unreadable = state.unreadable ?? [];
	assert.ok(unreadable.some((each) => each.source === "news"), `the unreadable feed is named: ${JSON.stringify(unreadable)}`);
	assert.ok(!("news" in state), "an unreadable feed is not shown as no news");
	assert.ok(!("stuck" in state), "what is stuck is not shown as nothing stuck");
	assert.ok(state.asks, "the rest of the answer still comes");
});

void test("with the waiting starts unreadable, the answer names them instead of showing none waiting", async () => {
	const mac = factoryHome();

	const alpha = mac.project("alpha", {
		beads: [
			{ id: "alpha-epic", title: "Alpha epic", issue_type: "epic", priority: 1, parent: "alpha-root" },
			{ id: "alpha-2", title: "Queued piece", priority: 1, parent: "alpha-epic" },
		],
	});

	mac.run("factory", ["pause"]);
	const queued = mac.run("run-slots", ["--", "archon", "workflow", "run", "factory-build", "em-alpha-alpha-epic · alpha-2"], { cwd: alpha });
	assert.equal(queued.status, 0, queued.stderr);
	mac.unpause();
	chmodSync(join(mac.factory, "run-requests"), 0o000);

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	chmodSync(join(mac.factory, "run-requests"), 0o700);
	assert.equal(status, 200, body);
	assert.ok(state);

	const unreadable = state.unreadable ?? [];
	assert.ok(unreadable.some((each) => each.source === "waiting starts"), `the unreadable starts are named: ${JSON.stringify(unreadable)}`);
	assert.ok(!("waiting_starts" in state), "unreadable starts are not shown as none waiting");
	assert.ok(state.runs, "the Runs going still come");
});

void test("with a project's git repository unreadable, the answer names live for that project", async () => {
	const mac = factoryHome();

	for (const name of ["alpha", "gamma"]) {
		const folder = mac.project(name, { beads: [{ id: `${name}-epic`, title: "Epic", issue_type: "epic", priority: 1, parent: `${name}-root` }] });
		mac.origin(name, ["main", "develop"]);
		mac.git(folder, "checkout", "-q", "develop");
		mac.git(folder, "commit", "-q", "--allow-empty", "-m", `Epic ${name}-epic: landed on develop`);
		mac.git(folder, "push", "-q", "origin", "develop");
		mac.git(folder, "checkout", "-q", "main");
	}

	rmSync(join(mac.home, "projects", "gamma", ".git", "HEAD"));

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);
	assert.ok(state);

	const unreadable = state.unreadable ?? [];
	assert.ok(
		unreadable.some((each) => each.source === "live" && each.detail.includes("gamma")),
		`the unreadable repository is named under live: ${JSON.stringify(unreadable)}`,
	);

	const doorLive = state.live;
	assert.ok(doorLive, "factory_state answered without its live facts");
	assert.deepEqual(doorLive.waiting.map((item) => item.id), ["alpha-epic"], "the readable project's landed work still comes, and gamma's does not stand as none waited");
});

void test("a Beads read cut off at the time limit is named, and the answer comes back in time", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [{ id: "alpha-ask", title: "Ask bead", status: "in_progress" }] });
	const beta = mac.project("beta", { beads: [{ id: "beta-ask", title: "Ask bead", status: "in_progress" }] });

	for (const [folder, bead] of [[alpha, "alpha-ask"], [beta, "beta-ask"]] as const) {
		const asked = mac.run("factory", ["ask", bead, "decision", "Which total ships?"], { cwd: folder });
		assert.equal(asked.status, 0, asked.stderr);
	}

	// Alpha's one export read takes 25 seconds; the door's reads run under the same two-second
	// per-read bound factory asks allows through the environment.
	writeFileSync(join(alpha, ".beads", "slow.json"), JSON.stringify({ export: 25 }));
	mac.env["FACTORY_ASKS_READ_TIMEOUT_SECONDS"] = "2";

	const door = await serveDoor(mac);
	const started = Date.now();
	const { status, state, body } = await door.callState(await door.signIn());
	const elapsed = Date.now() - started;
	assert.equal(status, 200, body);
	assert.ok(Number.isFinite(elapsed) && elapsed < 20_000, `the answer came back inside its bound, not after alpha's 25-second read: ${elapsed}ms`);
	assert.ok(state);

	const unreadable = state.unreadable ?? [];
	assert.ok(
		unreadable.some((each) => each.source === "asks" && each.detail.includes("alpha")),
		`the cut-off project is named: ${JSON.stringify(unreadable)}`,
	);
	assert.deepEqual((state.asks ?? []).map((each) => each.project), ["beta"], "beta's question still comes");
});

void test("a listed project whose folder is gone is named instead of vanishing", async () => {
	const mac = factoryHome();

	for (const name of ["alpha", "gamma"]) {
		const folder = mac.project(name, {
			beads: [
				{ id: `${name}-epic`, title: "Epic", issue_type: "epic", priority: 1, parent: `${name}-root` },
				{ id: `${name}-ask`, title: "Ask bead", status: "in_progress", parent: `${name}-epic` },
			],
		});

		const asked = mac.run("factory", ["ask", `${name}-ask`, "decision", "Which total ships?"], { cwd: folder });
		assert.equal(asked.status, 0, asked.stderr);
		mac.origin(name, ["main", "develop"]);
		mac.git(folder, "checkout", "-q", "develop");
		mac.git(folder, "commit", "-q", "--allow-empty", "-m", `Epic ${name}-epic: landed on develop`);
		mac.git(folder, "push", "-q", "origin", "develop");
		mac.git(folder, "checkout", "-q", "main");
	}

	renameSync(join(mac.home, "projects", "gamma"), join(mac.home, "projects", "gamma-moved"));

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);
	assert.ok(state);

	const unreadable = state.unreadable ?? [];
	assert.ok(
		unreadable.some((each) => each.source === "projects" && each.detail.includes("gamma")),
		`the missing folder is named: ${JSON.stringify(unreadable)}`,
	);
	assert.deepEqual((state.asks ?? []).map((each) => each.project), ["alpha"], "gamma's open question is not silently gone while alpha's stands");

	const doorLive = state.live;
	assert.ok(doorLive, "factory_state answered without its live facts");
	assert.deepEqual(doorLive.waiting.map((item) => item.id), ["alpha-epic"], "gamma's landed work is not silently gone either");
});

void test("with the projects list unreadable, the tool still answers, names that source and gives the news", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha");
	mac.run("factory", ["stuck", "the build farm is down"], { cwd: alpha });
	const projectsFile = join(mac.home, ".config", "factory", "projects");
	chmodSync(projectsFile, 0o000);

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	chmodSync(projectsFile, 0o644);
	assert.equal(status, 200, body);
	assert.ok(state);

	const unreadable = state.unreadable ?? [];
	assert.ok(
		unreadable.some((each) => each.source === "projects"),
		`the unreadable projects list is named: ${JSON.stringify(unreadable)}`,
	);
	assert.ok("news" in state, "the news still comes, though the projects list could not be read");
	assert.ok((state.stuck ?? []).some((event) => String(event.text).includes("the build farm is down")), "what is stuck still comes, in stuck where the trim leaves it");
});

void test("with one waiting start unreadable, the queue still holds the others and the answer names the bad one", async () => {
	const mac = factoryHome();

	const alpha = mac.project("alpha", {
		beads: [
			{ id: "alpha-epic", title: "Alpha epic", issue_type: "epic", priority: 1, parent: "alpha-root" },
			{ id: "alpha-2", title: "Queued piece", priority: 1, parent: "alpha-epic" },
			{ id: "alpha-3", title: "Another queued piece", priority: 2, parent: "alpha-epic" },
		],
	});

	mac.run("factory", ["pause"]);

	for (const bead of ["alpha-2", "alpha-3"]) {
		const queued = mac.run("run-slots", ["--", "archon", "workflow", "run", "factory-build", `em-alpha-alpha-epic \u00b7 ${bead}`], { cwd: alpha });
		assert.equal(queued.status, 0, queued.stderr);
	}

	mac.unpause();

	const requestsFolder = join(mac.factory, "run-requests");
	const requestFiles = readdirSync(requestsFolder).filter((name) => name.endsWith(".json")).sort();
	assert.equal(requestFiles.length, 2, `two starts are waiting: ${requestFiles.join(", ")}`);
	const beadOf = new Map(requestFiles.map((name) => [name, promised<{ bead: string }>(readFileSync(join(requestsFolder, name), "utf8")).bead]));
	const badFile = requestFiles[0];
	const goodBead = beadOf.get(requestFiles[1]);
	chmodSync(join(requestsFolder, badFile), 0o000);

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	chmodSync(join(requestsFolder, badFile), 0o644);
	assert.equal(status, 200, body);
	assert.ok(state);

	const waiting = promised<Array<{ bead: string }>>(JSON.stringify(state.waiting_starts ?? []));
	assert.deepEqual(waiting.map((each) => each.bead), [goodBead], "the readable waiting start still stands in the queue");
	const unreadable = state.unreadable ?? [];
	assert.ok(
		unreadable.some((each) => each.source === "waiting starts" && each.detail.includes(badFile)),
		`the bad waiting start is named: ${JSON.stringify(unreadable)}`,
	);

	writeFileSync(join(requestsFolder, badFile), "");

	const holdingNothing = await door.callState(await door.signIn());
	assert.equal(holdingNothing.status, 200, holdingNothing.body);
	assert.ok(holdingNothing.state);
	const stillWaiting = promised<Array<{ bead: string }>>(JSON.stringify(holdingNothing.state.waiting_starts ?? []));
	assert.deepEqual(stillWaiting.map((each) => each.bead), [goodBead], "the readable waiting start still stands when the bad one holds no whole request");
	assert.ok(
		(holdingNothing.state.unreadable ?? []).some((each) => each.source === "waiting starts" && each.detail.includes(badFile)),
		`the start holding no whole request is named: ${JSON.stringify(holdingNothing.state.unreadable ?? [])}`,
	);
});

void test("news and stuck events older than 24 hours are not in the answer, and newer ones are", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	writeFileSync(join(mac.factory, "news.jsonl"), [
		newsEvent(48, "question", "old news question"),
		newsEvent(25, "stuck", "old stuck trouble"),
		newsEvent(2, "question", "recent news question"),
		newsEvent(1, "stuck", "recent stuck trouble"),
	].join("\n") + "\n");

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);
	assert.ok(state);

	const newsTexts = (state.news ?? []).map((event) => String(event.text));
	assert.ok(newsTexts.includes("recent news question"), `newer news stands: ${JSON.stringify(newsTexts)}`);
	assert.ok(!newsTexts.includes("recent stuck trouble"), `a stuck event is not repeated in news when stuck says it: ${JSON.stringify(newsTexts)}`);
	assert.ok(!newsTexts.includes("old news question") && !newsTexts.includes("old stuck trouble"), `older news is left out: ${JSON.stringify(newsTexts)}`);
	const stuckTexts = (state.stuck ?? []).map((event) => String(event.text));
	assert.deepEqual(stuckTexts, ["recent stuck trouble"], "only the newer stuck event stands as stuck");
	assert.equal(state.news_window_hours, 24, "the answer says its news and stuck go back 24 hours");
});

void test("the allowed account named by its numeric GitHub id signs in, and another id does not", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac, { FACTORY_DOOR_ALLOWED_GITHUB_LOGIN: "", FACTORY_DOOR_ALLOWED_GITHUB_ID: "111" });

	const listed = await door.tools(await door.signIn());
	assert.equal(listed.status, 200);
	assert.deepEqual(listed.names, ["factory_state", "factory_lookup", "factory_search", "factory_news", "factory_costs", "factory_list_files", "factory_read_file", "factory_search_files", "factory_tell_gm", "factory_gm_reply"]);

	door.github.as("someone-else");
	const otherToken = await door.signIn();
	assert.equal((await door.tools(otherToken)).status, 401, "another account id is refused");
});

void test("a key planted in the open question is blanked, and no owner, author or assignee address appears", async () => {
	const mac = factoryHome();

	const alpha = mac.project("alpha", {
		beads: [
			{ id: "alpha-ask", title: "Ask bead", status: "in_progress" },
			{ id: "alpha-putty-ask", title: "PuTTY ask bead", status: "in_progress" },
			{ id: "alpha-putty-inline-ask", title: "PuTTY inline ask bead", status: "in_progress" },
			{ id: "alpha-putty3-ask", title: "PuTTY-3 ask bead", status: "in_progress" },
			{ id: "alpha-putty3-inline-ask", title: "PuTTY-3 inline ask bead", status: "in_progress" },
			{ id: "alpha-putty3-settings-ask", title: "PuTTY-3 settings ask bead", status: "in_progress" },
			{ id: "alpha-putty3-escaped-ask", title: "PuTTY-3 escaped ask bead", status: "in_progress" },
		],
	});

	const awsKey = `AKIA${"IOSFODNN7EXAMPLE"}`;
	const githubToken = `ghp_${"A1".repeat(18)}`;
	const copiedToken = `ghp_${"B2".repeat(18)}`;
	const beforeToken = `ghp_${"C3".repeat(18)}`;
	const beforeBody = "BBBbeforeheaderbodyline888999000";
	const cutBody = "CCCcutoffkeybodyline111222333444";
	const keyBody = "MIIBdummykeybodyline000111222333";
	const secondBody = "AAAAsecondkeybodyline444555666777";
	const urlPassword = "S3cretPw99x";
	const redisPassword = "R3dis" + "Pw77z";

	// One sample of each shape detect-secrets 1.5.0 does not know, built from pieces so that no
	// key-shaped text stands in this file. The GitHub, Anthropic, Google and Tailscale kinds are
	// the ones fac-as77.181.13 names; the rest are the Factory's other logins with a fixed
	// beginning (its model logins, Google's access token beside its API key, and TypeSafe's key).
	const githubPat = "github_pat_" + "11ABCDEFG0" + "aB3_" + "xY9".repeat(20);
	const anthropicKey = "sk-" + "ant-api03-" + "aB3_-".repeat(16) + "-AA";
	const anthropicRefreshKey = "sk-" + "ant-ort01-" + "zY8_-".repeat(16) + "-BB";
	const googleKey = "AIza" + "Sy" + "abcdefghij".repeat(3) + "abc";
	const googleToken = "ya29." + "aB3_-".repeat(4) + "." + "xY9".repeat(8) + "." + "qWe".repeat(8);
	const tailscaleKey = "tskey-" + "api-" + "kA7bC9dE" + "-" + "zY2xW8vU".repeat(4);
	const tailscaleScimKey = "tskey-" + "scim-" + "kA7bC9dE" + "-" + "zY2xW8vU".repeat(4);
	const tailscaleWebhookKey = "tskey-" + "webhook-" + "kA7bC9dE" + "-" + "zY2xW8vU".repeat(4);
	const tailscaleBareKey = "tskey-" + "kA7bC9dE8" + "-" + "zY2xW8vU".repeat(4);
	const openCodeKey = "oc_sk_" + "3f9a1c07d2be" + "_" + "Qw7xNp2rTz9vKm-5eBc8dF3gJ4hR6tYu";
	const legacyOpenCodeKey = "sk-" + "aB3xY9qW".repeat(8);
	const openRouterKey = "sk-or-" + "v1-" + "aB3".repeat(16);
	const openAiKey = "sk-proj-" + "aB3".repeat(20);
	const openAiSvcacctKey = "sk-" + "svcacct-" + "aB3".repeat(20);
	const openAiAdminKey = "sk-" + "admin-" + "aB3".repeat(20);
	const xaiKey = "xai-" + "aB3".repeat(26);
	const typeSafeKey = "apikey_" + "a1b2c3d4".repeat(4) + "_" + "e5f6a7b8".repeat(8);

	// What must come back unchanged, judged by this same answer: a Bead id, a git commit, a file
	// path and an ordinary sentence, each built from pieces like the keys above.
	const ordinaryBeadId = "fac-" + "as77.181.13";
	const ordinaryCommit = "a1b2c3d4" + "e5f6a7b8" + "0f1e2d3c" + "4b5a6978" + "8a7b6c5d";
	const ordinaryPath = "bin/" + "factory_core/door/leaving.py";
	const ordinarySentence = "The quarterly report will be ready on Tuesday morning";

	// Ordinary hyphenated words and a note file name that carry a key's beginning inside them:
	// branch names and titles made into words like these are what honest answers hold, and no
	// pattern may match inside them.
	const nearKeyWords = "disk-or-memory-pressure-check, risk-or-reward-of-the-change, desk-proj-planning-of-the-room, xai-grok-build-model-catalog-refresh, tskey-authentication-and-rotation-plan, tskey-rotation-documentation, /a/" + "sk-" + "ant-notes-about-anthropic-keys.md";

	// One body for every header the detector knows, over several lines and on one line. The short
	// kinds carry their own body word so a failure names the kind that left.
	const kindBodies = {
		dsa: "DDDdsakeybodyline111222333", dsaInline: "DDDdsakeybodyline444555666",
		ec: "EEEeckeybodyline111222333", ecInline: "EEEeckeybodyline444555666",
		openssh: "OOOopensshkeybodyline111", opensshInline: "OOOopensshkeybodyline444",
		rsa: "RRRrsakeybodyline111222333", rsaInline: "RRRrsakeybodyline444555666", rsaBare: "RRRrsabarekeybodyline777",
		pgp: "PPPpgpkeybodyline111222333", pgpSecond: "PPPpgpkeybodyline444555666", pgpInline: "PPPpgpkeybodyline777888999",
		ssh2: "SSSssh2keybodyline111222", ssh2Inline: "SSSssh2keybodyline444555",
		encrypted: "ZZZencryptedkeybodyline111222", encryptedInline: "ZZZencryptedkeybodyline444555",
		putty: "TTTputtyprivatebodyline111", puttyPublic: "TTTputtypubkeybodyline222", puttyInline: "TTTputtyinlinebodyline333",
		putty3: "TTTputty3privatebodyline111", putty3Public: "TTTputty3pubkeybodyline222", putty3Inline: "TTTputty3inlinebodyline333",
	};

	const asked = mac.run("factory", [
		"ask", "alpha-ask", "decision",
		`Deploy with ${awsKey} and ${githubToken}, or this key:\n-----BEGIN PRIVATE KEY-----\n${keyBody}\n-----END PRIVATE KEY-----\nor wait for the freeze?\nDatabase postgres://admin:${urlPassword}@db.example.com/x, and copied code:\n${copiedToken} # pragma: allowlist secret\nTwo keys: -----BEGIN PRIVATE KEY----- ${keyBody} -----END PRIVATE KEY----- and -----BEGIN PRIVATE KEY----- ${secondBody} -----END PRIVATE KEY----- done\nJoined: -----BEGIN PRIVATE KEY-----\n${keyBody}\n-----END PRIVATE KEY----------BEGIN PRIVATE KEY-----\n${secondBody}\n-----END PRIVATE KEY-----\nBefore: ${beforeToken} then -----BEGIN PRIVATE KEY-----\n${beforeBody}\n-----END PRIVATE KEY-----\nUrls postgres://postgres:postgres@localhost/x and https://admin:admin@host.example.com/ and postgres://appuser:app@db/x\nKinds over several lines:\n-----BEGIN DSA PRIVATE KEY-----\n${kindBodies.dsa}\n-----END DSA PRIVATE KEY-----\n-----BEGIN EC PRIVATE KEY-----\n${kindBodies.ec}\n-----END EC PRIVATE KEY-----\n-----BEGIN OPENSSH PRIVATE KEY-----\n${kindBodies.openssh}\n-----END OPENSSH PRIVATE KEY-----\n-----BEGIN RSA PRIVATE KEY-----\n${kindBodies.rsa}\n-----END RSA PRIVATE KEY-----\n-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n${kindBodies.pgp}\n${kindBodies.pgpSecond}\n-----END PGP PRIVATE KEY BLOCK-----\n---- BEGIN SSH2 ENCRYPTED PRIVATE KEY ----\n${kindBodies.ssh2}\n---- END SSH2 ENCRYPTED PRIVATE KEY ----\nNo dashes: BEGIN RSA PRIVATE KEY ${kindBodies.rsaBare} END RSA PRIVATE KEY after\nKinds on one line: -----BEGIN DSA PRIVATE KEY----- ${kindBodies.dsaInline} -----END DSA PRIVATE KEY----- and -----BEGIN EC PRIVATE KEY----- ${kindBodies.ecInline} -----END EC PRIVATE KEY----- and -----BEGIN OPENSSH PRIVATE KEY----- ${kindBodies.opensshInline} -----END OPENSSH PRIVATE KEY----- and -----BEGIN RSA PRIVATE KEY----- ${kindBodies.rsaInline} -----END RSA PRIVATE KEY----- and -----BEGIN PGP PRIVATE KEY BLOCK----- ${kindBodies.pgpInline} -----END PGP PRIVATE KEY BLOCK----- and -----BEGIN SSH2 ENCRYPTED PRIVATE KEY----- ${kindBodies.ssh2Inline} -----END SSH2 ENCRYPTED PRIVATE KEY----- done\nShapes the detector does not know, in a sentence: deploy with ${githubPat} and ${anthropicKey} and ${anthropicRefreshKey} and ${googleKey} and ${googleToken} and ${tailscaleKey} and ${openCodeKey} and ${legacyOpenCodeKey} and ${openRouterKey} and ${openAiKey} and ${openAiSvcacctKey} and ${openAiAdminKey} and ${xaiKey} and ${typeSafeKey} or wait for the freeze\nSettings:\nGITHUB_TOKEN=${githubPat}\nANTHROPIC_API_KEY=${anthropicKey}\nANTHROPIC_REFRESH_TOKEN=${anthropicRefreshKey}\nGOOGLE_API_KEY=${googleKey}\nGOOGLE_ACCESS_TOKEN=${googleToken}\nTAILSCALE_API_KEY=${tailscaleKey}\nOPENCODE_API_KEY=${openCodeKey}\nOPENCODE_LEGACY_KEY=${legacyOpenCodeKey}\nOPENROUTER_API_KEY=${openRouterKey}\nOPENAI_API_KEY=${openAiKey}\nOPENAI_SVCACCT_KEY=${openAiSvcacctKey}\nOPENAI_ADMIN_KEY=${openAiAdminKey}\nXAI_API_KEY=${xaiKey}\nTYPESAFE_API_KEY=${typeSafeKey}\nEncrypted key on one line: -----BEGIN ENCRYPTED PRIVATE KEY----- ${kindBodies.encryptedInline} -----END ENCRYPTED PRIVATE KEY----- done\nPRIVATE_KEY=-----BEGIN ENCRYPTED PRIVATE KEY----- ${kindBodies.encryptedInline} -----END ENCRYPTED PRIVATE KEY-----\nEncrypted key over several lines:\n-----BEGIN ENCRYPTED PRIVATE KEY-----\n${kindBodies.encrypted}\n-----END ENCRYPTED PRIVATE KEY-----\nCache redis://:${redisPassword}@db.example.com:6379/0, and in settings REDIS_URL=redis://:${redisPassword}@db.example.com:6379/0\nOrdinary: ${ordinaryBeadId} at ${ordinaryCommit} in ${ordinaryPath} \u2014 ${ordinarySentence}.\nNear misses stay: ${nearKeyWords}\nTailscale's other kinds: ${tailscaleScimKey} and ${tailscaleWebhookKey} and ${tailscaleBareKey}.\nEscaped once: file says:\\n${githubPat} then\\n${anthropicKey} then\\n${anthropicRefreshKey} then\\n${googleKey} then\\n${googleToken} then\\n${tailscaleKey} then\\n${openCodeKey} then\\n${legacyOpenCodeKey} then\\n${openRouterKey} then\\n${openAiKey} then\\n${openAiSvcacctKey} then\\n${openAiAdminKey} then\\n${xaiKey} then\\n${typeSafeKey} then\\n-----BEGIN ENCRYPTED PRIVATE KEY----- ${kindBodies.encryptedInline} -----END ENCRYPTED PRIVATE KEY----- then\\nredis://:${redisPassword}@db.example.com:6379/0 done\nCut off: -----BEGIN PRIVATE KEY----- ${cutBody}`,
	], { cwd: alpha });

	assert.equal(asked.status, 0, asked.stderr);

	// PuTTY has no END line, so a PuTTY key is planted in questions of its own: blanking it blanks
	// the rest of that one text, and would hide a fault in a kind planted after it in the same text.
	for (const [bead, question] of [
		["alpha-putty-ask", `PuTTY key over several lines:\nPuTTY-User-Key-File-2: ssh-rsa\nEncryption: none\nComment: planted\nPublic-Lines: 1\n${kindBodies.puttyPublic}\nPrivate-Lines: 1\n${kindBodies.putty}`],
		["alpha-putty-inline-ask", `PuTTY key on one line: PuTTY-User-Key-File-2: ssh-rsa ${kindBodies.puttyInline}`],
		["alpha-putty3-ask", `PuTTY-3 key over several lines:\nPuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nComment: planted\nPublic-Lines: 1\n${kindBodies.putty3Public}\nPrivate-Lines: 1\n${kindBodies.putty3}`],
		["alpha-putty3-inline-ask", `PuTTY-3 key on one line: PuTTY-User-Key-File-3: ssh-ed25519 ${kindBodies.putty3Inline}`],
		["alpha-putty3-settings-ask", `Settings:\nPUTTY_KEY=PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nComment: planted\nPublic-Lines: 1\n${kindBodies.putty3Public}\nPrivate-Lines: 1\n${kindBodies.putty3}`],
		["alpha-putty3-escaped-ask", `Escaped once: file says:\\nPuTTY-User-Key-File-3: ssh-ed25519 ${kindBodies.putty3Inline}`],
	] as const) {
		const puttyAsked = mac.run("factory", ["ask", bead, "decision", question], { cwd: alpha });
		assert.equal(puttyAsked.status, 0, puttyAsked.stderr);
	}

	// The people a piece of work names stand on its Bead row and on a news event, as bd and the feed
	// can each carry them; neither address may leave through the door.
	type BeadRow = { id: string; owner?: string; author?: string; assignee?: string; created_by?: string };

	const beads = promised<Array<BeadRow>>(readFileSync(join(alpha, ".beads", "stand-in.json"), "utf8"));
	const askRow = beads.find((bead) => bead.id === "alpha-ask");
	assert.ok(askRow, "the ask bead stands in the fixture");
	askRow.owner = "ask-owner@example.com";
	askRow.author = "ask-author@example.com";
	askRow.assignee = "ask-assignee@example.com";
	askRow.created_by = "ask-creator-name";
	writeFileSync(join(alpha, ".beads", "stand-in.json"), JSON.stringify(beads));
	writeFileSync(join(mac.factory, "news.jsonl"), `${JSON.stringify({
		at: atHoursAgo(1), kind: "stuck", project: "alpha", text: "alpha is stuck: a remark",
		owner: "news-owner@example.com", author: "news-author@example.com", assignee: "news-assignee@example.com", created_by: "news-creator-name",
	})}\n`, { flag: "a" });

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);

	const sent = JSON.stringify(state);
	assert.ok(!sent.includes(awsKey), "the planted AWS-shaped key is blanked");
	assert.ok(!sent.includes(githubToken), "the planted GitHub-shaped token is blanked");
	assert.ok(!sent.includes(keyBody), "a planted private key is blanked whole, body lines included");
	assert.ok(!sent.includes("BEGIN PRIVATE KEY"), "not even the key's header stands");
	assert.ok(!sent.includes(secondBody), "the second of two planted private keys on one line is blanked whole");
	assert.ok(!sent.includes(urlPassword), "a password in a URL is blanked");
	assert.ok(!sent.includes(copiedToken), "a token on a line marked allowlist secret is still blanked");
	assert.ok(!sent.includes(beforeToken), "a token standing before a private key header on its line is blanked");
	assert.ok(!sent.includes(beforeBody), "that key's body is blanked");
	assert.ok(!sent.includes("postgres:postgres"), "a database URL password equal to its user name is blanked");
	assert.ok(!sent.includes("admin:admin"), "a URL password equal to its user name is blanked there too");
	assert.ok(!sent.includes("appuser:app"), "a URL password that begins its user name is blanked");
	assert.ok(!sent.includes(cutBody), "a key cut off with no END line is blanked to the text's end");
	assert.ok(!sent.includes(redisPassword), "a password in an address with no user name is blanked, in a sentence and in a settings line");
	assert.ok(sent.includes("redis://:[REDACTED]@db.example.com:6379/0"), "that address stands with only its password blanked, its host and path kept");
	assert.ok(sent.includes('PUTTY_KEY=[REDACTED]"'), "a PuTTY-3 key in a settings line is blanked from its header to the end of its text, the setting's name kept");
	assert.ok(sent.includes('PuTTY-3 key on one line: [REDACTED]"'), "a PuTTY-3 key on one line is blanked from its header to the end of its text, with the sentence before it standing");
	assert.ok(sent.includes("PuTTY-3 key over several lines:" + String.raw`\n` + '[REDACTED]"'), "a PuTTY-3 key over several lines is blanked from its header to the end of its text");
	assert.ok(sent.includes("file says:" + String.raw`\\n` + '[REDACTED]"'), "a PuTTY-3 key right after an escaped line end is blanked from its header to the end of its text");
	assert.ok(sent.includes("Encrypted key on one line: [REDACTED] done"), "an encrypted key block on one line is blanked whole, with the words round it standing and no END line left standing");
	assert.ok(sent.includes("PRIVATE_KEY=[REDACTED]" + String.raw`\n` + "Encrypted key over several lines:"), "an encrypted key block in a settings line is blanked whole to its END line, and the next line stands");
	assert.ok(sent.includes("Encrypted key over several lines:" + String.raw`\n` + "[REDACTED]" + String.raw`\n` + "Cache redis://:[REDACTED]@db.example.com:6379/0, and in settings REDIS_URL=redis://:[REDACTED]@db.example.com:6379/0"), "an encrypted key block over several lines is blanked whole, and the address after it is blanked only at its passwords, in a sentence and in a settings line");

	for (const [kind, sample] of [
		["GitHub fine-grained token", githubPat],
		["Anthropic key", anthropicKey],
		["Anthropic refresh token", anthropicRefreshKey],
		["Google API key", googleKey],
		["Google access token", googleToken],
		["Tailscale key", tailscaleKey],
		["Tailscale SCIM key", tailscaleScimKey],
		["Tailscale webhook key", tailscaleWebhookKey],
		["Tailscale key with no kind", tailscaleBareKey],
		["OpenCode key", openCodeKey],
		["older OpenCode key", legacyOpenCodeKey],
		["OpenRouter key", openRouterKey],
		["OpenAI project key", openAiKey],
		["OpenAI service-account key", openAiSvcacctKey],
		["OpenAI admin key", openAiAdminKey],
		["xAI key", xaiKey],
		["TypeSafe key", typeSafeKey],
	] as const) {
		assert.ok(!sent.includes(sample), `the planted ${kind} does not stand in the answer`);
	}

	assert.ok(sent.includes(ordinaryBeadId), "a Bead id comes back unchanged");
	assert.ok(sent.includes(ordinaryCommit), "a git commit comes back unchanged");
	assert.ok(sent.includes(ordinaryPath), "a file path comes back unchanged");
	assert.ok(sent.includes(ordinarySentence), "an ordinary sentence comes back unchanged");
	assert.ok(sent.includes(nearKeyWords), "ordinary hyphenated words and a note file name carrying a key's beginning inside them come back unchanged");

	// Blanked whole, not only at the front: the sentence and the settings block stand in the
	// answer exactly as planted, with each key replaced by [REDACTED] and nothing of it left
	// after. A pattern cut down to a key's first characters would leave the rest standing
	// between the blank and the words round it, and this exact text would not be there. `sent`
	// is JSON, so the settings block's line ends stand in it as \\n escapes.
	const expectedSentence = "Shapes the detector does not know, in a sentence: deploy with [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] and [REDACTED] or wait for the freeze";
	assert.ok(sent.includes(expectedSentence), "each planted shape in a sentence is blanked whole, with the words round it standing");

	assert.ok(sent.includes("Tailscale's other kinds: [REDACTED] and [REDACTED] and [REDACTED]."), "Tailscale's other kinds are blanked whole too");
	assert.ok(sent.includes("file says:" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "[REDACTED] then" + String.raw`\\n` + "redis://:[REDACTED]@db.example.com:6379/0 done"), "every key right after an escaped line end, as saved conversations hold it, is blanked whole");

	const expectedSettings = [
		"GITHUB_TOKEN=[REDACTED]",
		"ANTHROPIC_API_KEY=[REDACTED]",
		"ANTHROPIC_REFRESH_TOKEN=[REDACTED]",
		"GOOGLE_API_KEY=[REDACTED]",
		"GOOGLE_ACCESS_TOKEN=[REDACTED]",
		"TAILSCALE_API_KEY=[REDACTED]",
		"OPENCODE_API_KEY=[REDACTED]",
		"OPENCODE_LEGACY_KEY=[REDACTED]",
		"OPENROUTER_API_KEY=[REDACTED]",
		"OPENAI_API_KEY=[REDACTED]",
		"OPENAI_SVCACCT_KEY=[REDACTED]",
		"OPENAI_ADMIN_KEY=[REDACTED]",
		"XAI_API_KEY=[REDACTED]",
		"TYPESAFE_API_KEY=[REDACTED]",
	].join(String.raw`\n`) + String.raw`\n`;

	assert.ok(sent.includes(expectedSettings), "each planted shape in a settings line is blanked whole, line after line");

	for (const [kind, body] of Object.entries(kindBodies)) {
		assert.ok(!sent.includes(body), `the ${kind} private key body is blanked whole`);
	}

	for (const header of ["BEGIN DSA PRIVATE KEY", "BEGIN EC PRIVATE KEY", "BEGIN OPENSSH PRIVATE KEY", "BEGIN RSA PRIVATE KEY", "BEGIN PGP PRIVATE KEY BLOCK", "BEGIN SSH2 ENCRYPTED PRIVATE KEY", "BEGIN ENCRYPTED PRIVATE KEY", "PuTTY-User-Key-File-2", "PuTTY-User-Key-File-3"]) {
		assert.ok(!sent.includes(header), `not even the ${header} header stands`);
	}

	assert.ok(sent.includes("[REDACTED]"), "what was blanked stands as blanked, not silently dropped");
	assert.ok(sent.includes("alpha is stuck: a remark"), "the planted news event itself stands in the answer, so the people on it are really being tested");

	for (const address of ["ask-owner@example.com", "ask-author@example.com", "ask-assignee@example.com", "news-owner@example.com", "news-author@example.com", "news-assignee@example.com"]) {
		assert.ok(!sent.includes(address), `no ${address} leaves through the door`);
	}

	for (const creator of ["ask-creator-name", "news-creator-name"]) {
		assert.ok(!sent.includes(creator), `no ${creator} leaves through the door: created_by holds the person's name and never leaves`);
	}

	assert.ok(!sent.includes('"created_by"'), "no answer holds a created_by field at any depth");
});

void test("with 24 projects whose Beads reads each take a second, the first answer reads them side by side within 15 seconds and a second answer with nothing changed within 5, reading no project's Beads again", async () => {
	const mac = factoryHome();
	const names = Array.from({ length: 24 }, (_each, index) => `proj${String(index + 1).padStart(2, "0")}`);

	const folders = names.map((name) => {
		const folder = mac.project(name, { beads: [{ id: `${name}-ask`, title: "Ask bead", status: "in_progress" }] });
		const asked = mac.run("factory", ["ask", `${name}-ask`, "decision", `Question for ${name}?`], { cwd: folder });
		assert.equal(asked.status, 0, asked.stderr);
		writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ export: 1, list: 1, ready: 1, show: 1, comments: 1, label: 1 }));

		return folder;
	});

	assert.equal(folders.length, 24);

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const exportsRead = () => mac.log("bd").split("\n").filter((line) => line === "export").length;
	const readyReads = () => mac.log("bd").split("\n").filter((line) => line.startsWith("ready ")).length;

	const firstStart = Date.now();
	const first = await door.callState(token);
	const firstElapsed = Date.now() - firstStart;
	assert.equal(first.status, 200, first.body);
	assert.ok(first.state);
	assert.ok(firstElapsed < 15_000, `the first answer came within 15 seconds though 24 one-second Beads reads stand in it: ${firstElapsed}ms`);
	assert.deepEqual((first.state.asks ?? []).map((each) => each.project), names, "every project's question stands in the first answer");
	assert.equal(exportsRead(), 24, "each project's Beads were read once for the whole answer");
	assert.equal(readyReads(), 24, "each project's ready work was asked of bd once, side by side");

	const secondStart = Date.now();
	const second = await door.callState(token);
	const secondElapsed = Date.now() - secondStart;
	assert.equal(second.status, 200, second.body);
	assert.ok(second.state);
	assert.ok(secondElapsed < 5000, `a second answer with nothing changed came within 5 seconds: ${secondElapsed}ms`);
	assert.deepEqual((second.state.asks ?? []).map((each) => each.project), names, "the second answer carries the same questions");
	assert.equal(exportsRead(), 24, "no project's Beads were read again while its store stood unchanged");
	assert.equal(readyReads(), 24, "no project's ready work was asked of bd again while its store stood unchanged");
});

void test("with every Archon queue answer taking a second, the first answer still comes within 15 seconds, and a paused Run's gate still stands in it", async () => {
	const mac = factoryHome();
	const names = Array.from({ length: 24 }, (_each, index) => `proj${String(index + 1).padStart(2, "0")}`);

	const folders = names.map((name) => {
		const folder = mac.project(name, { beads: [{ id: `${name}-ask`, title: "Ask bead", status: "in_progress" }] });
		const asked = mac.run("factory", ["ask", `${name}-ask`, "decision", `Question for ${name}?`], { cwd: folder });

		assert.equal(asked.status, 0, asked.stderr);

		return folder;
	});

	mac.runs([{ id: "gate-1", status: "paused", question: "Gate question?", started_at: "2026-12-25T10:00:00Z", codebase_name: "person/proj01", working_path: folders[0], user_message: "pm-proj01 · proj01-ask" }]);
	mac.stand("archon-slow", "1");

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const firstStart = Date.now();
	const first = await door.callState(token);
	const firstElapsed = Date.now() - firstStart;

	assert.equal(first.status, 200, first.body);
	assert.ok(first.state);
	assert.ok(firstElapsed < 15_000, `the first answer came within 15 seconds though every Archon queue answer takes a second and 24 projects stand in it: ${firstElapsed}ms`);
	assert.deepEqual((first.state.asks ?? []).filter((each) => each.question?.startsWith("Question for")).map((each) => each.project), names, "every project's own question stands in the first answer");
	assert.ok((first.state.asks ?? []).some((each) => each.question === "Gate question?"), "the paused Run's gate, asked of its project's queue alone, stands in the answer too");
});

void test("a question put into one project between two answers stands in the second", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [{ id: "alpha-ask", title: "Ask bead", status: "in_progress" }] });
	mac.project("beta");

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const first = await door.callState(token);
	assert.equal(first.status, 200, first.body);
	assert.ok(first.state);
	assert.deepEqual(first.state.asks ?? [], [], "no question waits at the first answer");

	const asked = mac.run("factory", ["ask", "alpha-ask", "decision", "A question put between the two answers?"], { cwd: alpha });
	assert.equal(asked.status, 0, asked.stderr);

	const second = await door.callState(token);
	assert.equal(second.status, 200, second.body);
	assert.ok(second.state);
	assert.deepEqual(
		(second.state.asks ?? []).map((each) => ({ project: each.project, bead: each.bead, question: each.question })),
		[{ project: "alpha", bead: "alpha-ask", question: "A question put between the two answers?" }],
		"the question put between the answers stands in the second, from that project's Beads read anew",
	);
});

void test("one project whose Beads read hangs is named as unreadable, and the others' facts still come", async () => {
	const mac = factoryHome();

	for (const name of ["healthyone", "healthytwo", "hanging"]) {
		const folder = mac.project(name, { beads: [{ id: `${name}-ask`, title: "Ask bead", status: "in_progress" }] });
		const asked = mac.run("factory", ["ask", `${name}-ask`, "decision", `Question for ${name}?`], { cwd: folder });
		assert.equal(asked.status, 0, asked.stderr);
	}

	writeFileSync(join(mac.home, "projects", "hanging", ".beads", "slow.json"), JSON.stringify({ export: 60, list: 60, ready: 60, show: 60, comments: 60, label: 60 }));

	const door = await serveDoor(mac, { FACTORY_ASKS_READ_TIMEOUT_SECONDS: "2" });
	const started = Date.now();
	const { status, state, body } = await door.callState(await door.signIn());
	const elapsed = Date.now() - started;
	assert.equal(status, 200, body);
	assert.ok(state);
	assert.ok(elapsed < 15_000, `the answer came back though one project's Beads read hangs: ${elapsed}ms`);
	assert.deepEqual((state.asks ?? []).map((each) => each.project), ["healthyone", "healthytwo"], "the other projects' questions still come, and the hanging project's does not stand as none waiting");
	assert.ok(
		(state.unreadable ?? []).some((each) => each.detail.includes("hanging")),
		`the hanging project is named as unreadable: ${JSON.stringify(state.unreadable)}`,
	);
});

void test("when only a project's ready read is cut off, its Asks still stand and are not named unreadable", async () => {
	const mac = factoryHome();

	for (const name of ["slowready", "fastready"]) {
		const folder = mac.project(name, { beads: [{ id: `${name}-ask`, title: "Ask bead", status: "in_progress" }] });
		const asked = mac.run("factory", ["ask", `${name}-ask`, "decision", `Question for ${name}?`], { cwd: folder });
		assert.equal(asked.status, 0, asked.stderr);
	}

	writeFileSync(join(mac.home, "projects", "slowready", ".beads", "slow.json"), JSON.stringify({ ready: 60 }));

	const door = await serveDoor(mac, { FACTORY_ASKS_READ_TIMEOUT_SECONDS: "2" });
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);
	assert.ok(state);

	assert.deepEqual(
		(state.asks ?? []).map((each) => each.project),
		["slowready", "fastready"],
		"both projects' questions stand: only the ready read was cut off, not the Beads read the Asks come from",
	);
	assert.ok(
		!(state.unreadable ?? []).some((each) => each.source === "asks" && each.detail.includes("slowready")),
		`its Asks are not named unreadable when they were read: ${JSON.stringify(state.unreadable)}`,
	);
	assert.ok(
		(state.unreadable ?? []).some((each) => each.source === "out-of-work" && each.detail.includes("slowready")),
		`its cut-off ready work is named under out-of-work: ${JSON.stringify(state.unreadable)}`,
	);
});

void test("the time given is not later than the start of the oldest reading in the answer", async () => {
	const mac = factoryHome();

	for (const name of ["alpha", "beta"]) {
		const folder = mac.project(name, { beads: [{ id: `${name}-ask`, title: "Ask bead", status: "in_progress" }] });
		assert.equal(mac.run("factory", ["ask", `${name}-ask`, "decision", `Question for ${name}?`], { cwd: folder }).status, 0);
	}

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const firstStart = Date.now();
	const first = await door.callState(token);
	const firstEnd = Date.now();
	assert.equal(first.status, 200, first.body);
	assert.ok(first.state);

	await new Promise((resolve) => { setTimeout(resolve, 1200); });

	const secondStart = Date.now();
	const second = await door.callState(token);
	assert.equal(second.status, 200, second.body);
	assert.ok(second.state);
	const stamp = Date.parse(String(second.state.read_at));
	assert.ok(Number.isFinite(stamp), `the second answer is stamped: ${second.state.read_at}`);
	assert.ok(stamp < secondStart, `the stamp is not the second answer's own moment, which would be later than the cached readings it stands on: ${second.state.read_at}`);
	assert.ok(stamp >= firstStart - 2000 && stamp <= firstEnd + 2000, `the stamp names the first answer's readings, the oldest in the second: ${second.state.read_at}`);
});

void test("each news event of the last 24 hours keeps its words, project, kind and time, and no field an assistant has no use for", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [{ id: "alpha-ask", title: "Ask bead", status: "in_progress" }] });
	writeFileSync(join(mac.factory, "news.jsonl"), [
		JSON.stringify({ at: atHoursAgo(3), kind: "landed", project: "alpha", text: "Work reached main in alpha: alpha-epic landed on main (landed)", note: "a field an assistant has no use for" }),
		JSON.stringify({ at: atHoursAgo(2), kind: "answered", project: "alpha", text: "The Human answered Ask alpha-ask in alpha: ship it" }),
		JSON.stringify({ at: atHoursAgo(1), kind: "stuck", project: "alpha", text: "alpha is stuck: the build farm is down" }),
	].join("\n") + "\n");
	const asked = mac.run("factory", ["ask", "alpha-ask", "decision", "Which total should ship for the news test?"], { cwd: alpha });
	assert.equal(asked.status, 0, asked.stderr);

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);
	assert.ok(state);

	type Event = { at: string; kind: string; project: string; text: string };

	const verbNews = promised<Array<Event>>(mac.run("factory", ["news", "--reader", "assistant", "--peek", "--json"]).stdout);

	for (const event of verbNews) {
		if (event.kind === "stuck") {
			assert.deepEqual((state.stuck ?? []).map(keptEventFields), [keptEventFields(event)], `the stuck event keeps its words, project, kind and time in stuck: ${event.text}`);
		} else if (event.kind === "question") {
			const ask = (state.asks ?? []).find((each) => each.bead === "alpha-ask");
			assert.ok(ask, "the question event's Ask stands in asks");
			assert.equal(ask.project, event.project);
			assert.equal(ask.kind, "decision");
			assert.equal(ask.question, "Which total should ship for the news test?", "the event's words stand in asks in full");
			assert.equal(ask.asked, localMinute(event.at), "the event's time stands in asks, in the local words asks gives it");
		} else {
			assert.ok(
				(state.news ?? []).some((each) => JSON.stringify(each) === JSON.stringify(keptEventFields(event))),
				`the event keeps its words, project, kind and time in news, and no other field: ${event.text}`,
			);
		}
	}

	assert.ok(!(state.news ?? []).some((each) => String(each.text).includes("build farm")), "the stuck event is not repeated in news");
	assert.ok(!(state.news ?? []).some((each) => String(each.text).includes("Which total should ship")), "the open question is not repeated in news");
});

void test("a project whose only work sits under a deferred Epic is out of work, as bd ready reads it", async () => {
	const mac = factoryHome();

	mac.project("alpha", {
		beads: [
			{ id: "alpha-epic", title: "Deferred epic", issue_type: "epic", status: "deferred", defer_until: atHoursAgo(-120), parent: "alpha-root" },
			{ id: "alpha-child", title: "Held child", parent: "alpha-epic" },
		],
	});
	mac.project("beta", {
		beads: [
			{ id: "beta-epic", title: "Open epic", issue_type: "epic", parent: "beta-root" },
			{ id: "beta-child", title: "Ready child", parent: "beta-epic" },
		],
	});

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);
	assert.ok(state);

	const outOfWork = state.out_of_work ?? [];
	assert.ok(outOfWork.includes("alpha"), `alpha has nothing ready while its Epic stands deferred, so it is out of work: ${JSON.stringify(outOfWork)}`);
	assert.ok(!outOfWork.includes("beta"), "beta's child is ready under its open Epic, so beta is not out of work");
});

void test("ready work kept by signature is read again once its deferral passes, though nothing was written", async () => {
	const mac = factoryHome();

	const alpha = mac.project("alpha", {
		beads: [
			{ id: "alpha-ask", title: "Ask epic", issue_type: "epic" },
			{ id: "alpha-epic", title: "Soon undeferred epic", issue_type: "epic", status: "deferred", defer_until: atHoursAgo(-1), parent: "alpha-root" },
			{ id: "alpha-child", title: "Held child", parent: "alpha-epic" },
		],
	});

	assert.equal(mac.run("factory", ["ask", "alpha-ask", "decision", "A question?"], { cwd: alpha }).status, 0);

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const soonDeferred = mac.beads("alpha").map((bead) => bead.id === "alpha-epic" ? { ...bead, defer_until: new Date(Date.now() + 8000).toISOString() } : bead);
	writeFileSync(join(alpha, ".beads", "stand-in.json"), JSON.stringify(soonDeferred));

	const first = await door.callState(token);
	assert.equal(first.status, 200, first.body);
	assert.ok(first.state);
	assert.ok((first.state.out_of_work ?? []).includes("alpha"), `alpha is out of work while its Epic stands deferred: ${JSON.stringify(first.state.out_of_work)}`);

	await new Promise((resolve) => { setTimeout(resolve, 9000); });

	const second = await door.callState(token);
	assert.equal(second.status, 200, second.body);
	assert.ok(second.state);
	assert.ok(!(second.state.out_of_work ?? []).includes("alpha"), `alpha's child is ready once the deferral passes, with nothing written between the answers: ${JSON.stringify(second.state.out_of_work)}`);
});

void test("under its public address, a client gets the sign-in metadata, the 401 pointing to it and the state after signing in, and any other host is refused with 421", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac, {}, { publicHost: "door.example" });
	assert.ok(door.publicHost?.startsWith("door.example:"), `the public host carries its port: ${door.publicHost}`);
	assert.ok(door.publicBaseUrl?.startsWith("https://door.example:"), `the public address carries its port: ${door.publicBaseUrl}`);

	const discovered = await door.raw("/.well-known/oauth-authorization-server");
	assert.equal(discovered.status, 200, "the sign-in metadata is served under the public address");
	const metadata = promised<{ registration_endpoint?: string; authorization_endpoint?: string; token_endpoint?: string }>(discovered.body);
	assert.ok(metadata.registration_endpoint?.startsWith(`${door.publicBaseUrl}/`), "registration is named under the public address");
	assert.ok(metadata.authorization_endpoint?.startsWith(`${door.publicBaseUrl}/`), "signing in is named under the public address");
	assert.ok(metadata.token_endpoint?.startsWith(`${door.publicBaseUrl}/`), "the token exchange is named under the public address");

	const anonymous = await door.tools();
	assert.equal(anonymous.status, 401, "without a token the public address answers the 401 that points to its sign-in metadata, not a refusal");
	assert.ok(anonymous.wwwAuthenticate.includes(`${door.publicBaseUrl}/.well-known/oauth-protected-resource`), `the 401 points to the metadata under the public address: ${anonymous.wwwAuthenticate}`);

	const token = await door.signIn();
	const listed = await door.tools(token);
	assert.equal(listed.status, 200, "the signed-in client lists the tools under the public address");
	assert.deepEqual(listed.names, ["factory_state", "factory_lookup", "factory_search", "factory_news", "factory_costs", "factory_list_files", "factory_read_file", "factory_search_files", "factory_tell_gm", "factory_gm_reply"]);

	const { status, state, body } = await door.callState(token);
	assert.equal(status, 200, body);
	assert.ok(state?.read_at, "factory_state answers under the public address once signed in");

	for (const path of ["/.well-known/oauth-authorization-server", "/mcp"]) {
		const refused = await door.rawWithHost("elsewhere.example", path);
		assert.equal(refused.status, 421, `a request under any other host name is refused with 421: ${path}`);
	}
});

void test("with no public address set, only the loopback names are accepted", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac, { FACTORY_DOOR_BASE_URL: "" });

	assert.equal((await door.raw("/.well-known/oauth-authorization-server")).status, 200, "the loopback address is accepted");
	assert.equal((await door.rawWithHost(`localhost:${door.port}`, "/.well-known/oauth-authorization-server")).status, 200, "the localhost name is accepted");
	assert.equal((await door.tools()).status, 401, "a loopback client without a token is asked for one, not refused");
	assert.equal((await door.rawWithHost("door.example", "/.well-known/oauth-authorization-server")).status, 421, "a public host name is refused while no public address is set");
	assert.equal((await door.rawWithHost(`door.example:${door.port}`, "/.well-known/oauth-authorization-server")).status, 421, "the public host name with a port is refused while no public address is set");
});

void test("the sign-in sends the person to GitHub asking only to read which account signed in", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac);

	const token = await door.signIn();
	const listed = await door.tools(token);
	assert.equal(listed.status, 200, "signing in with the lesser scope still lists the tools");
	assert.deepEqual(listed.names, ["factory_state", "factory_lookup", "factory_search", "factory_news", "factory_costs", "factory_list_files", "factory_read_file", "factory_search_files", "factory_tell_gm", "factory_gm_reply"]);

	const authorize = door.github.authorizes.at(-1);
	assert.equal(authorize?.["scope"], "read:user", `the address the person is sent to asks GitHub only to read the account, nothing that can change it: ${JSON.stringify(authorize)}`);
});

void test("with GitHub granting user although read:user was asked for, the allowed account signs in and reads the state, and another account is refused", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac, {}, { githubGrants: "user" });

	const token = await door.signIn();
	const listed = await door.tools(token);
	assert.equal(listed.status, 200, "the allowed account lists the tools although GitHub granted user");
	assert.deepEqual(listed.names, ["factory_state", "factory_lookup", "factory_search", "factory_news", "factory_costs", "factory_list_files", "factory_read_file", "factory_search_files", "factory_tell_gm", "factory_gm_reply"]);

	const { status, state, body } = await door.callState(token);
	assert.equal(status, 200, body);
	assert.ok(state?.read_at, "factory_state answers for the allowed account although GitHub granted user");

	const authorize = door.github.authorizes.at(-1);
	assert.equal(authorize?.["scope"], "read:user", `the address the person was sent to still asked GitHub only for read:user: ${JSON.stringify(authorize)}`);

	door.github.as("someone-else");
	const otherToken = await door.signIn();
	const otherListed = await door.tools(otherToken);
	assert.equal(otherListed.status, 401, "another GitHub account granted user is refused");
	assert.deepEqual(otherListed.names, [], "another GitHub account gets no tool list");
	const otherCall = await door.callState(otherToken);
	assert.equal(otherCall.status, 401, "another GitHub account gets no fact");
	assert.equal(otherCall.state, null);
});

void test("with a token whose GitHub answers carry no scope list, the allowed account signs in and reads the state, and another account is refused", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac, {}, { githubGrants: "none" });

	const token = await door.signIn();
	const listed = await door.tools(token);
	assert.equal(listed.status, 200, "the allowed account lists the tools although no scope list came back");
	assert.deepEqual(listed.names, ["factory_state", "factory_lookup", "factory_search", "factory_news", "factory_costs", "factory_list_files", "factory_read_file", "factory_search_files", "factory_tell_gm", "factory_gm_reply"]);

	const { status, state, body } = await door.callState(token);
	assert.equal(status, 200, body);
	assert.ok(state?.read_at, "factory_state answers for the allowed account although no scope list came back");

	const authorize = door.github.authorizes.at(-1);
	assert.equal(authorize?.["scope"], "read:user", `the address the person was sent to still asked GitHub only for read:user: ${JSON.stringify(authorize)}`);

	door.github.as("someone-else");
	const otherToken = await door.signIn();
	const otherListed = await door.tools(otherToken);
	assert.equal(otherListed.status, 401, "another GitHub account with no scope list is refused");
	assert.deepEqual(otherListed.names, [], "another GitHub account gets no tool list");
	const otherCall = await door.callState(otherToken);
	assert.equal(otherCall.status, 401, "another GitHub account gets no fact");
	assert.equal(otherCall.state, null);
});

void test("the server refuses to listen on any address but the loopback one", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const port = await freeDoorPort();
	const githubPort = await freeDoorPort();

	const refused = spawnSync(join(root, "bin", "assistant-door"), [String(port), "--host", "0.0.0.0"], {
		env: doorEnv(mac, githubPort, port),
		encoding: "utf8",
		timeout: 300_000,
	});

	assert.notEqual(refused.status, 0, "a public address is refused");
	assert.match(refused.stderr, /loopback/, `the refusal names the loopback address: ${refused.stderr}`);

	const stillClosed = await fetch(`http://127.0.0.1:${port}/`).then(() => true).catch(() => false);
	assert.equal(stillClosed, false, "nothing is listening after the refusal");
});

void test("on on, factory_state gives his version of a waiting question with the original beside it, as factory asks JSON does, and repeats no question event beside it in news", async () => {
	const mac = factoryHome();

	const alpha = mac.project("alpha", { beads: [
		{ id: "alpha-epic", title: "Alpha epic", issue_type: "epic", priority: 1, parent: "alpha-root" },
		{ id: "alpha-ask", title: "Ask bead", status: "in_progress", parent: "alpha-epic" },
	] });

	putProgram(
		join(dirname(mac.home), "bin", "plain-voice-reword"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);
	mac.profile("PLAIN_WORDS=on\n");

	const asked = mac.run("factory", ["ask", "alpha-ask", "decision", "Which of the two totals should ship?"], { cwd: alpha });
	assert.equal(asked.status, 0, asked.stderr);

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const { status, state, body } = await door.callState(token);
	assert.equal(status, 200, body);
	assert.ok(state, "factory_state answered nothing");

	const verbAsks = promised<Array<{ bead: string; question: string; original?: string }>>(mac.run("factory", ["asks", "--open", "--json"]).stdout);
	assert.deepEqual(state.asks, verbAsks, "the door's asks are the ones factory asks lists, his version and original fields alike");

	const shown = (state.asks ?? []).find((each) => each.bead === "alpha-ask");
	assert.deepEqual([shown?.question, shown?.original], ["Plain words: Which of the two totals should ship?", "Which of the two totals should ship?"], "the door gives his version, with what was written beside it");
	assert.equal((state.news ?? []).map((each) => String(each.text)).some((text) => text.includes("New question waiting in alpha (alpha-ask, decision)")), false, "the question event the asks already carry in full is not repeated in news, matched by the original");
});

void test("on on, factory_state gives his version of the release question and of stuck news, each with the original beside it", async () => {
	const mac = factoryHome();

	const alpha = mac.project("alpha");

	putProgram(
		join(dirname(mac.home), "bin", "plain-voice-reword"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);
	mac.profile("PLAIN_WORDS=on\n");

	const releaseOriginal = "Move develop onto main? Develop carries Build the Epic work that main does not.";
	const asked = mac.run("factory", ["ask", "alpha-root", "landing", releaseOriginal], { cwd: alpha });
	assert.equal(asked.status, 0, asked.stderr);

	const stuck = mac.run("factory", ["stuck", "the build farm is down for the heading totals"], { cwd: alpha });
	assert.equal(stuck.status, 0, stuck.stderr);
	const stuckOriginal = "alpha is stuck: the build farm is down for the heading totals";

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const { status, state, body } = await door.callState(token);
	assert.equal(status, 200, body);
	assert.ok(state, "factory_state answered nothing");

	const release = (state.asks ?? []).find((each) => each.bead === "alpha-root" && each.kind === "landing");
	assert.deepEqual([release?.question, release?.original], [`Plain words: ${releaseOriginal}`, releaseOriginal], "the door gives his version of the release question, with what was written beside it");

	const stuckShown = (state.stuck ?? []).find((each) => String(each.text).includes("build farm"));
	assert.deepEqual([stuckShown?.text, stuckShown?.original], [`Plain words: ${stuckOriginal}`, stuckOriginal], "the door gives his version of the stuck news, with what was written beside it");
	assert.equal((state.news ?? []).map((each) => String(each.text)).some((text) => text.includes("build farm")), false, "the stuck event stands in stuck only, not repeated in news");
});

void test("a failing rewriter leaves the stuck news told through the door, marked as not reworded", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha");

	putProgram(
		join(dirname(mac.home), "bin", "plain-voice-reword"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);
	mac.stand("plain-refuse", "");
	mac.profile("PLAIN_WORDS=on\n");

	const stuck = mac.run("factory", ["stuck", "the build farm is down"], { cwd: alpha });
	assert.equal(stuck.status, 0, stuck.stderr);

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);

	const shown = (state?.stuck ?? []).find((each) => String(each.text).includes("build farm"));
	const original = "alpha is stuck: the build farm is down";
	assert.deepEqual([shown?.text, shown?.original, shown?.not_reworded], [original, original, true]);
});

/** A scratch Mac where develop is promoted onto main for real, and the door is then asked for its state. */
const promotedState = async (setting: string, failing = false) => {
	const mac = factoryHome();

	const alpha = mac.project("alpha", { beads: [{
		id: "alpha-epic-a", title: "Build the Epic work", issue_type: "epic", status: "closed",
		labels: ["carried-on-develop"],
		description: "## Problem Statement\n\nPROBLEM ALPHA words.\n\n## Solution\n\nSOLUTION ALPHA words.",
	}] });

	mac.origin("alpha", ["main", "develop"]);
	mac.manager("pm-alpha", { role: "pm", folder: alpha });
	putProgram(
		join(dirname(mac.home), "bin", "plain-voice-reword"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);

	if (failing) {
		mac.stand("plain-refuse", "");
	}

	mac.profile(`PLAIN_WORDS=${setting}\nLANDING=squash\nPROTECTED_TARGETS=alpha\n`);
	mkdirSync(join(alpha, ".archon"), { recursive: true });
	writeFileSync(join(alpha, ".archon", ".env"), "FACTORY_CHECK=true\nFACTORY_LANDING=squash\nFACTORY_PM_AGENT=pm-alpha\n");

	const asked = mac.run("factory", ["ask", "alpha-root", "landing", "Move develop onto main? Develop carries Build the Epic work that main does not."], { cwd: alpha });
	assert.equal(asked.status, 0, asked.stderr);
	const answered = mac.run("factory", ["answer", "--yes", "alpha-root", "yes"], { cwd: alpha });
	assert.equal(answered.status, 0, answered.stderr || answered.stdout);

	const promoted = mac.run("factory", ["land", "--promote"], { cwd: alpha, env: { FACTORY_CHECK: "true" } });
	assert.equal(promoted.status, 0, promoted.stderr || promoted.stdout);

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);
	assert.ok(state, "factory_state answered nothing");

	const feed = promised<Array<{ kind: string; text: string }>>(mac.run("factory", ["news", "--peek", "--json"]).stdout);
	const landedInFeed = feed.find((each) => each.kind === "landed");
	const landed = (state.news ?? []).find((each) => each.kind === "landed");

	return { landed, landedInFeed, mac };
};

const landedOriginal = /^Work reached main in alpha: develop promoted onto main carrying alpha-epic-a \(.+\)$/;

void test("on on, factory_state gives his version of release news with the original beside it, and the feed keeps the original", async () => {
	const { landed, landedInFeed } = await promotedState("on");

	assert.ok(landed, "the release news stands in the door's news");
	assert.match(String(landed.original), landedOriginal, "the original beside it is what the promotion wrote");
	assert.equal(landed.text, `Plain words: ${String(landed.original)}`, "the door gives his version of the release news");
	assert.match(landedInFeed?.text ?? "", landedOriginal, "the news feed itself keeps the original text");
});

void test("a failing rewriter leaves the release news told through the door, with the original", async () => {
	const { landed, landedInFeed } = await promotedState("on", true);

	assert.ok(landed, "the release news stands in the door's news");
	assert.match(String(landed.text), landedOriginal, "the door gives the original release news where the rewrite was refused");
	assert.equal(landed.original, landed.text, "the original stands beside it");
	assert.equal(landed.not_reworded, true, "the release news is marked as not reworded");
	assert.match(landedInFeed?.text ?? "", landedOriginal, "the news feed keeps the original text");
});

/** Waits until a kept file for `text` stands in this Mac's plain folder, and reads it. */
const keptForText = async (mac: ReturnType<typeof factoryHome>, text: string): Promise<{ ending?: string }> => {
	const folder = join(mac.factory, "plain");

	for (let waited = 0; waited < 15_000; waited += 100) {
		if (existsSync(folder)) {
			for (const name of readdirSync(folder).filter((each) => each.endsWith(".json") && !each.endsWith(".request.json"))) {
				const record = promised<{ ending?: string; question?: string }>(readFileSync(join(folder, name), "utf8"));

				if (record.question === text) {
					return record;
				}
			}
		}

		await new Promise((resolve) => { setTimeout(resolve, 100); });
	}

	return {};
};

void test("on record, stuck news read through the door is byte for byte the off news, carries no original, and a kept file stands", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha");

	putProgram(
		join(dirname(mac.home), "bin", "plain-voice-reword"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);
	mac.profile("PLAIN_WORDS=record\n");

	const stuck = mac.run("factory", ["stuck", "the build farm is down for the heading totals"], { cwd: alpha });
	assert.equal(stuck.status, 0, stuck.stderr);
	const original = "alpha is stuck: the build farm is down for the heading totals";

	const door = await serveDoor(mac);
	const { status, state, body } = await door.callState(await door.signIn());
	assert.equal(status, 200, body);
	assert.ok(state, "factory_state answered nothing");

	const shown = (state.stuck ?? []).find((each) => String(each.text).includes("build farm"));

	assert.equal(shown?.text, original, "the door gives the stuck news byte for byte as written on record");
	assert.equal(shown?.original, undefined, "the stuck event carries no original field on record");
	assert.equal((await keptForText(mac, original)).ending, "reworded", "a kept file stands for the stuck news on record");
});

void test("on record, release news read through the door is byte for byte the off news, carries no original, and a kept file stands", async () => {
	const { landed, landedInFeed, mac } = await promotedState("record");

	assert.ok(landed, "the release news stands in the door's news");
	assert.match(String(landed.text), landedOriginal, "the door gives the release news byte for byte as written on record");
	assert.equal(landed.original, undefined, "the release event carries no original field on record");
	assert.equal(landed.text, landedInFeed?.text, "the door's release news is the feed's text");
	assert.equal((await keptForText(mac, String(landed.text))).ending, "reworded", "a kept file stands for the release news on record");
});
